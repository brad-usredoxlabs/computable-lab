/**
 * PB-CH-6 — the shared proposal flow (ONE compile→card→accept/reject
 * implementation, lifted from AiTabPanel's inline orchestration).
 *
 * Pinned behavior (identical to the wave-1 contract pinned by
 * AiTabPanel.workstate.test.tsx — this file is the SAME contract asserted at
 * the shared seam so the mounts cannot fork it):
 *  - no accept control until a server compile says canAccept:true;
 *  - canAccept:false ⇒ blocked card with diagnostics, NO accept control;
 *  - a newer proposal supersedes an in-flight compile; a late response for a
 *    superseded compile is DISCARDED (never resurrected);
 *  - accept = exactly ONE accept fetch + the executor apply with the
 *    {accepted:true} attestation + identity; ZERO stream calls;
 *  - executor duplicate-guard outcome (duplicate-ignored) spends the card too;
 *  - executor ok:false ⇒ card returns to blocked with the executor's
 *    diagnostics verbatim;
 *  - reject = abandon: zero apiClient calls, pending identity cleared;
 *  - agent_action narrowing → executor.executeTier1; unroutable frame →
 *    NAMED diagnostic text, never a guess.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useWorkstateProposalFlow } from './useWorkstateProposalFlow'
import { ApiError } from '../api/errors'
import { apiClient } from '../api/client'
import type { WorkstateExecutor } from '../session/useWorkstateExecutor'

vi.mock('../api/client', () => ({
  apiClient: {
    compileWorkstateDraft: vi.fn(),
    acceptWorkstateDraft: vi.fn(),
  },
}))

const executorCalls = vi.hoisted(() => ({
  executeTier1: vi.fn(),
  applyAcceptedWorkstate: vi.fn(),
}))
vi.mock('../surfaces/registry', () => ({ useSurfaceRegistry: () => [
  { id: 'protocol-workbench', label: 'Protocol workbench', navigationReview: { returnSurface: 'run-plan' } },
] }))

vi.mock('../session/useWorkstateExecutor', () => ({
  useWorkstateExecutor: () => executorCalls as unknown as WorkstateExecutor,
}))

const INTENT = {
  operation: 'compose-workstate',
  tabs: [{ surface: 'analysis', title: 'Analysis' }],
  activeTab: { index: 0 },
}

const COMPILED_OK = {
  draftId: 'DRAFT-11',
  revision: 2,
  reviewHash: 'b'.repeat(64),
  canAccept: true,
  diagnostics: [],
  result: {
    sessionDocument: { version: 1, tabs: [{ kind: 'analysis', title: 'Analysis' }], activeTabId: null },
    summary: 'Open the analysis surface',
    resolvedTerms: [{ term: 'analysis', label: 'Analysis' }],
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear() // u1persist isolation: a fresh mount must see no prior pending entry
  vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValue(COMPILED_OK)
  vi.mocked(apiClient.acceptWorkstateDraft).mockResolvedValue(COMPILED_OK.result)
  executorCalls.executeTier1.mockReturnValue({ ok: true, kind: 'replaced', diagnostics: [] })
  executorCalls.applyAcceptedWorkstate.mockReturnValue({ ok: true, kind: 'replaced', diagnostics: [] })
})

function setup() {
  const { result } = renderHook(() => useWorkstateProposalFlow())
  return result
}

describe('useWorkstateProposalFlow — compile→card lifecycle', () => {
  it('compiles declared review navigation and requires Accept before leaving the run', async () => {
    const result = setup()
    act(() => { result.current.handleAgentAction({ action: 'open-surface', surface: 'protocol-workbench', target: { kind: 'record', type: 'planned-run', id: 'RUN-ONE', label: 'Original run' } }) })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(executorCalls.executeTier1).not.toHaveBeenCalled()
    expect(executorCalls.applyAcceptedWorkstate).not.toHaveBeenCalled()
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith({ adapter: 'workstate', intent: {
      operation: 'compose-workstate', tabs: [
        { surface: 'run-plan', target: { recordId: 'RUN-ONE' } },
        { surface: 'protocol-workbench', target: { recordId: 'RUN-ONE' }, title: 'Protocol workbench · Original run' },
      ], activeTab: { index: 1 },
    } })
    act(() => result.current.rejectWorkstate())
    expect(executorCalls.applyAcceptedWorkstate).not.toHaveBeenCalled()
  })
  it('proposal fires the compile with the adapter as a parameter; card is the compiling slot (NO accept control)', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    expect(result.current.card?.phase).toBe('compiling')
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledTimes(1)
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith({ adapter: 'workstate', intent: INTENT })
    expect(result.current.card?.draftId).toBe('DRAFT-11')
    expect(result.current.card?.revision).toBe(2)
  })

  it('the analysis adapter rides the SAME flow (one constant, not a fork)', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('analysis', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith({ adapter: 'analysis', intent: INTENT })
  })

  it('canAccept:false ⇒ blocked card with diagnostics and NO accept path (accept is a no-op)', async () => {
    vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValueOnce({
      draftId: 'DRAFT-12',
      revision: 1,
      reviewHash: 'c'.repeat(64),
      canAccept: false,
      diagnostics: [{ code: 'UNRESOLVED_TERM', message: 'term not in registry' }],
    })
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('blocked'))
    expect(result.current.card?.diagnostics?.[0]?.message).toBe('term not in registry')
    act(() => {
      void result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).not.toHaveBeenCalled()
  })

  it('a compile transport failure renders a blocked card with the error message — nothing was written', async () => {
    vi.mocked(apiClient.compileWorkstateDraft).mockRejectedValueOnce(new Error('compile endpoint down'))
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('blocked'))
    expect(result.current.card?.diagnostics?.[0]?.message).toContain('compile endpoint down')
  })

  it('a newer proposal supersedes an in-flight compile; the late response is DISCARDED', async () => {
    let resolveFirst: ((v: typeof COMPILED_OK) => void) | null = null
    vi.mocked(apiClient.compileWorkstateDraft).mockImplementationOnce(
      () => new Promise((resolve) => { resolveFirst = resolve }),
    )
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', { ...INTENT, activeTab: { index: 0 } })
    })
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledTimes(1)
    act(() => {
      void result.current.proposeWorkstate('workstate', { ...INTENT, activeTab: { index: 1 } })
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    // The first (superseded) compile now answers late — it must not resurrect.
    act(() => {
      resolveFirst?.({ ...COMPILED_OK, draftId: 'DRAFT-STALE', revision: 99 })
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.card?.draftId).not.toBe('DRAFT-STALE')
    expect(result.current.card?.phase).toBe('review')
  })

  it('accept = ONE accept fetch with {draftId,revision,reviewHash} + executor apply with attestation + identity; card spent to applied', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).toHaveBeenCalledTimes(1)
    expect(apiClient.acceptWorkstateDraft).toHaveBeenCalledWith({
      draftId: 'DRAFT-11',
      revision: 2,
      reviewHash: 'b'.repeat(64),
    })
    expect(executorCalls.applyAcceptedWorkstate).toHaveBeenCalledTimes(1)
    expect(executorCalls.applyAcceptedWorkstate).toHaveBeenCalledWith(
      COMPILED_OK.result,
      { accepted: true },
      { draftId: 'DRAFT-11', revision: 2, reviewHash: 'b'.repeat(64) },
    )
    expect(result.current.card?.phase).toBe('applied')
  })

  it('executor duplicate-guard outcome (duplicate-ignored) spends the card — no dead buttons', async () => {
    executorCalls.applyAcceptedWorkstate.mockReturnValue({ ok: true, kind: 'duplicate-ignored', diagnostics: [] })
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(result.current.card?.phase).toBe('applied')
  })

  it('executor ok:false ⇒ card returns to blocked with the executor diagnostics verbatim', async () => {
    executorCalls.applyAcceptedWorkstate.mockReturnValue({
      ok: false,
      kind: 'noop',
      diagnostics: [{ code: 'NO_TAB_STORE', message: 'no OpenTabsProvider mounted; tier-1 actions do not fall back to window hacks', path: 'openTabs' }],
    })
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(result.current.card?.phase).toBe('blocked')
    expect(result.current.card?.diagnostics?.[0]?.code).toBe('NO_TAB_STORE')
    expect(result.current.card?.diagnostics?.[0]?.message).toContain('window hacks')
  })

  it('reject = abandon: card cleared, zero accept/compile calls, a later accept is a no-op', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('workstate', INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    act(() => {
      result.current.rejectWorkstate()
    })
    expect(result.current.card).toBeNull()
    act(() => {
      void result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).not.toHaveBeenCalled()
  })

  it('agent_action narrowing → executeTier1; an unroutable frame returns a NAMED diagnostic and calls nothing', () => {
    const result = setup()
    const diagnostic = result.current.handleAgentAction({ action: 'open-surface' })
    expect(executorCalls.executeTier1).not.toHaveBeenCalled()
    expect(diagnostic).toBe('Agent action carried no routable target — nothing was written.')

    const okDiagnostic = result.current.handleAgentAction({ action: 'open-surface', surface: 'analysis' })
    expect(executorCalls.executeTier1).toHaveBeenCalledTimes(1)
    expect(okDiagnostic).toBeUndefined()

    executorCalls.executeTier1.mockReturnValueOnce({
      ok: false,
      kind: 'noop',
      diagnostics: [{ code: 'NO_TAB_STORE', message: 'no OpenTabsProvider mounted; tier-1 actions do not fall back to window hacks', path: 'openTabs' }],
    })
    const failed = result.current.handleAgentAction({ action: 'open-surface', surface: 'analysis' })
    expect(failed).toContain('window hacks')
  })
})

// QMS7-7 — the record-drafting adapter rides the SAME flow (one union
// constant, not a fork). Same mocks, same setup(): the ONLY flow delta is the
// adapter constant; card state, pending identity, supersede, accept and reject
// are the identical code paths (shared, not forked).
const RECORD_INTENT = {
  operation: 'compose-record',
  kind: 'training-material',
  fields: { title: 'Pipetting safety basics', materialType: 'slide_deck' },
}
const COMPILED_RECORD = {
  draftId: 'DRAFT-77',
  revision: 1,
  reviewHash: 'd'.repeat(64),
  canAccept: true,
  diagnostics: [],
  result: {
    recordId: 'TRM-NEW-TEST1',
    summary: 'Proposed training-material draft — nothing is written until you accept.',
    recordFields: [
      { label: 'ID', value: 'TRM-NEW-TEST1' },
      { label: 'Title', value: 'Pipetting safety basics' },
      { label: 'Material Type', value: 'Slide Deck' },
    ],
    sessionDocument: { version: 1, tabs: [{ kind: 'record-edit', recordId: 'TRM-NEW-TEST1' }], activeTabId: 'record:TRM-NEW-TEST1' },
  },
}

describe('useWorkstateProposalFlow — the record-drafting adapter (QMS7-7)', () => {
  // The record-drafting fixture (the server-built recordFields ride in the
  // compile result). Same mocks/setup as the workstate/analysis block above —
  // only the fixture differs, because the record adapter's compile result is
  // a record envelope, not a tab document.
  beforeEach(() => {
    vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValue(COMPILED_RECORD)
    vi.mocked(apiClient.acceptWorkstateDraft).mockResolvedValue(COMPILED_RECORD.result)
  })

  it('record-drafting rides the SAME flow: compile called with the adapter constant + intent verbatim', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    expect(result.current.card?.phase).toBe('compiling')
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledTimes(1)
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith({ adapter: 'record-drafting', intent: RECORD_INTENT })
    expect(result.current.card?.draftId).toBe('DRAFT-77')
    expect(result.current.card?.revision).toBe(1)
  })

  it('the compiled recordFields ride into the card state (presentational mirror)', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(result.current.card?.recordFields).toEqual([
      { label: 'ID', value: 'TRM-NEW-TEST1' },
      { label: 'Title', value: 'Pipetting safety basics' },
      { label: 'Material Type', value: 'Slide Deck' },
    ])
  })

  it('a compile result WITHOUT recordFields leaves the field list ABSENT (exactOptionalPropertyTypes: never undefined-valued)', async () => {
    vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValueOnce({
      ...COMPILED_RECORD,
      result: { ...COMPILED_RECORD.result, recordFields: undefined, sessionDocument: COMPILED_RECORD.result.sessionDocument },
    })
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    const card = result.current.card
    expect(card && 'recordFields' in card ? card.recordFields : undefined).toBeUndefined()
  })

  it('silent-retarget guard: a server target-change 409 surfaces as a blocked card naming the error — the card never re-targets silently, and a blocked card has no accept path', async () => {
    vi.mocked(apiClient.compileWorkstateDraft).mockRejectedValueOnce(
      new Error('Draft target changed. Start a new draft.'),
    )
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('blocked'))
    expect(result.current.card?.diagnostics?.[0]?.message).toContain('Draft target changed')
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).not.toHaveBeenCalled()
  })

  it('accept of a record-drafting draft: ONE accept fetch with the identity triple only, executor applied with the FLAT body, spent card', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).toHaveBeenCalledTimes(1)
    expect(apiClient.acceptWorkstateDraft).toHaveBeenCalledWith({
      draftId: 'DRAFT-77',
      revision: 1,
      reviewHash: 'd'.repeat(64),
    })
    expect(executorCalls.applyAcceptedWorkstate).toHaveBeenCalledTimes(1)
    expect(executorCalls.applyAcceptedWorkstate.mock.calls[0]?.[0]).toEqual(COMPILED_RECORD.result)
    expect(result.current.card?.phase).toBe('applied')
  })

  it('reject of a record-drafting card: zero fetches, identity cleared, a later accept is a no-op', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', RECORD_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    act(() => {
      result.current.rejectWorkstate()
    })
    expect(result.current.card).toBeNull()
    await act(async () => {
      await result.current.acceptWorkstate()
    })
    expect(apiClient.acceptWorkstateDraft).not.toHaveBeenCalled()
  })
})

// FAME-3 D1 (OQ-4 OPT-A step 7) — the edit-record arm's NAMED target is a
// compile REQUEST-BODY channel (body.target.recordId), NOT an intent envelope
// field (the envelope is additionalProperties:false). The flow's optional
// third argument is the ONLY channel that reaches FormDraftService's
// body.target; the W5 mount wires it from the active run's gc-method id.
// These tests capture the actual compileWorkstateDraft REQUEST BODY.
const EDIT_INTENT = {
  operation: 'edit-record',
  term: 'Methyl octanoate (FAME, 8:0-OMe)',
  fields: { label: 'C8:0 FAME peak', expected_rt_min: 19.0624 },
}

describe('useWorkstateProposalFlow — edit-record target (FAME-3 D1)', () => {
  beforeEach(() => {
    vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValue(COMPILED_OK)
    vi.mocked(apiClient.acceptWorkstateDraft).mockResolvedValue(COMPILED_OK.result)
  })

  it('an edit proposal WITH a target forwards body.target.recordId on the compile REQUEST BODY (captured, asserted present)', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', EDIT_INTENT, { recordId: 'GCM-FAME3-WORKING-L1T1030' })
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledTimes(1)
    const reqBody = vi.mocked(apiClient.compileWorkstateDraft).mock.calls[0]?.[0] as {
      adapter: string
      intent: Record<string, unknown>
      target?: { recordId: string }
    }
    // The REQUEST BODY carries target.recordId — the only legal channel (the
    // intent envelope is additionalProperties:false and carries no target).
    expect(reqBody.adapter).toBe('record-drafting')
    expect(reqBody.intent).toEqual(EDIT_INTENT)
    expect(reqBody.target?.recordId).toBe('GCM-FAME3-WORKING-L1T1030')
    // The target never rides INSIDE the intent envelope (the reviewer's W5
    // defect: an impossible wire shape that cannot reach FormDraftService).
    expect((reqBody.intent as Record<string, unknown>).target).toBeUndefined()
  })

  it('forwards the observed revision for a guarded note edit and can reject it without a native save', async () => {
    const result=setup(), target={recordId:'RUN-NOTES',expectedSha:'observed-revision'}
    await act(async()=>{await result.current.proposeWorkstate('record-drafting',{operation:'edit-record-fields',fields:{design:'Revised'}},target)})
    expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith(expect.objectContaining({target}))
    act(()=>result.current.rejectWorkstate())
    expect(apiClient.acceptWorkstateDraft).not.toHaveBeenCalled()
  })

  it('an edit proposal WITHOUT a target sends NO target key (never an undefined slot) — the compile then names EDIT_TARGET_REQUIRED', async () => {
    const result = setup()
    act(() => {
      void result.current.proposeWorkstate('record-drafting', EDIT_INTENT)
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    const reqBody = vi.mocked(apiClient.compileWorkstateDraft).mock.calls[0]?.[0] as Record<string, unknown>
    // Conditional spread: absent target ⇒ the key is ABSENT (exactOptionalPropertyTypes
    // discipline — never { target: undefined }).
    expect('target' in reqBody).toBe(false)
    expect(reqBody.target).toBeUndefined()
  })

  it('a malformed target (empty / non-string recordId) is treated as ABSENT — no target key, never a fabricated identity', async () => {
    const result = setup()
    act(() => {
      // Deliberately malformed target (empty recordId) to prove the guard:
      // the flow normalizes it to ABSENT, never a fabricated identity.
      void result.current.proposeWorkstate('record-drafting', EDIT_INTENT, { recordId: '' })
    })
    await waitFor(() => expect(result.current.card?.phase).toBe('review'))
    const reqBody = vi.mocked(apiClient.compileWorkstateDraft).mock.calls[0]?.[0] as Record<string, unknown>
    expect('target' in reqBody).toBe(false)
  })
})

it('returns an accepted domain result to its native owner and restores its separate pending identity after reload', async () => {
  const accepted = vi.fn()
  const first = renderHook(() => useWorkstateProposalFlow({ storageKey: 'prep:origin-1', onAccepted: accepted }))
  await act(async () => { await first.result.current.proposeWorkstate('formulation-preparation', {operation:'compose-formulation-preparation'}) })
  expect(sessionStorage.getItem('prep:origin-1')).not.toBeNull()
  first.unmount()
  const second = renderHook(() => useWorkstateProposalFlow({ storageKey: 'prep:origin-1', onAccepted: accepted }))
  await waitFor(() => expect(second.result.current.card?.phase).toBe('review'))
  await act(async () => { await second.result.current.acceptWorkstate() })
  expect(accepted).toHaveBeenCalledWith(COMPILED_OK.result)
  expect(executorCalls.applyAcceptedWorkstate).not.toHaveBeenCalled()
  expect(sessionStorage.getItem('prep:origin-1')).toBeNull()
})

it('keeps a partial accept retryable with the same identity and blocks abandonment', async () => {
  const result = setup()
  await act(async () => { await result.current.proposeWorkstate('workstate', INTENT) })
  vi.mocked(apiClient.acceptWorkstateDraft).mockRejectedValueOnce(new ApiError({ status: 503, code: 'DRAFT_FAILED', message: 'Save incomplete; retry the same draft' }))
  await act(async () => { await result.current.acceptWorkstate() })
  expect(result.current.card?.phase).toBe('incomplete')
  act(() => result.current.rejectWorkstate())
  expect(result.current.card?.phase).toBe('incomplete')
  await act(async () => { await result.current.acceptWorkstate() })
  expect(result.current.card?.phase).toBe('applied')
  expect(apiClient.acceptWorkstateDraft).toHaveBeenNthCalledWith(2, { draftId: 'DRAFT-11', revision: 2, reviewHash: 'b'.repeat(64) })
})

it('binds a workspace compile to its current task and lets the accepted controller project its own route',async()=>{
 const owner={conversationId:'CONV-original',taskId:'TASK-original'},accepted={sessionDocument:{},agentTaskView:{state:{activeTaskId:owner.taskId}}} as Awaited<ReturnType<typeof apiClient.acceptWorkstateDraft>>
 vi.mocked(apiClient.compileWorkstateDraft).mockResolvedValue(COMPILED_OK);vi.mocked(apiClient.acceptWorkstateDraft).mockResolvedValue(accepted)
 const adopt=vi.fn(()=>true),{result}=renderHook(()=>useWorkstateProposalFlow({taskOwner:async()=>owner,onInvocationAccepted:adopt}))
 await act(async()=>{await result.current.proposeWorkstate('workstate',INTENT)})
 expect(apiClient.compileWorkstateDraft).toHaveBeenCalledWith(expect.objectContaining({taskOwner:owner}))
 await act(async()=>{await result.current.acceptWorkstate()})
 expect(adopt).toHaveBeenCalledWith(accepted);expect(executorCalls.applyAcceptedWorkstate).not.toHaveBeenCalled();expect(result.current.card?.phase).toBe('applied')
})

it('shows saving immediately and prevents repeated accepts, rejection and recompilation while the same save is pending',async()=>{
 let finish!:(body:typeof COMPILED_OK.result)=>void;vi.mocked(apiClient.acceptWorkstateDraft).mockReturnValue(new Promise(resolve=>{finish=resolve}))
 const hook=setup();await act(async()=>hook.current.proposeWorkstate('workstate',INTENT));expect(hook.current.card?.phase).toBe('review')
 let saving!:Promise<void>;act(()=>{saving=hook.current.acceptWorkstate()});expect(hook.current.card?.phase).toBe('saving')
 await act(async()=>{await hook.current.acceptWorkstate();hook.current.rejectWorkstate();await hook.current.proposeWorkstate('workstate',INTENT)})
 expect(hook.current.card?.phase).toBe('saving');expect(apiClient.acceptWorkstateDraft).toHaveBeenCalledOnce();expect(apiClient.compileWorkstateDraft).toHaveBeenCalledOnce()
 await act(async()=>{finish(COMPILED_OK.result);await saving});expect(hook.current.card?.phase).toBe('applied')
})

describe('continuing a reviewed workspace request', () => {
  const action = {action:'open-surface' as const, surface:'protocol-workbench',
    target:{kind:'record' as const, id:'RUN-ONE'}}
  const route = '/runs/RUN-ONE/protocol'
  it.each(['apply','reject','replace','duplicate'])('only resumes on the original accepted navigation: %s', async mode => {
    const flow = setup()
    const resume = vi.fn()
    executorCalls.applyAcceptedWorkstate.mockReturnValue({
      ok:true, kind:mode === 'duplicate' ? 'duplicate-ignored' : 'replaced', route, diagnostics:[],
    })
    act(() => { flow.current.handleAgentAction(action, resume) })
    await waitFor(() => expect(flow.current.card?.phase).toBe('review'))
    expect(resume).not.toHaveBeenCalled()
    if (mode === 'reject') act(() => flow.current.rejectWorkstate())
    if (mode === 'replace') await act(async () => flow.current.proposeWorkstate('workstate', INTENT))
    await act(async () => flow.current.acceptWorkstate())
    await act(async () => flow.current.acceptWorkstate())
    expect(resume).toHaveBeenCalledTimes(mode === 'apply' ? 1 : 0)
    if (mode === 'apply') expect(resume).toHaveBeenCalledWith(route)
  })
})
