import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAiChat, type AiProposalDraft } from './useAiChat'
import { streamAssist } from '../api/aiClient'
import { apiClient } from '../api/client'
import { mintPlacedLabwareInstances } from '../../event-editor/deck/labwareInstanceMint'
import { buildPreviewFromDraft } from '../../event-editor/right-pane/ai/draftPreview'

vi.mock('../api/aiClient', () => ({ streamAssist: vi.fn(), getAiHealth: vi.fn().mockResolvedValue({ available: true }) }))
vi.mock('../api/aiThreadClient', () => ({ getThread: vi.fn().mockRejectedValue(new Error('no thread')), appendThreadMessage: vi.fn().mockResolvedValue(undefined) }))
vi.mock('../api/client', () => ({ apiClient: { getRecord: vi.fn(), getPromptTemplate: vi.fn().mockResolvedValue({ error: 'not found' }) } }))

const definition = {
  kind: 'labware-definition', recordId: 'lbw-def-generic-96-well-plate',
  id: 'generic/96_well_plate@v1', display_name: 'Generic 96-Well Plate',
  topology: { addressing: 'grid', rows: 8, columns: 12, well_pitch_mm: 9 },
  capacity: { max_well_volume_uL: 350, min_working_volume_uL: 10 },
  render_hints: { profile: 'plate' }, legacy_labware_types: ['plate_96'],
}

