import {expect,it} from 'vitest'
import {computeLabwareStates,getWellEvents} from './eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
const plate=createLabware('plate_96','plate1'),other=createLabware('plate_96','plate2')
const add:PlateEvent={eventId:'seed',event_type:'add_material',details:{labwareId:plate.labwareId,wells:['A2'],volume:{value:120,unit:'uL'},count:10000,material:'Cells'}}
const incubate:PlateEvent={eventId:'incubate',event_type:'incubate',details:{labwareId:plate.labwareId,duration:'24 h',temperature:{value:37,unit:'C'},co2Percent:5}}
it('projects a whole-plate incubation into every well, preserving contents and other plates without inventing growth',()=>{
 const labwares=new Map([[plate.labwareId,plate],[other.labwareId,other]])
 const before=computeLabwareStates([add],labwares).get(plate.labwareId)!.get('A2')!
 const states=computeLabwareStates([add,incubate],labwares),target=states.get(plate.labwareId)!
 expect(target.size).toBe(96)
 expect(target.get('A2')!.materials).toEqual(before.materials)
 expect(target.get('A2')!.volume_uL).toBe(120)
 expect(target.get('A2')!.incubations).toEqual([{eventId:'incubate',duration:'24 h',temperature:{value:37,unit:'C'},co2Percent:5}])
 expect(target.get('H12')!.eventHistory).toEqual(['incubate'])
 expect(getWellEvents([add,incubate],plate.labwareId,'A2',labwares).map(event=>event.eventId)).toEqual(['seed','incubate'])
 expect(states.get(other.labwareId)!.size).toBe(0)
})
it('respects an explicit well subset instead of widening it to the entire plate',()=>{
 const state=computeLabwareStates([add,{...incubate,details:{...incubate.details,wells:['A2']}}],new Map([[plate.labwareId,plate]])).get(plate.labwareId)!
 expect(state.size).toBe(1);expect(state.get('A2')!.incubations).toHaveLength(1)
})

it('does not widen an explicitly empty subset or guess a plate when multiple vessels are present',()=>{
 const labwares=new Map([[plate.labwareId,plate],[other.labwareId,other]])
 const empty={...incubate,details:{...incubate.details,wells:[]}};
 expect(computeLabwareStates([empty],labwares).get(plate.labwareId)!.size).toBe(0)
 const ambiguous={...incubate,details:{duration:'24 h'}};
 const states=computeLabwareStates([ambiguous],labwares)
 expect([...states.values()].every(state=>state.size===0)).toBe(true)
});
