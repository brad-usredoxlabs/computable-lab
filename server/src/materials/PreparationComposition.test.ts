import { expect, it } from 'vitest';
import { buildMaterialCompositionLookup } from '../compiler/pipeline/passes/ChatbotCompilePasses.js';
import type { RecordStore } from '../store/types.js';
it('resolves prepared stock composition through its specification without treating inventory as a new compound', async () => {
  const composition=[{component_ref:{kind:'record',id:'MAT-COMPOUND',type:'material',label:'Compound'},role:'solute',concentration:{value:1,unit:'mM',basis:'molar'}},
    {component_ref:{kind:'ontology',id:'TEST:solvent',namespace:'TEST',label:'Solvent'},role:'solvent'}];
  const records=[{recordId:'MSP-STOCK',payload:{kind:'material-spec',formulation:{composition}}},
    {recordId:'MINST-STOCK',payload:{kind:'material-instance',material_spec_ref:{kind:'record',id:'MSP-STOCK'}}}];
  const store={list:async (filter:{kind:string})=>records.filter(r=>r.payload.kind===filter.kind)} as RecordStore;
  const map=await buildMaterialCompositionLookup(store);
  expect(map?.get('MINST-STOCK')).toEqual(composition);
});
