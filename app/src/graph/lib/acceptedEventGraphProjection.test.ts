import { describe, expect, it } from 'vitest'
import { createLabware, getLabwareWellIds } from '../../types/labware'
import type { PlateEvent } from '../../types/events'
import { buildAcceptedEventGraphProjection } from './acceptedEventGraphProjection'

describe('buildAcceptedEventGraphProjection', () => {
  it('keeps a common trough definition, capacity and actual sole address in chat context',()=>{
    const reservoir=createLabware('reservoir_1','source')
    const projection=buildAcceptedEventGraphProjection({labwares:new Map([[reservoir.labwareId,reservoir]]),events:[],vocabPackId:'general',availableVerbs:[]})
    expect(projection.labwares[0]).toMatchObject({wellIds:getLabwareWellIds(reservoir),maxVolumeUl:reservoir.geometry?.maxVolume_uL})
  })
  it('projects accepted event graph state into labware, event, selection, and well snapshots', () => {
    const plate = createLabware('plate_96', 'plate1')
    const event: PlateEvent = {
      eventId: 'evt-1',
      event_type: 'add_material',
      details: {
        labwareId: plate.labwareId,
        wells: ['A1'],
        material_ref: { kind: 'ontology', id: 'CHEBI:3750', namespace: 'CHEBI', label: 'clofibrate' },
        volume: { value: 100, unit: 'uL' },
        concentration: { value: 1, unit: 'mM' },
      },
    }

    const projection = buildAcceptedEventGraphProjection({
      labwares: new Map([[plate.labwareId, plate]]),
      events: [event],
      includeInspection: true,
      vocabPackId: 'liquid-handling/v1',
      availableVerbs: ['add_material'],
      sourceSelection: { labware: plate, selectedWells: ['A1'] },
      deckPlatform: 'manual',
      deckVariant: 'manual_single_plate',
      deckPlacements: [{ slotId: 'PLATE', labwareId: plate.labwareId }],
      deckAllowedSurfaces: ['slot'],
      deckAllowedSlots: ['PLATE'],
      focusedLabwareId: plate.labwareId,
      runId: 'RUN-1',
      eventGraphId: 'EVG-1',
    })

    expect(projection.labwares).toEqual([
      expect.objectContaining({
        labwareId: plate.labwareId,
        labwareType: 'plate_96',
        name: 'plate1',
        rows: 8,
        columns: 12,
      }),
    ])
    expect(projection.deckInspection?.plates[0]).toMatchObject({
      id: plate.labwareId, rows: 8, columns: 12,
      wells: expect.arrayContaining([expect.objectContaining({
        well: 'A1', volume_uL: 100,
        materials: [expect.objectContaining({ name: 'clofibrate', concentration: { value: 1, unit: 'mM' } })],
      })]),
    })
    expect(projection.eventSummary).toContain('Add clofibrate')
    expect(projection.selectedWells).toEqual(['A1'])
    expect(projection.sourceSelection).toEqual({
      labwareId: plate.labwareId,
      labwareName: 'plate1',
      wells: ['A1'],
    })
    expect(projection.wellStateSnapshot).toHaveLength(1)
    expect(projection.wellStateSnapshot?.[0]).toMatchObject({
      labwareId: plate.labwareId,
      wellId: 'A1',
      totalVolume_uL: 100,
      eventCount: 1,
      materials: [
        {
          label: 'clofibrate',
          volume_uL: 100,
          concentration: { value: 1, unit: 'mM' },
        },
      ],
    })
    expect(projection.runId).toBe('RUN-1')
    expect(projection.eventGraphId).toBe('EVG-1')
    expect(projection.activeDeckScope).toEqual({
      locked: true,
      runId: 'RUN-1',
      platformId: 'manual',
      variantId: 'manual_single_plate',
      allowedSurfaces: ['slot'],
      allowedSlots: ['PLATE'],
      existingLabwareIds: [plate.labwareId],
      focusedLabwareId: plate.labwareId,
    })
  })
})

it('reports component shares and earlier liquid once each in the chat snapshot', () => {
  const plate = createLabware('plate_96', 'test')
  const details = {labwareId: plate.labwareId, wells: ['A1'], volume: {value: 100, unit: 'uL'}}
  const events = [
    {eventId:'one', event_type:'add_material', details:{...details,material_ref:{kind:'record',id:'original',label:'Original'}}},
    {eventId:'two', event_type:'add_material', details:{...details,composition_snapshot:[75,25].map((value,i)=>({
      component_ref:{kind:'record',id:'part-'+i,label:'Part '+i},role:'other',concentration:{value,unit:'% v/v',basis:'volume_fraction'},
    }))}},
  ] as unknown as PlateEvent[]
  const projection = buildAcceptedEventGraphProjection({
    labwares: new Map([[plate.labwareId, plate]]), events, includeInspection:true, vocabPackId:'general', availableVerbs:[],
  })
  const well = projection.wellStateSnapshot?.[0]
  expect(well?.totalVolume_uL).toBe(200)
  expect(well?.materials.map(m=>m.volume_uL).sort((a,b)=>Number(a)-Number(b))).toEqual([25,75,100])
})

import projectionFixture from '../../../../server/src/contracts/fixtures/quantity-projection.json'
it('agrees with calculation source discovery on the shared accepted history', () => {
  const plate = {...createLabware('plate_96', 'Plate'), labwareId:'plate'}
  const projection=buildAcceptedEventGraphProjection({
    labwares:new Map([[plate.labwareId,plate]]), events:projectionFixture.events as PlateEvent[],
    vocabPackId:'general',availableVerbs:['add_material'],
  })
  expect(projection.wellStateSnapshot?.[0]).toMatchObject(projectionFixture.expected)
})
