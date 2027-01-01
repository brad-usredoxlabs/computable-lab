import {expect,it} from 'vitest'
import {render,screen,cleanup} from '@testing-library/react'
import {computeLabwareStates} from './eventGraph'
import {createLabware,getLabwareWellIds} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
import {getEventSummary} from '../../types/events'
import {WellTooltip} from '../../event-editor/focus/WellTooltip'

it('conserves a common-trough mixture across 32 destinations and retains grown adherent cells',()=>{
 const targets='ABCDEFGH'.split('').flatMap(row=>[2,3,4,5].map(col=>`${row}${col}`))
 const labwares=new Map([['plate',createLabware('plate_96','plate')],['reservoir',createLabware('reservoir_1','reservoir')]])
 const sourceWell=getLabwareWellIds(labwares.get('reservoir')!)[0]!
 const existing:PlateEvent[]=[
  {eventId:'seed',event_type:'add_material',details:{labwareId:'plate',wells:targets,volume:{value:100,unit:'uL'},count:10000,cell_growth_mode:'adherent',composition_snapshot:[{componentRef:{kind:'record',type:'material',id:'MAT-cells',label:'HepG2'},role:'cells'}]}},
  {eventId:'incubate',event_type:'incubate',details:{labwareId:'plate',duration:'24 hours'}},
  {eventId:'aspirate',event_type:'aspirate',details:{labwareId:'plate',growth_assumption:{doublingTimeHours:30,origin:'assumed'}}},
 ] as PlateEvent[]
 const before=computeLabwareStates(existing,labwares)
 const components=[['VP-buffer','Imaging solution','99.8%'],['VP-nile','Nile Red (1000x)','0.1%'],['VP-hoechst','Hoechst 33342 (1000x)','0.1%']]
 const additions:PlateEvent[]=[
  {eventId:'prepare',event_type:'add_material',details:{labwareId:'reservoir',wells:[sourceWell],volume:{value:10000,unit:'uL'},composition_snapshot:components.map(([id,label,fraction])=>({componentRef:{kind:'record',type:'vendor-product',id:id!,label:label!},role:'other',source:`${fraction} of the mixture`}))}},
  {eventId:'stain',event_type:'transfer',details:{source_labwareId:'reservoir',source_wells:[sourceWell],dest_labwareId:'plate',dest_wells:targets,volume:{value:100,unit:'uL'},channels:8}},
 ] as PlateEvent[]
 const saved=structuredClone(existing)
 expect(getEventSummary(additions[1]!)).toContain('8-channel')
 const states=computeLabwareStates([...existing,...additions],labwares)
 expect(existing).toEqual(saved)
 expect(states.get('reservoir')!.get(sourceWell)!.volume_uL).toBe(6800)
 for(const well of targets){
  const state=states.get('plate')!.get(well)!
  expect(state.volume_uL).toBe(100)
  const cells=state.materials.find(row=>row.role==='cells')!
  expect(cells).toEqual(before.get('plate')!.get(well)!.materials.find(row=>row.role==='cells'))
  expect(cells.count).toBeCloseTo(10000*2**(24/30),8)
  for(const [id,label,fraction] of components){
   expect(state.components.some(row=>row.componentIdentity===`record:${id}`)).toBe(true)
   const row=state.materials.find(row=>row.materialRef===label)!
   expect(row,`${well}: ${id}`).toBeDefined()
   expect(row.fractionOfMixture).toContain(fraction!.replace('%',''))
  }
 }
 expect(states.get('plate')!.get('A1')).toEqual(before.get('plate')!.get('A1'))
 for(const row of 'ABCDEFGH')for(let col=1;col<=12;col++){
  const well=`${row}${col}`
  if(!targets.includes(well))expect(states.get('plate')!.get(well)).toEqual(before.get('plate')!.get(well))
 }
 render(<WellTooltip wellId="H5" state={states.get('plate')!.get('H5')!} clientX={10} clientY={10}/> )
 const tip=screen.getByRole('tooltip')
 expect(tip).toHaveTextContent('17,411')
 expect(tip).toHaveTextContent('99.8')
 expect(tip).toHaveTextContent('0.1')
 expect(tip).toHaveTextContent('Nile Red')
 expect(tip).toHaveTextContent('Hoechst 33342')
 cleanup()
})
