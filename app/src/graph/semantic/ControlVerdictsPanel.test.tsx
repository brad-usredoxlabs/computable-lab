/**
 * ControlVerdictsPanel unit tests (Controls Plan 2, M3).
 *
 * Friction laws under test:
 *  - the panel loads verdicts through the READ-ONLY preview endpoint only
 *    (no write method is ever called on open/expand);
 *  - channel groups render independently (same wells, two channels);
 *  - disclosure toggles with aria-expanded;
 *  - Save/publish is an explicit action calling publishControlEvaluation.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient, type ControlEvaluationPreviewResponse, type MeasurementContextRecord, type WellRoleAssignmentRecord } from '../../shared/api/client'
import { ControlVerdictsPanel } from './ControlVerdictsPanel'

const context: MeasurementContextRecord = {
  kind: 'measurement-context', id: 'MCTX-FLUO', name: 'ROS fluorescence',
  source_ref: { kind: 'record', id: 'PLATE-1', type: 'labware' },
  equipment_ref: { kind: 'record', id: 'EQP-1', type: 'equipment' },
  readout_def_refs: [
    { kind: 'record', id: 'RDEF-FLUO-644-665', type: 'readout-definition', label: 'Fluo 644/665' },
    { kind: 'record', id: 'RDEF-FLUO-350-461', type: 'readout-definition', label: 'Fluo 350/461' },
  ],
}

const assignment = (id: string, readoutId: string, roleType: string, wells: string[]): WellRoleAssignmentRecord => ({
  kind: 'well-role-assignment', id,
  measurement_context_ref: { kind: 'record', id: 'MCTX-FLUO', type: 'measurement-context' },
  subject_refs: wells.map(well => ({ kind: 'record', id: `PLATE-1#${well}`, type: 'well-selection', label: well })),
  role_family: 'control', role_type: roleType,
  readout_def_ref: { kind: 'record', id: readoutId, type: 'readout-definition' },
  expected_behavior: 'increase',
})

const evaluationFor = (assessment: 'supports' | 'refutes' | 'inconclusive', readoutId: string): ControlEvaluationPreviewResponse['evaluation'] => ({
  observable: {
    kind: 'raw-readout',
    measurementContextRef: { kind: 'record', id: 'MCTX-FLUO', type: 'measurement-context' },
    readoutDefRef: { kind: 'record', id: readoutId, type: 'readout-definition' },
  },
  roleType: 'positive_control',
  subjects: ['A1', 'A2'],
  channelKey: readoutId,
  evaluator: 'scalar-comparator',
  assessment,
  diagnostic: assessment === 'supports' ? 'expected increase: above comparator' : 'expected increase: not above comparator',
  subject: { n: 2, mean: 3300, sd: 141, cvPercent: 4.3, min: 3200, max: 3400 },
  comparator: { roleType: 'vehicle_control', channelKey: readoutId, stats: { n: 2, mean: 1025, sd: 35, cvPercent: 3.4, min: 1000, max: 1050 }, values: [] },
  foldChange: 3.22, delta: 2275, missingWells: [], coverage: 1, sourcePins: [],
  readout: { kind: 'record', id: readoutId, type: 'readout-definition', label: readoutId },
  contextRef: { kind: 'record', id: 'CTX-1', type: 'context' },
})

const previewResponse = (assessment: 'supports' | 'refutes' | 'inconclusive', readoutId: string): ControlEvaluationPreviewResponse => ({
  evaluation: evaluationFor(assessment, readoutId),
  versions: { 'MCTX-FLUO': 'hash', 'WRA-x': 'hash' },
})

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('ControlVerdictsPanel', () => {
  it('renders per-channel verdict groups and calls only the read-only preview on open', async () => {
    const preview = vi.spyOn(apiClient, 'previewControlEvaluation').mockImplementation(async body => {
      const readoutId = (body.observable as { readoutDefRef: { id: string } }).readoutDefRef.id
      return previewResponse(readoutId === 'RDEF-FLUO-644-665' ? 'supports' : 'refutes', readoutId)
    })
    const publish = vi.spyOn(apiClient, 'publishControlEvaluation')
    render(<ControlVerdictsPanel contexts={[context]} assignments={[
      assignment('WRA-1', 'RDEF-FLUO-644-665', 'positive_control', ['A1', 'A2']),
      assignment('WRA-2', 'RDEF-FLUO-350-461', 'positive_control', ['A1', 'A2']),
    ]} />)
    await waitFor(() => expect(screen.getByTestId('verdict-badge-WRA-1')).toHaveTextContent('Supports'))
    expect(screen.getByTestId('verdict-badge-WRA-2')).toHaveTextContent('Refutes')
    // Same wells, two independent channel groups.
    expect(screen.getByTestId('control-channel-group-raw-readout:RDEF-FLUO-644-665')).toBeTruthy()
    expect(screen.getByTestId('control-channel-group-raw-readout:RDEF-FLUO-350-461')).toBeTruthy()
    // Quantitative summary renders.
    expect(screen.getByTestId('verdict-summary-WRA-1')).toHaveTextContent('3.22x over vehicle control')
    expect(screen.getByTestId('verdict-summary-WRA-1')).toHaveTextContent('n=2')
    // Zero write requests: only the preview endpoint was called.
    expect(preview).toHaveBeenCalledTimes(2)
    expect(publish).not.toHaveBeenCalled()
  })

  it('expands disclosure with aria-expanded and saves evidence only on explicit action', async () => {
    vi.spyOn(apiClient, 'previewControlEvaluation').mockResolvedValue(previewResponse('supports', 'RDEF-FLUO-644-665'))
    const publish = vi.spyOn(apiClient, 'publishControlEvaluation').mockResolvedValue({ success: true, evidenceId: 'EVD-test-1', created: true, assessment: 'supports' })
    render(<ControlVerdictsPanel contexts={[context]} assignments={[assignment('WRA-1', 'RDEF-FLUO-644-665', 'positive_control', ['A1', 'A2'])]} />)
    const disclosure = await screen.findByTestId('verdict-disclosure-WRA-1')
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(disclosure)
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    // Expanded: comparator breakdown + derived context provenance visible.
    expect(screen.getByTestId('verdict-comparator-WRA-1')).toHaveTextContent('vehicle control')
    expect(screen.getByTestId('verdict-context-WRA-1')).toHaveTextContent('CTX-1')
    // Still zero writes before the explicit save.
    expect(publish).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('verdict-save-WRA-1'))
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1))
    expect(publish.mock.calls[0]![0]).toMatchObject({ assignmentId: 'WRA-1' })
    expect(await screen.findByTestId('verdict-evidence-WRA-1')).toHaveTextContent('EVD-test-1')
  })

  it('shows an empty state without control declarations', () => {
    render(<ControlVerdictsPanel contexts={[context]} assignments={[]} />)
    expect(screen.getByTestId('control-verdicts-panel')).toHaveTextContent('No control declarations')
  })
})