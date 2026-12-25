/**
 * L2-P1-CREATE-RECORD-LANDS-1 u1recordsdraft — RED-first: a create_record turn
 * carrying ONLY recordCreations (zero events) must reach the deck's proposal
 * review surface as a staged preview, not dead-end in the events-only
 * emptiness guard (gate PROMPT1-GATE-20261114T051016Z, finding R1-13). ONE data
 * path (draft -> preview -> modal): carry result.recordCreations verbatim
 * (buildPreviewFromDraft already forwards them, draftPreview.ts:487;
 * ProposedGraphModal.tsx:152 already lists them — no re-derivation, no second
 * channel). "Proposal != commitment": this unit only STAGES the preview.
 */
import { renderHook, waitFor } from '@testing-library/react'
import type { AiContext } from '../../types/aiContext'
import type { EventEditorState } from '../EventEditorContext'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAiChat } from '../../shared/hooks/useAiChat'
import { useDeckGhostMount } from './useDeckGhostMount'

vi.mock('../../shared/api/aiClient', () => ({
  streamAssist: vi.fn(),
  getAiHealth: vi.fn().mockResolvedValue({ available: true }),
}))
vi.mock('../../shared/api/aiThreadClient', () => ({
  getThread: vi.fn().mockRejectedValue(new Error('no thread')),
  appendThreadMessage: vi.fn().mockResolvedValue(undefined),
  promoteThread: vi.fn().mockResolvedValue(undefined),
  listThreads: vi.fn(async () => ({ threads: [] })),
}))
vi.mock('../../shared/api/client', () => ({
  apiClient: { getRecord: vi.fn(), getPromptTemplate: vi.fn().mockResolvedValue({ error: 'not found' }) },
}))
vi.mock('../../shared/ai/useWorkstateProposalFlow', () => ({
  useWorkstateProposalFlow: () => ({
    card: null, proposeWorkstate: vi.fn(), acceptWorkstate: vi.fn(), rejectWorkstate: vi.fn(), handleAgentAction: vi.fn(),
  }),
}))

// The prompt-1 plate (R1-13): a labware record that does not exist yet.
const A58941 = { kind: 'labware', name: 'Thermo A58941 96-well deepwell' }
const setPreview = vi.fn()
const clearPreview = vi.fn()

vi.mock('../EventEditorContext', () => ({
  useEventEditor: () => ({
    state: {
      platforms: [{ id: 'manual', variants: [{ id: 'manual_single_plate', slots: [], sideLawn: {} }] }], platformId: 'manual', variantId: 'manual_single_plate',
      labwares: {}, equipments: {}, placements: [], events: [], preview: null,
      runId: 'RUN-1', eventGraphId: 'EG-1', focusPlacementId: null, selection: null,
    } as unknown as EventEditorState,
    actions: { setPreview, clearPreview },
  }),
}))

const aiContext: AiContext = { surface: 'event-editor', summary: 'Test summary', surfaceContext: {} }

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useDeckGhostMount — a records-only draft stages the preview (RED at base: the early return drops it)', () => {
  it('stages a proposed bench device alongside its equipment question without generating events', async () => {
    const { streamAssist } = await import('../../shared/api/aiClient')
    ;(streamAssist as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      yield {
        type: 'done',
        result: {
          success: true, events: [],
          recordCreations: [{ kind: 'equipment', name: 'Bench device', handle: 'eq-device' }],
          alsoPlace: { surface: 'lawn' },
          clarificationRequests: [{ id: 'equipment-1', kind: 'equipment', menuProvider: '/e', prompt: 'Choose equipment' }],
        },
      }
    })
    const { result } = renderHook(() => {
      const { onProposalDrafted } = useDeckGhostMount()
      return useAiChat({ aiContext, onAcceptEvent: vi.fn(), onAddLabwareFromRecord: vi.fn(), onProposalDrafted })
    })
    void result.current.sendPrompt('Implement step 1')
    await waitFor(() => expect(setPreview).toHaveBeenCalledTimes(1))
    const staged = setPreview.mock.calls[0][0]
    expect(staged.previewPlacements).toMatchObject([{ entityKind: 'equipment', location: { kind: 'lawn' } }])
    expect(Object.values(staged.previewEquipments)).toMatchObject([{ proposedRecord: true }])
    expect(staged.previewEvents).toEqual([])
  })

  it('onProposalDrafted with recordCreations and zero events calls setPreview and carries the name verbatim', () => {
    const { result } = renderHook(() => useDeckGhostMount())
    result.current.onProposalDrafted({
      events: [],
      labwareAdditions: [],
      recordCreations: [A58941],
      prompt: 'Create the 96-well deepwell plate we just received',
    } as never)
    // At base the early return (no placements, no events) makes the call never
    // happen: a records-only draft is dropped one line before it becomes visible.
    expect(setPreview).toHaveBeenCalledTimes(1)
    const staged = setPreview.mock.calls[0][0] as {
      recordCreations?: { name: string }[]
      previewEvents: unknown[]
      previewPlacements: unknown[]
      sourcePrompt: string
    }
    expect(staged.recordCreations?.[0]?.name).toBe(A58941.name)
    expect(staged.previewEvents).toHaveLength(0)
    expect(staged.previewPlacements).toHaveLength(0)
    expect(staged.sourcePrompt).toBe('Create the 96-well deepwell plate we just received')
  })
})

describe('useAiChat — a records-only done hands recordCreations to the draft and skips the empty-success wall/bubble', () => {
  it('done with recordCreations + zero events: the draft carries them verbatim; no wall, no bubble', async () => {
    const { streamAssist } = await import('../../shared/api/aiClient')
    const onProposalDrafted = vi.fn()
    // Same mocked-streamAssist idiom as useAiChat.recordDraft.empty.test.ts.
    ;(streamAssist as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      yield { type: 'done', result: { success: true, events: [], notes: [], recordCreations: [A58941] } }
    })
    const { result } = renderHook(() =>
      useAiChat({ aiContext, onAcceptEvent: vi.fn(), onAddLabwareFromRecord: vi.fn(), onProposalDrafted }),
    )
    void result.current.sendPrompt('Create the A58941 deepwell')
    // (a) the draft reaches the deck surface carrying the creations VERBATIM.
    await waitFor(() => {
      expect(onProposalDrafted).toHaveBeenCalledTimes(1)
    })
    const draft = onProposalDrafted.mock.calls[0][0] as {
      events: unknown[]
      recordCreations?: { kind: string; name: string }[]
    }
    expect(draft.events).toEqual([])
    expect(draft.recordCreations?.[0]?.name).toBe(A58941.name)
    expect(draft.recordCreations?.[0]?.kind).toBe('labware')
    await waitFor(() => {
      expect(result.current.isStreaming).toBe(false)
    })
    // (b) the events-only emptiness guard must NOT fire beside a staged
    // creations-only preview: no "Draft produced no events" wall ...
    expect(result.current.honestWall).toBeNull()
    // ... and no "did not propose any changes" bubble.
    expect(
      result.current.messages.some(
        (m) => m.role === 'system' && m.content === 'AI completed the task but did not propose any changes.',
      ),
    ).toBe(false)
  })
})
