import {expect,it} from 'vitest'
import {computeLabwareStates} from './eventGraph'
import {createLabware,getLabwareWellIds} from '../../types/labware'
import type {PlateEvent} from '../../types/events'

// Numerical replay contract, not evidence of native controller/browser completion.
it('replays the dependent planned experiment without changing its prefix, other wells or cell provenance',()=>{
 const targets='ABCDEFGH'.split('').flatMap(r=>[2,3,4,5].map(c=>r+c)),treated=targets.filter(w=>'EFGH'.includes(w[0]!))
 const labwares=new Map([['plate',createLabware('plate_96','plate')],['trough',createLabware('reservoir_1','trough')]])
 const trough=getLabwareWellIds(labwares.get('trough')!)[0]!
 const component=(id:string,label:string,role:string,value?:number,unit='% v/v',basis='volume_fraction')=>({componentRef:{kind:'record',type:'vendor-product',id,label},role,...(value===undefined?{}:{concentration:{value,unit,basis}})})
 const event=(id:string,type:string,details:Record<string,unknown>)=>({eventId:id,event_type:type,details}) as PlateEvent
 const medium=component('VPR-D6429','DMEM','other'),dmso=component('MAT-DMSO','DMSO','solvent')
 const prefix=[...targets.map(w=>event('medium-'+w,'add_material',{labwareId:'plate',wells:[w],volume:{value:100,unit:'uL'},vendor_product_ref:medium.componentRef,composition_snapshot:[medium]})),...treated.map(w=>event('dose-'+w,'add_material',{labwareId:'plate',wells:[w],volume:{value:1,unit:'uL'},composition_snapshot:[component('MAT-clofibrate','clofibrate','solute',1,'mM','molar'),dmso]}))]
 const before=structuredClone(prefix),density=483,seedVolume=10000/density
 const seed=targets.map(w=>event('seed-'+w,'add_material',{labwareId:'plate',wells:[w],volume:{value:seedVolume,unit:'uL'},count:10000,counter_density:{value:density,unit:'cells/uL',basis:'count_per_volume'},counter_density_origin:'reported',cell_growth_mode:'adherent',composition_snapshot:[component('VPR-25200056','Trypsin-EDTA','solvent',50),component('VPR-D6429','DMEM','buffer_component',45),component('VPR-F4135','FBS','additive',5),{...component('MAT-HepG2','HepG2','cells',density,'cells/uL','count_per_volume'),componentRef:{kind:'record',type:'material',id:'MAT-HepG2',label:'HepG2'}}]}))
 const seeded=computeLabwareStates([...prefix,...seed],labwares).get('plate')!
 for(const well of targets){
  const s=seeded.get(well)!,volume=100+(treated.includes(well)?1:0)+seedVolume
  expect(s.volume_uL).toBeCloseTo(volume,10)
  expect(s.materials.find(m=>m.role==='cells')!.count).toBe(10000)
  expect(s.materials.find(m=>m.materialRef==='DMEM')!.concentration!.value).toBeCloseTo((100+.45*seedVolume)/volume*100,5)
  expect(s.materials.find(m=>m.materialRef==='FBS')!.concentration!.value).toBeCloseTo(.05*seedVolume/volume*100,5)
  if(treated.includes(well))expect(s.materials.find(m=>m.materialRef==='clofibrate')!.concentration!.value).toBeCloseTo(1/volume,5)
 }
 const incubate=event('incubate','incubate',{labwareId:'plate',duration:'24 hours',temperature:{value:37,unit:'C'},co2Percent:5,instrument:'EQP-INCUBATOR'})
 const remove=[event('aspirate','aspirate',{labwareId:'plate',wells:targets,growth_assumption:{doublingTimeHours:30,origin:'assumed'}}),...[1,2].map(n=>event('wash-'+n,'wash',{labwareId:'plate',wells:targets,buffer_ref:'VPR-PBS',buffer_label:'PBS',cycles:1,remove_after:true}))]
 const washedEvents=[...prefix,...seed,incubate,...remove],washed=computeLabwareStates(washedEvents,labwares).get('plate')!
 for(const well of targets){const s=washed.get(well)!;expect(s.volume_uL).toBe(0);expect(s.materials).toHaveLength(1);expect(s.materials[0]!.count).toBeCloseTo(10000*2**(24/30),8);expect(s.eventHistory.slice(-3)).toEqual(['aspirate','wash-1','wash-2'])}
 const stock=[['VPR-A59688DJ','Imaging solution',99.8],['VPR-B8209S1','Nile Red (1000x)',.1],['VPR-A3472S2','Hoechst 33342 (1000x)',.1]] as const
 const composition=event('premix','add_material',{labwareId:'trough',wells:[trough],volume:{value:10000,unit:'uL'},composition_snapshot:stock.map(([id,label,share])=>({...component(id,label,'other'),source:`${share}% of the mixture`}))})
 // This JSON round trip represents replay after composition, before transfer.
 const restored=JSON.parse(JSON.stringify([...washedEvents,composition])) as PlateEvent[]
 expect(computeLabwareStates(restored,labwares).get('trough')!.get(trough)!.volume_uL).toBe(10000)
 const transfer=event('stain','transfer',{source_labwareId:'trough',source_wells:[trough],dest_labwareId:'plate',dest_wells:targets,volume:{value:100,unit:'uL'},channels:8})
 const final=computeLabwareStates([...restored,transfer],labwares)
 expect(final.get('trough')!.get(trough)!.volume_uL).toBe(6800)
 for(const well of targets){const s=final.get('plate')!.get(well)!;expect(s.volume_uL).toBe(100);expect(s.materials.find(m=>m.role==='cells')).toEqual(washed.get(well)!.materials[0]);for(const [id] of stock)expect(s.components.some(c=>c.componentIdentity==='record:'+id)).toBe(true)}
 for(const row of 'ABCDEFGH')for(let c=1;c<=12;c++){
  const well=row+c
  if(!targets.includes(well)){
   // The whole-plate incubation belongs in its history; no untargeted
   // contents are introduced by seeding, washing or the staining transfer.
   expect(washed.get(well)!.volume_uL).toBe(0)
   expect(washed.get(well)!.materials).toEqual([])
   expect(final.get('plate')!.get(well)).toEqual(washed.get(well))
  }
 }
 expect(prefix).toEqual(before)
})
