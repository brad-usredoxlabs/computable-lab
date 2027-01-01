// @vitest-environment node
import {expect,it} from 'vitest'
import {computeLabwareStates} from './eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
it('dilutes the active compound and displays the carrier share from a prepared stock without losing its physical identity',()=>{
 const labware=createLabware('plate_96','plate')
 const addresses='ABCDEFGH'.split('').flatMap(row=>[2,3,4,5].map(col=>`${row}${col}`))
 const targets=addresses.filter(well=>'EFGH'.includes(well[0]))
 const events:PlateEvent[]=[
  {eventId:'medium',event_type:'add_material',details:{labwareId:'plate',wells:addresses,material_ref:{kind:'record',type:'material',id:'medium',label:'Medium'},volume:{value:100,unit:'uL'}}},
  {eventId:'stock',event_type:'add_material',details:{labwareId:'plate',wells:targets,material_instance_ref:{kind:'record',type:'material-instance',id:'stock-instance',label:'Stock'},volume:{value:1,unit:'uL'},composition_snapshot:[
   {componentRef:{kind:'record',type:'material',id:'compound',label:'Compound'},role:'solute',concentration:{value:1,unit:'mM',basis:'molar'}},
   {componentRef:{kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'Solvent'},role:'solvent'},
  ]}},
 ] as PlateEvent[]
 const states=computeLabwareStates(events,new Map([['plate',labware]])).get('plate')!
 for(const address of addresses){
  const state=states.get(address)!
  expect(state.volume_uL).toBe(targets.includes(address)?101:100)
  if(!targets.includes(address)){expect(state.materials).toHaveLength(1);continue}
  const compound=state.materials.find(material=>material.role==='solute')!
  const solvent=state.materials.find(material=>material.role==='solvent')!
  expect(compound.concentration?.value).toBeCloseTo(1/101,6)
  expect(compound.concentration?.unit).toBe('mM')
  expect(compound.materialInstanceRef).toBe('stock-instance')
  expect(solvent.fractionOfMixture).toContain('0.99 %')
 }
})
