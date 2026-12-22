import { useCallback, useLayoutEffect, useRef, type MutableRefObject, type Dispatch, type SetStateAction } from 'react'
import type { SurfaceChat } from './useOwnedSurfaceChat'
import type { UseAiChatOptions } from '../shared/hooks/useAiChat'

export function reviewPending(owner: SurfaceChat) {
  return !!(owner.chat.previewEvents?.length || owner.chat.previewLabwareAdditions?.length ||
    (owner.flow.card && owner.flow.card.phase !== 'applied') || owner.task?.interaction)
}

type Handoff = {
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
      const editorReady = !next.editor || (options.aiContext.surface === 'event-editor' &&
        options.onProposalDrafted && options.onPreviewAccept)
      if (!ready || !editorReady || !owner || owner.task?.loading || owner.chat.isThreadLoading ||
          (options.endpoint && !owner.chat.threadId)) {
        timer.current = setTimeout(check, 40)
        return
      }
      destination.current = undefined
      if (reviewPending(owner) || owner.chat.isStreaming || owner.chat.isAccepting)
        return restore(next.instruction)
      owner.chat.sendPrompt(next.instruction, undefined, {
        fromNavigation: true, ...(next.intendedUse ? {intendedUse: next.intendedUse} : {}),
      })
    }
    timer.current = setTimeout(check, 40)
  }, [destination, setPrompt])
}
