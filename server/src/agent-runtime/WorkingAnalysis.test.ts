import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import Fastify from 'fastify';
import {cp,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gcAnalysisHarness,gcTestActor} from '../contracts/gcAnalysisHarness.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {registerMaterialTaskRoutes} from '../api/routes/material-tasks.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {InteractionController} from './InteractionController.js';
import {ChatTaskService} from './ChatTaskService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {WorkingAnalysisStore} from '../analysis/WorkingAnalysis.js';
import {ALIGNMENT_ANCHOR_REASON, undoSampleAlignment} from '../analysis/GcAlignmentUndo.js';
import {retentionTransformFromAnchors} from '../analysis/GcRetentionAlignment.js';
import {GcWorkingAnalysis} from '../analysis/GcWorkingAnalysis.js';
import {stageGcReview} from '../analysis/GcReview.js';
import {RecordDecisionError} from '../transactions/recordOperation.js';
import {readGcAnalysisView} from '../analysis/GcAnalysis.js';

let f:Awaited<ReturnType<typeof gcAnalysisHarness>>,app:ReturnType<typeof Fastify>,root:string;
const actor=gcTestActor;
// A real decodable synthetic .CH, not instrument evidence or engine mocking.
function chromatogram(){
 const n=6000,header=Buffer.alloc(6144),body=Buffer.alloc(n*2);header.writeUInt32BE(13,264);header[326]=3;Buffer.from([0x31,0,0x38,0]).copy(header,327);header.writeFloatBE(3000,282);header.writeFloatBE(300000,286);header.writeDoubleBE(0,4724);header.writeDoubleBE(1.302083401242271e-4,4732);
 let prior=0,delta=0;for(let i=0;i<n;i++){const time=.05+4.95*i/(n-1),value=Math.round(10000+20000*Math.exp(-.5*((time-1)/.05)**2)+12000*Math.exp(-.5*((time-3)/.06)**2)),next=value-prior;body.writeInt16BE(next-delta,i*2);prior=value;delta=next;}return Buffer.concat([header,body]);
}
beforeAll(async()=>{
 f=await gcAnalysisHarness(undefined,'evidence-v2');root=join(f.root,'var','ai-threads');
 f.ctx.appConfig={...f.ctx.appConfig,lab:{...f.ctx.appConfig?.lab,policyBundleId:'POL-REGULATED'}} as typeof f.ctx.appConfig;
 f.ctx.localIdentityService={resolveRequestUser:async()=>({userId:actor})} as any;
 await cp(join(f.source,'SAMPLE.D'),join(f.source,'WORKING.D'),{recursive:true});await writeFile(join(f.source,'WORKING.D/FID1A.CH'),chromatogram());
 app=Fastify();registerMaterialTaskRoutes(app,f.ctx,root,()=>undefined);
},180000);
afterAll(async()=>{await app?.close();await f?.close()});
async function start(){
 const runtime=new AgentTaskRuntime(f.ctx,root,actor),state=await runtime.attach({binding:{endpoint:'event-editor',threadId:'working-'+crypto.randomUUID(),scope:'RUN-GCA-TEST'}});
 const begun=(await runtime.command(state.conversationId,{commandId:crypto.randomUUID(),expectedRevision:state.revision,command:{type:'start-task',requestId:crypto.randomUUID(),prompt:'Inspect my GC samples',context:{originRoute:'/runs/RUN-GCA-TEST',editorContext:{runId:'RUN-GCA-TEST'}}}})).state;
 const result=await app.inject({method:'POST',url:'/agent/interactions/start',payload:{adapterId:'gc-analysis',input:{taskOwner:{conversationId:begun.conversationId,taskId:begun.activeTaskId},runId:'RUN-GCA-TEST'}}});
 expect(result.statusCode,result.body).toBe(200);return result.json();
}
function envelope(view:any,intent:Record<string,unknown>,requestId=crypto.randomUUID()){
 const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {taskId:task.taskId,actionId:task.currentActionId,expectedRevision:view.state.revision,requestId,intent};
}
const configuration=(source:Record<string,unknown>)=>({standardRef:f.standard.annotatedStandardRef,samples:[{id:'sample-one',label:'My sample',source}]});

