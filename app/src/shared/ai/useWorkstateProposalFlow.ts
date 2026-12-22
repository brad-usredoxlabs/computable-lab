/**
 * useWorkstateProposalFlow — PB-CH-6: the ONE compile→card→accept/reject
 * implementation, lifted verbatim from AiTabPanel's inline orchestration
 * (PB-CH-4 §5 / PB-CH-5's adapter parameter) so every mount rides the same
 * machinery. The fork detector: `grep -rn compileWorkstateDraft app/src` must
 * show this file as the ONLY call site (AiTabPanel consumes the flow).
 *
 * The trust rule lives here unchanged: a tier-2 proposal is an INTENT relayed
 * verbatim; POST /api/drafts/compile (Ajv + canAccept) is the trust boundary.
 * No accept control exists until the server says canAccept:true. Accept is
 * the actor-bound compiled draft through the single writer
 * (`useWorkstateExecutor.applyAcceptedWorkstate` — consumed, zero hunks) with
 * the {accepted:true} attestation + identity driving the duplicate guard.
 * Reject is abandon: zero store calls, zero fetches. ZERO AI calls during
 * accept, ever.
 *
 * NOT lifted (PB-CH-6 extraction ruling): AiTabPanel's `workstateTurnRef`
 * turn flag and its `sendChat` choke point — they guard the AiTabPanel turn
 * model, not the flow, and stay in AiTabPanel.
 *
 * L2-P1-THREAD-RESTORE-1 (u1persist): the pending identity + card view are
 * DURABLE across a page reload — the card's plain-data view rides
 * sessionStorage under the single key `cl.workstate-pending-proposal` (the
 * aiThreadClient `cl.ai-thread-tab-ids` / SequenceEditor `cl-sequence-proposal`
 * tab-checkpoint precedent; sessionStorage, not localStorage — a reload must
 * survive, a closed tab must not resurrect forever). The compiled draft
 * itself already survives the server restart (git-backed RecordStore); a
 * spent/superseded identity is the SERVER's stale-identity rejection through
 * the single writer — rehydration never re-compiles and never re-accepts.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiClient } from '../api/client'
import { ApiError, NetworkError } from '../api/errors'
import { useWorkstateExecutor } from '../session/useWorkstateExecutor'
import type {
  WorkstateCardDiagnostic,
  WorkstateCardPhase,
  WorkstateCardRecordField,
  WorkstateCardTab,
  WorkstateCardTerm,
} from '../../event-editor/right-pane/ai/WorkstateProposalCard'
import type { ChainCardView } from '../../event-editor/right-pane/ai/ChainProposalCard'
import type { AiAgentActionEnvelope } from '../../types/ai'
import { useSurfaceRegistry } from '../surfaces/registry'

/** Registered compiled-composition adapters (config/drafting/adapters.yaml).
 *  The adapter is a PARAMETER of the flow — a second adapter is one constant
 *  at the call site, never a second flow.
 *  QMS7-7 (OQ-1 ruling A): 'record-drafting' joins the union — the ONLY
 *  acceptable diff in this file; the flow body is untouched (shared machinery,
 *  not a fork).
 *  MATRES-CHAIN (OQ-3(a) ratified): 'chain' joins the SAME union on the SAME
 *  seam — the flow body stays shared machinery; the only chain-specific
 *  handling is carrying the server-built `card` document verbatim into the
 *  card state (the recordFields precedent — the client builds no copy). */
export type WorkstateAdapter = 'workstate' | 'analysis' | 'record-drafting' | 'chain' | 'formulation-preparation' | 'protocol-publication' | 'protocol-instantiation' | 'run-execution' | 'gc-review'

/**
 * The mount-side card state. Mirrors WorkstateProposalCard's props so a mount
 * holds at most ONE pending proposal (the component stays presentational; the
 * phase vocabulary is imported from the card, never re-declared here).
 */
