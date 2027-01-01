import {expect,it} from 'vitest';
import {create,recordHarness} from '../contracts/recordHarness.js';
import {compileShorthandDeterministically,parseShorthandForChat} from '../ai/shorthandChat.js';
it.each(['action','params'])('binds saved vendor-product ingredients from %s through the actual store-backed mixture compiler',async location=>{
 const h=await recordHarness();
 try{
  for(const [id,name] of [['MAT-active','Active'],['MAT-carrier','Carrier']])await create(h.ctx,'material',{kind:'material',id,name,domain:'chemical'});
  for(const [id,name,material] of [['VPR-active','Active (1000x)','MAT-active'],['VPR-carrier','Vendor Imaging Buffer','MAT-carrier']])await create(h.ctx,'vendor-product',{kind:'vendor-product',id,name,vendor:'Fixture vendor',catalog_number:id,material_ref:{kind:'record',type:'material',id:material,label:material}});
  const before=(await h.ctx.store.list()).map(record=>record.recordId).sort();
  const composition=[{material:'Active (1000x)',role:'solute',fraction:'0.1%'},{material:'Vendor Imaging Buffer',role:'solvent',fraction:'99.9%'}];
  const compiled=await compileShorthandDeterministically(parseShorthandForChat(JSON.stringify({intentId:'product-mixture',actions:[{action:'add_material',volumeUl:10000,targetWells:['A1'],...(location==='params'?{params:{composition}}:{composition})}]})),{store:h.ctx.store});
  expect(compiled?.clarifications,JSON.stringify(compiled)).toEqual([]);
  const events=compiled!.terminalArtifacts.events;
  expect(JSON.stringify(events)).toContain('VPR-active');
  expect(JSON.stringify(events)).toContain('VPR-carrier');
  expect((events[0]!.details as Record<string,unknown>).composition_snapshot).toMatchObject([
    {component_ref:{kind:'record',type:'vendor-product',id:'VPR-active'},role:'solute'},
    {component_ref:{kind:'record',type:'vendor-product',id:'VPR-carrier'},role:'solvent'},
  ]);
  expect((await h.ctx.store.list()).map(record=>record.recordId).sort()).toEqual(before);
 }finally{await h.close();}
});
