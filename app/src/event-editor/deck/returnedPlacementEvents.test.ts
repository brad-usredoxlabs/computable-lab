import {expect,it} from 'vitest'
import {bindReturnedPlacementEvents} from './returnedPlacementEvents'
import type {Labware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'

it('binds a mixed placement, fill and transfer to the new vessel while preserving the existing destination and material identities',()=>{
 const vessels={placed:{labwareId:'placed',sourceRecordId:'DEF-source',placementRequestId:'request',labwareType:'reservoir_1',productBinding:{productId:'VPR-source'}}} as unknown as Record<string,Labware>
 // SSE retains both the canonical endpoint fields and legacy display aliases.
 const events=[{eventId:'create',event_type:'create_container',details:{labwareType:'placeholder'}},{eventId:'fill',event_type:'add_material',labwareId:'DEF-source',details:{labwareId:'DEF-source',material:'DEF-source',wells:['1'],volume:{value:10000,unit:'uL'}}},{eventId:'transfer',event_type:'transfer',details:{source_labwareId:'DEF-source',source_labware:'VPR-source',dest_labwareId:'existing-plate',destination_labware:'existing-plate',source_wells:['1'],dest_wells:['A2'],volume:{value:100,unit:'uL'},channels:8}}] as unknown as PlateEvent[]
 const original=structuredClone(events),out=bindReturnedPlacementEvents(events,vessels,[{labwareId:'placed'}] as never)
 expect(out[0]!.details).toMatchObject({labwareId:'placed',labwareType:'reservoir_1'})
 expect(out[1]).toMatchObject({labwareId:'placed',details:{labwareId:'placed',material:'DEF-source',wells:['1']}})
 expect(out[2]!.details).toMatchObject({source_labwareId:'placed',source_labware:'placed',dest_labwareId:'existing-plate',destination_labware:'existing-plate',source_wells:['1'],dest_wells:['A2'],channels:8})
 expect(events).toEqual(original)
})

it('uses the unique planned vessel for a move without a create action and refuses ambiguous placements',()=>{
 const vessel={labwareId:'planned',sourceRecordId:'DEF-1'} as Labware
 const move=[{event_type:'move_labware',details:{labwareId:'DEF-1',from:'equipment:EQP-1',to:'bench'}}] as unknown as PlateEvent[]
 const placements=[{labwareId:'planned'},{labwareId:'other'}] as never
 expect(bindReturnedPlacementEvents(move,{planned:vessel},placements)[0]?.details).toMatchObject({labwareId:'planned',from:'equipment:EQP-1'})
 expect(bindReturnedPlacementEvents(move,{planned:vessel,other:{...vessel,labwareId:'other'}},placements)).toEqual(move)
})