export interface WorkstateProposalCardState {
  /** L2-CHAT-UI-1 LEG D0: WHICH adapter this pending card came from — the
   *  same adapter constant the flow's proposeWorkstate takes (no new
   *  vocabulary). The pane branches on THIS to mount the matching
   *  presentational card (ChainProposalCard for 'chain',
   *  WorkstateProposalCard for every other adapter) — the universal seam's
   *  replacement for AiTabPanel's private flowCardAdapterRef, which the
   *  universal path never had. */
  adapter: WorkstateAdapter
  phase: WorkstateCardPhase
  summary?: string
  tabs?: WorkstateCardTab[]
  resolvedTerms?: WorkstateCardTerm[]
  diagnostics?: WorkstateCardDiagnostic[]
  /** QMS7-7: the compiled record proposal's field list (presentational mirror
   *  of the card prop; absent unless the compile result carries recordFields). */
  recordFields?: WorkstateCardRecordField[]
  /** MATRES-CHAIN §7.5: the SERVER-BUILT chain card document (claims verbatim,
   *  reconciliation readout, honesty ceiling) — presentational mirror of
   *  ChainProposalCard's prop; absent unless the compile result carries `card`
   *  (exactOptionalPropertyTypes — the client builds no copy). */
  chainCard?: ChainCardView
  draftId?: string
  revision?: number
}

export interface WorkstateProposalFlow {
  restoreNativeDraft:(draftId:string)=>Promise<void>
  invalidateWorkstate:()=>void
  /** The single pending card (null = no proposal in flight). */
  card: WorkstateProposalCardState | null
  /** Relay a tier-2 INTENT to POST /api/drafts/compile (THE trust boundary).
   * `target` (FAME-3 W6 OQ-4 OPT-A step 7): the edit-record arm's named target
   * record, forwarded as `body.target.recordId` on the compile request. The
   * record-drafting ENVELOPE is additionalProperties:false and carries no
   * target — the target is a REQUEST-BODY channel (FormDraftService), not an
   * intent field, so an edit that omits it compiles to the NAMED
   * EDIT_TARGET_REQUIRED refusal. Absent ⇒ create arm (event-editor mount). */
  proposeWorkstate: (adapter: WorkstateAdapter, intent: Record<string, unknown>, target?: { recordId: string; expectedSha?: string }) => Promise<void>
  /** Accept = the actor-bound compiled draft through the single writer. */
  acceptWorkstate: () => Promise<void>
  /** Reject = abandon: zero store calls, zero fetches, identity cleared. */
  rejectWorkstate: () => void
  /** Tier-1: narrow a compiled agent_action envelope and hand it to the
   *  executor; an unroutable frame is a NAMED diagnostic, never a guess. */
  handleAgentAction: (action: AiAgentActionEnvelope, onOpened?: (route: string) => void) => string | undefined
}

