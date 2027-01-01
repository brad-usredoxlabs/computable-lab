import {beforeAll,afterAll,expect,it} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {resolveWorkflow,workflowAdmissionPolicy} from './WorkflowAdmission.js';
let f:Awaited<ReturnType<typeof recordHarness>>;beforeAll(async()=>{f=await recordHarness()},90000);afterAll(()=>f?.close());
it('pins a qualified version for new interactions and keeps a pinned version on rollback',()=>{
 const selected=resolveWorkflow(f.ctx,'gc-analysis');expect(selected?.presentation).toBe('evidence-first');
 f.ctx.appConfig={analysis:{workflowVersions:{'gc-analysis':'legacy-v1'}}} as any;
 expect(resolveWorkflow(f.ctx,'gc-analysis')?.presentation).toBe('legacy');expect(resolveWorkflow(f.ctx,'gc-analysis',{workflow:selected} as any)).toEqual(selected);
});
it('preserves unversioned private sessions and unfinished native reviews without rewriting receipts',()=>{
 expect(resolveWorkflow(f.ctx,'gc-review',{workingValues:{workingAnalysisId:'WKA-retained'}} as any)?.presentation).toBe('evidence-first');
 expect(resolveWorkflow(f.ctx,'gc-review',{workingValues:{},review:{draftId:'DRAFT-real'}} as any)?.presentation).toBe('legacy');
 expect(resolveWorkflow(f.ctx,'dna-alignment',{workingValues:{}} as any)?.presentation).toBe('legacy');
});
it('fails closed on unavailable versions and declares remaining legacy components explicitly',()=>{
 f.ctx.appConfig={analysis:{workflowVersions:{'gc-analysis':'unknown'}}} as any;expect(()=>resolveWorkflow(f.ctx,'gc-analysis')).toThrow(/version/);
 expect(()=>resolveWorkflow(f.ctx,'removed-component',{workflow:{version:1,component:'removed-component',contractVersion:'evidence-v2',presentation:'evidence-first',consent:'consequence-based'},workingValues:{}})).toThrow(/unavailable/);
 expect(Object.keys(workflowAdmissionPolicy(f.ctx).components)).toContain('dna-alignment');expect(resolveWorkflow(f.ctx,'primer-design')).toBeUndefined();
});

it('persists a server-owned pin and exposes authenticated read-only selection across rollback',async()=>{
 const {default:Fastify}=await import('fastify'),{AgentTaskRuntime}=await import('./AgentTaskRuntime.js'),{registerMaterialTaskRoutes}=await import('../api/routes/material-tasks.js');
 const actor='USR-CONTRACT',root=f.root+'/workflow-tasks',runtime=new AgentTaskRuntime(f.ctx,root,actor);
 f.ctx.appConfig={analysis:{workflowVersions:{'gc-analysis':'evidence-v2'}}} as any;
 const run=await create(f.ctx,'run',{kind:'run',recordId:'RUN-workflow',title:'Retained workflow',status:'planned',createdBy:actor});await f.ctx.authorizationService.ensureOwnerPolicy(run,actor);
 const attached=await runtime.attach({binding:{endpoint:'event-editor',scope:'RUN-workflow',threadId:'workflow-pin'}});
 const started=(await runtime.command(attached.conversationId,{expectedRevision:attached.revision,commandId:'start-workflow',command:{type:'start-task',requestId:'workflow',prompt:'Look at GC samples',context:{originRoute:'/runs/RUN-workflow'}}})).state;
 const spec=await (await import('./InteractionAdapters.js')).interactionAdapter(f.ctx,'gc-analysis');
 let state=await runtime.openWorkspace(started.conversationId,{taskId:started.activeTaskId!,expectedRevision:started.revision,actionId:'gc-working-contract',capabilityId:spec.capability,surfaceId:spec.surface,input:{runId:'RUN-workflow'}});
 const action=state.tasks[0]!.actions[0]!;expect(action.workflow?.contractVersion).toBe('evidence-v2');
 state=(await runtime.command(state.conversationId,{expectedRevision:state.revision,commandId:'retain-fields',command:{type:'update-action',taskId:state.activeTaskId!,actionId:action.actionId,workingValues:{fields:{title:'Unsaved comparison intent'}}}})).state;
 const {GcAnalysisTaskService}=await import('./GcTaskService.js'),reopened=await new GcAnalysisTaskService(f.ctx,root,actor).start({taskOwner:{conversationId:state.conversationId,taskId:state.activeTaskId},runId:'RUN-workflow'});
 expect(reopened.state).toEqual(state);expect(reopened.state.tasks[0]!.actions).toHaveLength(1);
 f.ctx.appConfig.analysis!.workflowVersions!['gc-analysis']='legacy-v1';
 f.ctx.localIdentityService={resolveRequestUser:async()=>({userId:actor})} as any;
 const app=Fastify();registerMaterialTaskRoutes(app,f.ctx,root,()=>undefined);
 try{
  const before=JSON.stringify(await runtime.get(state.conversationId));
  const selected=await app.inject('/agent/workflows/gc-analysis?conversationId='+state.conversationId+'&actionId='+action.actionId);
  expect(selected.statusCode,selected.body).toBe(200);expect(selected.json().workflow).toEqual(action.workflow);
  await expect(new GcAnalysisTaskService(f.ctx,root,actor).compileReview(state.conversationId,{taskId:state.activeTaskId,actionId:action.actionId,expectedRevision:state.revision,intent:{operation:'save-gc-sample-collection'}})).rejects.toThrow(/legacy GC workflow/);
  expect((await app.inject('/agent/workflows/gc-analysis')).json().workflow.contractVersion).toBe('legacy-v1');
  expect((await app.inject('/agent/workflows/gc-analysis?actionId=unbound')).statusCode).toBe(400);
  expect((await app.inject('/agent/workflows/gc-analysis?extra=untrusted')).statusCode).toBe(400);
  expect(JSON.stringify(await runtime.get(state.conversationId))).toBe(before);
  f.ctx.localIdentityService={resolveRequestUser:async()=>({userId:'USR-ANOTHER'})} as any;
  expect((await app.inject('/agent/workflows/gc-analysis?conversationId='+state.conversationId+'&actionId='+action.actionId)).statusCode).toBe(404);
 }finally{await app.close()}
},90000);