it('offers only reversible draft edits through the shared Pi endpoint',async()=>{
 const view=await start(),{taskId,actionId}=envelope(view,{});
 const call=(body:object)=>app.inject({method:'POST',url:'/agent/pi-draft',payload:{conversationId:view.state.conversationId,taskId,actionId,...body}});
 const response=await call({mode:'describe'});
 expect(response.statusCode,response.body).toBe(200);
 const {basis,operations}=response.json();
 expect(operations.map((o:any)=>o.operation)).toContain('update-working-analysis');
 expect((await call({mode:'apply',basis,operation:'freeze-working-analysis'})).statusCode).toBe(403);
 const result=await call({mode:'apply',basis,operation:'update-working-analysis',input:{expectedVersion:0,configuration:configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}})}});
 expect(result.statusCode,result.body).toBe(200);
 expect(result.json().published).toBe(false);
},120000);
it('retains per-sample alignment undo across reload and restores displaced peak decisions', async () => {
 const initial = await start();
 let view = initial, version = 0;
 const path = '/agent/interactions/' + view.state.conversationId;
 async function save(configuration: unknown) {
  const result = await app.inject({method:'POST', url:path + '/operations',
   payload:envelope(view, {operation:'update-working-analysis', expectedVersion:version, configuration})});
  expect(result.statusCode, result.body).toBe(200);
  const saved = result.json(); view = saved.view; version = saved.working.version;
  return saved.working;
 }
 const original = {standardPeak:1, samplePeak:null, reason:'Original manual decision'};
 const anchor = (peak: number) => ({standardPeak:peak, samplePeak:peak, reason:ALIGNMENT_ANCHOR_REASON});
 const fit = (offset: number) => ({
  ...retentionTransformFromAnchors([1, 2].map(peak => ({
   standardPeak:peak, samplePeak:peak, standardRtMin:peak, sampleRtMin:peak+offset,
  }))), appliedAt:new Date(1700000000000 + 1000*offset).toISOString(),
 });
 const base = configuration({measurementId:f.sample.measurementId, analysisRunId:f.sample.analysisRunId});
 let saved = await save({...base, samples:[{...base.samples[0], provisionalMatches:[original]}]});
 const sample = saved.configuration.samples[0], id = sample.id;
 const first = fit(0.1), second = fit(0.2);
 sample.alignment = first; sample.provisionalMatches = [anchor(1), anchor(2)];
 saved = await save(saved.configuration);
 saved.configuration.samples[0].alignment = second;
 saved = await save(saved.configuration);
 const later = {standardPeak:2, samplePeak:null, reason:'Reviewed later'};
 saved.configuration.samples[0].provisionalMatches[1] = later;
 saved.configuration.display = {metric:'height_pa'};
 await save(saved.configuration);
 const reloaded = await app.inject({url:path+'/working-analysis'});
 expect(reloaded.statusCode).toBe(200);
 saved = reloaded.json();
 expect(saved.domainState.alignmentHistory[id]).toHaveLength(2);
 undoSampleAlignment(saved.configuration.samples[0], saved.domainState.alignmentHistory[id].at(-1));
 saved = await save(saved.configuration);
 expect(saved.configuration.samples[0].alignment).toEqual(first);
 expect(saved.domainState.alignmentHistory[id]).toHaveLength(1);
 undoSampleAlignment(saved.configuration.samples[0], saved.domainState.alignmentHistory[id].at(-1));
 saved = await save(saved.configuration);
 expect(saved.configuration.samples[0].alignment).toBeUndefined();
 expect(saved.configuration.samples[0].provisionalMatches).toEqual([later, original]);
 expect(saved.configuration.display.metric).toBe('height_pa');
 expect(saved.domainState?.alignmentHistory).toBeUndefined();
 expect(saved.jobs).toEqual({});
}, 180000);

