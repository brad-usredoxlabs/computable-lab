import {it,expect} from 'vitest';
import {readFile,access} from 'node:fs/promises';
import {parse} from 'yaml';
import {recordHarness} from '../contracts/recordHarness.js';
import {loadInteractionAdapters} from '../agent-runtime/InteractionAdapters.js';
import {definitions} from './PresentationRegistry.js';
it('accounts for every registered family and refuses completion while required adoption or source gaps remain',async()=>{
 const h=await recordHarness();try{
  const audit=parse(await readFile(new URL('../../../specifications/cc16-component-adoption-audit.yaml',import.meta.url),'utf8'));
  const schema='https://computable-lab.com/schema/computable-lab/workflow/component-adoption-audit.schema.yaml';
  const valid=h.ctx.validator.validate(audit,schema);expect(valid.valid,JSON.stringify(valid.errors)).toBe(true);
  const ready=audit.gaps.every((gap:any)=>gap.status==='resolved')&&audit.families.filter((family:any)=>family.required).every((family:any)=>family.implementation==='implemented'&&family.native==='verified'&&family.projection==='verified'&&family.browser==='verified'&&family.definition&&family.evidence.length);
  expect(h.ctx.validator.validate({...audit,adoption_complete:true},schema).valid).toBe(ready);
  const registry=await loadInteractionAdapters(h.ctx),ids=audit.families.map((family:any)=>family.id);
  expect(new Set(ids).size).toBe(ids.length);expect([...ids].sort()).toEqual(Object.keys(registry.adapters).sort());
  const ledger=parse(await readFile(new URL('../../../test-prompts/conversation-controller-rollout.yaml',import.meta.url),'utf8'));
  for(const item of ledger.cases)for(const adapter of item.adapters)expect(ids).toContain(adapter);
  for(const family of audit.families){
   if(family.implementation==='implemented')expect(Object.values(definitions().find(def=>def.id===family.definition)?.steps??{}).some(step=>step.adapter===family.id)).toBe(true);
   for(const evidence of family.evidence)await access(new URL('../../../'+evidence,import.meta.url));
  }
  expect(audit.families.find((family:any)=>family.id==='genomics-design')).toMatchObject({required:false,implementation:'unimplemented'});
  expect(audit.gaps.find((gap:any)=>gap.id==='image-input-and-operation')?.owner).toBe('CC-14');
 }finally{await h.close()}
});
