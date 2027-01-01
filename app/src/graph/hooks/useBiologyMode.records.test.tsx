import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiClient, type MeasurementContextRecord, type WellRoleAssignmentRecord } from '../../shared/api/client'
import { useBiologyMode } from './useBiologyMode'

beforeEach(() => {
  vi.spyOn(apiClient, 'listMeasurementContexts').mockResolvedValue({ items: [] })
  vi.spyOn(apiClient, 'listWellGroups').mockResolvedValue({ items: [] })
  vi.spyOn(apiClient, 'createMeasurementContext').mockResolvedValue({ success: true, measurementContextId: 'unexpected' })
  vi.spyOn(apiClient, 'listWellRoleAssignments').mockResolvedValue({ items: [] })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('biology views project existing records', () => {
  it('does not invent a plate reader or ROS context when a plate has no measurement contexts', async () => {
    const { result } = renderHook(() => useBiologyMode({ sourceLabwareId: 'PLATE-1' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.activeContext).toBeNull()
    expect(result.current.creatingContext).toBe(false)
    expect(apiClient.createMeasurementContext).not.toHaveBeenCalled()
  })
  it('shows revised meaning without retaining a superseded role on the plate', async () => {
    const readout = { kind: 'record', type: 'readout-definition', id: 'RDEF-ROS' }
    vi.mocked(apiClient.listMeasurementContexts).mockResolvedValue({ items: [{ id: 'MCTX-ROS', readout_def_refs: [readout] }] as MeasurementContextRecord[] })
    const prior = { id: 'WRA-old', role_type: 'positive_control', readout_def_ref: readout,
      subject_refs: [{ kind: 'record', type: 'well-selection', id: 'PLATE-1#A1' }] } as WellRoleAssignmentRecord
    const current = { ...prior, id: 'WRA-current', role_type: 'sample', justification: 'Reviewed as an experimental condition.',
      supersedes_ref: { kind: 'record', type: 'well-role-assignment', id: prior.id } } as WellRoleAssignmentRecord
    vi.mocked(apiClient.listWellRoleAssignments).mockResolvedValue({ items: [prior, current] })
    const { result } = renderHook(() => useBiologyMode({ sourceLabwareId: 'PLATE-1' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.leftOverlayEntries).toEqual([expect.objectContaining({ wellId: 'A1', label: 'sample' })])
    expect(result.current.assignmentsByWell['PLATE-1#A1']).toEqual([expect.objectContaining({ roleType: 'sample', biologicalIntent: current.justification })])
    expect(result.current.totalAssignmentCount).toBe(1)
  })
  it('leaves the overlay undecorated when several readouts have no explicit focus', async () => {
    vi.mocked(apiClient.listMeasurementContexts).mockResolvedValue({ items: [{ id: 'MCTX-multi', readout_def_refs: [
      { kind: 'record', type: 'readout-definition', id: 'RDEF-ROS' }, { kind: 'record', type: 'readout-definition', id: 'RDEF-MORPH' },
    ] }] as MeasurementContextRecord[] })
    vi.mocked(apiClient.listWellRoleAssignments).mockResolvedValue({ items: [{ id: 'WRA-ros', role_type: 'positive_control',
      readout_def_ref: { kind: 'record', type: 'readout-definition', id: 'RDEF-ROS' },
      subject_refs: [{ kind: 'record', type: 'well-selection', id: 'PLATE-1#A1' }],
    }] as WellRoleAssignmentRecord[] })
    const { result } = renderHook(() => useBiologyMode({ sourceLabwareId: 'PLATE-1' }))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.leftOverlayEntries).toEqual([])
    expect(result.current.assignmentsByWell).toEqual({})
  })
})
