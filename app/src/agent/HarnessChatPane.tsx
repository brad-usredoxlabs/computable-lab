import {SavedEventReview} from './SavedEventReview'
import { savedAnswerQuestions } from '../../../server/src/ai/closingQuestions'
import {ChatCorpus} from './ChatCorpus'
import { savedSourceMap } from '../event-editor/projects/DraftMixture'
import { DraftLayout, useConversationDeck } from '../event-editor/projects/DraftLayout'
import { useNextChatWarm } from './useNextChatWarm'
import {AgentPlanCard} from './AgentPlanCard'
import {CompositionCard} from './CompositionCard'
import {compositionMessages} from './compositionMessages'
import {ContextualGraphQuery} from '../graph-search/ContextualGraphQuery'
/**
 * HarnessChatPane — the shared right-pane chat for harness surfaces
 * (HARNESS-SEQ-1).
 *
 * It CONSUMES the chat registered through the seam (useAiPanel().chat from
 * AiPanelContext) — it never registers a chat itself and never wraps its
 * subtree in another AiPanelProvider (nested providers would shadow
 * registrations). `chat === null` is a first-class state: an honest empty
 * state, no placeholder messages, disabled composer.
 *
 * The composer state is LOCAL to the pane; Send goes through the registered
 * chat's sendPrompt. A clarification turn answers through the same chat
 * (the next turn), never a blocking card.
 *
 * L2-THREAD-SCOPED-1: the pane hosts the THREAD PICKER — a thread-list
 * control (fed by the registered chat's listThreads, which rides the chat's
 * OWN (endpoint, scope) — the pane stays a pure consumer) plus a "New
 * thread" button. Switching = the chat's switchThread (the hook re-keys and
 * rehydrates). DEAD-CHROME RULE: the picker renders ONLY when the
 * registered chat is thread-scoped (exposes listThreads/switchThread/
 * newThread — i.e. an endpoint was set); a chat without one renders NO
 * picker. No rename affordance.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QualityFocus } from './QualityFocus'
import scientificUses from '../../../server/src/agent-runtime/scientificUses.json'
import { useOptionalAiPanel } from '../shared/context/AiPanelContext'
import { getThreadTabId } from '../shared/api/threadTabIds'
import { ReasoningCard } from '../knowledge/inquiry/ReasoningCard'
import { InquiryConversation } from '../knowledge/inquiry/InquiryConversation'
import { useInquiryConversation } from '../knowledge/inquiry/InquiryConversationContext'
import { Link } from 'react-router-dom'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { ChatLog } from './ChatLog'
import { ChatSessionExport } from './ChatSessionExport'
import { ChatNotice } from './ChatNotice'
import { WorkstateProposalCard } from '../event-editor/right-pane/ai/WorkstateProposalCard'
import { ChainProposalCard } from '../event-editor/right-pane/ai/ChainProposalCard'
import { ChatPreviewCard } from './ChatPreviewCard'
import { SurfaceFocusHeader } from './SurfaceFocusHeader'
import { useOptionalEventEditor } from '../event-editor/EventEditorContext'
import type { UseAiChatReturn } from '../shared/hooks/useAiChat'
import type { ThreadSummary } from '../shared/api/aiThreadClient'
import './HarnessChatPane.css'
import { useSurfaceChatSession } from './SurfaceChatSessionContext'
import { useAgentTask } from './AgentTaskProvider'
// Shared clarification controls still use the AI panel styles.
import '../event-editor/right-pane/ai/ai.css'

export interface HarnessChatPaneProps {
  /** Host review handler threaded into ChatLog's Review-action button. */
  onReviewProposal?: (proposal: Record<string, unknown>, userRequest?: string) => void
}

/**
 * The thread picker (L2-THREAD-SCOPED-1): a <select> of the user's threads
 * for the registered chat's (endpoint, scope) + a "New thread" button.
 * Returns null (NO chrome) when the chat is not thread-scoped — dead chrome
 * is a defect.
 */
