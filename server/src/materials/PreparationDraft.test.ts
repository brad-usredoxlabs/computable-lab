import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createValidator } from '../validation/AjvValidator.js';
import { LintEngine } from '../lint/LintEngine.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createUISpecLoader, loadAllUISpecs } from '../ui/UISpecLoader.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { PolicyBundleService } from '../policy/PolicyBundleService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import type { AppContext } from '../server.js';
let ctx: AppContext, root: string;
const intent = { operation: 'compose-formulation-preparation',
  compound: { kind: 'ontology', namespace: 'TEST', id: 'TEST:compound', label: 'clofibrate' },
  solvent: { kind: 'ontology', namespace: 'TEST', id: 'TEST:solvent', label: 'dimethyl sulfoxide' },
  name: '1mM clofibrate in DMSO', concentration: { value: 1, unit: 'mM', basis: 'molar' },
  preparation: { attested: true, preparedOn: '2026-11-18T14:00:00Z', volume: { value: 1000, unit: 'uL' } },
};
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cl-preparation-'));
  const schemaDir = fileURLToPath(new URL('../../../schema', import.meta.url));
  const registry = createSchemaRegistry(), validator = createValidator();
  const loaded = await loadAllSchemas({ basePath: schemaDir, recursive: true });
  expect(loaded.errors).toEqual([]); registry.addSchemas(loaded.entries);
  for (const id of registry.getTopologicalOrder()) validator.addSchema(registry.getById(id)!.schema, id);
  const lintEngine = new LintEngine();
  for (const {name,spec} of (await loadAllLintSpecs({basePath:schemaDir,recursive:true})).specs) lintEngine.addSpec(name,spec);
  const uiSpecLoader = createUISpecLoader(); await loadAllUISpecs(uiSpecLoader,schemaDir);
  const repoAdapter = createLocalRepoAdapter({ basePath: root });
  const store = createRecordStore(repoAdapter,validator,lintEngine);
  const policyBundleService = new PolicyBundleService(); policyBundleService.loadFromDir(join(schemaDir,'core/policy-bundles'));
  ctx = {store,validator,lintEngine,schemaRegistry:registry,repoAdapter,uiSpecLoader,policyBundleService,
    authorizationService:new AuthorizationService(store),workspaceRoot:root,recordsDir:root,schemaDir} as AppContext;
});
afterAll(async () => { await rm(root,{recursive:true,force:true}); });
it('stages a distinct ontology concept, formulation, recipe and attested stock without canonical writes, then accepts once', async () => {
  const service = new FormDraftService(ctx,'USR-PREPARATION');
  const draft = await service.compile({adapter:'formulation-preparation',intent});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect((await ctx.store.list({kind:'material-instance'}))).toHaveLength(0);
  const result = await service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
  const instance = await ctx.store.get(String(result.instanceRecordId));
  const spec = await ctx.store.get(String(result.materialSpecId));
  expect(instance?.payload).toMatchObject({kind:'material-instance',volume:{value:1000,unit:'uL'},prepared_on:'2026-11-18T14:00:00Z',material_spec_ref:{id:result.materialSpecId}});
  expect(spec?.payload).toMatchObject({kind:'material-spec',formulation:{concentration:{value:1,unit:'mM'},solvent_ref:{id:'TEST:solvent'}}});
  expect((spec?.payload.formulation as {composition:unknown[]}).composition).toHaveLength(2);
  const reopened = new FormDraftService(ctx,'USR-PREPARATION');
  expect(await reopened.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})).toEqual(result);
  expect(await ctx.store.list({kind:'material-instance'})).toHaveLength(1);
});
it('blocks absent quantity, preparation attestation or preparation date before domain writes', async () => {
  for (const preparation of [{...intent.preparation,attested:false},{...intent.preparation,volume:{value:0,unit:'uL'}},{...intent.preparation,preparedOn:''}]) {
    const draft=await new FormDraftService(ctx,'USR-PREPARATION').compile({adapter:'formulation-preparation',intent:{...intent,preparation}});
    expect(draft.canAccept).toBe(false);
  }
  expect(await ctx.store.list({kind:'material-instance'})).toHaveLength(1);
});

it('rechecks a changed concept before accepting and rejects another actor',async()=>{
  const service=new FormDraftService(ctx,'USR-PREPARATION');
  const draft=await service.compile({adapter:'formulation-preparation',intent});
  const body={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash};
  await expect(new FormDraftService(ctx,'USR-OTHER').accept(body)).rejects.toThrow();
  const id=String(draft.result.materialId), record=(await ctx.store.get(id))!;
  await ctx.store.update({envelope:{...record,payload:{...record.payload,name:'Changed since review'}}});
  await expect(service.accept(body)).rejects.toThrow('Source changed');
  await ctx.store.update({envelope:record});
});
it('finishes an interrupted accept after reopening without duplicating the recipe or stock',async()=>{
  const service=new FormDraftService(ctx,'USR-PREPARATION');
  const draft=await service.compile({adapter:'formulation-preparation',intent});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  const create=ctx.store.create.bind(ctx.store);
  let interrupted=false;
  const spy=vi.spyOn(ctx.store,'create').mockImplementation(async options=>{
    if(options.envelope.payload.kind==='material-instance'&&!interrupted){interrupted=true;return {success:false,error:'Interrupted stock write'};}
    return create(options);
  });
  const body={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash};
  await expect(service.accept(body)).rejects.toThrow('Interrupted');
  spy.mockRestore();
  expect(await ctx.store.get(String(draft.result.instanceRecordId))).toBeNull();
  const result=await new FormDraftService(ctx,'USR-PREPARATION').accept(body);
  expect(result.instanceRecordId).toBe(draft.result.instanceRecordId);
  expect(await ctx.store.get(String(result.instanceRecordId))).not.toBeNull();
  expect((await ctx.store.list({kind:'recipe'})).filter(record=>record.recordId===result.recipeId)).toHaveLength(1);
});

