// @vitest-environment node
import {expect,it} from 'vitest'
import {computeLabwareStates} from './eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
it('projects both liquid contributions without adding the carrier volume twice or changing other wells',()=>{
 const events:PlateEvent[]=[
  {eventId:'old',event_type:'add_material',details:{labwareId:'plate',wells:['A2'],volume:{value:100,unit:'uL'},material_ref:{kind:'record',id:'medium',label:'Medium'}}},
  {eventId:'mix',event_type:'add_material',details:{labwareId:'plate',wells:['A1','B1'],volume:{value:100,unit:'uL'},material_instance_ref:{kind:'record',type:'material-instance',id:'prepared-mixture',label:'Medium with serum'},composition_snapshot:[
   {componentRef:{kind:'record',id:'medium',label:'Medium'},role:'other',concentration:{value:90,unit:'% v/v',basis:'volume_fraction'}},
   {componentRef:{kind:'record',id:'serum',label:'Serum'},role:'additive',concentration:{value:10,unit:'% v/v',basis:'volume_fraction'}},
  ]}},
 ] as PlateEvent[]
 const states=computeLabwareStates(events,new Map([['plate',createLabware('plate_96','plate')]])).get('plate')!
 for(const well of ['A1','B1']){
  const state=states.get(well)!;expect(state.volume_uL).toBe(100)
  expect(state.materials.map(row=>row.concentration?.value).sort()).toEqual([10,90])
  expect(state.materials.every(row=>row.materialInstanceRef==='prepared-mixture')).toBe(true)
 }
 expect(states.get('A2')?.volume_uL).toBe(100)
 expect(states.get('A2')?.materials).toHaveLength(1)
})
