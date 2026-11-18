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
