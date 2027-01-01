import { eventEditorTarget } from './runReview'
import { ConversationDraftHost } from '../event-editor/projects/DraftLayout'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {parse} from 'yaml'
import hostsYaml from '../../../config/chat/chat-hosts.yaml?raw'
const nativeHosts=(parse(hostsYaml).hosts as Array<{route:string;ghost_mount?:boolean}>).filter(host=>host.ghost_mount).map(host=>host.route.split(/\s+/)[0])
import { registeredEntry, resolveChatRequest, routeNavigationScope } from './chatNavigation'
import { reviewPending, useNavigationContinuation } from './useNavigationContinuation'
import { useSurfaceRegistry } from '../shared/surfaces/registry'
import { requestsProjectEditor } from './projectEditorRequest'
import {matchPath, useLocation, useNavigate } from 'react-router-dom'
import type { UseAiChatOptions } from '../shared/hooks/useAiChat'
import type { ApplianceEndpoint } from '../shared/api/aiThreadClient'
import { setThreadTabId } from '../shared/api/aiThreadClient'
import { materialJourneyCheckpoint } from './materialCreation'
import { useOwnedSurfaceChat, type SurfaceChat } from './useOwnedSurfaceChat'
import { ChatProtocolFocusContext, SurfaceChatSessionContext, type FocusProtocolStep } from './SurfaceChatSessionContext'
import {SessionConversationSync} from './SessionConversationSync'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {AgentTaskProvider,useAgentTask} from './AgentTaskProvider'
import {useSessionReady} from '../shared/session/SessionSyncProvider'
import {AgentTaskBridge} from './AgentTaskBridge'

const callbacks = ['onAcceptEvent', 'onAddLabwareFromRecord', 'onSequenceProposal', 'onProposalDrafted', 'onPreviewDiscarded', 'onPreviewAccept', 'onStagedExtras', 'onDeckLayout', 'onAgentAction', 'onGcReviewProposal', 'onRunExecutionProposal', 'onProtocolMethodProposal', 'onWorkstateProposal', 'onAnalysisProposal', 'onRecordDraftProposal', 'onChainProposal'] as const
const ACTIVE_BINDING_KEY = 'cl.ai-active-conversation'
const endpoints: ApplianceEndpoint[] = ['browser', 'event-editor', 'protocols', 'literature', 'sequences']
function signature(options: UseAiChatOptions): string {
  return JSON.stringify([options.aiContext, options.endpoint, options.scope, options.scopeStatus, options.proposalScopeKey, callbacks.filter(key => options[key])])
}

/** A single runtime above Routes. Losing a surface releases its write callbacks,
 * while retaining the thread binding, transcript and unfinished composer. */
export function SurfaceChatSessionProvider({ children }: { children: ReactNode }) {
  return import.meta.env.VITE_PI_WEB === '1'
    ? <PiSurfaceHost>{children}</PiSurfaceHost>
    : <ClassicSurfaceHost>{children}</ClassicSurfaceHost>
}

// Older editors consume the preview and draft hooks even with Pi. Give them
// one local owner without any thread endpoint, sync, planner or chat bridge.
function PiSurfaceHost({children}:{children:ReactNode}) {
  const [prompt,setPrompt]=useState('')
  const session=useOwnedSurfaceChat({aiContext:{surface:'analysis',summary:'Native review',surfaceContext:{}}})
  const value={session,prompt,setPrompt,hasSurface:false,canApplyPreview:false,
    binding:{},publish:ignoreClassicBinding,release:ignoreClassicBinding}
  return <SurfaceChatSessionContext.Provider value={value}>
    <ConversationDraftHost>{children}</ConversationDraftHost>
  </SurfaceChatSessionContext.Provider>
}
function ignoreClassicBinding(){}

