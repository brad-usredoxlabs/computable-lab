// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { adoptStagedPreview } from './deckAdoption'
import { persistAcceptedEventGraph } from '../eventGraphPersistence'

vi.mock('../eventGraphPersistence', () => ({ persistAcceptedEventGraph: vi.fn(async () => ({ eventGraphId: 'EVG-test' })) }))
vi.mock('./acceptedRecordCreations', () => ({ materializeAcceptedRecordCreations: vi.fn(async () => ({ warnings: [], materialized: [] })) }))
vi.mock('./labwareInstanceMint', () => ({ findUnplaceableLabware: () => [], mintPlacedLabwareInstances: vi.fn(async () => ({ instanceIds: [], instanceBindings: {}, warnings: [], skipped: [] })) }))
vi.mock('./acceptedOntologyBindings', () => ({ materializeAcceptedOntologyBindings: vi.fn(async () => ({})), rewriteAcceptedOntologyRefs: (events: unknown) => events }))
vi.mock('../../shared/api/client', () => ({ apiClient: { getRecord: vi.fn(async (id: string) => ({
  recordId: id, meta: { contentSha: 'r1' }, payload: id === 'VPR-test'
    ? { kind: 'vendor-product', labware_definition_ref: { kind: 'record', id: 'LW-test' } }
    : { kind: 'labware-definition' },
})) } }))

it('persists the reviewed returned vessel identity through chat Apply without the compiler placeholder type', async () => {
  const preview = {
    previewEvents: [{ eventId: 'place', event_type: 'create_container', details: { slot: 'target', labwareType: '96-well-plate' } }],
    previewLabwares: { placed: { labwareId: 'placed', sourceRecordId: 'LW-test', labwareType: 'definition',
      addressing: { type: 'grid', rows: 16, columns: 24 }, productBinding: {
        productId: 'VPR-test', productRevision: 'r1', definitionId: 'LW-test', definitionRevision: 'r1', creationRequest: 'test-attempt',
      } } },
    previewPlacements: [{ placementId: 'placement', labwareId: 'placed' }],
  }
  const commit = vi.fn()
  await adoptStagedPreview(preview as never, { eventGraphId: null, runId: 'RUN-test', events: [], labwares: {}, equipments: {}, placements: [] }, { termDecisions: {}, commit })
  const saved = vi.mocked(persistAcceptedEventGraph).mock.calls[0]![0]
  expect(saved.events[0]?.details).toMatchObject({ labwareId: 'placed', labwareType: 'definition' })
  expect(commit.mock.calls[0]?.[0][0]?.details).toMatchObject({ labwareId: 'placed' })
})

it('validates and saves a chat move using the reviewed placement, without a create event', async () => {
  const preview = {
    previewEvents: [{eventId:'move',event_type:'move_labware',details:{labwareId:'LW-test',from:'equipment:EQP-A',to:'bench'}}],
    previewLabwares:{placed:{labwareId:'placed',sourceRecordId:'LW-test',labwareType:'definition'}},
    previewPlacements:[{placementId:'p',labwareId:'placed',location:{kind:'lawn'}},
      {placementId:'e',labwareId:'device',entityKind:'equipment',location:{kind:'lawn'}}],
    previewEquipments:{device:{recordId:'EQP-A',name:'Device'}},
  }
  const state = {eventGraphId:null,runId:'RUN-test',events:[],labwares:{},equipments:{},placements:[],
    platformId:'manual',variantId:'test',platforms:[{id:'manual',variants:[{id:'test',surface:{},slots:[]}]}]}
  const commit=vi.fn()
  await adoptStagedPreview(preview as never,state as never,{termDecisions:{},commit})
  expect(commit.mock.calls[0]?.[0][0]?.details).toMatchObject({labwareId:'placed',from:'equipment:EQP-A',to:'bench'})
  expect(preview.previewEvents[0]?.details.labwareId).toBe('LW-test')
})

it('persists the same existing placement for a restored raw chat event', async () => {
  const preview = {
    previewEvents:[{eventId:'read',event_type:'read',labwareId:'LW-test',details:{labwareId:'LW-test'}}],
    previewLabwares:{},previewPlacements:[],
  }
  const origin = { protocolId:'method', revisionId:'revision', stepId:'s2', occurrenceId:'request' }
  const state = {originFor:()=>origin,eventGraphId:null,runId:'RUN-test',events:[],equipments:{},
    labwares:{placed:{labwareId:'placed',sourceRecordId:'LW-test'}},placements:[{labwareId:'placed'}]}
  const commit = vi.fn()
  await adoptStagedPreview(preview as never, state as never, {termDecisions:{},commit})
  const saved = vi.mocked(persistAcceptedEventGraph).mock.calls.at(-1)![0]
  expect(saved.events[0]).toMatchObject({labwareId:'placed',details:{labwareId:'placed'},
    stepId:'s2', planOrigin:{...origin,output:{kind:'measurement',consumerStepIds:[]}},
  })
  expect(commit.mock.calls[0]?.[0][0]).toEqual(saved.events[0])
})
