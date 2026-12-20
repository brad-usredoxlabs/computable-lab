/**
 * MarkAsControlPopover — the two-click, channel-bound control fast path.
 *
 * Friction laws under test (controls-and-empirical-qms.md §3.1):
 *  - blank Why/expected still saves (server records the gap);
 *  - the derived-context preview renders from the preview endpoint (GET only);
 *  - preview/cancel/dismiss perform zero record writes;
 *  - the same wells hold independent roles across two acquisition channels.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient, type ControlPatternLookupResponse, type ControlTranslationResponse, type MeasurementContextRecord, type WellContextPreviewResponse } from '../../shared/api/client'
import { MarkAsControlPopover } from './MarkAsControlPopover'

const context = (id: string, readouts: Array<{ id: string; label: string }>): MeasurementContextRecord => ({
  kind: 'measurement-context',
  id,
  name: id,
  source_ref: { kind: 'record', id: 'PLATE-1', type: 'labware' },
  equipment_ref: { kind: 'record', id: 'EQP-1', type: 'equipment' },
  readout_def_refs: readouts.map(ref => ({ kind: 'record', id: ref.id, type: 'readout-definition', label: ref.label })),
})

const FLUO_CONTEXT = context('MCTX-FLUO', [
  { id: 'RDEF-FLUO-644-665', label: 'Fluo 644/665' },
  { id: 'RDEF-FLUO-350-461', label: 'Fluo 350/461' },
])
const ABS_CONTEXT = context('MCTX-ABS', [{ id: 'RDEF-ABS-620', label: 'Abs 620 nm' }])

const previewResponse: WellContextPreviewResponse = {
  derived: {
    subjects: ['A1', 'A2'],
    eventIds: ['E1', 'E2'],
    contents: [
      { event_id: 'E1', provenance_layer: 'material', material_ref: { kind: 'record', id: 'MAT-hepg2', type: 'material', label: 'HepG2 cells' }, count: 50000, volume: { value: 100, unit: 'uL' } },
      { event_id: 'E2', provenance_layer: 'material', material_ref: { kind: 'record', id: 'MAT-rotenone', type: 'material', label: 'rotenone' }, volume: { value: 1, unit: 'uL' }, concentration: { value: 10, unit: 'uM' } },
    ],
    conditions: [
      { event_id: 'E3', kind: 'incubate', temperature: { value: 37, unit: 'C' }, duration: 'PT1H' },
    ],
    per_well_events: { A1: ['E1', 'E2', 'E3'], A2: ['E1', 'E2', 'E3'] },
    heterogeneous_wells: [],
    completeness: 'complete',
    missing: [],
  },
  versions: { 'MCTX-FLUO': 'hash' },
}

const labMemoryResponse: ControlPatternLookupResponse = {
  signature: 'abc123',
  patterns: [{
    assignmentId: 'WRA-PRIOR',
    roleFamily: 'control',
    roleType: 'positive_control',
    expectedBehavior: 'increase',
    justification: 'ROS induction positive control',
    readoutDefRef: { kind: 'record', id: 'RDEF-FLUO-644-665', type: 'readout-definition', label: 'Fluo 644/665' },
    observable: { mode: 'fluorescence', excitationNm: 644, emissionNm: 665 },
    signature: 'abc123',
    score: 1,
  }],
}

const translationResponse: ControlTranslationResponse = {
  proposal: {
    description: 'rotenone is the positive control for ROS',
    role: { roleType: 'positive_control', roleFamily: 'control' },
    targetTerm: 'ROS',
    mechanism: [
      { eventId: 'E1', label: 'HepG2 cells', role: 'cells', provenanceLayer: 'material', conceptId: 'MAT-hepg2' },
      { eventId: 'E2', label: 'rotenone', role: 'perturbation', provenanceLayer: 'material', conceptId: 'MAT-rotenone' },
    ],
    observable: {
      binding: 'spectral-match',
      channel: { id: 'RDEF-FLUO-644-665', label: 'Fluo 644/665', mode: 'fluorescence', excitationNm: 644, emissionNm: 665 },
      indicator: { name: 'CellROX Deep Red', excitationNm: 644, emissionNm: 665, eventId: 'E2' },
    },
    expectedBehavior: 'increase',
    warnings: [{ code: 'channel-mismatch', message: 'Channel mismatch: CellROX Deep Red is recorded at 644/665 but the bound channel Texas Red 595/615 is 595/615.' }],
    gaps: [],
    epistemicSources: [
      { field: 'role_type', source: 'ai-proposed-scientist-accepted' },
      { field: 'mechanism', source: 'derived-from-event-graph' },
    ],
    labMemory: [],
    signature: 'abc123',
  },
}

beforeEach(() => {
  vi.spyOn(apiClient, 'previewWellContext').mockResolvedValue(previewResponse)
  vi.spyOn(apiClient, 'createWellRoleAssignment').mockResolvedValue({ success: true, assignmentId: 'WRA-1', generatedRecordIds: [] })
  vi.spyOn(apiClient, 'listControlPatterns').mockResolvedValue(labMemoryResponse)
  vi.spyOn(apiClient, 'proposeControlTranslation').mockResolvedValue(translationResponse)
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const renderPopover = (contexts: MeasurementContextRecord[] = [FLUO_CONTEXT]) =>
  render(
    <MarkAsControlPopover labwareId="PLATE-1" selectedWells={['A1', 'A2']} contexts={contexts} onSaved={() => undefined} />,
  )

describe('MarkAsControlPopover', () => {
  it('saves with two clicks and blank Why/expected without any validation block', async () => {
    // Single-channel context: the channel auto-selects, so save is two clicks.
    renderPopover([ABS_CONTEXT])
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    const popover = await screen.findByTestId('mark-as-control-popover')
    expect(popover).toBeTruthy()
    const save = screen.getByTestId('mark-as-control-save')
    await waitFor(() => expect(save).not.toBeDisabled())
    fireEvent.click(save)
    await waitFor(() => expect(apiClient.createWellRoleAssignment).toHaveBeenCalledTimes(1))
    const body = vi.mocked(apiClient.createWellRoleAssignment).mock.calls[0]![0]
    expect(body).toMatchObject({ roleFamily: 'control', roleType: 'positive_control' })
    expect(body.justification).toBeUndefined()
    expect(body.expectedBehavior).toBeUndefined()
    expect(body.subjectRefs).toHaveLength(2)
  })

  it('renders the derived-context preview from the preview endpoint', async () => {
    renderPopover()
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    const preview = await screen.findByTestId('mark-as-control-preview')
    await waitFor(() => expect(preview).toHaveTextContent('HepG2 cells'))
    expect(preview).toHaveTextContent('rotenone')
    expect(preview).toHaveTextContent('37 C')
    expect(apiClient.previewWellContext).toHaveBeenCalledWith({ measurementContextRef: 'MCTX-FLUO', wells: ['A1', 'A2'] })
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('performs zero record writes on preview, cancel, and dismiss', async () => {
    renderPopover()
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-preview')
    fireEvent.click(screen.getByTestId('mark-as-control-cancel'))
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-popover')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('mark-as-control-popover')).toBeNull())
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('binds independent roles to the same wells across two acquisition channels', async () => {
    renderPopover([FLUO_CONTEXT, ABS_CONTEXT])
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-popover')

    // Channel 1: positive control on Fluo 644/665.
    fireEvent.change(screen.getByTestId('mark-as-control-channel'), { target: { value: 'RDEF-FLUO-644-665' } })
    fireEvent.click(screen.getByTestId('mark-as-control-save'))
    await waitFor(() => expect(apiClient.createWellRoleAssignment).toHaveBeenCalledTimes(1))

    // Channel 2 (a different context/channel): a different role on the same wells.
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-popover')
    fireEvent.change(screen.getByTestId('mark-as-control-context'), { target: { value: 'MCTX-ABS' } })
    await waitFor(() => expect(screen.getByTestId('mark-as-control-channel')).toHaveValue('RDEF-ABS-620'))
    fireEvent.change(screen.getByTestId('mark-as-control-role'), { target: { value: 'negative_control' } })
    fireEvent.click(screen.getByTestId('mark-as-control-save'))
    await waitFor(() => expect(apiClient.createWellRoleAssignment).toHaveBeenCalledTimes(2))

    const first = vi.mocked(apiClient.createWellRoleAssignment).mock.calls[0]![0]
    const second = vi.mocked(apiClient.createWellRoleAssignment).mock.calls[1]![0]
    expect(first.readoutDefRef).toMatchObject({ id: 'RDEF-FLUO-644-665' })
    expect(second.readoutDefRef).toMatchObject({ id: 'RDEF-ABS-620' })
    expect(first.roleType).toBe('positive_control')
    expect(second.roleType).toBe('negative_control')
    expect(first.measurementContextRef.id).toBe('MCTX-FLUO')
    expect(second.measurementContextRef.id).toBe('MCTX-ABS')
  })

  it('offers one-click lab-memory pre-fill when a prior matching control exists', async () => {
    renderPopover()
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    const banner = await screen.findByTestId('mark-as-control-labmemory-banner')
    expect(banner).toHaveTextContent('prior matching control')
    // One click pre-fills role/channel/expected from the prior pattern.
    fireEvent.click(screen.getByTestId('mark-as-control-labmemory-use'))
    await waitFor(() => expect(screen.getByTestId('mark-as-control-role')).toHaveValue('positive_control'))
    expect(screen.getByTestId('mark-as-control-channel')).toHaveValue('RDEF-FLUO-644-665')
    expect(screen.getByTestId('mark-as-control-expected')).toHaveValue('increase')
    expect(screen.getByTestId('mark-as-control-why')).toHaveValue('ROS induction positive control')
    // Prefill performs no record writes.
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('translates a one-sentence description into the compiled card and Accepts through the ordinary path', async () => {
    renderPopover()
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-popover')
    fireEvent.change(screen.getByTestId('mark-as-control-description'), { target: { value: 'rotenone is the positive control for ROS' } })
    fireEvent.click(screen.getByTestId('mark-as-control-translate'))
    const card = await screen.findByTestId('mark-as-control-card')
    expect(card).toHaveTextContent('Positive Control')
    expect(card).toHaveTextContent('HepG2 cells')
    expect(card).toHaveTextContent('rotenone')
    expect(card).toHaveTextContent('Fluo 644/665')
    expect(card).toHaveTextContent('CellROX Deep Red')
    expect(card).toHaveTextContent('increase')
    // The concrete channel-mismatch warning renders on the card.
    expect(screen.getByTestId('mark-as-control-card-mismatch')).toHaveTextContent('644/665')
    expect(screen.getByTestId('mark-as-control-card-mismatch')).toHaveTextContent('595/615')
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('mark-as-control-accept'))
    await waitFor(() => expect(apiClient.createWellRoleAssignment).toHaveBeenCalledTimes(1))
    const body = vi.mocked(apiClient.createWellRoleAssignment).mock.calls[0]![0]
    expect(body).toMatchObject({ roleType: 'positive_control', expectedBehavior: 'increase', justification: 'rotenone is the positive control for ROS' })
    expect(body.readoutDefRef).toMatchObject({ id: 'RDEF-FLUO-644-665' })
    expect(body.epistemicSources).toEqual(translationResponse.proposal.epistemicSources)
  })

  it('Reject restores the prior state with zero record writes', async () => {
    renderPopover()
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-popover')
    fireEvent.change(screen.getByTestId('mark-as-control-description'), { target: { value: 'rotenone is the positive control for ROS' } })
    fireEvent.click(screen.getByTestId('mark-as-control-translate'))
    await screen.findByTestId('mark-as-control-card')
    fireEvent.click(screen.getByTestId('mark-as-control-reject'))
    await waitFor(() => expect(screen.queryByTestId('mark-as-control-card')).toBeNull())
    // Prior manual state is restored: the description field is empty again.
    expect(screen.getByTestId('mark-as-control-description')).toHaveValue('')
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
  })

  it('prompts instead of inventing a channel when the context has no readout', async () => {
    renderPopover([context('MCTX-EMPTY', [])])
    fireEvent.click(screen.getByTestId('mark-as-control-trigger'))
    await screen.findByTestId('mark-as-control-no-channel')
    expect(screen.getByTestId('mark-as-control-save')).toBeDisabled()
    expect(apiClient.createWellRoleAssignment).not.toHaveBeenCalled()
  })
})