describe('chat result to run deck preview', () => {
  it('projects two resolved names for one definition into one plate with all 48 DMEM additions', async () => {
    vi.mocked(apiClient.getRecord).mockResolvedValue({
      recordId: definition.recordId, payload: definition, meta: { contentSha: 'definition-r1' },
    } as never)
    const additions = [...'ABCDEFGH'].flatMap(row => Array.from({ length: 6 }, (_, column) => {
      const well = `${row}${column + 1}`
      return {
        eventId: `dmem-${well}`, event_type: 'add_material', labwareId: definition.recordId,
        details: { labwareId: definition.recordId, well, wells: [well], volume: { value: 100, unit: 'uL' }, material: 'DMEM' },
      }
    }))
    const events = [
      { eventId: 'create-one-plate', event_type: 'create_container', details: { slot: 'target', labwareType: '96-well-plate' } },
      ...additions,
    ]
    const drafted = vi.fn((draft: AiProposalDraft) => buildPreviewFromDraft({
      ...draft, labwareRequirements: [], existingLabwares: {}, existingPlacements: [],
      platform: { id: 'manual', label: 'Manual', allowedVocabIds: [], defaultVariant: 'manual', toolTypeIds: [], modules: [], variants: [] },
      variant: { id: 'manual', title: 'Manual', slots: [], surface: { kind: 'lawn', widthMm: 400, heightMm: 300 } },
    } as Parameters<typeof buildPreviewFromDraft>[0]))
    const { result } = renderHook(() => useAiChat({
      aiContext: { surface: 'event-editor', summary: 'Empty run', surfaceContext: { runId: 'RUN-alias-regression' } },
      onProposalDrafted: drafted,
    }))
    await act(async () => {
      await result.current.receiveTaskContinuation!({
        deliveryId: 'resolved-plate-reply', prompt: 'Add a plate and 100 uL DMEM in A1:H6',
        originRecordRevisions: [{
          record_id: 'RUN-alias-regression', revision: 'original-run',
          placementSnapshot: { kind: 'run', recordId: 'RUN-alias-regression', status: 'planned' },
        }],
        result: {
          success: true, events, resolvedLabwares: [
            { hint: '96-well plate', recordId: definition.recordId, title: '96-well plate' },
            { hint: 'Generic 96-Well Plate', recordId: definition.recordId, title: 'Generic 96-Well Plate' },
          ],
        },
      } as never, { conversationId: 'CNV-alias', taskId: 'TASK-alias' })
    })
    const { preview } = drafted.mock.results[0]!.value as ReturnType<typeof buildPreviewFromDraft>
    expect(preview.previewPlacements).toHaveLength(1)
    const placement = preview.previewPlacements[0]!
    const vessel = preview.previewLabwares[placement.labwareId]!
    expect(vessel.placementRequestId).toMatch(/-0$/)
    expect(preview.previewEvents).toHaveLength(49)
    for (const event of preview.previewEvents) {
      expect(event.details).toMatchObject({ labwareId: placement.labwareId })
    }
    const filled = preview.previewEvents.filter(event => event.event_type === 'add_material')
    expect(filled).toHaveLength(48)
    expect(filled).toMatchObject(additions.map(event => ({
      ...event, labwareId: placement.labwareId,
      details: { ...event.details, labwareId: placement.labwareId },
    })))
    expect(preview.resolvedLabwares).toHaveLength(2) // Keep both noun bindings for review.
    const createRecord = vi.fn().mockResolvedValue({})
    await mintPlacedLabwareInstances({ previewLabwares: preview.previewLabwares, materialized: [], createRecord })
    expect(createRecord).toHaveBeenCalledTimes(1)
  })
  it('follows the selected product to its definition and retains both identities on Apply', async () => {
    const creationRequest = '3fab0673-a9f5-51d1-a4f1-3485cfc77c5d'
    const productId = 'VPR-THERMO-A58941'
    const definitionId = 'LW-6CDE'
    const geometry = {
      ...definition, recordId: definitionId, id: definitionId, display_name: 'Imaging plate',
      topology: { addressing: 'grid', rows: 16, columns: 24 },
    }
    vi.mocked(apiClient.getRecord).mockImplementation(async id => ({
      recordId: id, meta: { contentSha: 'r1' },
      payload: id === productId
        ? { kind: 'vendor-product', catalog_number: 'A58941', labware_definition_ref: { kind: 'record', id: definitionId } }
        : geometry,
    }) as never)
    vi.mocked(streamAssist).mockImplementation(async function* () {
      yield { type: 'done', result: { success: true,
        events: [{ eventId: 'place-product', event_type: 'create_container', details: {} }],
        labwareAdditions: [{ recordId: productId }],
        resolvedLabwares: [{ recordId: productId }],
      } } as never
    })
    const onProposalDrafted = vi.fn((draft: AiProposalDraft) => buildPreviewFromDraft({
      ...draft, labwareRequirements: [], existingLabwares: {},
      platform: { id: 'manual', label: 'Manual', allowedVocabIds: [], defaultVariant: 'manual', toolTypeIds: [], modules: [], variants: [] },
      variant: { id: 'manual', title: 'Manual', slots: [], surface: { kind: 'lawn', widthMm: 400, heightMm: 300 } },
    } as Parameters<typeof buildPreviewFromDraft>[0]))
    const { result } = renderHook(() => useAiChat({
      aiContext: { surface: 'event-editor', summary: 'Run deck', surfaceContext: { runId: 'RUN-product' }, editorMode: 'deck' },
      onProposalDrafted,
    }))
    await act(async () => { await result.current.sendPrompt('Place the Thermo A58941 plate on the deck.', undefined, {
      labwareReturn: { productId, productRevision: 'r1', definitionId, definitionRevision: 'r1', creationRequest },
    }) })
    const { preview } = onProposalDrafted.mock.results[0]!.value
    expect(preview.previewPlacements).toHaveLength(1)
    expect(preview.previewPlacements[0]?.labwareId).toBe(`lbw-placed-${creationRequest}`)
    expect(preview.previewEvents[0]?.details).toMatchObject({ labwareId: `lbw-placed-${creationRequest}` })
    const vessel = preview.previewLabwares[preview.previewPlacements[0]!.labwareId]
    expect(vessel).toMatchObject({ sourceRecordId: definitionId, productBinding: { productId, productRevision: 'r1', definitionId, definitionRevision: 'r1' }, addressing: { rows: 16, columns: 24 } })
    const createRecord = vi.fn().mockResolvedValue({})
    await mintPlacedLabwareInstances({ previewLabwares: preview.previewLabwares, materialized: [], createRecord })
    expect(createRecord).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      labwareId: definitionId, vendorProductRef: { kind: 'record', id: productId, type: 'vendor-product' },
    }))
  })

  it('preserves the selected definition and geometry in the ghost that Apply saves', async () => {
    vi.mocked(apiClient.getRecord).mockResolvedValue({ recordId: definition.recordId, payload: definition } as never)
    vi.mocked(streamAssist).mockImplementation(async function* () {
      yield { type: 'done', result: { success: true,
        events: [{ eventId: 'place-1', event_type: 'create_container', details: { labwareType: '96-well-plate' } }],
        resolvedLabwares: [{ recordId: definition.recordId, title: definition.display_name }],
      } } as never
    })
    const onProposalDrafted = vi.fn((draft: AiProposalDraft) => buildPreviewFromDraft({
      ...draft, labwareRequirements: [], existingLabwares: {},
      platform: { id: 'manual', label: 'Manual', allowedVocabIds: ['liquid-handling/v1'], defaultVariant: 'manual', toolTypeIds: [], modules: [], variants: [] },
      variant: { id: 'manual', title: 'Manual', slots: [], surface: { kind: 'lawn', widthMm: 400, heightMm: 300 } },
    } as Parameters<typeof buildPreviewFromDraft>[0]))
    const { result } = renderHook(() => useAiChat({
      aiContext: { surface: 'event-editor', summary: 'Run deck', surfaceContext: { runId: 'RUN-generic-test' }, editorMode: 'deck' },
      onProposalDrafted,
    }))
    await act(async () => { await result.current.sendPrompt('Place a 96-well plate on the deck.') })
    expect(onProposalDrafted).toHaveBeenCalledTimes(1)
    const preview = onProposalDrafted.mock.results[0]!.value.preview
    // u2 (L2-P1-PLACE-AND-MINT-1): the resolved DEFINITION offer places under
    // its own placement identity — the definition record id names the
    // geometry (sourceRecordId), never the placement's key.
    const placement = preview.previewPlacements[0]!
    expect(placement.labwareId).not.toBe(definition.recordId)
    const labware = preview.previewLabwares[placement.labwareId]
    expect(labware?.definitionId).toBe(definition.id)
    expect(labware?.sourceRecordId).toBe(definition.recordId)
    expect(labware?.geometry.maxVolume_uL).toBe(350)
    expect(labware?.addressing.rows).toBe(8)
    expect(labware?.addressing.columns).toBe(12)
  })
})