it('opens a real controller workspace and integrates an original folder without a workspace or collection approval',async()=>{
 const drafts=(await f.ctx.store.list({kind:'form-draft'})).length,source=(await f.ctx.store.get(f.standard.methodId))!,before=contentHash(source.payload),runBefore=contentHash((await f.ctx.store.get('RUN-GCA-TEST'))!.payload),calls=vi.spyOn(AnalysisRunner.prototype,'executeRun');
 try{
  const view=await start(),request=envelope(view,{operation:'analyze-working-samples',expectedVersion:0,configuration:configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}})});
  const response=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:request});
  expect(response.statusCode,response.body).toBe(200);const result=response.json(),session=result.working;
  expect(session.state).toBe('unreleased');expect(session.selectedResults['sample-one'],JSON.stringify(session.jobs)).toBeTruthy();
  const job=Object.values(session.jobs)[0] as any;expect(job.status,job.error).toBe('succeeded');expect(job.result.peakArtifactId).toBeTruthy();expect(job.result.signalArtifactId).toBeTruthy();
  expect((await f.ctx.store.get(job.analysisRunId))!.payload).toMatchObject({status:'succeeded',workingAnalysis:{sessionId:session.id,owner:actor,state:'unreleased'}});
  expect((await f.ctx.store.list({kind:'form-draft'})).length).toBe(drafts);expect(await f.ctx.store.list({kind:'gc-sample-collection'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'gc-comparison'})).toHaveLength(0);
  expect(contentHash((await f.ctx.store.get(f.standard.methodId))!.payload)).toBe(before);expect(contentHash((await f.ctx.store.get('RUN-GCA-TEST'))!.payload)).toBe(runBefore);
  const again=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:request});expect(again.statusCode,again.body).toBe(200);expect(calls).toHaveBeenCalledTimes(1);
  const restored=await new InteractionController(f.ctx,root,actor).dispatch(view.state.conversationId,'workingAnalysis');expect(restored).toMatchObject({id:session.id,version:session.version,selectedResults:session.selectedResults});expect(calls).toHaveBeenCalledTimes(1);
  await expect(stageGcReview(f.ctx,actor,{operation:'finish-gc-review',measurementId:job.measurementId,analysisRunId:job.analysisRunId},()=>new Date().toISOString())).rejects.toThrow(/unreleased/);
  const catalogue=await readGcAnalysisView(f.ctx,actor,'RUN-GCA-TEST');expect(catalogue.measurements.some(m=>m.recordId===job.measurementId)).toBe(false);
  await expect(stageGcReview(f.ctx,actor,{operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Unreleased selection',samples:[{measurementId:job.measurementId,analysisRunId:job.analysisRunId}]},()=>new Date().toISOString())).rejects.toThrow(/unreleased/);
 }finally{calls.mockRestore()}
},180000);

it('admits a chat-requested working analysis through the registered native operation without a review card',async()=>{
 const view=await start(),task=view.state.tasks[0],action=task.actions[0],drafts=(await f.ctx.store.list({kind:'form-draft'})).length;
 const reply=await new ChatTaskService(f.ctx,root).run(actor,'Analyze this saved sample','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Working comparison',agentTaskTurn:{conversationId:view.state.conversationId,taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GCA-TEST',threadId:view.state.binding.threadId,messageId:'working-chat',originRoute:'/runs/RUN-GCA-TEST/gc-analysis'}},async()=>({success:true,nativeProposal:{operation:'analyze-working-samples',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId})}}),()=>{});
 expect(reply.success).toBe(true);expect(reply.notes?.join(' ')).not.toMatch(/before saving|review the proposed|accept/i);
 const session:any=await new InteractionController(f.ctx,root,actor).dispatch(view.state.conversationId,'workingAnalysis');expect(session.selectedResults['sample-one']).toMatchObject({analysisRunId:f.sample.analysisRunId,state:'unreleased'});
 const controller=new InteractionController(f.ctx,root,actor),snapshot=await controller.chatContext(view.state.conversationId);expect(object(snapshot).workingAnalysis).toMatchObject({id:session.id,state:'unreleased'});const tools=await controller.chatReadTools(view.state.conversationId,snapshot!);expect(tools?.definitions.some(d=>d.function.name==='inspect_working_gc')).toBe(true);await tools!.verifyCurrent();
 expect((await f.ctx.store.list({kind:'form-draft'})).length).toBe(drafts);
},90000);

it('retains edits and frozen results, invalidates only changed samples and rejects stale request identity',async()=>{
 const view=await start(),first=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'analyze-working-samples',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId})})});expect(first.statusCode,first.body).toBe(200);
 const initial=first.json(),store=new WorkingAnalysisStore(f.ctx,actor),frozen=await store.freeze(initial.working.id,initial.working.version,'numbers-on-review'),config=structuredClone(initial.working.configuration);config.samples[0].parameters.peak_width_s+=1;
 const key=crypto.randomUUID(),changed=envelope(initial.view,{operation:'update-working-analysis',expectedVersion:initial.working.version,configuration:config},key),updated=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:changed});expect(updated.statusCode,updated.body).toBe(200);
 expect(updated.json().working.selectedResults).toEqual({});expect(updated.json().working.frozenViews[0]).toEqual(frozen);expect(Object.values(updated.json().working.jobs)[0]).toMatchObject({status:'succeeded'});
 const duplicate=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:changed});expect(duplicate.statusCode,duplicate.body).toBe(200);expect(duplicate.json().working.version).toBe(updated.json().working.version);
 const conflict=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:{...changed,intent:{...changed.intent,configuration:initial.working.configuration}}});expect(conflict.statusCode).toBe(409);
},90000);

