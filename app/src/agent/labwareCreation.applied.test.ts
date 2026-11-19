import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../shared/api/client'
import { ApiError } from '../shared/api/errors'
import { appliedLabwareGraph } from './labwareCreation'

afterEach(() => { vi.restoreAllMocks() })

it('requires both a saved placement and its matching instance to report completion', async () => {
  const attempt = 'test-attempt'
  const records = new Map<string, Record<string, unknown>>([
    ['LAB-INST-test', { kind: 'labware-instance', labwareId: 'LW-test', vendorProductRef: { id: 'VPR-test' } }],
  ])
  vi.spyOn(apiClient, 'getRecord').mockImplementation(async id => {
    if (!records.has(id)) throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'No fixture record.' })
    return { recordId: id, schemaId: 'fixture', payload: records.get(id)! }
  })
  // A crash after instance creation has not applied the graph yet.
  expect(await appliedLabwareGraph(attempt)).toBeNull()
  records.set('EVG-test-attempt', { kind: 'event-graph', labwares: [{ labwareId: 'placed', instanceRecordId: 'LAB-INST-test',
    productBinding: { creationRequest: attempt, definitionId: 'LW-test', productId: 'VPR-test' } }],
    editorLayout: { placements: [{ labwareId: 'placed' }] } })
  expect(await appliedLabwareGraph(attempt)).toBe('EVG-test-attempt')
  records.set('LAB-INST-test', { kind: 'labware-instance', labwareId: 'LW-other', vendorProductRef: { id: 'VPR-test' } })
  expect(await appliedLabwareGraph(attempt)).toBeNull()
})
