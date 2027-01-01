// @vitest-environment jsdom
import {expect,it} from 'vitest'
import {render,screen,cleanup} from '@testing-library/react'
import {computeLabwareStates} from './eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
import {WellTooltip} from '../../event-editor/focus/WellTooltip'
it('preserves 10,000 cells and correct final fluid shares in a well with prior medium, with source density marked assumed',()=>{
 const events=[
  {eventId:'medium',event_type:'add_material',details:{labwareId:'plate',wells:['A2'],volume:{value:100,unit:'uL'},vendor_product_ref:{kind:'record',type:'vendor-product',id:'VPR-medium',label:'Medium'},composition_snapshot:[{componentRef:{kind:'record',type:'vendor-product',id:'VPR-medium',label:'Medium'},role:'other'}]}},
  {eventId:'seed',event_type:'add_material',details:{labwareId:'plate',wells:['A2'],volume:{value:10000/483,unit:'uL'},material_instance_ref:{kind:'record',type:'material-instance',id:'MINST-cells',label:'Cells in carrier'},count:10000,counter_density:{value:483,unit:'cells/uL',basis:'count_per_volume'},counter_density_origin:'assumed',cell_growth_mode:'adherent',composition_snapshot:[
   {componentRef:{kind:'record',type:'vendor-product',id:'VPR-trypsin',label:'Trypsin'},role:'solvent',concentration:{value:50,unit:'% v/v',basis:'volume_fraction'}},
   {componentRef:{kind:'record',type:'vendor-product',id:'VPR-medium',label:'Medium'},role:'buffer_component',concentration:{value:45,unit:'% v/v',basis:'volume_fraction'}},
   {componentRef:{kind:'record',type:'vendor-product',id:'VPR-serum',label:'Serum'},role:'additive',concentration:{value:5,unit:'% v/v',basis:'volume_fraction'}},
   {componentRef:{kind:'record',type:'material',id:'MAT-cells',label:'Cells'},role:'cells',concentration:{value:483,unit:'cells/uL',basis:'count_per_volume'}},
  ]}},
 ] as PlateEvent[]
 const state=computeLabwareStates(events,new Map([['plate',createLabware('plate_96','plate')]])).get('plate')!.get('A2')!
 expect(state.volume_uL).toBeCloseTo(100+10000/483,10)
 const cell=state.materials.find(row=>row.role==='cells')!;expect(cell.count).toBe(10000)
 const medium=state.materials.filter(row=>row.materialRef==='Medium');expect(medium).toHaveLength(1)
 expect(medium[0]?.concentration?.value).toBeCloseTo((100+0.45*10000/483)/state.volume_uL*100,5)
 expect(state.components.filter(row=>row.materialRef==='Medium')).toHaveLength(2)
 render(<WellTooltip wellId="A2" state={state} clientX={20} clientY={20} />)
 const text=screen.getByRole('tooltip').textContent!;expect(text).toContain('10,000');expect(text).toContain('assumed');expect(text).not.toContain('absolute, unverified')
 cleanup()
})