export interface NativeDraftTransport {
  compile: typeof apiClient.compileWorkstateDraft
  accept: typeof apiClient.acceptWorkstateDraft
  restore: () => Promise<{adapter:WorkstateAdapter;compiled:Awaited<ReturnType<typeof apiClient.compileWorkstateDraft>>}|null>
  reject: () => Promise<void>
}
export function useWorkstateProposalFlow(options?: {storageKey?: string; transport?:NativeDraftTransport;taskOwner?:()=>Promise<{conversationId:string;taskId:string}|undefined>;onAccepted?: (result: Awaited<ReturnType<typeof apiClient.acceptWorkstateDraft>>) => void | Promise<void>;onInvocationAccepted?:(result:Awaited<ReturnType<typeof apiClient.acceptWorkstateDraft>>)=>boolean|Promise<boolean>;onNativeRejected?:(result:{agentTaskView?:import('../../types/agentTask').AgentTaskView})=>void}): WorkstateProposalFlow {
  const taskOwner=useRef(options?.taskOwner);taskOwner.current=options?.taskOwner
  const invocationAccepted=useRef(options?.onInvocationAccepted);invocationAccepted.current=options?.onInvocationAccepted
  const nativeTransport=useRef(options?.transport);nativeTransport.current=options?.transport
  const acceptedSink = useRef(options?.onAccepted)
  const rejectedSink=useRef(options?.onNativeRejected);rejectedSink.current=options?.onNativeRejected
  acceptedSink.current = options?.onAccepted
  // The executor is CONSUMED (PB-CH-3): its optional-provider diagnostics
  // (NO_TAB_STORE / NO_FOCUS_PROVIDER) are the conservative shape — no
  // fallbacks are added here.
  const executor = useWorkstateExecutor()
  const surfaces = useSurfaceRegistry()

  // At most one pending draft identity lives in the ref; a newer proposal
  // supersedes an in-flight compile and a late response for a superseded
  // compile is DISCARDED (never resurrected).
  const [card, setCardState] = useState<WorkstateProposalCardState | null>(null)
  const cardRef = useRef<WorkstateProposalCardState | null>(null)
  const pendingAdapterRef = useRef<WorkstateAdapter|null>(null)
  // Only a live, explicitly approved navigation can resume chat. The key is
  // the exact compiled identity object, never a restored or superseding draft.
  const continuations = useRef(new WeakMap<object, (route: string) => void>())
  const pendingDraftRef = useRef<{ draftId: string; revision: number; reviewHash: string } | null>(null)
  const compileSeqRef = useRef(0)
  const acceptingRef = useRef(false)

  const setCard = useCallback((next: WorkstateProposalCardState | null) => {
    cardRef.current = next
    setCardState(next)
  }, [])

  // u1persist: the pending proposal's DURABLE home — the card's plain-data
  // view (every member is plain data: adapter, phase, summary, tabs,
  // resolvedTerms, diagnostics, recordFields, chainCard, draftId, revision).
  // The card is rehydrated at phase 'review' ONLY (rehydration must never
  // manufacture an accept control the server denied — a blocked compile
  // therefore clears the entry instead of persisting), and NEVER recompiled:
  // there is no GET /drafts/:id; the identity is what the single writer's
  // stale-identity guard checks (a spent/superseded draft fails accept with a
  // named diagnostic — never a double write).
  const PENDING_PROPOSAL_KEY = options?.storageKey ?? 'cl.workstate-pending-proposal'
  const persistPendingProposal = useCallback((entry: { adapter: WorkstateAdapter; identity: { draftId: string; revision: number; reviewHash: string }; cardView: WorkstateProposalCardState }) => {
    if(nativeTransport.current)return
    try {
      sessionStorage.setItem(PENDING_PROPOSAL_KEY, JSON.stringify(entry))
    } catch {
      // Storage unavailable/full — the in-memory flow is unaffected.
    }
  }, [PENDING_PROPOSAL_KEY])
  const clearPendingProposal = useCallback(() => {
    try {
      sessionStorage.removeItem(PENDING_PROPOSAL_KEY)
    } catch {
      // Same conservative shape — persistence never breaks the flow.
    }
  }, [PENDING_PROPOSAL_KEY])

  // One-shot rehydration on mount: a stored entry survives the reload; a
  // fresh mount (compileSeqRef 0, no card) restores the card at phase
  // 'review'. Corrupt JSON is dropped (key removed) — never thrown.
  // Runs at most once (empty deps) and BEFORE any compile could start — the
  // remount never fires the compile endpoint.
  useEffect(() => {
    if (nativeTransport.current||compileSeqRef.current !== 0 || cardRef.current !== null) return
    let raw: string | null = null
    try {
      raw = sessionStorage.getItem(PENDING_PROPOSAL_KEY)
    } catch {
      return
    }
    if (!raw) return
    let entry: unknown
    try {
      entry = JSON.parse(raw)
    } catch {
      clearPendingProposal() // corrupt — drop, stay null
      return
    }
    const obj = (entry && typeof entry === 'object' ? entry : {}) as {
      adapter?: unknown
      identity?: { draftId?: unknown; revision?: unknown; reviewHash?: unknown }
      cardView?: Record<string, unknown>
    }
    const id = obj.identity
    const view = obj.cardView
    if (
      typeof obj.adapter !== 'string' ||
      !id ||
      typeof id.draftId !== 'string' ||
      typeof id.revision !== 'number' ||
      typeof id.reviewHash !== 'string' ||
      !view ||
      typeof view !== 'object'
    ) {
      clearPendingProposal() // malformed entry — drop, stay null
      return
    }
    pendingAdapterRef.current=obj.adapter as WorkstateAdapter
    pendingDraftRef.current = { draftId: id.draftId, revision: id.revision, reviewHash: id.reviewHash }
    // setCard (NOT setCardState): the rehydrated card must be the flow's
    // current card — cardRef.current drives acceptWorkstate's guard.
    setCard({
      adapter: obj.adapter as WorkstateAdapter,
      phase: view.phase === 'incomplete' ? 'incomplete' : 'review',
      ...(typeof view.adapter === 'string' ? { adapter: view.adapter as WorkstateAdapter } : {}),
      ...(typeof view.summary === 'string' ? { summary: view.summary } : {}),
      ...(Array.isArray(view.tabs) ? { tabs: view.tabs as WorkstateProposalCardState['tabs'] } : {}),
      ...(Array.isArray(view.resolvedTerms) ? { resolvedTerms: view.resolvedTerms as WorkstateProposalCardState['resolvedTerms'] } : {}),
      ...(Array.isArray(view.diagnostics) ? { diagnostics: view.diagnostics as WorkstateProposalCardState['diagnostics'] } : {}),
      ...(Array.isArray(view.recordFields) ? { recordFields: view.recordFields as WorkstateProposalCardState['recordFields'] } : {}),
      ...(view.chainCard && typeof view.chainCard === 'object' && !Array.isArray(view.chainCard)
        ? { chainCard: view.chainCard as WorkstateProposalCardState['chainCard'] }
        : {}),
      ...(typeof view.draftId === 'string' ? { draftId: view.draftId } : {}),
      ...(typeof view.revision === 'number' ? { revision: view.revision } : {}),
    })
  }, [clearPendingProposal, setCard])

  const receiveCompiled=useCallback((adapter:WorkstateAdapter,res:Awaited<ReturnType<typeof apiClient.compileWorkstateDraft>>)=>{
        pendingAdapterRef.current=adapter
        pendingDraftRef.current = { draftId: res.draftId, revision: res.revision, reviewHash: res.reviewHash }
        const result = (res.result ?? {}) as {
          sessionDocument?: { tabs?: Array<{ kind?: unknown; title?: unknown }> }
          summary?: unknown
          resolvedTerms?: unknown
          recordFields?: unknown
          card?: unknown
        }
        const docTabs = Array.isArray(result.sessionDocument?.tabs) ? result.sessionDocument?.tabs : undefined
        const terms = Array.isArray(result.resolvedTerms) ? (result.resolvedTerms as WorkstateCardTerm[]) : undefined
        // QMS7-7: the compiled record field list (server-built from the ui-v1
        // projection) rides into the card state verbatim — absent unless the
        // compile result actually carries it (exactOptionalPropertyTypes).
        const recordFields = Array.isArray(result.recordFields) ? (result.recordFields as WorkstateCardRecordField[]) : undefined
        // MATRES-CHAIN §7.5: the SERVER-BUILT chain card document rides into
        // the card state VERBATIM (the recordFields precedent — the client
        // builds no copy, maps nothing, adds no copy of its own). Absent
        // unless the compile result actually carries it.
        const chainCard =
          result.card && typeof result.card === 'object' && !Array.isArray(result.card)
            ? (result.card as ChainCardView)
            : undefined
        setCard({
          // L2-CHAT-UI-1 LEG D0: the card's adapter rides into the card state
          // (the SAME constant in hand at the propose call site — no new
          // vocabulary), so a surface-agnostic pane can mount the matching
          // presentational card. AiTabPanel's private flowCardAdapterRef is
          // replaced on the universal path; the panel's own ref stays byte-
          // identical (its mount is not touched by this leg).
          adapter,
          phase: res.canAccept ? 'review' : 'blocked',
          ...(typeof result.summary === 'string' ? { summary: result.summary } : {}),
          ...(docTabs
            ? {
                tabs: docTabs.map((t) => ({
                  kind: typeof t.kind === 'string' ? t.kind : String(t.kind ?? ''),
                  ...(typeof t.title === 'string' ? { title: t.title } : {}),
                })),
              }
            : {}),
          ...(terms ? { resolvedTerms: terms } : {}),
          ...(recordFields ? { recordFields } : {}),
          ...(chainCard ? { chainCard } : {}),
          ...(res.diagnostics.length > 0 ? { diagnostics: res.diagnostics } : {}),
          draftId: res.draftId,
          revision: res.revision,
        })
        // u1persist: the pending identity + card view become DURABLE — but
        // ONLY for the review phase. Rehydration restores the card at phase
        // 'review'; persisting a blocked card would manufacture an accept
        // control the server denied (the trust rule, unchanged). Any older
        // entry is cleared either way (a new compile supersedes it).
        if (cardRef.current !== null && cardRef.current.phase === 'review') {
          persistPendingProposal({ adapter, identity: { draftId: res.draftId, revision: res.revision, reviewHash: res.reviewHash }, cardView: cardRef.current })
        } else {
          clearPendingProposal()
        }
  },[setCard,persistPendingProposal,clearPendingProposal])
  useEffect(()=>{
    if(!nativeTransport.current)return
    let active=true
    const generation=compileSeqRef.current
    void nativeTransport.current.restore().then(saved=>{if(active&&generation===compileSeqRef.current&&saved)receiveCompiled(saved.adapter,saved.compiled)}).catch(error=>{if(active)setCard({adapter:'formulation-preparation',phase:'blocked',diagnostics:[{message:String(error)}]})})
    return()=>{active=false}
  },[receiveCompiled,setCard])

  const proposeWorkstate = useCallback(
    async (adapter: WorkstateAdapter, intent: Record<string, unknown>, target?: { recordId: string; expectedSha?: string }, onOpened?: (route: string) => void) => {
      if (acceptingRef.current||cardRef.current?.phase === 'incomplete') return
      const seq = compileSeqRef.current + 1
      compileSeqRef.current = seq
      setCard({ adapter, phase: 'compiling' })
      const pending = pendingAdapterRef.current===adapter?pendingDraftRef.current:null
      try {
        // FAME-3 W6 (OQ-4 OPT-A step 7): the edit-record arm's named target
        // record rides the compile REQUEST BODY (body.target.recordId), never
        // the intent envelope (the envelope is additionalProperties:false).
        // Conditional spread — absent target ⇒ absent key (the create arm and
        // every non-edit adapter send no target), never an undefined slot.
        const targetRecordId = target && typeof target.recordId === 'string' && target.recordId.length > 0 ? target.recordId : undefined
        const res = await (nativeTransport.current?.compile??apiClient.compileWorkstateDraft)({
          adapter,
          intent,
          ...(taskOwner.current?{taskOwner:await taskOwner.current()}:{}),
          ...(pending ? { draftId: pending.draftId, revision: pending.revision } : {}),
          ...(targetRecordId ? { target: { recordId: targetRecordId, ...(target?.expectedSha?{expectedSha:target.expectedSha}:{}) } } : {}),
        })
        if (seq !== compileSeqRef.current) return // superseded — discard
        receiveCompiled(adapter,res)
        if (onOpened && res.canAccept && pendingDraftRef.current) {
          continuations.current.set(pendingDraftRef.current, onOpened)
        }
      } catch (error) {
        if (seq !== compileSeqRef.current) return // superseded — discard
        setCard({
          adapter,
          phase: 'blocked',
          diagnostics: [{ message: error instanceof Error ? error.message : 'The compile failed — nothing was written.' }],
        })
        clearPendingProposal() // a failed compile supersedes any older pending entry
      }
    },
    [setCard, persistPendingProposal, clearPendingProposal,receiveCompiled],
  )

  // Accept = the actor-bound compiled draft through the single writer. The
  // request carries ONLY {draftId, revision, reviewHash}; the server returns
  // the STORED compiled result (the client can never resubmit a document).
  // ZERO AI calls here, ever — no /ai/assist/stream, no re-propose, no
  // "confirmation pass".
  const acceptWorkstate = useCallback(async () => {
    const identity = pendingDraftRef.current
    const current = cardRef.current
    if (acceptingRef.current||!identity || !current || current.phase !== 'review' && current.phase !== 'incomplete') return
    // Update the ref synchronously: a second click, rejection or late draft
    // hydration must not submit another command while this identity is saving.
    const seq=++compileSeqRef.current
    acceptingRef.current=true
    setCard({...current,phase:'saving'})
    try {
      const body = await (nativeTransport.current?.accept??apiClient.acceptWorkstateDraft)({
        draftId: identity.draftId,
        revision: identity.revision,
        reviewHash: identity.reviewHash,
      })
      const sink = acceptedSink.current
      if (sink) await sink(body)
      const handled=await invocationAccepted.current?.(body)
      if(seq!==compileSeqRef.current){
        if(pendingDraftRef.current===identity){pendingDraftRef.current=null;clearPendingProposal()}
        return
      }
      const outcome = sink || handled ? {ok: true, diagnostics: []} : executor.applyAcceptedWorkstate(body, { accepted: true }, identity)
      if (outcome.ok) {
        // Spent card: controls disappear (no dead buttons). The accepted apply
        // pushes exactly once through useSessionSync's existing debounced effect.
        pendingDraftRef.current = null
        clearPendingProposal() // the spend is durable — no resurrect on reload
        setCard({ ...current, phase: 'applied' })
        if ('kind' in outcome && outcome.kind === 'replaced' && outcome.route) {
          const resume = continuations.current.get(identity)
          continuations.current.delete(identity)
          resume?.(outcome.route)
        }
        return
      }
      // Nothing moved: the card stays rejectable with the diagnostics visible.
      setCard({
        ...current,
        phase: 'blocked',
        diagnostics: outcome.diagnostics.map((d) => ({ code: d.code, message: d.message })),
      })
    } catch (error) {
      if(seq!==compileSeqRef.current)return
      const retryable = error instanceof NetworkError || ApiError.isApiError(error) && error.status === 503
      const failed: WorkstateProposalCardState = {
        ...current,
        phase: retryable ? 'incomplete' : 'blocked',
        diagnostics: [{ message: error instanceof Error ? error.message : 'Accept failed — nothing was written.' }],
      }
      setCard(failed)
      if (retryable) persistPendingProposal({ adapter: current.adapter, identity, cardView: failed })
    } finally { acceptingRef.current=false }
  }, [executor, setCard, clearPendingProposal, persistPendingProposal])

  // Reject = abandon. There is NO reject endpoint (PB-CH-2 §6): zero store
  // calls, zero fetches, the pending identity cleared.
  const rejectWorkstate = useCallback(() => {
    if (acceptingRef.current||cardRef.current?.phase === 'incomplete') return
    const native=nativeTransport.current
    const pending=pendingDraftRef.current,current=cardRef.current
    if(!native&&pending&&(current?.adapter==='protocol-publication'||current?.adapter==='protocol-instantiation'||current?.adapter==='run-execution')){
      void apiClient.rejectNativeDraft(pending).then(result=>rejectedSink.current?.(result)).catch(error=>setCard({...current,phase:'blocked',diagnostics:[{message:String(error)}]}))
    }
    if(native)void native.reject().catch(error=>setCard({adapter:'formulation-preparation',phase:'blocked',diagnostics:[{message:String(error)}]}))
    pendingDraftRef.current = null
    clearPendingProposal() // abandon is durable too — the bar is gone on reload
    compileSeqRef.current += 1 // any in-flight compile is now superseded
    setCard(null)
  }, [setCard, clearPendingProposal])

  const handleAgentAction = useCallback(
    (action: AiAgentActionEnvelope, onOpened?: (route: string) => void): string | undefined => {
      // Narrow to the executor's typed tier-1 shape (no `as any`): a frame the
      // compiler could not have produced (open-surface without a registered
      // surface, focus without a target) is a visible diagnostic, not a guess.
      const targetRef = action.target && 'id' in action.target ? action.target : undefined
      const destination = action.action === 'open-surface' ? surfaces?.find(surface => surface.id === action.surface) : undefined
      const review = destination?.navigationReview
      if (review) {
        if (!targetRef) return 'This workbench needs a saved target before it can be proposed.'
        const target = { recordId: targetRef.id }
        const tabs = [
          ...(review.returnSurface ? [{ surface: review.returnSurface, target }] : []),
          { surface: action.surface, target, title: `${destination?.label ?? action.surface} · ${targetRef.label ?? targetRef.id}` },
        ]
        void proposeWorkstate('workstate', { operation: 'compose-workstate', tabs, activeTab: { index: tabs.length - 1 } }, undefined, onOpened)
        return undefined
      }
      const tier1 =
        action.action === 'open-surface'
          ? action.surface
            ? { action: 'open-surface' as const, surface: action.surface, ...(targetRef ? { target: targetRef } : {}) }
            : null
          : action.target
            ? { action: 'focus' as const, target: action.target }
            : null
      if (!tier1) {
        return 'Agent action carried no routable target — nothing was written.'
      }
      const outcome = executor.executeTier1(tier1)
      if (outcome.ok) {
        return undefined
      }
      // Conservative diagnostics are CORRECT behavior — surface the text.
      return outcome.diagnostics.map((d) => d.message).join(' ') || 'The action was not applied — nothing was written.'
    },
    [executor, surfaces, proposeWorkstate],
  )

  const invalidateWorkstate=useCallback(()=>{compileSeqRef.current++;clearPendingProposal();setCard(null)},[clearPendingProposal,setCard])
  const restoreNativeDraft=useCallback(async(draftId:string)=>{
    if(acceptingRef.current&&pendingDraftRef.current?.draftId===draftId)return
    const seq=++compileSeqRef.current,saved=await apiClient.getNativeDraft(draftId);if(seq!==compileSeqRef.current)return
    if(saved.status==='rejected'){pendingDraftRef.current=null;clearPendingProposal();setCard(null);return}
    const adapter=saved.input.adapter as WorkstateAdapter;receiveCompiled(adapter,saved.compiled)
    if(saved.status==='incomplete')setCard({...cardRef.current!,phase:'incomplete'})
    if(saved.status==='accepted'){pendingDraftRef.current=null;clearPendingProposal();setCard({...cardRef.current!,phase:'applied'});if(saved.accepted)await invocationAccepted.current?.(saved.accepted)}
  },[receiveCompiled,clearPendingProposal,setCard])
  return { card, proposeWorkstate, acceptWorkstate, rejectWorkstate, handleAgentAction,restoreNativeDraft,invalidateWorkstate }
}