it('keeps a strict operation-specific analytical gate and refuses spoofed consent fields',async()=>{
 const view=await start(),bundle=f.ctx.policyBundleService.getBundle('POL-REGULATED')!,before=structuredClone(bundle.settings);
 try{
  bundle.settings.operationConsent!.analyticalPreRun=[{id:'validated-procedure',component:'gc-analysis',operation:'analyze-working-samples',disposition:'confirm',reason:'This validated procedure requires pre-run review.'}];
  const denied=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'analyze-working-samples',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId})})});expect(denied.statusCode).toBe(403);expect(denied.body).toContain('validated procedure');
  const spoof=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'analyze-working-samples',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId}),approved:true})});expect(spoof.statusCode).toBeGreaterThanOrEqual(400);
 }finally{bundle.settings=before}
});

it('rejects changed original sources before further analysis while retaining the working session',async()=>{
 const view=await start(),result=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId})})});expect(result.statusCode,result.body).toBe(200);
 const working=result.json(),source=(await f.ctx.store.get(f.sample.methodId))!;
 try{
  expect((await f.ctx.store.update({envelope:{...source,payload:{...source.payload,name:'Changed original source'}}})).success).toBe(true);
  const read=await app.inject('/agent/interactions/'+view.state.conversationId+'/working-analysis');expect(read.statusCode).toBe(409);expect(read.body).toContain('source changed');
  const retained=await new WorkingAnalysisStore(f.ctx,actor).read(working.working.id);expect(retained.session.configuration).toEqual(working.working.configuration);
 }finally{await f.ctx.store.update({envelope:source})}
},90000);

it('opens a chat-requested presentation directly and retains the conversation owner on reload',async()=>{
 const threadId='projection-'+crypto.randomUUID(),drafts=(await f.ctx.store.list({kind:'form-draft'})).length;
 const context={runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Inspect GC',journeyThread:{endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId,messageId:'open-working',originRoute:'/runs/RUN-GCA-TEST'}};
 const workspace={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}},events:any[]=[];
 const result=await new ChatTaskService(f.ctx,root).run(actor,'Show my GC analysis','run-workspace',context,async emit=>{emit({type:'workstate_proposal',workstate:workspace});return {success:true,workstateProposal:workspace}},event=>events.push(event));
 expect(events.some(event=>event.type==='workstate_proposal')).toBe(false);
 expect(result.success,JSON.stringify(result)).toBe(true);expect(result.workstateProposal).toBeUndefined();
 const state=await new AgentTaskRuntime(f.ctx,root,actor).attach({binding:{endpoint:'event-editor',scope:'RUN-GCA-TEST',threadId}}),task=state.tasks.find(t=>t.taskId===state.activeTaskId)!;
 expect(task.actions.find(a=>a.actionId===task.currentActionId)).toMatchObject({adapterId:'gc-analysis',input:{runId:'RUN-GCA-TEST'}});
 expect(object(task.context.workspaceProjection).sessionDocument).toBeTruthy();expect(state.binding.threadId).toBe(threadId);expect((await f.ctx.store.list({kind:'form-draft'})).length).toBe(drafts);
 const restored=await app.inject('/agent/chat-tasks/'+state.conversationId);expect(restored.statusCode,restored.body).toBe(200);expect(restored.json().projection.route).toContain('/runs/RUN-GCA-TEST/analysis');expect(restored.json().projection.workspaceProjection.key).toBeTruthy();
},90000);

