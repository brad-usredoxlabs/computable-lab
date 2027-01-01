import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient, type RunWorkspaceResponse } from '../../shared/api/client'
import { useResultsMode } from './useResultsMode'

const ref = (id: string, type: string) => ({ kind: 'record', id, type })
const assignment = { recordId: 'WRA-current', payload: { role_type: 'positive_control', expected_behavior: 'increase',
  subject_refs: [ref('PLATE-1#A1', 'well-selection')], readout_def_ref: ref('RDEF-MORPH', 'readout-definition') } }
const context = { recordId: 'MCTX-MORPH', payload: { kind: 'measurement-context', id: 'MCTX-MORPH', name: 'Morphology',
  source_ref: ref('PLATE-1', 'labware'), equipment_ref: ref('EQP-1', 'equipment'), readout_def_refs: [ref('RDEF-MORPH', 'readout-definition')], tags: [] } }
function workspace(current: unknown[]) {
  return { run: { recordId: 'RUN-1', payload: { kind: 'run' } }, eventGraph: null, wellGroups: [], claims: [], assertions: [], evidence: [],
    measurementContexts: [context, { ...context, recordId: 'MCTX-BIO', payload: { ...context.payload, id: 'MCTX-BIO', tags: ['context:biology'] } }],
    wellRoleAssignmentsByContext: { 'MCTX-BIO': [{ ...assignment, recordId: 'WRA-biology', payload: { ...assignment.payload, readout_def_ref: ref('RDEF-ROS', 'readout-definition') } }], 'MCTX-MORPH': current },
    measurements: [{ recordId: 'MEAS-1', payload: { kind: 'measurement', measurementContextRef: ref('MCTX-MORPH', 'measurement-context'), labwareInstanceId: 'PLATE-1',
      data: [{ well: 'A1', metric: 'intensity', value: 10000, channelId: 'TRITC' }] } }],
  } as unknown as RunWorkspaceResponse
}
beforeEach(() => {
  vi.spyOn(apiClient, 'listRecordsByKind').mockResolvedValue({ records: [], total: 0 })
  vi.spyOn(apiClient, 'listMeasurementContexts').mockResolvedValue({ items: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
const args = { runId: 'RUN-1', eventGraphId: 'EVG-1', events: [], selectedWells: [], preferredContextId: 'MCTX-MORPH' }

describe('readout-scoped expectations in Results', () => {
  it('does not copy an ROS biology-layer role into morphology', async () => {
    vi.spyOn(apiClient, 'getRunWorkspace').mockResolvedValue(workspace([]))
    const { result } = renderHook(() => useResultsMode(args))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.expectationChecks).toEqual([])
  })
  it('reports a value without certifying control success using an invented baseline or percentage', async () => {
    vi.spyOn(apiClient, 'getRunWorkspace').mockResolvedValue(workspace([assignment]))
    const { result } = renderHook(() => useResultsMode(args))
    await waitFor(() => expect(result.current.expectationChecks).toHaveLength(1))
    expect(result.current.expectationChecks[0]).toMatchObject({ status: 'info', expectedBehavior: 'increase' })
    expect(result.current.expectationChecks[0].details).toContain('10000.000')
    expect(result.current.expectationChecks[0].details).toContain('requires a declared comparison and criterion')
  })
})