function ClassicSurfaceHost({ children }: { children: ReactNode }) {
  const location = useLocation()
  const task=useAgentTask()
  const taskBinding=task?.view?.state.binding
  const tabs=useOptionalOpenTabs()
  const entry = tabs?.state.tabs.find(item => item.tab.id === tabs.state.activeTabId)
  const workspaceConversation = entry?.conversation
  const initialThread = entry?.initialThreadId
  const workspaceId = entry?.tab.id
  const ready = useSessionReady()
  const routeParams = new URLSearchParams(location.search)
  const requestedOwner = routeParams.get('agentConversation')
  const analysisRoute = matchPath('/runs/:runId/analysis', location.pathname)
  const savedAnalysis = entry?.tab.kind === 'gc-analysis' && entry.tab.runId === analysisRoute?.params.runId ? entry.tab : undefined
  // A historical inspection may have a different owner from the active tab.
  const bookmarked = !!tabs && !!analysisRoute && !!(requestedOwner || savedAnalysis?.conversationId) &&
    (!routeParams.has('agentInspect') || requestedOwner === savedAnalysis?.conversationId)
  const ownerReady = bookmarked && ready && !!requestedOwner && savedAnalysis?.conversationId === requestedOwner &&
    task?.view?.state.conversationId === requestedOwner && !!taskBinding
  const savedChat = ownerReady && workspaceConversation?.endpoint === taskBinding.endpoint && workspaceConversation.scope === taskBinding.scope
    ? workspaceConversation : undefined
  const chatBinding = savedChat ?? taskBinding
  const selectedBinding = chatBinding ?? workspaceConversation
  const registry = useSurfaceRegistry()
  const target = eventEditorTarget(registry ?? [], selectedBinding?.scope, location)
  const editorField = target &&
    (!requestedOwner || requestedOwner === task?.view?.state.conversationId) &&
    !routeParams.has('agentInspect') &&
    Array.from(new URLSearchParams(target.navigation.query)).every(([key, value]) =>
      !routeParams.has(key) || routeParams.get(key) === value) ? target.field : undefined
  const independentChat = savedChat?.threadId !== taskBinding?.threadId ? savedChat : undefined
  const setConversation = tabs?.setConversation
  const tabId = savedAnalysis?.id
  useLayoutEffect(() => {
    if (ownerReady && tabId && !savedChat) setConversation?.(tabId, taskBinding)
  }, [ownerReady, tabId, savedChat, setConversation, taskBinding])
  const destination = useRef<string>()
  const routeRef=useRef(location.pathname)
  routeRef.current=location.pathname
  const runtime = useRef<SurfaceChat | null>(null)
  const fallback = useMemo<UseAiChatOptions['aiContext']>(() => ({
    surface: 'analysis',
    summary: location.pathname === '/ingestion/materials' ? 'Choose a material' : `Workspace · ${location.pathname}`,
    surfaceContext: { ...routeNavigationScope(registry ?? [], location.pathname), route: location.pathname, candidate: new URLSearchParams(location.search).get('prefillName') ?? '' },
  }), [registry, location.pathname, location.search])
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  const active = useRef<{ owner: symbol; options: UseAiChatOptions; route:string; usesFallback: boolean; readOnly?: boolean; focus?: FocusProtocolStep } | null>(null)
  const publishers = useRef(new Map<symbol, { options: UseAiChatOptions; focus?: FocusProtocolStep; priority: number }>())
  const [options, setOptions] = useState<UseAiChatOptions>(() => {
    const checkpoint = materialJourneyCheckpoint(new URLSearchParams(location.search))
    if (checkpoint && endpoints.includes(checkpoint.endpoint as ApplianceEndpoint)) {
      setThreadTabId(checkpoint.scope, checkpoint.threadId)
      return { aiContext: fallback, endpoint: checkpoint.endpoint as ApplianceEndpoint, ...(checkpoint.scope ? { scope: checkpoint.scope } : {}) }
    }
    if(workspaceConversation&&endpoints.includes(workspaceConversation.endpoint)) {
      setThreadTabId(workspaceConversation.scope,workspaceConversation.threadId)
      return {aiContext:fallback,endpoint:workspaceConversation.endpoint,...(workspaceConversation.scope!==undefined?{scope:workspaceConversation.scope}:{})}
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem(ACTIVE_BINDING_KEY) ?? 'null')
      if (saved && endpoints.includes(saved.endpoint) && (saved.scope === undefined || typeof saved.scope === 'string'))
        return { aiContext: fallback, endpoint: saved.endpoint, ...(saved.scope !== undefined ? { scope: saved.scope } : {}) }
    } catch { /* A fresh tab starts a workspace conversation. */ }
    return { aiContext: fallback, endpoint: 'browser' }
  })
  const optionsRef = useRef(options)
  const composerThread = workspaceConversation?.threadId ?? chatBinding?.threadId
  const lastComposer = useRef(composerThread)
  const drafts = useRef(new Map<string, string>())
  const [prompt, setPrompt] = useState(() => {
    try { return sessionStorage.getItem('cl.ai-composer-draft') ?? '' } catch { return '' }
  })
  useLayoutEffect(() => {
    const previous = lastComposer.current
    if (previous !== composerThread) {
      lastComposer.current = composerThread
      if (previous && composerThread) {
        if (prompt) drafts.current.set(previous, prompt)
        else drafts.current.delete(previous)
        setPrompt(drafts.current.get(composerThread) ?? '')
        return
      }
    }
    try { sessionStorage.setItem('cl.ai-composer-draft', prompt) } catch { /* Storage may be unavailable. */ }
  }, [prompt, composerThread])
  const updateOptions = useCallback((next: UseAiChatOptions) => { optionsRef.current = next; setOptions(next) }, [])
  useLayoutEffect(()=>{
    if(!chatBinding)return
    setThreadTabId(chatBinding.scope,chatBinding.threadId)
    const previous=optionsRef.current
    if(previous.endpoint!==chatBinding.endpoint||previous.scope!==chatBinding.scope)updateOptions({aiContext:fallbackRef.current,endpoint:chatBinding.endpoint,...(chatBinding.scope!==undefined?{scope:chatBinding.scope}:{})})
  },[chatBinding?.endpoint,chatBinding?.scope,chatBinding?.threadId,updateOptions])
  useLayoutEffect(()=>{
    if(taskBinding||active.current||!workspaceConversation||!endpoints.includes(workspaceConversation.endpoint))return
    const previous=optionsRef.current
    if(previous.endpoint===workspaceConversation.endpoint&&previous.scope===workspaceConversation.scope)return
    setThreadTabId(workspaceConversation.scope,workspaceConversation.threadId)
    updateOptions({aiContext:fallbackRef.current,endpoint:workspaceConversation.endpoint,...(workspaceConversation.scope!==undefined?{scope:workspaceConversation.scope}:{})})
  },[workspaceConversation,updateOptions,taskBinding])
  const boundFocus = useRef(false)
  const boundOwner = useRef<symbol | null>(null)
  const publish = useCallback((owner: symbol, next: UseAiChatOptions, focus?: FocusProtocolStep, priority = 1) => {
    if (editorField && selectedBinding?.endpoint === 'browser' && next.scopeStatus !== 'provisional' &&
        next.scope === selectedBinding.scope && next.aiContext.surfaceContext[editorField] === selectedBinding.scope &&
        next.onPreviewAccept && next.onProposalDrafted) {
      next = { ...next, endpoint: selectedBinding.endpoint }
    }
    publishers.current.set(owner, { options: next, priority, ...(focus ? { focus } : {}) })
    const incumbent = active.current && publishers.current.get(active.current.owner)
    if (active.current?.owner !== owner && incumbent && incumbent.priority >= priority) return
    const routeChanged=active.current?.route!==routeRef.current
    const previous = optionsRef.current
    // A publisher can seed an unbound tab. Once selected, the conversation
    // belongs to the tab. A foreign editor cannot replace it or receive writes.
    // New tabs start on the launcher before an editor can supply its scope.
    // Carry the reserved ID into that editor only while the thread is unused.
    const chat = runtime.current?.chat
    const seed = initialThread && workspaceId && !chatBinding && workspaceConversation?.threadId === initialThread &&
      !workspaceConversation.scope && workspaceConversation.endpoint === 'browser' &&
      next.endpoint && next.scopeStatus !== 'provisional' && (next.scope || next.endpoint !== 'browser') &&
      (chat?.threadId !== initialThread || (!chat.isStreaming && !chat.messages.length))
      ? { tabId: workspaceId, binding: { endpoint: next.endpoint, scope: next.scope, threadId: initialThread } }
      : undefined
    if (seed) {
      setConversation?.(seed.tabId, seed.binding)
      setThreadTabId(seed.binding.scope, seed.binding.threadId)
    }
    const selected = seed?.binding ?? chatBinding ?? workspaceConversation ??
      (next.scopeStatus === 'provisional' || (!next.scope && previous.scope && destination.current !== routeRef.current) ? previous : undefined)
    const foreign = !!selected && (selected.endpoint !== next.endpoint || selected.scope !== next.scope)
    // Some create forms replace the active tab's content without owning a
    // thread. Read their context on the selected endpoint, never their handlers.
    const readOnly = foreign && !chatBinding && !next.scope && selected.endpoint === next.endpoint &&
      (destination.current === routeRef.current || (!routeChanged && active.current?.owner === owner &&
        active.current.readOnly === true && previous.scope === selected.scope))
    active.current = { owner, options: next, route:routeRef.current, usesFallback: foreign && !readOnly, readOnly, ...(focus ? { focus } : {}) }
    const resolved = foreign ? {
      aiContext: readOnly ? next.aiContext : fallbackRef.current, endpoint: selected.endpoint, scope: selected.scope,
      ...(next.scopeStatus === 'provisional' ? {scopeStatus: next.scopeStatus} : {}),
    } : next
    if (!routeChanged && boundOwner.current === owner && boundFocus.current === Boolean(focus) && signature(previous) === signature(resolved)) return
    boundFocus.current = Boolean(focus)
    boundOwner.current = owner
    if (foreign) {
      updateOptions({aiContext: resolved.aiContext, ...(resolved.endpoint ? {endpoint: resolved.endpoint} : {}),
        ...(resolved.scope ? {scope:resolved.scope} : {}), ...(resolved.scopeStatus ? {scopeStatus:resolved.scopeStatus} : {})})
      return
    }
    const { aiContext, endpoint, scope, scopeStatus, proposalScopeKey } = next
    const callbackBinding = JSON.stringify([next.endpoint, next.scope, next.proposalScopeKey])
    updateOptions({ aiContext, ...(endpoint ? { endpoint } : {}), ...(scope !== undefined ? { scope } : {}),
      ...(scopeStatus ? { scopeStatus } : {}), ...(proposalScopeKey ? { proposalScopeKey } : {}),
      ...Object.fromEntries(callbacks.filter(key => next[key]).map(key => [key, (...args: unknown[]) => {
        if (active.current?.owner !== owner || JSON.stringify([active.current.options.endpoint, active.current.options.scope, active.current.options.proposalScopeKey]) !== callbackBinding) return
        const handler = active.current.options[key] as ((...args: unknown[]) => unknown) | undefined
        return handler?.(...args)
      }])) })
  }, [updateOptions,editorField,selectedBinding,chatBinding,workspaceConversation,initialThread,workspaceId,setConversation])
  const release = useCallback((owner: symbol) => {
    publishers.current.delete(owner)
    if (active.current?.owner !== owner) return
    active.current = null
    const next = [...publishers.current].sort((a, b) => b[1].priority - a[1].priority)[0]
    if (next) { publish(next[0], next[1].options, next[1].focus, next[1].priority); return }
    const previous = optionsRef.current
    updateOptions({ aiContext: fallbackRef.current, ...(previous.endpoint ? { endpoint: previous.endpoint } : {}), ...(previous.scope !== undefined ? { scope: previous.scope } : {}) })
  }, [publish, updateOptions])
  useLayoutEffect(() => {
    // The registry may finish loading after a foreign editor has mounted.
    if ((!active.current || active.current.usesFallback) && optionsRef.current.aiContext !== fallback) {
      updateOptions({ ...optionsRef.current, aiContext: fallback })
    }
  }, [fallback, updateOptions])
  useLayoutEffect(() => {
    if (options.scopeStatus === 'provisional') return
    try { sessionStorage.setItem(ACTIVE_BINDING_KEY, JSON.stringify({ endpoint: options.endpoint, scope: options.scope })) } catch { /* Storage may be unavailable. */ }
  }, [options.endpoint, options.scope, options.scopeStatus])
  const focus = useCallback<FocusProtocolStep>(step => active.current?.focus?.(step), [])
  const hasSurface = Boolean(active.current)
  const canApplyPreview = Boolean(active.current && (options.onPreviewAccept || options.onAcceptEvent || options.onAddLabwareFromRecord))
  const binding = useMemo(() => ({ ...(options.endpoint ? { endpoint: options.endpoint } : {}), ...(options.scope !== undefined ? { scope: options.scope } : {}), ...(options.scopeStatus ? { scopeStatus: options.scopeStatus } : {}) }), [options.endpoint, options.scope, options.scopeStatus])
  const saveThreadSelection = useCallback((threadId: string) => {
    if (!ownerReady || !tabId) return
    setConversation?.(tabId, {...taskBinding, threadId})
    setPrompt('')
  }, [ownerReady, tabId, setConversation, taskBinding])
  const selectWorkspaceThread = ownerReady ? saveThreadSelection : undefined
  const workspaceThreadPending = bookmarked && !ownerReady && !task?.error &&
    (!ready || !requestedOwner || requestedOwner !== task?.view?.state.conversationId || !savedAnalysis)
  const value = useMemo(() => ({
    get session(): SurfaceChat {
      if (!runtime.current) throw new Error('The conversation runtime must mount before its surfaces.')
      return runtime.current
    },
    publish, release, prompt, setPrompt, canApplyPreview, hasSurface, binding, selectWorkspaceThread, workspaceThreadPending,
  }), [publish, release, prompt, canApplyPreview, hasSurface, binding, selectWorkspaceThread, workspaceThreadPending])
  const awaitingPublisher=nativeHosts.some(path=>matchPath(path,location.pathname))&&(!active.current||active.current.route!==location.pathname)
  const runtimeOptions:UseAiChatOptions=(awaitingPublisher || workspaceThreadPending)?{...options,scopeStatus:'provisional'}:options
  // A newly opened tab must not inherit the departing fallback conversation
  // while its own publisher is still binding to the destination endpoint.
  const published = active.current?.route === location.pathname && options.aiContext !== fallback &&
    active.current.options.endpoint === options.endpoint && (active.current.options.scope === options.scope ||
      active.current.readOnly === true)
  const continueNavigation = useNavigationContinuation({
    pathname: location.pathname, search: location.search, options: runtimeOptions, runtime,
    ready: !bookmarked && published && runtimeOptions.scopeStatus !== 'provisional',
  }, setPrompt, destination)
  const runtimeNode=<SessionRuntime continueNavigation={continueNavigation} key={`${options.endpoint ?? ''}:${options.scope ?? ''}`} options={runtimeOptions} runtime={runtime}
    synchronize={published} retained={!hasSurface} bookmarked={bookmarked}
    expectedThread={bookmarked ? chatBinding?.threadId : undefined} />
  return <ChatProtocolFocusContext.Provider value={active.current?.focus ? focus : undefined}>
    <SurfaceChatSessionContext.Provider value={value}>
      {independentChat ? <AgentTaskProvider key={independentChat.threadId} chatBinding={independentChat}>{runtimeNode}</AgentTaskProvider> : runtimeNode}
      <ConversationDraftHost>{children}</ConversationDraftHost>
    </SurfaceChatSessionContext.Provider>
  </ChatProtocolFocusContext.Provider>
}