it('retains a pending source review through deterministic workspace navigation and return',async()=>{
 const view=await start(),runtime=new AgentTaskRuntime(f.ctx,root,actor),task=view.state.tasks[0],action=task.actions[0];
 const updated=await runtime.command(view.state.conversationId,{commandId:crypto.randomUUID(),expectedRevision:view.state.revision,command:{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{fields:{'analysis.note':'Keep this unsaved note'}}}});
 const opened=await app.inject({method:'POST',url:'/agent/interactions/start',payload:{adapterId:'gc-review',input:{taskOwner:{conversationId:view.state.conversationId,taskId:task.taskId},runId:'RUN-GCA-TEST'}}});expect(opened.statusCode,opened.body).toBe(200);
 expect(opened.json().state.tasks[0].actions.find((a:any)=>a.actionId===action.actionId)).toMatchObject({status:'suspended',workingValues:{fields:{'analysis.note':'Keep this unsaved note'}}});
 const returned=await app.inject({method:'POST',url:'/agent/interactions/start',payload:{adapterId:'gc-analysis',input:{taskOwner:{conversationId:view.state.conversationId,taskId:task.taskId},runId:'RUN-GCA-TEST'}}});expect(returned.statusCode,returned.body).toBe(200);expect(returned.json().state.tasks[0].currentActionId).toBe(action.actionId);expect(returned.json().state.tasks[0].actions.find((a:any)=>a.actionId===action.actionId).workingValues.fields['analysis.note']).toBe('Keep this unsaved note');expect(updated.state.binding.threadId).toBe(view.state.binding.threadId);
},90000);

it('prevents a late trial from replacing a newer explicit trial, and keeps frozen numbers unchanged',async()=>{
 const view=await start(),configured=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}})})});expect(configured.statusCode,configured.body).toBe(200);
 const initial=configured.json().working,gates:Array<()=>void>=[],entered:Array<()=>void>=[],started=[new Promise<void>(r=>entered[0]=r),new Promise<void>(r=>entered[1]=r)];let calls=0;
 const service=new GcWorkingAnalysis(f.ctx,actor,async()=>{},async(ctx,runId,signal)=>{const index=calls++;entered[index]!();await new Promise<void>(resolve=>gates[index]=resolve);return new AnalysisRunner(ctx,undefined,undefined,actor).executeRun(runId,{signal})});
 const first=service.perform(initial.id,{operation:'analyze-working-samples',expectedVersion:initial.version},'race-first');await started[0];
 const second=service.perform(initial.id,{operation:'analyze-working-samples',expectedVersion:initial.version,rerun:true},'race-second');await started[1];gates[1]!();const newer=await second;
 const frozen=await service.sessions.freeze(initial.id,newer.version,'review-newer');gates[0]!();const late=await first;
 expect(calls).toBe(2);expect(late.selectedResults).toEqual(newer.selectedResults);expect(late.frozenViews[0]).toEqual(frozen);expect(Object.values(late.jobs).filter(j=>j.status==='succeeded')).toHaveLength(2);
 const replay=await service.perform(initial.id,{operation:'analyze-working-samples',expectedVersion:initial.version,rerun:true},'race-second');expect(replay.selectedResults).toEqual(newer.selectedResults);expect(calls).toBe(2);
},180000);

it('bounds active work, cancels queued/running attempts and recovers cancelled requests without dispatch',async()=>{
 const view=await start(),config=configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}});config.samples=[0,1,2].map(i=>({...config.samples[0]!,id:'bounded-'+i}));
 const response=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:config})});expect(response.statusCode,response.body).toBe(200);const initial=response.json().working;
 let count=0,ready!:()=>void;const entered=new Promise<void>(resolve=>ready=resolve),service=new GcWorkingAnalysis(f.ctx,actor,async()=>{},async(_ctx,_run,signal)=>{if(++count===2)ready();await new Promise<void>((_resolve,reject)=>{if(signal.aborted)reject(signal.reason);else signal.addEventListener('abort',()=>reject(signal.reason),{once:true})})});
 const intent={operation:'analyze-working-samples',expectedVersion:initial.version},running=service.perform(initial.id,intent,'bounded-analysis');await entered;
 const cancelled=await service.perform(initial.id,{operation:'cancel-working-analysis',expectedVersion:initial.version},'cancel-all');await running;expect(count).toBe(2);expect(Object.values(cancelled.jobs).every(j=>j.status==='cancelled')).toBe(true);
 for(const job of Object.values(cancelled.jobs))if(job.analysisRunId)expect(object((await f.ctx.store.get(job.analysisRunId))!.payload).status).toBe('cancelled');
 const recovered=await new GcWorkingAnalysis(f.ctx,actor,async()=>{},async()=>{throw new Error('A cancelled request must not dispatch')}).perform(initial.id,intent,'bounded-analysis');expect(recovered.selectedResults).toEqual({});expect(Object.values(recovered.jobs).every(j=>j.status==='cancelled')).toBe(true);
},180000);

