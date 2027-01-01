import { promoteVendorProtocolEventGraph } from '../ingestion/vendor-protocol/VendorProtocolEventGraphPromotionService.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { IngestionWorker } from '../ingestion/IngestionWorker.js';
import { INGESTION_SCHEMA_IDS } from '../ingestion/types.js';
import { ExecutionTaskService } from '../execution/ExecutionTaskService.js';
import { InboundTranslator } from '../lab-sync/translate/inbound.js';
import { loadMapping } from '../lab-sync/translate/mapping.js';
import { MeasurementActiveControlService } from '../measurement/MeasurementActiveControlService.js';
import { object } from '../revisions/RecordRevisionService.js';
import type { EmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import type { MeasurementService } from '../measurement/MeasurementService.js';
import type { SidecarRunner } from '../execution/sidecar/SidecarRunner.js';
let h:Awaited<ReturnType<typeof recordHarness>>;
afterEach(async()=>{vi.restoreAllMocks();await h?.close();});
const count=()=>Number(execFileSync('git',['--git-dir',(h.ctx.repoAdapter as EmbeddedGitRepoAdapter).bareRepoPath,'rev-list','--count','main'],{encoding:'utf8'}));
async function put(schemaId:string,recordId:string,payload:unknown){
 const result=await h.ctx.store.create({envelope:{schemaId,recordId,payload},skipLint:true});
 if(!result.success)throw new Error(JSON.stringify(result));
}
const ref=(id:string)=>({kind:'record',id,type:id.startsWith('JOB-')?'ingestion-job':'ingestion-candidate-bundle'});
async function importFixture(n:number){
 await put(INGESTION_SCHEMA_IDS.job,'JOB-PUBLISH',{kind:'ingestion-job',id:'JOB-PUBLISH',name:'Reviewed import',status:'approved_for_publish',stage:'publish',source_kind:'other',submitted_at:'2026-11-29T00:00:00Z',artifact_refs:[]});
 await put(INGESTION_SCHEMA_IDS.bundle,'BND-PUBLISH',{kind:'ingestion-candidate-bundle',id:'BND-PUBLISH',job_ref:ref('JOB-PUBLISH'),title:'Reviewed import',bundle_type:'screening_library',status:'approved'});
 await put(INGESTION_SCHEMA_IDS.candidate,'CAN-PUBLISH',{kind:'ingestion-candidate',id:'CAN-PUBLISH',job_ref:ref('JOB-PUBLISH'),bundle_ref:ref('BND-PUBLISH'),candidate_type:'material',title:'Materials',status:'approved',payload:{items:Array.from({length:n},(_,i)=>({id:'MAT-PUBLISH-'+i,name:'Material '+i,domain:'chemical'}))}});
 return new IngestionWorker(h.ctx.store,{} as never,{} as never);
}
describe('application boundaries over the real Git store',()=>{
 it('publishes an approved import and final statuses together; failure leaves no outputs and replay returns original IDs',async()=>{
  h=await recordHarness();const worker=await importFixture(3),before=count();
  const create=h.ctx.store.create.bind(h.ctx.store);
  const spy=vi.spyOn(h.ctx.store,'create').mockImplementation(async options=>options.envelope.recordId==='MAT-PUBLISH-1'?{success:false,error:'Injected publish failure'}:create(options));
  await expect(worker.publishBundle('JOB-PUBLISH','BND-PUBLISH')).rejects.toThrow(/Injected/);
  expect(count()).toBe(before);expect(await h.ctx.store.get('MAT-PUBLISH-0')).toBeNull();
  expect(object((await h.ctx.store.get('BND-PUBLISH'))?.payload).status).toBe('approved');
  spy.mockRestore();const result=await worker.publishBundle('JOB-PUBLISH','BND-PUBLISH');
  expect(result.createdMaterialIds).toHaveLength(3);expect(count()).toBe(before+1);
  expect(object((await h.ctx.store.get('JOB-PUBLISH'))?.payload).status).toBe('published');
  expect(await worker.publishBundle('JOB-PUBLISH','BND-PUBLISH')).toEqual(result);expect(count()).toBe(before+1);
 });
 it('resumes a large import after a chunk failure without rewriting completed outputs',async()=>{
  h=await recordHarness();const worker=await importFixture(130),create=h.ctx.store.create.bind(h.ctx.store);
  const spy=vi.spyOn(h.ctx.store,'create').mockImplementation(async options=>options.envelope.recordId==='MAT-PUBLISH-18'?{success:false,error:'Interrupted chunk'}:create(options));
  await expect(worker.publishBundle('JOB-PUBLISH','BND-PUBLISH')).rejects.toMatchObject({completedChunks:1});
  expect(await h.ctx.store.get('MAT-PUBLISH-0')).toBeTruthy();expect(await h.ctx.store.get('MAT-PUBLISH-16')).toBeNull();
  const first=await h.ctx.store.get('MAT-PUBLISH-0'),firstCommit=await h.ctx.store.getVerifiedCommit?.('MAT-PUBLISH-0',first?.meta?.commitSha);spy.mockRestore();
  const candidate=(await h.ctx.store.get('CAN-PUBLISH'))!;
  await h.ctx.store.update({envelope:{...candidate,payload:{...object(candidate.payload),title:'Changed approved source'}}});
  const changed=count();await expect(worker.publishBundle('JOB-PUBLISH','BND-PUBLISH')).rejects.toThrow(/different|conflict|identity|fingerprint/i);expect(count()).toBe(changed);expect(await h.ctx.store.get('MAT-PUBLISH-16')).toBeNull();
  await h.ctx.store.update({envelope:candidate});const before=count();
  const result=await worker.publishBundle('JOB-PUBLISH','BND-PUBLISH');
  expect(result.createdMaterialIds).toHaveLength(130);expect((await h.ctx.store.get('MAT-PUBLISH-0'))?.payload).toEqual(first?.payload);expect(await h.ctx.store.getVerifiedCommit?.('MAT-PUBLISH-0',first?.meta?.commitSha)).toBe(firstCommit);
  expect(count()-before).toBe(9); // eight remaining item chunks + one final manifest/status unit
  const completed=count();expect(await worker.publishBundle('JOB-PUBLISH','BND-PUBLISH')).toEqual(result);expect(count()).toBe(completed);
 },30000);
 it('queues a task and its execution run with one publication',async()=>{
  h=await recordHarness();const saved=await h.ctx.store.create({envelope:{recordId:'RP-TRANSACTION',schemaId:BASE+'robot-plan.schema.yaml',payload:{kind:'robot-plan',id:'RP-TRANSACTION',targetPlatform:'integra_assist',status:'compiled',artifacts:[]}},skipValidation:true,skipLint:true});expect(saved.success).toBe(true);
  const service=new ExecutionTaskService(h.ctx),before=count();const result=await service.createQueuedTask({robotPlanId:'RP-TRANSACTION'});
  expect(count()).toBe(before+1);expect(object((await h.ctx.store.get(result.taskId))?.payload).status).toBe('queued');expect(await h.ctx.store.get(result.executionRunId)).toBeTruthy();
  const claim=await service.claimTasks({executorId:'contract-executor',capabilities:['*']});expect(claim).toBeTruthy();
  await service.updateStatus(result.taskId,{executorId:'contract-executor',sequence:1,status:'running'});
  const finish=count();await service.complete(result.taskId,{executorId:'contract-executor',sequence:2,finalStatus:'completed'});
  expect(count()).toBe(finish+1);expect(object((await h.ctx.store.get(result.executionRunId))?.payload).status).toBe('completed');
 });
 it('commits inbound records and their mirror together and recovers the original event result',async()=>{
  h=await recordHarness();const mapping=await loadMapping(new URL('../../../config/lab-sync/mapping.yaml',import.meta.url).pathname);
  const translator=new InboundTranslator({store:h.ctx.store,mapping,now:()=>new Date('2026-11-29T00:00:00Z')});
  const create=h.ctx.store.create.bind(h.ctx.store);vi.spyOn(h.ctx.store,'create').mockImplementation(async options=>{const result=await create(options);if(!result.success)throw new Error(JSON.stringify(result));return result;});
  const event={event_id:'evt_TYF_contract_customer',cursor:1,type:'customer.created',occurred_at:'2026-11-29T00:00:00Z',payload:{customer:{email:'contract@example.test',name:'Contract fixture'}}};
  const before=count(),result=await translator.process(event);
  expect(result.status).toBe('applied');expect(count()).toBe(before+1);
  expect(await translator.process(event)).toEqual(result);expect(count()).toBe(before+1);
  expect((await h.ctx.store.list({kind:'lab-sync-event'}))).toHaveLength(1);
 });
 it('dispatches only after intent commits, saves completion once, and refuses an ambiguous repeat',async()=>{
  h=await recordHarness();let dispatches=0;
  const sidecar={run:async()=>{dispatches++;expect(await h.ctx.repoAdapter.listFiles({directory:'records/dispatch-intents',recursive:true})).toHaveLength(1);return {ok:true,exitCode:0,stdout:'{}',stderr:''};}} as unknown as SidecarRunner;
  const measurements={ingest:async()=>{await put(BASE+'study.schema.yaml','STU-MEASUREMENT',{kind:'study',recordId:'STU-MEASUREMENT',title:'Output fixture',shortSlug:'output-fixture'});return {recordId:'STU-MEASUREMENT'};}} as unknown as MeasurementService;
  const active=new MeasurementActiveControlService(h.ctx,sidecar,measurements);
  const input={adapterId:'metrohm_761_ic' as const,outputPath:'artifacts/output.csv'};
  const before=count(),result=await active.performActiveRead(input,'one-read');expect(count()).toBe(before+2);expect(await h.ctx.store.get(result.logId)).toBeTruthy();
  expect(await active.performActiveRead(input,'one-read')).toEqual(result);expect(dispatches).toBe(1);expect(count()).toBe(before+2);
  const failing=new MeasurementActiveControlService(h.ctx,{run:async()=>{dispatches++;throw new Error('Lost device response');}} as unknown as SidecarRunner,measurements);
  await expect(failing.performActiveRead(input,'uncertain-read')).rejects.toThrow(/Lost device/);
  await expect(failing.performActiveRead(input,'uncertain-read')).rejects.toMatchObject({code:'DISPATCH_RECONCILIATION_REQUIRED'});expect(dispatches).toBe(2);
 });
 it('publishes runtime graph promotion and its provenance through the store without a filesystem YAML export',async()=>{
  h=await recordHarness();const before=count();
  const result=await promoteVendorProtocolEventGraph({workspaceRoot:h.root,store:h.ctx.store,repoAdapter:h.ctx.repoAdapter,draft:{
   kind:'vendor-protocol-event-graph-draft',sourceProtocolRef:{documentId:'document-contract',title:'Contract'},candidateSummary:{stepCount:1,materialCount:0,labwareCount:0,equipmentCount:0},compileStatus:'complete',compilePrompt:'Contract',
   eventGraph:{kind:'event-graph',id:'EVG-PROMOTION-CONTRACT',name:'Contract graph',status:'draft',sourceProtocolRef:{documentId:'document-contract',title:'Contract'},labwares:[],events:[{eventId:'one',event_type:'other',details:{description:'Count the fixture'}}],tags:[]}
  } as never});
  expect(result.status).toBe('promoted');expect(count()).toBe(before+1);expect(await h.ctx.store.get(result.recordId)).toBeTruthy();
  expect(JSON.parse((await h.ctx.repoAdapter.getFile(result.sidecarPath!))!.content).sourceProtocolRef.documentId).toBe('document-contract');
 });

});