it('reads unversioned working sessions without rewriting scientific state or receipts',async()=>{
 const {WorkingAnalysisStore}=await import('../analysis/WorkingAnalysis.js'),{contentHash}=await import('../revisions/RecordRevisionService.js');
 const store=new WorkingAnalysisStore(f.ctx,'USR-CONTRACT');
 const created=await store.create({component:'gc-analysis',runId:'RUN-retained',taskOwner:{conversationId:'CNV-retained',taskId:'TASK-retained',actionId:'retained'}});
 expect(created.schemaVersion).toBe(1);
 const record=(await f.ctx.store.get(created.id))!,legacy={...created};delete legacy.schemaVersion;
 expect((await f.ctx.store.update({envelope:{...record,payload:legacy}})).success).toBe(true);
 const before=await f.ctx.store.get(created.id),read=await store.read(created.id);expect(read.session.schemaVersion).toBeUndefined();
 expect(contentHash(await f.ctx.store.get(created.id))).toBe(contentHash(before));expect(read.session.state).toBe('unreleased');
 expect(f.ctx.validator.validate({...legacy,schemaVersion:2},'https://computable-lab.com/schema/computable-lab/working-analysis-session.schema.yaml').valid).toBe(false);
},90000);

it('resumes the saved GC collection in the visual workflow only at a completed handoff', () => {
 const ref={id:'GCCOL-eggs',revisionRef:{id:'REV-eggs'}};
 const values={fields:{'analysis.collectionRef':ref},lastAccepted:{operation:'save-gc-sample-collection',result:{collectionRef:ref}}};
 const pending={status:'pending' as const,workingValues:values};
 const resolve=(action:Parameters<typeof resolveWorkflow>[2])=>resolveWorkflow(f.ctx,'gc-analysis',action)?.presentation;
 f.ctx.appConfig={analysis:{workflowVersions:{'gc-analysis':'evidence-v2'}}} as any;
 expect(resolve(pending)).toBe('evidence-first');
 for(const status of ['consumed','suspended','result-ready','saving','cancelled'] as const)expect(resolve({...pending,status})).toBe('legacy');
 for(const extra of [{pendingCompile:{intent:{}}},{nativeReview:{draftId:'draft'}},{execution:{phase:'running'}},{fields:{'analysis.collectionRef':{...ref,revisionRef:{id:'REV-other'}}}}]) {
  expect(resolve({...pending,workingValues:{...values,...extra}})).toBe('legacy');
 }
 expect(resolve({...pending,review:{draftId:'draft',revision:1,reviewHash:'hash'}})).toBe('legacy');
 const old=resolveWorkflow(f.ctx,'gc-analysis',{workingValues:{}})!;
 expect(resolve({...pending,workflow:old})).toBe('legacy');
 f.ctx.appConfig.analysis!.workflowVersions!['gc-analysis']='legacy-v1';
 expect(resolve(pending)).toBe('legacy');
});