it('rechecks source permissions before executing and retains private work when access is revoked',async()=>{
 const view=await start(),result=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId})})});expect(result.statusCode,result.body).toBe(200);
 const session=result.json().working,acl=(await f.ctx.authorizationService.findPolicyForRecord(String(f.sample.methodId)))!,execute=vi.spyOn(AnalysisRunner.prototype,'executeRun');
 try{
  expect((await f.ctx.store.update({envelope:{...acl,payload:{...acl.payload,ownerUserId:'USR-OTHER',grants:[],visibility:'private'}}})).success).toBe(true);
  const denied=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(result.json().view,{operation:'analyze-working-samples',expectedVersion:session.version})});expect(denied.statusCode,denied.body).toBe(403);expect(execute).not.toHaveBeenCalled();expect((await new WorkingAnalysisStore(f.ctx,actor).read(session.id)).session.jobs).toEqual({});
 }finally{execute.mockRestore();await f.ctx.store.update({envelope:acl})}
},90000);

it('does not reuse a cached preview when the original acquisition bytes have changed',async()=>{
 const view=await start(),config=configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}}),url='/agent/interactions/'+view.state.conversationId+'/operations';
 const first=await app.inject({method:'POST',url,payload:envelope(view,{operation:'analyze-working-samples',expectedVersion:0,configuration:config})});expect(first.statusCode,first.body).toBe(200);expect(first.json().working.selectedResults['sample-one'],JSON.stringify(first.json().working.jobs)).toBeTruthy();
 const initial=first.json(),original=await readFile(join(f.source,'WORKING.D/FID1A.CH')),changed=Buffer.from(original);changed.writeDoubleBE(1.302083401242271e-4*1.05,4732);const calls=vi.spyOn(AnalysisRunner.prototype,'executeRun');
 try{
  const reuse=await app.inject({method:'POST',url,payload:envelope(initial.view,{operation:'analyze-working-samples',expectedVersion:initial.working.version})});expect(reuse.statusCode,reuse.body).toBe(200);expect(calls).not.toHaveBeenCalled();
  await writeFile(join(f.source,'WORKING.D/FID1A.CH'),changed);
  const next=await app.inject({method:'POST',url,payload:envelope(reuse.json().view,{operation:'analyze-working-samples',expectedVersion:initial.working.version})});expect(next.statusCode,next.body).toBe(200);expect(calls).toHaveBeenCalledOnce();expect(next.json().working.selectedResults['sample-one'],JSON.stringify(next.json().working.jobs)).toBeTruthy();expect(next.json().working.selectedResults['sample-one'].analysisRunId).not.toBe(initial.working.selectedResults['sample-one'].analysisRunId);
 }finally{calls.mockRestore();await writeFile(join(f.source,'WORKING.D/FID1A.CH'),original)}
},180000);

it('refuses a selection changed between admission and queueing instead of analyzing the newer input silently',async()=>{
 const view=await start(),initial=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:configuration({measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId})})});expect(initial.statusCode,initial.body).toBe(200);
 const session=initial.json().working;let changed=false;
 const service=new GcWorkingAnalysis(f.ctx,actor,async()=>{if(!changed){changed=true;const config=structuredClone(session.configuration);config.samples[0].parameters.peak_width_s+=1;await service.configure(session.id,session.version,config,'interleaved-edit')}});
 await expect(service.perform(session.id,{operation:'analyze-working-samples',expectedVersion:session.version},'stale-queue')).rejects.toThrow(/selection changed/);
 expect((await service.sessions.read(session.id)).session.jobs).toEqual({});
},90000);

