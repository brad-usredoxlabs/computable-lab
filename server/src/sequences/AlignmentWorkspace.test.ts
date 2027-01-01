import {canonicalRecords} from '../test-support/transactionFixtures.js';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createValidator } from '../validation/AjvValidator.js';
import { LintEngine } from '../lint/LintEngine.js';
import { PolicyBundleService } from '../policy/PolicyBundleService.js';
import { createTestGitRepoAdapter } from '../test-support/transactionFixtures.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { AppContext } from '../server.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { SequenceService } from './SequenceService.js';
import { alignmentCatalog, reopenAlignment } from './AlignmentWorkspace.js';
import { binaryHash } from './sequenceRuntime.js';
import { compileWorkspaceAction } from '../ai/compileWorkspaceAction.js';
import { loadDefaultSurfacesRegistry } from '../surfaces/surfaces.js';
import { object } from '../revisions/RecordRevisionService.js';
let ctx: AppContext; let root: string; let sequences: SequenceService;
beforeAll(async () => {
 root = await mkdtemp(join(tmpdir(), 'cl-alignment-'));
 const registry = createSchemaRegistry();
 const loaded = await loadAllSchemas({basePath:fileURLToPath(new URL('../../../schema',import.meta.url)),recursive:true});
 expect(loaded.errors).toEqual([]); registry.addSchemas(loaded.entries);
 const validator = createValidator(); for(const id of registry.getTopologicalOrder()){const entry=registry.getById(id);if(entry)validator.addSchema(entry.schema,id);}
 ctx={store:createRecordStore(await createTestGitRepoAdapter(root),validator,new LintEngine()),validator,schemaRegistry:registry,workspaceRoot:root,recordsDir:root} as AppContext;
 ctx.policyBundleService=new PolicyBundleService();ctx.policyBundleService.loadFromDir(fileURLToPath(new URL('../../../schema/core/policy-bundles',import.meta.url)));
 sequences=new SequenceService(ctx,'USR-TEST');
 for(const id of ['STU-align','STU-other']) {
  const saved=await ctx.store.create({envelope:{recordId:id,schemaId:'https://computable-lab.com/schema/computable-lab/study.schema.yaml',payload:{kind:'study',recordId:id,title:id,shortSlug:id}}}); expect(saved.success).toBe(true);
 }
 for(const [id,label,studyId] of [['SEQ-a','16S reference A','STU-align'],['SEQ-b','16S reference B','STU-align'],['SEQ-primer','16S forward primer','STU-align'],['SEQ-other','16S other project','STU-other'],['SEQ-unfiled','16S unfiled','']]) {
  await sequences.save({kind:'sequence',id,label,alphabet:'dna',residues:id==='SEQ-b'?'AACGTT':'AACGT',...(studyId?{links:{studyId}}:{})},'https://computable-lab.com/schema/bio/sequence.schema.yaml');
 }
},30000);
afterAll(async()=>{await rm(root,{recursive:true,force:true});});
const intent = (members=['SEQ-a','SEQ-b']) => ({operation:'save_collection',label:'Reviewed 16S references',links:{studyId:'STU-align'},members:members.map(id=>({kind:'record',type:'sequence',id}))});
const accept=(service:FormDraftService,draft:any)=>service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
describe('project alignment review',()=>{
 it('compiles the DNA ingestion door against the real current project without creating records',async()=>{
  const before=await ctx.store.list();
  const compiled=await compileWorkspaceAction({action:'open-surface',surface:'sequence-alignment'},{store:ctx.store,surfaces:loadDefaultSurfacesRegistry(fileURLToPath(new URL('../../../schema',import.meta.url))),scopeValues:{studyId:'STU-align'},resolveSpine:{resolve:async()=>[]}});
  expect(compiled.ok).toBe(true);if(!compiled.ok)return;
  expect(compiled.action.target).toMatchObject({kind:'record',id:'STU-align',type:'study'});
  expect(await ctx.store.list()).toEqual(before);
 });
 it('starts with a reviewed multi-sequence DNA import, blocks an invalid batch, and files every accepted source',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');
  const sequences=[{label:'Imported reference one',alphabet:'iupac_dna',residues:'AACGT',topology:'linear'},{label:'Imported reference two',alphabet:'iupac_dna',residues:'AACGTT',topology:'linear'}];
  const input={adapter:'sequence-ingestion',intent:{operation:'import_sequences',studyId:'STU-other',sequences}};
  const invalid=await drafts.compile({...input,intent:{...input.intent,sequences:[sequences[0],{...sequences[1],residues:'BAD!'}]}});
  expect(invalid.canAccept).toBe(false);expect(await ctx.store.list({kind:'sequence'})).toHaveLength(5);
  const draft=await drafts.compile(input);expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(await ctx.store.list({kind:'sequence'})).toHaveLength(5);
  const a=await accept(drafts,draft);const b=await accept(drafts,draft);expect(a).toEqual(b);
  for(const row of a.sequences as Array<{recordId:string}>)expect(object((await ctx.store.get(row.recordId))!.payload).links).toEqual({studyId:'STU-other'});
 });
 it('suggests only project references, reports missing scope, and performs no writes while browsing',async()=>{
  const before=await ctx.store.list(); const catalog=await alignmentCatalog(ctx,'USR-TEST','STU-align');
  expect(catalog.candidates.map(r=>r.recordId)).toEqual(['SEQ-a','SEQ-b','SEQ-primer']);
  expect(catalog.candidates.filter(r=>r.suggested).map(r=>r.recordId)).toEqual(['SEQ-a','SEQ-b']);
  expect(await ctx.store.list()).toEqual(before);
  await expect(alignmentCatalog(ctx,'USR-TEST','STU-missing')).rejects.toThrow(/not found/i);
 });
 it('stages the real collection without canonical writes, allows selected readable shared members, and saves exactly once',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');
  const before=await canonicalRecords(ctx.store);
  const draft=await drafts.compile({adapter:'sequence-collection',intent:intent()});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(await canonicalRecords(ctx.store)).toEqual(before);
  const shared=await drafts.compile({adapter:'sequence-collection',intent:intent(['SEQ-a','SEQ-other'])});
  expect(shared.canAccept,JSON.stringify(shared.diagnostics)).toBe(true);
  const [a,b]=await Promise.all([accept(drafts,draft),accept(drafts,draft)]); expect(a).toEqual(b);
  const reopened=await reopenAlignment(ctx,'USR-TEST',String(a.recordId));
  expect(reopened.collection.recordId).toBe(a.recordId);
  expect(reopened.members.map(r=>r.recordId)).toEqual(['SEQ-a','SEQ-b']);
  expect(reopened.members.every(r=>r.revisionId.startsWith('REV-'))).toBe(true);
 });
 it('blocks stale sources, cross actor acceptance, and insufficient selections',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');
  const draft=await drafts.compile({adapter:'sequence-collection',intent:intent()});
  await expect(accept(new FormDraftService(ctx,'USR-OTHER'),draft)).rejects.toThrow(/actor|access/i);
  const seq=(await ctx.store.get('SEQ-a'))!;
  await ctx.store.update({envelope:{...seq,payload:{...object(seq.payload),label:'Edited after review'}}});
  await expect(accept(drafts,draft)).rejects.toThrow(/changed|stale/i);
  const invalid=await drafts.compile({adapter:'sequence-collection',intent:intent(['SEQ-a'])});expect(invalid.canAccept).toBe(false);
 });
 it.skipIf(!process.env.CL_TEST_MAFFT)('runs real MAFFT on the accepted collection and reopens the exact saved rows without rerunning',async()=>{
  const drafts=new FormDraftService(ctx,'USR-TEST');
  const draft=await drafts.compile({adapter:'sequence-collection',intent:intent()});
  const collection=await accept(drafts,draft);
  const executable=process.env.CL_TEST_MAFFT!;
  await sequences.apply({operation:'configure_endpoint',requestId:'alignment-real-engine',endpoint:{kind:'sequence-endpoint',id:'SEQEP-alignment-real',label:'Real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}});
  const action={operation:'run_mafft',requestId:'alignment-real-run',label:'Reviewed project alignment',endpointRef:{kind:'record',type:'sequence-endpoint',id:'SEQEP-alignment-real'},inputs:{queries:collection.revisionRef},parameters:{strategy:'auto',maxIterations:0}};
  const run=await sequences.apply(action);expect(run.status).toBe('succeeded');
  const before=await ctx.store.list(); const reopened=await reopenAlignment(ctx,'USR-TEST',String(run.recordId));
  expect(reopened.collection.recordId).toBe(collection.recordId);
  expect(reopened.members.map(row=>row.recordId)).toEqual(['SEQ-a','SEQ-b']);
  const rows=(reopened.manifest as any).artifacts.find((a:any)=>a.dataKind==='alignment').value;
  expect(rows.map((row:any)=>row.aligned.replaceAll('-','').toUpperCase())).toEqual(['AACGT','AACGTT']);
  expect(new Set(rows.map((row:any)=>row.aligned.length)).size).toBe(1);
  expect(await ctx.store.list()).toEqual(before);
  expect(await sequences.apply(action)).toEqual(run);
  const seq=(await ctx.store.get('SEQ-a'))!;await ctx.store.update({envelope:{...seq,payload:{...object(seq.payload),residues:'TTTTT'}}});
  expect((await reopenAlignment(ctx,'USR-TEST',String(run.recordId))).manifest).toEqual(reopened.manifest);
 },30000);
 it('uses ordinary source permissions for catalog and saved selection',async()=>{
  const restricted={...ctx,authorizationService:{canAccess:async(_actor:string,_action:string,record:{recordId:string})=>record.recordId!=='SEQ-b'}} as unknown as AppContext;
  expect((await alignmentCatalog(restricted,'USR-TEST','STU-align')).candidates.some(row=>row.recordId==='SEQ-b')).toBe(false);
  const collections=await ctx.store.list({kind:'sequence-collection'});
  await expect(reopenAlignment(restricted,'USR-TEST',collections[0]!.recordId)).rejects.toThrow(/access denied/i);
 });
});
