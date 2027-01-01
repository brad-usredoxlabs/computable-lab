import { useCallback, useLayoutEffect, useRef, type MutableRefObject, type Dispatch, type SetStateAction } from 'react'
import { matchPath } from 'react-router-dom'
import type { SurfaceSpec } from '../shared/surfaces'
import type { SurfaceChat } from './useOwnedSurfaceChat'
import type { UseAiChatOptions } from '../shared/hooks/useAiChat'

export function reviewPending(owner: SurfaceChat) {
  return !!(owner.chat.previewEvents?.length || owner.chat.previewLabwareAdditions?.length ||
    (owner.flow.card && owner.flow.card.phase !== 'applied') || owner.task?.interaction)
}

// The URL can settle before the page publishes its new context. Compare
// only identifiers declared for this destination, never unrelated fields.
function destinationBindings(target: URL, registry: SurfaceSpec[]) {
  const bindings = new Map<string, string>()
  for (const surface of registry) {
    const match = matchPath(surface.chatNavigation?.entryPath ?? surface.path, target.pathname)
    if (!match) continue
    for (const [field, value] of Object.entries(match.params)) {
      if (value && surface.params?.[field]) bindings.set(field, value)
    }
    for (const [field, key] of Object.entries(surface.chatNavigation?.contextQuery ?? {})) {
      const value = target.searchParams.get(key)
      if (value) bindings.set(field, value)
    }
  }
  return bindings
}

type Handoff = {
  registry: SurfaceSpec[]
  path: string
  editor: boolean
  instruction: string
  intendedUse?: string
}

type Snapshot = {
  pathname: string
  search: string
  ready: boolean
  options: UseAiChatOptions
  runtime: { current: SurfaceChat | null }
}

// The provider survives endpoint and scope changes. Never capture a send
// callback from the departing runtime or replay work from browser history.
export function useNavigationContinuation(snapshot: Snapshot, setPrompt: Dispatch<SetStateAction<string>>, destination: MutableRefObject<string | undefined>) {
  const latest = useRef(snapshot)
  useLayoutEffect(() => { latest.current = snapshot })
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useLayoutEffect(() => () => clearTimeout(timer.current), [])

  return useCallback((next?: Handoff | string) => {
    clearTimeout(timer.current)
    destination.current = undefined
    if (!next) return
    // The composer clears at the end of its submit handler. Restore only
    // after that, and preserve any text the user has already started.
    const restore = (text: string) => setPrompt(existing => existing || text)
    if (typeof next === 'string') {
      timer.current = setTimeout(() => restore(next), 0)
      return
    }
    const target = new URL(next.path, 'https://workspace.invalid')
    const bindings = destinationBindings(target, next.registry)
    destination.current = target.pathname
    const deadline = Date.now() + 15000
    const check = () => {
      const { pathname, search, ready, options, runtime } = latest.current
      const owner = runtime.current
      const query = new URLSearchParams(search)
      const matches = pathname === target.pathname &&
        Array.from(target.searchParams).every(([key, value]) => query.get(key) === value)
      if (!matches || Date.now() >= deadline) {
        destination.current = undefined
        return restore(next.instruction)
      }
      const context = options.aiContext.surfaceContext
      const workspace = context.workspace && typeof context.workspace === 'object'
        ? context.workspace as Record<string,unknown> : {}
      const editorReady = !next.editor || (['event-editor','run-workspace'].includes(options.aiContext.surface) &&
        options.onProposalDrafted && options.onPreviewAccept)
      if (!ready || (bindings.size && workspace.state === 'loading') || !editorReady || !owner || owner.task?.loading || owner.chat.isThreadLoading ||
          (options.endpoint && !owner.chat.threadId)) {
        timer.current = setTimeout(check, 40)
        return
      }
      destination.current = undefined
      const conflict = Array.from(bindings).some(([key, expected]) => {
        const ids = [context[key], workspace[key]]
        const protocol = context.attachedProtocol
        if (key === 'protocolId' && protocol && typeof protocol === 'object' && 'recordId' in protocol) {
          ids.push(protocol.recordId)
        }
        return ids.some(id => typeof id === 'string' && id && id !== expected)
      })
      if (conflict || (bindings.size && (workspace.state === 'inaccessible' || workspace.state === 'unknown-relationship')))
        return restore(next.instruction)
      if (reviewPending(owner) || owner.chat.isStreaming || owner.chat.isAccepting)
        return restore(next.instruction)
      owner.chat.sendPrompt(next.instruction, undefined, {
        fromNavigation: true, ...(next.intendedUse ? {intendedUse: next.intendedUse} : {}),
      })
    }
    timer.current = setTimeout(check, 40)
  }, [destination, setPrompt])
}
