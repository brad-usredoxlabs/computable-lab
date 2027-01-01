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
import { createTestGitRepoAdapter } from '../test-support/transactionFixtures.js';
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
  const repoAdapter = await createTestGitRepoAdapter(root);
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
it('saves a planning-only formulation and recipe without manufacturing a physical stock or derivation',async()=>{
 const service=new FormDraftService(ctx,'USR-PREPARATION');
 const beforeInstances=(await ctx.store.list({kind:'material-instance'})).length,beforeDerivations=(await ctx.store.list({kind:'material-derivation'})).length;
 const draft=await service.compile({adapter:'formulation-preparation',intent:{...intent,purpose:'plan',preparation:{volume:{value:500,unit:'uL'}}}});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 const result=await service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
 expect(await ctx.store.get(String(result.materialSpecId))).toBeTruthy();expect(await ctx.store.get(String(result.recipeId))).toBeTruthy();
 expect(result.instanceRecordId).toBeUndefined();expect(result.derivationId).toBeUndefined();
 expect((await ctx.store.list({kind:'material-instance'}))).toHaveLength(beforeInstances);expect(await ctx.store.list({kind:'material-derivation'})).toHaveLength(beforeDerivations);
 const invalid=await service.compile({adapter:'formulation-preparation',intent:{...intent,purpose:'plan'}});expect(invalid.canAccept).toBe(false);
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

it('prepares a protocol-linked cell suspension with explicit density origin and no invented culture history',async()=>{
 const protocolId='PRT-cell-source',runId='RUN-cell-source';
 await ctx.store.create({envelope:{recordId:protocolId,schemaId:'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml',payload:{kind:'protocol',recordId:protocolId,title:'Cell source preparation',parameters:[{name:'source_density',type:'number',unit:'cells/uL'}],steps:[{stepId:'count',label:'Count source cells',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}],createdBy:'USR-PREPARATION'}}});
 await ctx.store.create({envelope:{recordId:runId,schemaId:'https://computable-lab.com/schema/computable-lab/run.schema.yaml',payload:{kind:'run',recordId:runId,title:'Cell run',status:'planned',localProtocolRefs:[{kind:'record',type:'protocol',id:protocolId}],createdBy:'USR-PREPARATION'}}});
 const bio={...mixtureIntent,name:'Cell suspension',mixtureConcept:undefined,compound:{kind:'ontology',namespace:'TEST',id:'TEST:cell-line',label:'Cell line'},
  cellCulture:{density:{value:483,unit:'cells/uL',basis:'count_per_volume'},densityOrigin:'assumed',growthMode:'adherent',runId,protocolRef:{kind:'record',type:'protocol',id:protocolId},densityParameter:'source_density'}};
 delete bio.mixtureConcept;
 for(const liquid of [intent,mixtureIntent]) {
  const hybrid=ctx.validator.validate({...liquid,requestId:'invalid-hybrid',cellCulture:bio.cellCulture},'https://computable-lab.com/schema/computable-lab/formulation-preparation-intent.schema.yaml');
  expect(hybrid.valid,'Cell preparation facts require the cell-suspension branch').toBe(false);
 }
 const service=new FormDraftService(ctx,'USR-PREPARATION');const draft=await service.compile({adapter:'formulation-preparation',intent:bio});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 const protocol=(await ctx.store.get(protocolId))!;
 await ctx.store.update({envelope:{...protocol,payload:{...protocol.payload,title:'Changed preparation protocol'}}});
 await expect(service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})).rejects.toThrow('Source changed');
 await ctx.store.update({envelope:protocol});
 for(const cellCulture of [
  {...bio.cellCulture,densityOrigin:''},
  {...bio.cellCulture,densityParameter:'undeclared_density'},
  {...bio.cellCulture,protocolRef:{kind:'record',type:'protocol',id:'PRT-not-attached'}},
  {...bio.cellCulture,density:{value:483,unit:'cells/mL',basis:'count_per_volume'}},
 ]) {
  const blocked=await service.compile({adapter:'formulation-preparation',intent:{...bio,cellCulture}});
  expect(blocked.canAccept).toBe(false);
  expect(await ctx.store.get(String(blocked.result.instanceRecordId))).toBeNull();
 }
 const result=await service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
 const stock=(await ctx.store.get(String(result.instanceRecordId)))!.payload;
 const spec=(await ctx.store.get(String(result.materialSpecId)))!.payload;
 const concept=(await ctx.store.get(String(result.materialId)))!.payload;
 expect(concept).toMatchObject({domain:'cell_line',class:[{id:'TEST:cell-line'}]});
 expect(stock).toMatchObject({concentration:{value:483,unit:'cells/uL',basis:'count_per_volume'},biological_state:{growth_mode:'adherent',density_origin:'assumed'}});
 expect(stock.biological_state).not.toHaveProperty('passage_number');expect(stock.biological_state).not.toHaveProperty('parent_culture_ref');
 const recipe=(await ctx.store.get(String(result.recipeId)))!.payload;
 expect(recipe.input_roles.find((row:any)=>row.role_type==='cells')).toMatchObject({material_ref:{id:result.materialId},required_amount:{value:4830000,unit:'cells'}});
 expect(spec.formulation_kind).toBe('biological_preparation');
 expect(spec.formulation.composition.find((row:any)=>row.role==='cells')).toMatchObject({component_ref:{id:result.materialId},concentration:{value:483,unit:'cells/uL'}});
 const derivation=(await ctx.store.get(String(result.derivationId)))!.payload;
 expect(derivation.conditions).toMatchObject({protocol_ref:{id:protocolId},density_origin:'assumed',density_parameter:'source_density'});
});
it.each(['plan','prepared'])('preserves declared cell state and assumed density in a %s source',async purpose=>{
 if(!await ctx.store.get('PRT-cell-source'))await ctx.store.create({envelope:{recordId:'PRT-cell-source',schemaId:'https://computable-lab.com/schema/computable-lab/protocol.schema.yaml',payload:{kind:'protocol',recordId:'PRT-cell-source',title:'Cell source preparation',parameters:[{name:'source_density',type:'number',unit:'cells/uL'}],steps:[{stepId:'count',label:'Count source cells',ordinal:1,kind:'other',intent:{semanticVerb:{canonical:'count'}}}],createdBy:'USR-PREPARATION'}}});
 if(!await ctx.store.get('RUN-cell-source'))await ctx.store.create({envelope:{recordId:'RUN-cell-source',schemaId:'https://computable-lab.com/schema/computable-lab/run.schema.yaml',payload:{kind:'run',recordId:'RUN-cell-source',title:'Cell run',status:'planned',localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-cell-source'}],createdBy:'USR-PREPARATION'}}});
 const bio={...mixtureIntent,purpose,name:'Reviewed cell source',compound:{kind:'ontology',namespace:'TEST',id:'TEST:cell-line',label:'Cell line'},cellCulture:{density:{value:483,unit:'cells/uL',basis:'count_per_volume'},densityOrigin:'assumed',growthMode:'adherent',runId:'RUN-cell-source',protocolRef:{kind:'record',type:'protocol',id:'PRT-cell-source'},densityParameter:'source_density',biologicalState:{passage_number:12,qc_note:'Scientist supplied source state'}},preparation:purpose==='plan'?{volume:mixtureIntent.preparation.volume}:mixtureIntent.preparation} as Record<string,unknown>;
 delete bio.mixtureConcept;
 const service=new FormDraftService(ctx,'USR-PREPARATION'),draft=await service.compile({adapter:'formulation-preparation',intent:bio});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 const result=await service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash}),recipe=(await ctx.store.get(String(result.recipeId)))!.payload;
 expect(recipe.steps[0].parameters).toMatchObject({protocol_ref:{id:'PRT-cell-source'},density_origin:'assumed',density:{value:483,unit:'cells/uL'},growth_mode:'adherent',passage_number:12});
 if(purpose==='plan'){expect(result.instanceRecordId).toBeUndefined();expect(result.derivationId).toBeUndefined()}
 else expect((await ctx.store.get(String(result.instanceRecordId)))!.payload.biological_state).toMatchObject({passage_number:12,qc_note:'Scientist supplied source state',density_origin:'assumed'});
});

it('dilutes the saved composition of a carrier formulation once when preparing a new batch',async()=>{
 const service=new FormDraftService(ctx,'USR-PREPARATION');
 const carrier=await service.compile({adapter:'formulation-preparation',intent:mixtureIntent});
 expect(carrier.canAccept,JSON.stringify(carrier.diagnostics)).toBe(true);
 const source=await service.accept({draftId:carrier.draftId,revision:carrier.revision,reviewHash:carrier.reviewHash});
 const draft=await service.compile({adapter:'formulation-preparation',intent:{...mixtureIntent,name:'Enzyme with quenched carrier',
  components:[
   {ref:{kind:'ontology',namespace:'TEST',id:'TEST:enzyme-solution',label:'Enzyme solution'},role:'other',quantity:{value:2,unit:'mL'}},
   {ref:{kind:'record',type:'material-spec',id:source.materialSpecId,label:mixtureIntent.name},role:'buffer_component',quantity:{value:2,unit:'mL'}},
  ],preparation:{...mixtureIntent.preparation,volume:{value:4,unit:'mL'}}}});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 const spec=draft.candidateBindings.find(binding=>binding.candidateType==='material-spec')!.payload as Record<string,any>;
 expect(spec.formulation.composition.map((row:any)=>row.concentration.value).sort((a:number,b:number)=>a-b)).toEqual([5,45,50]);
 expect(await ctx.store.get(String(draft.result.instanceRecordId))).toBeNull();
});