const mixtureIntent={operation:'compose-formulation-preparation',name:'Base medium with 10% serum',
 mixtureConcept:{kind:'local',label:'Base medium with serum',unanchoredReason:'No exact ontology term selected for this locally defined mixture.'},
 synonyms:['Complete test medium'],
 components:[{ref:{kind:'ontology',namespace:'TEST',id:'TEST:medium',label:'Base medium'},role:'other',quantity:{value:9,unit:'mL'}},
 {ref:{kind:'ontology',namespace:'TEST',id:'TEST:serum',label:'Serum'},role:'additive',quantity:{value:10,unit:'% v/v'}}],
 preparation:{attested:true,preparedOn:'2026-11-18T14:00:00Z',volume:{value:10,unit:'mL'}}};
it('compiles a two-ingredient batch with separate mixture identity and explicit amounts, then recovers the same accepted stock',async()=>{
 const service=new FormDraftService(ctx,'USR-PREPARATION');
 const draft=await service.compile({adapter:'formulation-preparation',intent:mixtureIntent});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 expect(await ctx.store.get(String(draft.result.instanceRecordId))).toBeNull();
 expect(await ctx.store.get(String(draft.result.materialId))).toBeNull();
 const result=await service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
 const concept=(await ctx.store.get(String(result.materialId)))!.payload;
 const spec=(await ctx.store.get(String(result.materialSpecId)))!.payload;
 const recipe=(await ctx.store.get(String(result.recipeId)))!.payload;
 const instance=(await ctx.store.get(String(result.instanceRecordId)))!.payload;
 expect(concept).toMatchObject({synonyms:['Complete test medium'],provenance:{source:'human',note:expect.stringContaining('Unanchored')}});
 expect(spec).toMatchObject({formulation_kind:'defined_composition',material_ref:{id:result.materialId}});
 expect(spec.formulation.composition.map((entry:any)=>entry.concentration.value)).toEqual([90,10]);
 expect(spec.formulation.composition.every((entry:any)=>entry.component_ref.id!==result.materialId)).toBe(true);
 expect(recipe.input_roles.map((role:any)=>role.required_amount)).toEqual([{value:9,unit:'mL'},{value:1,unit:'mL'}]);
 expect(recipe.batch.default_output_quantity).toEqual({value:10,unit:'mL'});
 expect(instance).toMatchObject({volume:{value:10,unit:'mL'},material_ref:{id:result.materialId}});
 expect(instance).not.toHaveProperty('concentration');
 expect(draft.result.summary).toContain('90');expect(draft.result.summary).toContain('TEST:serum');
 expect(await new FormDraftService(ctx,'USR-PREPARATION').accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})).toEqual(result);
});
it('blocks inconsistent batch totals, incomplete concepts and zero quantities without saving stock',async()=>{
 for(const [index,change] of [
  {components:[mixtureIntent.components[0],{...mixtureIntent.components[1],quantity:{value:20,unit:'% v/v'}}]},
  {components:[{...mixtureIntent.components[0],quantity:{value:8,unit:'mL'}},mixtureIntent.components[1]]},
  {mixtureConcept:{kind:'local',label:'Unknown mix',unanchoredReason:''}},
  {components:[{...mixtureIntent.components[0],quantity:{value:0,unit:'mL'}},mixtureIntent.components[1]]},
 ].entries()){
  const draft=await new FormDraftService(ctx,'USR-PREPARATION').compile({adapter:'formulation-preparation',intent:{...mixtureIntent,...change}});
  expect(draft.canAccept).toBe(false);
  if(index<2)expect(JSON.stringify(draft.diagnostics)).toContain('Ingredient volumes must equal');
  expect(await ctx.store.get(String(draft.result.instanceRecordId))).toBeNull();
 }
});
it('refuses a component changed after review',async()=>{
 const service=new FormDraftService(ctx,'USR-PREPARATION');
 const draft=await service.compile({adapter:'formulation-preparation',intent:mixtureIntent});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 const components=(await ctx.store.get(String(draft.result.materialSpecId)));expect(components).toBeNull();
 const serum=(await ctx.store.list({kind:'material'})).find(record=>(record.payload as any).name==='Serum')!;
 expect(serum).toBeDefined();
 await ctx.store.update({envelope:{...serum,payload:{...serum.payload,name:'Changed serum'}}});
 await expect(service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})).rejects.toThrow('Source changed');
});