/** Only the runtime changes when a different scoped conversation is selected.
 * The routed page stays mounted. A journey detour retains the same binding. */
function SessionRuntime({ continueNavigation, options, runtime, synchronize, retained, bookmarked, expectedThread }: { continueNavigation: ReturnType<typeof useNavigationContinuation>; options: UseAiChatOptions; runtime: React.MutableRefObject<SurfaceChat | null>; synchronize:boolean;retained:boolean;bookmarked:boolean;expectedThread:string|undefined }) {
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const registry = useSurfaceRegistry()
  const current = useRef(options)
  current.current = options
  const prepareProjectEditor = useCallback((prompt: string, signal: AbortSignal) => {
    const { endpoint, scope } = current.current
    if (bookmarked || endpoint !== 'browser' || !scope || !/^STU-[A-Za-z0-9_-]+$/.test(scope) ||
        !requestsProjectEditor(prompt)) return
    const target = '/project/' + scope
    if (pathname !== target && !pathname.startsWith(target + '/')) navigate(target)
    // The project route and its workspace are lazy. A paint can happen before
    // the deck publishes either its context or its review callbacks.
    return (async () => {
      const deadline = Date.now() + 15000
      while (Date.now() < deadline) {
        signal.throwIfAborted()
        const editor = current.current
        if (editor.scope === scope && editor.endpoint === endpoint && editor.scopeStatus !== 'provisional' &&
            editor.aiContext.surface === 'event-editor' && editor.onProposalDrafted && editor.onPreviewAccept) return
        await new Promise(resolve => setTimeout(resolve, 40))
      }
      throw new Error('The project editor did not finish opening. No draft was requested.')
    })()
  }, [bookmarked, navigate, pathname])
  const routeChatCommand = useCallback((prompt: string, intendedUse?: string, expectedId?: string, surfaceId?: string, view?: string) => {
    continueNavigation()
    if (bookmarked || !registry?.length) return
    const { aiContext, scope } = current.current
    const request = surfaceId
      ? { decision: registeredEntry(surfaceId, registry, pathname, aiContext.surfaceContext ?? {}, view), instruction: '' }
      : resolveChatRequest(prompt, registry, pathname, aiContext.surfaceContext, scope)
    if (!request?.decision) return
    const { decision, instruction } = request
    if (decision.kind === 'question') {
      if (instruction) continueNavigation(prompt)
      return decision.message
    }
    const owner = runtime.current
    if (!owner) return
    const target = new URL(decision.path, window.location.origin)
    const run = registry.find(s => s.chatNavigation?.viewParam && s.chatNavigation.scopeField && matchPath(s.path,target.pathname))
    const runField = run?.chatNavigation?.scopeField
    const id = run && runField ? matchPath(run.path,target.pathname)?.params[runField] : undefined
    if (expectedId && id !== expectedId) return 'The active run changed. Please choose the destination again.'
    // A view-only command may leave a review parked in its owning run.
    // Never dispatch more work over that review or transfer it to another run.
    const sameRun = id && run && runField && matchPath({path:run.path,end:false},pathname)?.params[runField] === id
    const viewOnly = sameRun && !instruction && decision.kind === 'editor' &&
      target.searchParams.has(run?.chatNavigation?.viewParam ?? '')
    if (reviewPending(owner) && !viewOnly) {
      if (instruction) continueNavigation(prompt)
      return 'Finish or discard the pending review before switching workspaces.'
    }
    const query = new URLSearchParams(search)
    const alreadyOpen = pathname === target.pathname &&
      Array.from(target.searchParams).every(([key, value]) => query.get(key) === value) &&
      (decision.kind !== 'editor' || aiContext.surface === 'event-editor' || aiContext.surface === 'run-workspace')
    if ('implicit' in request && request.implicit && alreadyOpen && synchronize) return
    if (decision.kind === 'review') {
      const resume = (route: string) => {
        if (route.split('?')[0] !== target.pathname) return
        continueNavigation({registry, path:decision.path, editor:false, instruction,
          ...(intendedUse ? {intendedUse} : {})})
      }
      return owner.flow.handleAgentAction({action:'open-surface',surface:decision.surface,
        target:{kind:'record', id:decision.id}}, instruction ? resume : undefined) ?? null
    }
    if (instruction) continueNavigation({
      registry, path: decision.path, editor: decision.kind === 'editor', instruction,
      ...(intendedUse ? {intendedUse} : {}),
    })
    if (decision.kind === 'editor' || (sameRun && target.pathname === pathname && target.searchParams.has('mode'))) {
      if (target.pathname === pathname && target.search) {
        // Switching editor mode on this tab preserves the conversation, the
        // selected protocol revision and the other open workspace tabs.
        query.delete('section')
        if (run?.chatNavigation?.viewParam) query.delete(run.chatNavigation.viewParam)
        target.searchParams.forEach((value, key) => query.set(key, value))
        navigate({ pathname, search: query.toString() }, {state:{viewRequest:Date.now()}})
      } else {
        // Carry only the conversation owned by this run. The task stays on
        // its original surface and retains its outstanding review.
        const controller = owner.task?.view?.state
        if (viewOnly && controller && controller.binding.scope === id &&
            controller.conversationId === query.get('agentConversation')) {
          target.searchParams.set('agentConversation', controller.conversationId)
          if (controller.activeTaskId) target.searchParams.set('agentTask', controller.activeTaskId)
        }
        navigate(target.pathname + target.search, { state: { openChatDeck: Date.now().toString(36) } })
      }
    } else {
      navigate(decision.path)
    }
    return null
  }, [bookmarked, continueNavigation, navigate, pathname, registry, runtime, search, synchronize])
  const onAgentAction: NonNullable<UseAiChatOptions['onAgentAction']> = action => {
    const surface = action.action === 'open-surface' && registry?.find(s => s.id === action.surface)
    if (surface && surface.chatNavigation && !surface.navigationReview && !action.target && !action.view) {
      const result = routeChatCommand('', undefined, undefined, surface.id)
      return result === undefined ? 'The requested destination is unavailable.' : result ?? undefined
    }
    if (surface && !surface.navigationReview && surface.params?.runId === 'run' &&
        surface.chatNavigation?.query) {
      const id = action.target && 'id' in action.target ? action.target.id : undefined
      if (!id || (action.view && !Object.hasOwn(surface.chatNavigation.views ?? {}, action.view)))
        return 'The requested view has no verified destination.'
      const result = routeChatCommand('', undefined, id, surface.id, action.view)
      return result === undefined ? 'The requested view is unavailable.' : result ?? undefined
    }
    if (options.onAgentAction) return options.onAgentAction(action)
    return runtime.current?.flow.handleAgentAction(action)
  }
  const session = useOwnedSurfaceChat({ ...options, onAgentAction, prepareProjectEditor, routeChatCommand })
  runtime.current = session
  const latest = useRef(session)
  latest.current = session
  useLayoutEffect(() => () => latest.current.chat.cancelStream(), [])
  return <>{!bookmarked && <SessionConversationSync chat={session.chat} options={options} enabled={synchronize} retained={retained}/>}<AgentTaskBridge session={session} options={options} retained={retained && !bookmarked} ready={synchronize && (!bookmarked || session.chat.threadId===expectedThread)}/></>
}