function ThreadPicker({ chat }: { chat: UseAiChatReturn }) {
  const task = useAgentTask()
  const session = useSurfaceChatSession()
  const selectWorkspaceThread = session?.selectWorkspaceThread
  const listThreads = chat.listThreads
  const switchThread = chat.switchThread
  const newThread = chat.newThread
  // L2-P1-THREAD-RESTORE-1 u4scope: the hook's resolved (tab, scope) tab id.
  // The hook knows its own scope — the bare getThreadTabId() below (kept for
  // non-thread-scoped stubs) hits the no-scope bucket and never matches a
  // scoped host's persisted row (r12 legB: run-door reload never resumes).
  const tabThreadId = chat.tabThreadId
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // u3reloadresume (r11 gate defect 2): while `threads` is null the list is
  // LOADING — the picker must say so, never claim an empty account.
  const loading = threads === null
  // Active id at LOAD-RESOLVE time: the hook's lazy mint resolves the tab id
  // one render AFTER the load closure is created, so capturing `chat.threadId`
  // into the closure would be stale (absent) when the list lands.
  const activeIdRef = useRef<string | null>(null)
  activeIdRef.current = chat.threadId ?? null
  const resumedRef = useRef(false) // one-shot per mount (post-switch re-fetch must not re-fire)

  const load = useCallback(() => {
    if (!listThreads) return
    let cancelled = false
    listThreads()
      .then((list) => {
        if (cancelled) return
        setThreads(list)
        setError(null)
        // u3reloadresume / u4scope: if the tab's persisted id — read THROUGH
        // the hook's tabThreadId accessor (the hook knows its own (tab, scope)
        // bucket, same single mint it and the wire header use; the bare
        // getThreadTabId() below is the non-thread-scoped-stub fallback only)
        // names a fetched row WITH messages and we are not already on it,
        // activate it via the registered switchThread (hook re-keys/rehydrates).
        // A messageless row is never auto-selected (honest blank).
        const persisted = (tabThreadId ? tabThreadId() : undefined) ?? getThreadTabId()
        const row = list.find((t) => t.threadId === persisted)
        // switchThread is null-checked in the render body; TS does not narrow a
        // captured const here, so re-check.
        if (row && row.messageCount > 0 && switchThread && !resumedRef.current && activeIdRef.current !== persisted) {
          resumedRef.current = true
          switchThread(row.threadId)
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        console.warn('Failed to load thread list', err)
        setError('Could not load the thread list.')
      })
    return () => {
      cancelled = true
    }
  }, [listThreads, switchThread, tabThreadId])

  useEffect(() => load(), [load])

  if (!listThreads || !switchThread || !newThread) return null
  const activeId = chat.threadId ?? null
  // The active thread may not be in the (pre-switch) list yet — keep the
  // select value resolvable (a controlled select with no matching option
  // would drop to the first row).
  const rows = threads ?? []
  const options: Array<{ threadId: string; title: string; updatedAt: string; messageCount: number }> =
    activeId && !rows.some((t) => t.threadId === activeId)
      ? [...rows, { threadId: activeId, title: 'New thread (this tab)', updatedAt: '', messageCount: 0 }]
      : rows

  return (
    <div className="harness-chat-pane__threads" data-testid="thread-picker">
      <details className="harness-chat-pane__history">
        <summary aria-label="Conversation history" title="Conversation history">History</summary>
        <div className="harness-chat-pane__history-popup">
          <select
            className="harness-chat-pane__threads-select"
            aria-label="Threads"
            data-testid="thread-picker-select"
            value={activeId ?? ''}
            onChange={(event) => {
              const value = event.target.value
              if (!value) return
              resumedRef.current = true
              if (!selectWorkspaceThread) task?.detach()
              switchThread(value)
              selectWorkspaceThread?.(value)
              void load()
            }}
            disabled={!activeId || session?.workspaceThreadPending || chat.isStreaming || chat.isAccepting}
          >
            <option value="" disabled>
              {loading ? 'Loading threads…' : rows.length === 0 ? 'No threads yet' : 'Threads…'}
            </option>
            {options.map((t) => (
              <option key={t.threadId} value={t.threadId}>
                {`${t.title || '(empty)'}${t.updatedAt ? ` — ${t.updatedAt.slice(0, 16).replace('T', ' ')}` : ''}`}
              </option>
            ))}
          </select>
          {error ? (
            <span className="harness-chat-pane__threads-error" role="status">
              {error}
            </span>
          ) : null}
        </div>
      </details>
      <button
        type="button"
        className="harness-chat-pane__threads-new"
        data-testid="thread-picker-new"
        aria-label="New thread"
        title="New thread"
        disabled={!activeId || session?.workspaceThreadPending || chat.isStreaming || chat.isAccepting}
        onClick={() => {
          resumedRef.current = true
          if (!selectWorkspaceThread) task?.detach()
          newThread()
          const id = tabThreadId?.()
          if (id) selectWorkspaceThread?.(id)
          void load()
        }}
      >
        +
      </button>

    </div>
  )
}

export function HarnessChatPane({ onReviewProposal }: HarnessChatPaneProps) {
  // `proposalFlow` is registered by the SAME surface that owns the chat: the
  // pane renders the one pending compile card and drives accept/reject through
  // it. Absent flow (a surface that only chats) = no card, no dead controls.
  // LEG D: consume the OPTIONAL seam — RightPane's AI arm is now ALWAYS this
  // pane (the legacy AiTabPanel fallback died), so the pane can render
  // provider-free in tests (host-page suites render the real RightPane without
  // an AiPanelProvider). The routed app always has one (main.tsx wraps it), so
  // with a provider this is byte-for-byte the same value; without one the
  // pane treats it as no-registered-chat → the honest empty state, NEVER a
  // crash (browser-gate criterion, spec §8). useOptionalAiPanel subscribes to
  // the same registration store (no-op without a provider), so the D3 direct
  // subscription is preserved.
  const history = useInquiryConversation()
  const panel = useOptionalAiPanel()
  const chat = panel?.chat ?? null
  const proposalFlow = panel?.proposalFlow ?? null
  const session = useSurfaceChatSession()
  const nativeTask = useAgentTask()
  const task = chat && session ? session.session.task ?? nativeTask : nativeTask
  const activeTask = task?.view?.state.tasks.find(item => item.taskId === task.view?.state.activeTaskId)
  const pendingTurn = activeTask?.chatTurn
  const plan=task?.view?.state.binding.threadId===chat?.threadId ? activeTask?.agentPlan : undefined
  const runPhase=(index:number)=>{
    if(!chat || !plan || !activeTask || plan.status!=='active' || activeTask.currentActionId || chat.isStreaming || chat.isAccepting || chat.isThreadLoading || task?.loading || session?.workspaceThreadPending) return
    warm.cancel()
    void chat.sendPrompt(['Run phase '+(index+1)+' of my plan.',
      'Work only on this objective. Check current state and earlier decisions. Report any blocker. Leave changes for review.',
      'Original goal: '+(activeTask.prompt??'').replace(/^\/plan\s+/, ''),
      ...plan.steps.slice(0,index).map(s=>'Reviewed objective: '+s.title),
      'Current objective:',plan.steps[index]!.title].join('\n'),undefined,{taskPurpose:'revise',...(selectedUse?{intendedUse:selectedUse}:{})})
  }
  const composition=activeTask?.composition
  const displayedTask=activeTask??task?.view?.state.tasks.at(-1)
  const settledTurn=displayedTask?.turns?.at(-1)??displayedTask?.chatTurn
  const [choice,setChoice]=useState<{scope:string;use:string}>()
  const choiceScope=JSON.stringify([chat?.threadId,settledTurn?.messageId])
  const selectedUse=chat?.projectConversation && choice?.scope===choiceScope ? choice.use : ''
  const goal=task?.view?.state.binding.threadId===chat?.threadId ? settledTurn?.scientificIntent : undefined
  const warm=useNextChatWarm(task?.view?.state, chat?.threadId, !!chat?.thinkingMode,
    !!chat && !chat.isStreaming && !chat.isThreadLoading && !chat.isAccepting && settledTurn?.phase==='responded')
  const requirements=goal && !history?.selection?.through ? settledTurn?.delivery?.result.requirementsReview : undefined
  // Keep the last reviewed layout visible while a revision is compiling.
  const layoutTurn = activeTask && task?.view?.state.binding.threadId === chat?.threadId && !history?.selection?.through
    ? [activeTask.chatTurn, ...(activeTask.turns ?? [])].reverse().find(turn => turn?.phase === 'responded' && turn.mode !== 'dialogue'
      && !turn.delivery?.result.clarificationRequests?.some(q => q.inspectionChoice))
    : undefined
  const openTab = useOptionalOpenTabs()?.openTab
  const procedure = layoutTurn && layoutTurn === settledTurn ? layoutTurn.delivery?.result.workingLink ?? layoutTurn.delivery?.result.procedureDraft : undefined
  const deck = useConversationDeck(task?.view?.state.binding.scope)
  const mixture = layoutTurn && deck?.review.messageId === layoutTurn.messageId ? deck?.mixture : undefined
  const design = layoutTurn?.delivery?.result.cllDesign
  const graphDraft=requirements?.graphDraft
  const projection = task?.view?.projection
  const savedReview = activeTask && !activeTask.currentActionId && activeTask.taskId === projection?.taskId &&
    task?.view?.state.binding.threadId === chat?.threadId && activeTask.actions?.length
    ? projection.proposal ?? (projection.delivery?.mode === 'preview' ? projection.delivery.payload : undefined)
    : undefined
  const waitingForEditor = savedReview && !task?.loading && !task?.error && !chat?.isStreaming &&
    !chat?.previewEvents?.length && !chat?.previewLabwareAdditions?.length &&
    savedReview.result.assurance?.decision !== 'CONFIRM' &&
    Boolean(savedReview.result.events?.length || savedReview.result.labwareAdditions?.length)
  const reasoning = settledTurn?.delivery?.result.inquiryProposal
  const ownsCreation=Array.isArray(displayedTask?.context.nativeCreationRequests)&&displayedTask.context.nativeCreationRequests.length>0
  const more=useRef<HTMLDetailsElement>(null)
  useEffect(()=>{
    function dismiss(e:Event){
      if(!(e.target instanceof Element)||e.target.closest('dialog'))return
      const actions=more.current?.closest('.sequence-chat-composer__actions')
      actions?.querySelectorAll<HTMLDetailsElement>('details[open]').forEach(panel=>{
        if(!panel.contains(e.target as Node))panel.open=false
      })
    }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('focusin',dismiss)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss)
      document.removeEventListener('focusin',dismiss)
    }
  },[])
  const [localPrompt, setLocalPrompt] = useState('')
  const prompt = session?.prompt ?? localPrompt
  const setPrompt = session?.setPrompt ?? setLocalPrompt
  // L2-CLARIFY-TARGET-1 UI-gate fix 1 / D2 (ruling Q2): the host SUPPLIES the
  // slot's selection as DATA. The deck's real selection lives in
  // EventEditorContext.state.selection (the only product WellSelectionProvider
  // is mounted around PlateCanvas — the slot's context fallback is never
  // visible on the live deck). Read the OPTIONAL editor seam (null-safe on a
  // non-deck host — the run workspace has no EventEditorProvider), and map it
  // at THIS seam to a PLAIN sorted readonly string[] of well addresses. The
  // prop type is the plain array (never WellSelection / the context value), so
  // the universal pane's public API acquires no event-editor type. No
  // second selection state, no second expander: this is the deck's own
  // published selection, not a re-derivation of the expansion.
  const editor = useOptionalEventEditor()
  const selectedWells: readonly string[] = useMemo(() => {
    const wells = editor?.state.selection?.wells
    return wells && wells.length > 0 ? [...wells].sort() : []
  }, [editor?.state.selection?.wells])

  // L2-P1-RETURN-LEG-1 u4 (LEG C): the cold-reload resume affordance. After a
  // cold reload (F5) that rehydrated a settled deck-adopt transcript, ONE
  // click puts the person's original sentence back into the composer —
  // nothing re-applied, deck unchanged. The affordance is DERIVED from the
  // rehydrated transcript (`chat.messages` — the hook's single source; no new
  // store): it appears in the SETTLED state (the rehydrated thread is not
  // streaming AND a completed deck-adopt sits in the transcript — a system
  // note that names what was Accepted), and clicking it stages the LAST user
  // message VERBATIM into the composer. NOTHING auto-sends: the click only
  // fills the composer (setPrompt); the person reviews and presses Send.
  const lastUserMessage = useMemo(() => {
    if (!chat) return null
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const message = chat.messages[i]
      if (message.role === 'user' && message.content.trim().length > 0) return message.content
    }
    return null
  }, [chat])
  const hasCompletedAdopt = useMemo(
    () => chat !== null && chat.messages.some((m) => m.role === 'system' && m.content.startsWith('Accepted ')),
    [chat],
  )
  const showResume = chat !== null && !chat.isStreaming && hasCompletedAdopt && lastUserMessage !== null

  if (!chat) {
    return (
      <aside className="harness-chat-pane" data-testid="harness-chat-pane">
        <SurfaceFocusHeader />
        <div className="harness-chat-pane__task-notices" ref={task?.setNoticeContainer} />
        <div className="harness-chat-pane__empty" role="status">
          No surface has registered a chat with this panel.
        </div>
        <label>Message<textarea rows={2} value={prompt} disabled onChange={event => setPrompt(event.target.value)}/></label>
        <button disabled>Send</button>
      </aside>
    )
  }

  const selection = history?.selection
  if (selection && history.attached) {
    return <div className="harness-chat-pane" data-testid="harness-chat-pane" onKeyDown={event=>{
      if(event.key!=='Escape'||!(event.target instanceof Element)||event.target.closest('dialog'))return
      const panel=event.target.closest<HTMLDetailsElement>('.harness-chat-pane__history[open]')
      if(panel){event.stopPropagation();panel.open=false;panel.querySelector('summary')?.focus()}
    }}>
      <SurfaceFocusHeader />
      <InquiryConversation
        key={JSON.stringify([selection.studyId, selection.sha, selection.view.question?.id, selection.through, chat.threadId])}
        selection={selection} detach={() => history.attach(false)} />
    </div>
  }

  return (
    <div className="harness-chat-pane" data-testid="harness-chat-pane" onKeyDown={event=>{
      if(event.key!=='Escape'||!(event.target instanceof Element)||event.target.closest('dialog'))return
      const panel=event.target.closest<HTMLDetailsElement>('.harness-chat-pane__history[open]')
      if(panel){event.stopPropagation();panel.open=false;panel.querySelector('summary')?.focus()}
    }}>
      <SurfaceFocusHeader />
      {selection && <button type="button" disabled={chat.isStreaming} onClick={() => history.attach(true)}>
        Use project history{selection.through ? ' · Earlier view' : ''}
      </button>}
      <ChatLog
        sourceMixture={mixture}
        responseActions={message=>{
          const state=task?.view?.state
          if(!state || state.binding.threadId!==chat.threadId)return null
          const turn=state.tasks.flatMap(t=>[t.chatTurn,...t.turns??[]]).find(t=>t?.delivery?.deliveryId===message.id)
          if(!turn)return null
          const delivery=turn.delivery
          const derived=delivery?.result.derivations
          const rejected=delivery?.result.shorthandRejections
          const canRetry=turn===settledTurn && activeTask===displayedTask && !!activeTask &&
            turn.phase==='failed' && !turn.actionId && !activeTask.currentActionId &&
            !selection?.through && chat.messages.at(-1)?.id===message.id
          const examples=turn.capture?.examples
          return <>
            {delivery?.result.savedEventEdit && turn===settledTurn && !displayedTask?.currentActionId &&
              !selection?.through && !chat.isStreaming && chat.messages.at(-1)?.id===message.id &&
              <SavedEventReview key={message.id} edit={delivery.result.savedEventEdit}
                revision={turn.sources?.find(s=>s.recordId===delivery.result.savedEventEdit?.graphId)?.revision}
                tasks={state.tasks} />}
            {!!derived?.length && <details className="chat-log-intent-card">
              <summary>Restored fields ({derived.length})</summary>
              <ul>{derived.map(field=><li key={field.path}>
                <code>{field.path}</code> = {field.value} · {field.input} ({field.rule})
              </li>)}</ul>
            </details>}
            {delivery && !!rejected?.length && <div className="chat-log-intent-card">
              <details>
                <summary>Rejected drafts ({rejected.length}) · regression candidate</summary>
                {rejected.map((attempt,index)=><div key={index}>
                  <strong>Attempt {index+1} · {attempt.model}</strong>
                  <ul>{attempt.diagnostics.map((text,i)=><li key={i}>{text}</li>)}</ul>
                  <pre className="chat-log-intent-card__body">{attempt.draft}</pre>
                </div>)}
              </details>
              {canRetry && <button type="button" disabled={chat.isStreaming||chat.isAccepting||task?.loading}
                onClick={()=>void chat.sendPrompt(delivery.prompt,undefined,{
                  taskPurpose:'revise',
                  ...(turn.answers?.length ? {clarificationAnswers:turn.answers.map(({requestId,value})=>({requestId,value,label:value}))} : {}),
                })}>Retry draft</button>}
            </div>}
            <ChatCorpus key={message.id} reply={{conversationId:state.conversationId,replyId:message.id}}/>
            {turn.capture?.workPlan && <details>
              <summary>Task objectives · {turn.capture.workPlan.length}</summary>
              <ol>{turn.capture.workPlan.map((title,index)=><li key={index}>{title}</li>)}</ol>
            </details>}
            {!!examples?.length && <details>
              <summary>Corpus examples supplied ({examples.length})</summary>
              <ul>{examples.map(e=><li key={e.id}>{e.title} · {e.category} · v{e.revision}</li>)}</ul>
            </details>}
          </>
        }}
        promptActions={message => <ChatSessionExport key={message.id} chat={chat} controller={task?.view} controllerError={task?.error} promptMessageId={message.id} />}
        trailingContent={<>
          {plan && task?.view && activeTask && !selection?.through && <AgentPlanCard
            key={activeTask.taskId} plan={plan}
            busy={chat.isStreaming || chat.isAccepting || chat.isThreadLoading || task.loading || !!activeTask.currentActionId || !!session?.workspaceThreadPending}
            update={(command,titles)=>task.updatePlan(activeTask.taskId,task.view!.state.revision,command,titles)}
            run={runPhase}/>}
          {chat.projectConversation && activeTask && !composition && !activeTask.currentActionId &&
            design?.version === 1 && design.applied === false && (
              <DraftLayout cllDesign={design}
                savedMapId={layoutTurn && savedSourceMap([activeTask.chatTurn, ...(activeTask.turns ?? [])], layoutTurn)}
                identity={JSON.stringify(['cll', task?.view?.state.conversationId, chat.threadId, activeTask.taskId, layoutTurn?.messageId, design.sourceDigest])}
                messageId={layoutTurn?.messageId} study={task?.view?.state.binding.scope}
                conversationId={task?.view?.state.conversationId} taskId={activeTask.taskId} />
            )}
          {chat.projectConversation && activeTask && !composition && !activeTask.currentActionId && !design &&
            requirements?.containers?.length && requirements.intendedUse === goal?.intendedUse &&
            <DraftLayout identity={JSON.stringify([task?.view?.state.conversationId, chat.threadId, activeTask.taskId, settledTurn?.messageId, requirements])} messageId={settledTurn?.messageId} requirements={requirements} containers={requirements.containers}
              study={task?.view?.state.binding.scope} conversationId={task?.view?.state.conversationId} taskId={activeTask.taskId}
              onRevise={text => setPrompt(previous => [previous,text].filter(Boolean).join('\n'))} />}
          {graphDraft?.status==='proposal' && <details className="harness-chat-pane__requirements" key={'graph-'+settledTurn?.messageId}>
            <summary>AI graph proposal · {graphDraft.graph.events.length} {graphDraft.graph.events.length===1?'event':'events'} · Review only</summary>
            <p>Checked against the event schema. Scientific correctness and feasibility are unverified. These events cannot be applied.</p>
            <ol>{graphDraft.graph.events.map(event=><li key={event.eventId}>
              <details><summary>{event.event_type.replaceAll('_',' ')}</summary>
                <pre>{JSON.stringify(event.details,null,2)}</pre>
              </details>
            </li>)}</ol>
            <strong>Library passages cited by the model</strong>
            <ul>{graphDraft.citationIds.map(id=>{
              const citation=settledTurn?.delivery?.result.sourceCitations?.find(c=>c.citationId===id)
              return <li key={id}>{citation?.libraryPassage?.title??id}</li>
            })}</ul>
            <details><summary>Graph JSON</summary><pre>{JSON.stringify(graphDraft.graph,null,2)}</pre></details>
          </details>}
          {requirements && <details key={settledTurn?.messageId} className="harness-chat-pane__requirements">
            <summary>Draft requirements · {requirements.requirements.filter(r=>r.requiredFor==='current-request').length} needed now · {requirements.requirements.filter(r=>r.requiredFor!=='current-request').length} deferred</summary>
            <p>Matching a name to inventory is required before using it as a verified record. This draft cannot be applied or executed.</p>
            <ul>{requirements.requirements.map((r,index)=><li key={index}>
              <strong>{r.label}</strong>{r.domain!=='other'?' · '+r.domain:''}
              {r.location?.actionIndex!==undefined?' · Step '+(r.location.actionIndex+1):''}
              {r.location?.argument?' · '+r.location.argument:''}
              <div>{r.requiredFor==='event-generation'?'Source wells shown in draft only · Event generation unavailable':r.requiredFor==='inventory-binding'?'Deferred until inventory matching':'Needed now · '+r.reason.replaceAll('-',' ')}</div>
            </li>)}</ul>
          </details>}
          <div className="harness-chat-pane__task-notices" ref={task?.setNoticeContainer} />
          {reasoning && task?.view?.state.binding.scope === reasoning.studyId &&
            task.view.state.binding.threadId === chat.threadId && !selection?.through &&
            <ReasoningCard key={reasoning.draft.id} proposal={reasoning} />}
          {composition&&task&&<CompositionCard key={composition.id} plan={composition}
            answers={activeTask?.turns?.flatMap(turn=>turn.answers??[])??[]}
            {...(activeTask?.context?.surface==='analysis' && (activeTask.context.editorContext as {activeTabKind?:string}|undefined)?.activeTabKind==='project-details'?{onRecheck:()=>void task.compose('compile').catch(()=>{})}:{})}
            busy={chat.isStreaming||task.loading} onStart={()=>void task.compose('start').catch(()=>{})} onReject={()=>void task.compose('reject').catch(()=>{})} onRevise={instruction=>void task.compose('compile',instruction).catch(()=>{})}/>}
          {procedure && !chat.isStreaming && !selection?.through &&
            task?.view?.state.binding.scope !== procedure.runId &&
            <p className="chat-log-msg">
              <Link to={'/runs/' + encodeURIComponent(procedure.runId)} onClick={(event: React.MouseEvent<HTMLAnchorElement>) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                const { runId } = procedure
                openTab?.({ id: 'run:' + runId, kind: 'run', runId, title: runId }, true)
              }}>Review source in run</Link>
            </p>}
          {task?.view?.projection.creationRequests?.map(request=><p key={request.creationIndex} className="chat-log-msg"><button type="button" disabled={task.loading||chat.isStreaming} onClick={()=>void task.launchCreation(request.adapterId,request.creationIndex).catch(()=>{})}>Review {request.name}</button></p>)}
          {!chat.isStreaming && pendingTurn?.phase === 'compiling' && <p role="status" className="chat-log-msg">The saved request is still pending. If it was interrupted, you can resend it.</p>}
          {/* L2-CHAT-1 §3: the universal honest-failure wall — a success that
              produced nothing mountable is a REPORTED failure in plain language
              (the universal port of AiTabPanel's ai-tab-honest-wall). Owned by
              its turn: the next send clears it in useAiChat.
              L2-CHAT-1 FIX1 D5: role=alert (assertive) — parity with the legacy
              ai-tab-honest-wall (AiTabPanel.tsx:1437); a reported failure must
              be announced loudly, not as a polite status. */}
          {chat.honestWall ? (
            <ChatNotice key={JSON.stringify([chat.threadId,chat.messages.at(-1)?.id,chat.honestWall])} className="harness-chat-pane__honest-wall" data-testid="honest-wall">
              {chat.honestWall}
            </ChatNotice>
          ) : null}
          {/* L2-P1-TAB2-TRANSCRIPT-1 / u1tab2render: the NAMED-REASON state —
              the user-selected thread's read returned no messages in this tab.
              Rendered in the transcript region, keyed off the hook's structured
              `threadUnreadable` predicate (single writer: the hydration effect —
              never re-derived from the list's messageCount, never seeded from
              another tab). The wording names what was attempted (thread id +
              scope); it does NOT claim the thread is empty. Clears on the next
              readable read or on switch/new/re-key. */}
          {chat.threadUnreadable ? (
            <ChatNotice
              key={JSON.stringify(chat.threadUnreadable)}
              className="harness-chat-pane__thread-unreadable"
              data-testid="thread-unreadable"
              role="status"
            >
              {`This tab could not read the messages for thread ${chat.threadUnreadable.threadId} (scope ${chat.threadUnreadable.scope || 'default'}). The read of the selected thread returned no messages here — that is not a claim the thread is empty.`}
            </ChatNotice>
          ) : null}
          {/* Staged deck proposal: apply/discard + per-event drop, reachable even
              when the deck itself is off screen (mobile drawer). */}
          {waitingForEditor && savedReview && <div className="chat-log-msg">
            <p role="status">Your proposal is saved. A compatible editor is required to apply it.</p>
            <details>
              <summary>Pending review · {savedReview.result.events?.length ?? 0} events · {savedReview.result.labwareAdditions?.length ?? 0} labware additions</summary>
              <ul>{savedReview.result.events?.map(event => <li key={event.eventId}>{event.event_type}</li>)}</ul>
            </details>
            {projection && window.location.pathname !== new URL(projection.originRoute, window.location.origin).pathname &&
              <button type="button" onClick={() => void task?.returnToCurrent().catch(() => {})}>Return to review</button>}
          </div>}
          {!ownsCreation&&<ChatPreviewCard chat={chat} {...(session && !session.canApplyPreview ? { applyUnavailableReason: 'Return to the event editor to apply this proposal.' } : {})} />}
          {proposalFlow?.card ? (
            <div className="harness-chat-pane__proposal" data-testid="harness-chat-proposal">
              {/* L2-CHAT-UI-1 LEG D0 (ruling CHATUI1-legD-OQ2 §3): branch on the
                  card's ADAPTER — the flow's card state carries it (the universal
                  seam's replacement for AiTabPanel's private flowCardAdapterRef):
                  'chain' mounts the execute-chain wall (ChainProposalCard — its
                  strings are the server-built card document the flow carried
                  verbatim), every other adapter mounts the composition card
                  (the existing render, untouched). ONE switch on the adapter
                  constant — no surface-name branching (the pane and the flow
                  stay surface-agnostic). Same conditional-spread key-absent
                  discipline as the AiTabPanel chain arm (exactOptionalProperty
                  types): an absent optional key is ABSENT, never undefined. */}
              {proposalFlow.card.adapter === 'chain' ? (
                <ChainProposalCard
                  phase={proposalFlow.card.phase}
                  {...(proposalFlow.card.chainCard ? { card: proposalFlow.card.chainCard } : {})}
                  {...(proposalFlow.card.summary !== undefined ? { summary: proposalFlow.card.summary } : {})}
                  {...(proposalFlow.card.diagnostics ? { diagnostics: proposalFlow.card.diagnostics } : {})}
                  {...(proposalFlow.card.draftId !== undefined ? { draftId: proposalFlow.card.draftId } : {})}
                  {...(proposalFlow.card.revision !== undefined ? { revision: proposalFlow.card.revision } : {})}
                  onAccept={() => void proposalFlow.acceptWorkstate()}
                  onReject={proposalFlow.rejectWorkstate}
                />
              ) : (
                <WorkstateProposalCard
                  {...proposalFlow.card}
                  onAccept={() => void proposalFlow.acceptWorkstate()}
                  onReject={() => proposalFlow.rejectWorkstate()}
                />
              )}
            </div>
          ) : null}
        </>}
        composerActions={<>
          <ThreadPicker chat={chat} />
          <details ref={more} className="harness-chat-pane__history harness-chat-pane__more">
            <summary title="Chat settings and tools">More</summary>
            <div className="harness-chat-pane__history-popup">
              <ChatSessionExport key={`export-${chat.threadId}`} chat={chat} controller={task?.view} controllerError={task?.error} />
              {chat.chatThinking && Object.keys(chat.chatThinking.levels).length > 0 && <label>
                Thinking
                <select aria-label="Thinking level" title="Applies to subsequent messages in this tab"
                  value={chat.chatThinking.selected} onChange={e => chat.chatThinking?.select(e.target.value)}
                  style={{color:'inherit',background:'var(--cl-bg-elev)',maxWidth:'100%',border:'1px solid var(--cl-border)',borderRadius:6,padding:4}}>
                  <option value="">Model default</option>
                  {Object.entries(chat.chatThinking.levels).map(([name, tokens]) =>
                    <option key={name} value={name}>{tokens ? `${name} · ${tokens.toLocaleString()} tokens` : name}</option>)}
                </select>
                {chat.isStreaming && <small>Next message</small>}
              </label>}
              {chat.projectConversation && <label>
                Intended use
                {goal && <span>{goal.source==='model'?'AI suggestion':'Your selection'} · {scientificUses[goal.intendedUse]}</span>}
                <select aria-label="Intended use for next message" title="Set the goal for your next message. This does not change approvals or permissions."
                  disabled={chat.isStreaming || chat.isThreadLoading || chat.isAccepting}
                  value={selectedUse} onChange={e=>setChoice({scope:choiceScope,use:e.target.value})}
                  style={{color:'inherit',background:'var(--cl-bg-elev)',maxWidth:'100%',border:'1px solid var(--cl-border)',borderRadius:6,padding:4}}>
                  <option value="">Next message · Automatic</option>
                  {Object.entries(scientificUses).map(([id,label])=><option key={id} value={id}>{label}</option>)}
                </select>
                {(selectedUse || goal) && <QualityFocus goal={selectedUse || goal?.intendedUse || ''} />}
              </label>}
              <ContextualGraphQuery />
              {task?.view?.state && task.view.state.binding.threadId===chat.threadId &&
                task.view.state.tasks.some(t=>t.chatTurn?.delivery || t.turns?.some(turn=>turn.delivery)) &&
                <ChatCorpus key={`conversation-${task.view.state.conversationId}`}
                  reply={{conversationId:task.view.state.conversationId,scope:'conversation'}}
                  disabled={chat.isStreaming||chat.isThreadLoading||task.loading||!!selection?.through}/>}
              <ChatCorpus key={`corpus-${chat.threadId}`}/>
              {showResume && lastUserMessage ? <button type="button" className="harness-chat-pane__resume" data-testid="resume-instruction"
                aria-label="Resume instruction" title="Resume the last instruction" onClick={event => {
                  setPrompt(lastUserMessage)
                  event.currentTarget.closest('details')?.removeAttribute('open')
                  event.currentTarget.form?.querySelector('textarea')?.focus()
                }}>Resume</button> : null}
            </div>
          </details>
        </>}
        conversational={!!task?.view && task.view.state.binding.threadId===chat.threadId && !activeTask?.currentActionId}
        messages={compositionMessages(chat.messages,task?.view,chat.threadId).map(message=>{
          // Older assistant turns have only the final prose and its tool trace.
          if (!selection?.through && !chat.isStreaming && activeTask && !activeTask.currentActionId &&
              task?.view?.state.binding.threadId === chat.threadId && message.role === 'assistant' &&
              message.id === chat.messages.at(-1)?.id && message.id === settledTurn?.delivery?.deliveryId &&
              !message.clarificationRequests?.length && !message.clarification) {
            const recovered = savedAnswerQuestions(settledTurn)
            if (recovered) return {...message, content: recovered.clarificationNeeded, clarificationRequests: recovered.clarificationRequests}
          }
          // A missing capability cannot be answered through a clarification field.
          if(!message.clarificationRequests?.some(q=>q.unresolvedFact?.reason==='unrealized-declared-argument') ||
             !plan?.steps.some(s=>s.messageId+'-reply'===message.id))return message
          const {clarification,clarificationRequests,...rest}=message
          const questions=clarificationRequests.filter(q=>q.unresolvedFact?.reason!=='unrealized-declared-argument')
          const blockers=clarificationRequests.filter(q=>q.unresolvedFact?.reason==='unrealized-declared-argument')
          return {...rest,clarificationRequests:questions,content:blockers.map(q=>q.prompt).join('\n')}
        })}
        isStreaming={chat.isStreaming}
        composerDisabled={Boolean(session?.workspaceThreadPending || chat.isThreadLoading || chat.isAccepting)}
        // L2-PROSE-SHORTHAND-SALVAGE-1 (gate D2 surface half): the drafting
        // transcript exposes the recovery marker the hook recorded. Same
        // conditional-spread key-absent discipline as the card props above:
        // on a clean turn the prop is ABSENT, so ChatLog renders no attribute
        // (never an empty one) and adds no visible text.
        {...(chat.statusRecoveredFrom ? { recoveredFrom: chat.statusRecoveredFrom } : {})}
        prompt={prompt}
        onPromptChange={value=>{setPrompt(value);warm.activity()}}
        onSend={prompt => {
          if(session?.workspaceThreadPending || chat.isThreadLoading || chat.isAccepting)return
          const requested=prompt.trim().match(/^(?:implement|run|start) phase (\d+)[.!]?$/i)
          if(plan && requested && !['completed','cancelled'].includes(plan.status)){
            const index=Number(requested[1])-1
            if(plan.status!=='active'||task?.loading||activeTask?.currentActionId||selection?.through||
               index!==plan.steps.findIndex(s=>s.status!=='completed')||!['pending','failed','blocked'].includes(plan.steps[index]?.status??'')){
              task?.reportError('Review the current phase or resume the plan before starting that phase.')
              return
            }
            runPhase(index)
          } else {
            warm.cancel()
            // A standalone repeat can arrive in an empty transcript while the
            // controller still holds an earlier round of questions and answers.
            const restart = task?.view?.state.binding.threadId===chat.threadId &&
              !plan && !composition && !activeTask?.currentActionId && !selection?.through &&
              settledTurn?.phase==='responded' && settledTurn.delivery?.result.clarificationRequests?.length &&
              activeTask?.prompt?.trim()===prompt.trim()
            const replying = task?.view?.state.binding.threadId===chat.threadId && activeTask && !activeTask.currentActionId &&
              !!settledTurn?.delivery?.deliveryId && chat.messages.at(-1)?.id===settledTurn.delivery.deliveryId &&
              !selection?.through && settledTurn?.phase==='responded' && settledTurn.delivery?.result.clarificationRequests?.length
            const taskPurpose=chat.projectConversation && (restart || /^\/plan\s+/.test(prompt)) ? 'new-task' as const :
              replying || (plan && ['active','paused'].includes(plan.status) && !activeTask?.currentActionId) ? 'revise' as const : undefined
            if(selectedUse||taskPurpose) chat.sendPrompt(prompt,undefined,{...(selectedUse?{intendedUse:selectedUse}:{}),...(taskPurpose?{taskPurpose}:{})})
            else chat.sendPrompt(prompt)
          }
          setPrompt('')
        }}
        onCancel={chat.cancelStream}
        selectedWells={selectedWells}
        {...(onReviewProposal ? { onReview: onReviewProposal } : {})}
        // ANSWER-CHANNEL: the sentence is the visible turn; the structured
        // answer rides the SAME turn as data so the server can fold the
        // scientist's choice onto the held intent instead of re-drafting the
        // ambiguous noun and re-asking forever (the DMEM loop).
        onClarificationPick={(answerText, answer, _request, binding) => {
          chat.sendPrompt(answerText, undefined, { ...(selectedUse?{intendedUse:selectedUse}:{}), clarificationAnswers: [answer], ...(binding && ('materialId' in binding ? { materialReturn: binding } : { labwareReturn: binding })) })
        }}
        // L2-CLARIFY-CARD-1 (P4): the grouped card (a sentence with MULTIPLE
        // unresolved facts) answers the WHOLE sentence in ONE turn — the batch
        // answer sentence + the slot-ordered array ride the SAME turn, and the
        // server folds the array in one turn with zero model calls
        // (AgentOrchestrator.ts clarificationAnswers array fold). One batch
        // submit = one user message = one `Answered:` row (ChatLog
        // isClarificationAnswered — no predicate change).
        onClarificationSubmit={(answerText, answers) => {
          chat.sendPrompt(answerText, undefined, { ...(selectedUse?{intendedUse:selectedUse}:{}), clarificationAnswers: answers })
        }}
      />
    </div>
  )
}