it('completes three accepted sample jobs while the view stays absent and reattaches without extra engine execution',async()=>{
 const view=await start(),config=configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}});
 config.samples=[0,1,2].map(i=>({...config.samples[0]!,id:'absent-'+i}));
 const response=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:config})});
 expect(response.statusCode,response.body).toBe(200);const initial=response.json().working;
 // Hold the integration behind a barrier: at most `concurrency` jobs run at once, the rest queue.
 let engineCalls=0,release!:()=>void;const gate=new Promise<void>(r=>{release=r});
 const service=new GcWorkingAnalysis(f.ctx,actor,async()=>{},async(ctx,runId,signal)=>{engineCalls++;await gate;return new AnalysisRunner(ctx,undefined,undefined,actor).executeRun(runId,{signal})});
 const intent={operation:'analyze-working-samples',expectedVersion:initial.version};
 const running=service.perform(initial.id,intent,'absent-view-analysis');
 // The view is absent while the three jobs are in flight: a detached reader sees them queued/running.
 await vi.waitFor(async()=>{const s=await service.sessions.read(initial.id);const st=Object.values(s.session.jobs).map(j=>j.status);expect(st.filter(x=>x==='queued'||x==='running')).toHaveLength(3)});
 const inflight=(await service.sessions.read(initial.id)).session;
 const inflightJobIds=Object.keys(inflight.jobs).sort();
 expect(Object.values(inflight.jobs).every(j=>['queued','running'].includes(j.status))).toBe(true);
 // The work completes server-side while the view is still absent; only then does the view return.
 release!();
 const completed=await running;
 expect(engineCalls).toBe(3);
 expect(Object.values(completed.jobs).every(j=>j.status==='succeeded')).toBe(true);
 const settled=(await service.sessions.read(initial.id)).session;
 expect(Object.keys(settled.jobs).sort()).toEqual(inflightJobIds); // original job IDs are stable
 expect(Object.keys(settled.selectedResults)).toHaveLength(3);
 // Reattachment with the same requestId (a fresh service instance) adds zero engine execution.
 const reattached=await new GcWorkingAnalysis(f.ctx,actor,async()=>{},async()=>{throw new Error('reattachment must not dispatch')}).perform(initial.id,intent,'absent-view-analysis');
 expect(reattached.selectedResults).toEqual(settled.selectedResults);
 expect(engineCalls).toBe(3); // zero extra engine starts on reattachment
},180000);

it('recovers a prepared trial and a lost completion acknowledgement with the same request and one engine execution',async()=>{
 const view=await start(),configured=await app.inject({method:'POST',url:'/agent/interactions/'+view.state.conversationId+'/operations',payload:envelope(view,{operation:'update-working-analysis',expectedVersion:0,configuration:configuration({folder:{deviceId:'source',directoryKey:'WORKING.D'}})})});expect(configured.statusCode,configured.body).toBe(200);
 const initial=configured.json().working,intent={operation:'analyze-working-samples',expectedVersion:initial.version},uncertain=()=>new RecordDecisionError({status:'indeterminate'} as any);
 const stopped=new GcWorkingAnalysis(f.ctx,actor,async()=>{},async()=>{throw uncertain()});
 await expect(stopped.perform(initial.id,intent,'recover-trial')).rejects.toThrow(/uncertain/);
 const prepared=(await stopped.sessions.read(initial.id)).session;expect(Object.values(prepared.jobs)[0]).toMatchObject({status:'running',analysisRunId:expect.any(String)});
 const originalChange=WorkingAnalysisStore.prototype.change;let lost=false,runs=0;
 const checkpoint=vi.spyOn(WorkingAnalysisStore.prototype,'change').mockImplementation(async function(this:WorkingAnalysisStore,id:string,key:string,input:unknown,work:any){const result=await originalChange.call(this,id,key,input,work);if(key.startsWith('completed/')&&!lost){lost=true;throw uncertain()}return result});
 try{
  const restored=new GcWorkingAnalysis(f.ctx,actor,async()=>{},async(ctx,runId,signal)=>{runs++;return new AnalysisRunner(ctx,undefined,undefined,actor).executeRun(runId,{signal})});
  await expect(restored.perform(initial.id,intent,'recover-trial')).rejects.toThrow(/uncertain/);
  const saved=(await restored.sessions.read(initial.id)).session;expect(Object.values(saved.jobs)[0]).toMatchObject({status:'succeeded'});expect(saved.selectedResults['sample-one']).toBeTruthy();
  const recovered=await restored.perform(initial.id,intent,'recover-trial');expect(recovered.selectedResults).toEqual(saved.selectedResults);expect(runs).toBe(1);
 }finally{checkpoint.mockRestore()}
},180000);
