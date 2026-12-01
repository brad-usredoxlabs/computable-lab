import {fixtureSchema,fixtureOperation,enrollFixture,fixturePayloadSchema} from '../contracts/nativeProposalFixture.js';
import {nativeProposalContract} from './NativeProposal.js';
import {InteractionController} from './InteractionController.js';
import {createAgentOrchestrator} from '../ai/AgentOrchestrator.js';
import {parse} from 'yaml';
import {gcReviewPolicy} from '../analysis/GcReview.js';
import {afterEach,expect,it,vi} from 'vitest';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {StorageService} from '../storage/StorageService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {GcTaskService} from './GcTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import * as adapters from './InteractionAdapters.js';
const actor='USR-CONTRACT',fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const tuple=(d:{draftId:string;revision:number;reviewHash:string})=>({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
async function setup(rollout=false){
 const f=await recordHarness();fixtures.push(f);
 // These are retained native-review contracts; working-entry behavior is qualified separately.
 f.ctx.appConfig={analysis:{workflowVersions:{'gc-review':'legacy-v1'}}} as any;
 for(const [schema,payload] of [['run',{kind:'run',recordId:'RUN-GC-TASK',title:'GC task contract',createdBy:actor,status:'planned'}],['gc-method',{kind:'gc-method',id:'GCM-GC-TASK',name:'Contract GC method',method_version:1}]] as const){const record=await create(f.ctx,schema,payload);await f.ctx.authorizationService.ensureOwnerPolicy(record,actor)}
 const source=join(f.root,'source');await mkdir(join(source,'standard.D'),{recursive:true});await writeFile(join(source,'standard.D/FID1A.CH'),'Hashing fixture, not scientifically integrated.');await writeFile(join(source,'standard.D/SAMPLE.XML'),'<Sample/>');f.ctx.storageService=new StorageService([{id:'source',label:'Contract source',kind:'local-mount',mountPath:source,default:true}]);
 const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'event-editor' as const,scope:'RUN-GC-TASK',threadId:'gc-contract'},intent={operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:'RUN-GC-TASK'}}],activeTab:{index:0}};
 await chat.run(actor,'Review this run’s attached GC standard','run-workspace',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'No execution asserted',journeyThread:{...binding,messageId:'gc-start',originRoute:'/runs/RUN-GC-TASK'}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const task=(await chat.attach(actor,binding))!,owner={conversationId:task.state.conversationId,taskId:task.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),review=await native.compile({adapter:'workstate',intent,taskOwner:owner});expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);if(rollout)f.ctx.appConfig!.analysis!.workflowVersions!['gc-review']='evidence-v2';const accepted=await native.accept(tuple(review));
 const service=new GcTaskService(f.ctx,root,actor);return {...f,service,native,owner,accepted};
}
it('starts only after accepted workspace review, preserves the original task and restores typed fields and its exact native review',async()=>{
 const f=await setup();let view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;expect(view.projection.route).toContain('/runs/RUN-GC-TASK/gc');expect(action.adapterId).toBe('gc-review');expect(view.state.tasks).toHaveLength(1);
 const controller=new InteractionController(f.ctx,taskRoot(f.ctx),actor),context=await controller.chatContext(f.owner.conversationId);
 expect(context).toMatchObject({intake:{devices:[{id:'source'}],methods:[{id:'GCM-GC-TASK'}]}});
 const reads=await controller.chatReadTools(f.owner.conversationId,context!);expect(await reads!.execute('inspect_gc_context',{section:'intake'})).toMatchObject({section:'intake',value:{methods:[{id:'GCM-GC-TASK'}]}});
 view=await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:action.revision??0,workingValues:{fields:{directoryKey:'standard.D','gc.identityQuery':'methyl hexanoate'}}});task=view.state.tasks[0]!;action=task.actions[0]!;
 const request={taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'}},first=await f.service.compileReview(f.owner.conversationId,request),again=await f.service.compileReview(f.owner.conversationId,request);expect(first.compiled.canAccept,JSON.stringify(first.compiled.diagnostics)).toBe(true);expect(again.compiled.draftId).toBe(first.compiled.draftId);
 const restored=await new GcTaskService(f.ctx,taskRoot(f.ctx),actor).get(f.owner.conversationId);expect(restored.state.tasks[0]!.actions[0]!.workingValues.fields['gc.identityQuery']).toBe('methyl hexanoate');expect((await f.service.review(f.owner.conversationId))!.draftId).toBe(first.compiled.draftId);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
 const accepted=await f.service.save(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:first.view.state.revision,review:tuple(first.compiled)});expect(accepted.state.tasks[0]!.status).toBe('waiting');expect(accepted.state.tasks[0]!.currentActionId).toBe(action.actionId);expect(accepted.state.tasks[0]!.actions[0]!.review).toBeUndefined();expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(1);
},30000);
it('rejects a native proposal without scientific mutation and refuses stale cross-device or cross-run edits',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!,before=contentHash((await f.ctx.store.get('RUN-GC-TASK'))!.payload),request={taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'}};
 const compiled=await f.service.compileReview(f.owner.conversationId,request);await expect(f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:0,workingValues:{fields:{directoryKey:'other.D'}}})).rejects.toThrow(/device|changed|reload/i);
 await f.service.reject(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:compiled.view.state.revision,workingValues:{}});expect((await f.native.get(compiled.compiled.draftId)).status).toBe('rejected');expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);expect(contentHash((await f.ctx.store.get('RUN-GC-TASK'))!.payload)).toBe(before);
 const current=await f.service.get(f.owner.conversationId);await expect(f.service.compileReview(f.owner.conversationId,{...request,expectedRevision:current.state.revision,intent:{...request.intent,runId:'RUN-OTHER'}})).rejects.toThrow(/different run|another run/i);
},30000);
it('projects an AI proposal once, deterministically recompiles manual edits and rejects to the original dirty baseline',async()=>{
 const f=await setup();let view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 view=await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:action.revision??0,workingValues:{fields:{'intake.note':'My unsaved note','gc.identityQuery':'manual query'}}});
 const baseline=view.state.tasks[0]!.actions[0]!.workingValues.fields;
 const proposal={operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'};
 const chat=new ChatTaskService(f.ctx,taskRoot(f.ctx));
 const explanation='These are the original acquisition files; review the source before integration.';
 const response=await chat.run(actor,'Review these GC inputs','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'GC source review',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'gc-fields',originRoute:'/runs/RUN-GC-TASK/gc'}},async()=>({success:true,nativeProposal:proposal,notes:[explanation]}),()=>{});
 expect(response.notes).toContain(explanation);expect(response.notes).toContain((await adapters.interactionAdapter(f.ctx,'gc-review')).discovery!.nativeProposal!.readyMessage);
 view=await f.service.get(f.owner.conversationId);action=view.state.tasks[0]!.actions[0]!;
 expect(action.review).toBeDefined();expect(action.workingValues.fields).toMatchObject({'intake.directoryKey':'standard.D','intake.note':'My unsaved note','gc.identityQuery':'manual query'});
 expect(action.workingValues.reviewBaseline).toEqual(baseline);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
 const original=action.review!;
 view=await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...action.workingValues.fields,'intake.note':'Edited after AI'}}});
 action=view.state.tasks[0]!.actions[0]!;expect(action.review!.draftId).toBe(original.draftId);expect(action.review!.revision).toBeGreaterThan(original.revision);
 const draft=await f.native.get(action.review!.draftId);expect((draft.input as any).intent.note).toBe('Edited after AI');expect((draft.input as any).userRequest).toBe('Review these GC inputs');
 await expect(f.service.save(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,review:original})).rejects.toThrow(/changed/);
 view=await f.service.reject(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,workingValues:{}});
 expect(view.state.tasks[0]!.actions[0]!.workingValues.fields).toEqual(baseline);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
},30000);

it('accepts the explicit execution command envelope without treating it as a native save review',async()=>{const f=await setup(),v=await f.service.get(f.owner.conversationId),t=v.state.tasks[0]!,a=t.actions[0]!;await expect(f.service.save(f.owner.conversationId,{taskId:t.taskId,actionId:a.actionId,expectedRevision:v.state.revision,input:{operation:'execute-integration',analysisRunId:'ANR-NOT-ACCEPTED'}})).rejects.toThrow(/Accept this integration/);},30000);

it('preserves manual integration settings in a small AI patch, saves one reviewed run and never executes on proposal or acceptance',async()=>{
 const f=await setup(),engine=parse(await readFile(new URL('../../../records/seed/analysis-engine/ENG-PEAKINTEG-2-1.yaml',import.meta.url),'utf8'));delete engine.$schema;const record=await create(f.ctx,'analysis-engine',engine);await f.ctx.authorizationService.ensureOwnerPolicy(record,actor);
 let view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 const attached=await f.service.compileReview(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'}});
 view=await f.service.save(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:attached.view.state.revision,review:tuple(attached.compiled)});action=view.state.tasks[0]!.actions[0]!;
 const evidence=await f.service.chatContext(f.owner.conversationId);
 expect((evidence.formProposal as any).propertySchemas.mapping).toEqual(gcReviewPolicy().schema.$defs.peakMapping);
 const parameters={...Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,value])=>(value as any).default!==undefined).map(([key,value])=>[key,(value as any).default])),timed_events:[{at_min:2,integration:'off'},{at_min:6,integration:'on'}]};
 view=await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...action.workingValues.fields,'gc.parameters':parameters,'gc.areaReject':{value:120,unit:'pA*s'}}}});
 const proposal=await f.service.compileReview(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'integrate-gc',parameterChanges:{peak_width_s:18}}});
 expect(proposal.compiled.canAccept,JSON.stringify(proposal.compiled.diagnostics)).toBe(true);
 expect(proposal.compiled.result.parameters).toMatchObject({...parameters,peak_width_s:18,area_reject_pa_min:2});expect(proposal.view.state.tasks[0]!.actions[0]!.workingValues.fields['gc.areaReject']).toEqual({value:120,unit:'pA*s'});expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 view=await f.service.save(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:proposal.view.state.revision,review:tuple(proposal.compiled)});
 const runs=await f.ctx.store.list({kind:'analysis-run'});expect(runs).toHaveLength(1);expect(runs[0]!.payload.status).toBe('queued');expect(view.state.tasks[0]!.actions[0]!.workingValues.execution).toBeUndefined();
 const changedThreshold=await f.service.compileReview(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'integrate-gc',parameterChanges:{area_reject_pa_min:3}}});expect(changedThreshold.compiled.canAccept,JSON.stringify(changedThreshold.compiled.diagnostics)).toBe(true);expect(changedThreshold.compiled.result.parameters.area_reject_pa_min).toBe(3);expect(changedThreshold.view.state.tasks[0]!.actions[0]!.workingValues.fields['gc.areaReject']).toEqual({value:3,unit:'pA*min'});expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);
},30000);
it('refuses an AI response prepared before a manual field edit',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 let release:()=>void=()=>{},started=false;const gate=new Promise<void>(resolve=>{release=resolve});
 const pending=new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Review inputs','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'Source review',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'gc-late',originRoute:'/runs/RUN-GC-TASK/gc'}},async()=>{started=true;await gate;return {success:true,nativeProposal:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'}}},()=>{});
 const refused=expect(pending).rejects.toThrow(/changed/);await vi.waitFor(()=>expect(started).toBe(true),{timeout:10000});
 const fresh=await f.service.get(f.owner.conversationId),current=fresh.state.tasks[0]!.actions[0]!;
 await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:current.revision??0,workingValues:{fields:{'intake.note':'New scientist edit'}}});release();await refused;
 const saved=await f.service.get(f.owner.conversationId);expect(saved.state.tasks[0]!.actions[0]!.workingValues.fields['intake.note']).toBe('New scientist edit');expect(saved.state.tasks[0]!.actions[0]!.review).toBeUndefined();expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
},30000);

it('keeps a response prepared before a presentation-only selection change, with native compilation and no scientific write',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 const result=await new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Review the acquisition inputs','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'Source review',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'gc-presentation-only',originRoute:'/runs/RUN-GC-TASK/gc'}},async()=>{
  const fresh=await f.service.get(f.owner.conversationId),current=fresh.state.tasks[0]!.actions[0]!;
  await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:current.actionId,expectedActionRevision:current.revision,workingValues:{fields:{...current.workingValues.fields,'gc.selected':'0'}}});
  return {success:true,nativeProposal:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'}};
 },()=>{});
 expect(result.success).toBe(true);const current=(await f.service.get(f.owner.conversationId)).state.tasks[0]!.actions[0]!;
 expect(current.review).toBeDefined();expect(current.workingValues.fields['gc.selected']).toBe('0');expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
},30000);

it('refuses an in-flight proposal after another client rejects its native review',async()=>{
 const f=await setup(),first=await f.service.get(f.owner.conversationId),task=first.state.tasks[0]!,action=task.actions[0]!;
 const intent={operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:'standard.D'};
 const compiled=await f.service.compileReview(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:first.state.revision,intent});
 expect(compiled.compiled.canAccept).toBe(true);
 const pending=new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Revise the acquisition review','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'Source review',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:compiled.view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'gc-rejected-in-flight',originRoute:'/runs/RUN-GC-TASK/gc'}},async()=>{
  const fresh=await f.service.get(f.owner.conversationId);
  await f.service.reject(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:fresh.state.revision,workingValues:{}});
  return {success:true,nativeProposal:intent};
 },()=>{});
 await expect(pending).rejects.toThrow(/changed while this request/);
 expect((await f.service.get(f.owner.conversationId)).state.tasks[0]!.actions[0]!.review).toBeUndefined();
 expect((await f.native.get(compiled.compiled.draftId)).status).toBe('rejected');
 expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
},30000);

it('carries a GC observation through the real task and default orchestrator as prose, without an event-graph fallback or source writes',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!,before=contentHash((await f.ctx.store.get('GCM-GC-TASK'))!.payload),complete=vi.fn(()=>{throw new Error('No compiler coercion for a GC observation')}),executeTool=vi.fn(()=>{throw new Error('No engine or writer for an observation')});
 let captured:any;
 const orchestrator=createAgentOrchestrator({complete,completeStream:async function*(request){captured=request;yield {id:'gc-answer',choices:[{index:0,delta:{content:'That is an unmatched measured peak; its identity needs evidence beyond retention time.'},finish_reason:'stop' as const}]};}},{getToolDefinitions:()=>[],executeTool},{model:'test'},{},{store:f.ctx.store});
 const chat=new ChatTaskService(f.ctx,taskRoot(f.ctx));
 const result=await chat.run(actor,'There is an unmatched peak at 42.81 minutes on the standard.','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'gc-observation',originRoute:'/runs/RUN-GC-TASK/gc'}},async(forward,instruction,context)=>{expect(context?.nativeInteraction?.component).toBe('gc-review');expect(context?.agentDiscussionTool).toMatchObject({intent:'native_proposal',inputField:'proposal'});expect(context).not.toHaveProperty('runExecution');expect(context).not.toHaveProperty('protocolLibrary');return orchestrator.run({surface:'analysis',prompt:'There is an unmatched peak at 42.81 minutes on the standard.',context:{...context!,agentDiscussionInstruction:instruction!},...(forward?{onEvent:forward}:{})})},()=>{});
 expect(result).toMatchObject({success:true,proseDeliverable:true});expect(captured.tool_choice).toBe('auto');expect(complete).not.toHaveBeenCalled();expect(executeTool).not.toHaveBeenCalled();expect(contentHash((await f.ctx.store.get('GCM-GC-TASK'))!.payload)).toBe(before);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 const restored=await f.service.get(f.owner.conversationId);expect(restored.state.tasks[0]!.currentActionId).toBe(action.actionId);expect(restored.state.tasks[0]!.turns!.at(-1)!.phase).toBe('responded');
},30000);


it('carries a novel schema-defined proposal through the shared AI path and real native compile/accept without a new intent branch',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
  const contract=nativeProposalContract(f.ctx,'gc-review',enrollFixture(registry.adapters['gc-review']))!;
  const installed=adapters.interactionAdapter;
  vi.spyOn(adapters,'interactionAdapter').mockImplementation(async(ctx,id)=>id==='gc-review'?registry.adapters['gc-review']:installed(ctx,id));
  vi.spyOn(InteractionController.prototype,'nativeProposalContract').mockResolvedValue(contract);
  // This is fixture-owned domain adaptation. The shared orchestrator and
  // controller know neither this operation nor its field mapping.
  const compile=GcTaskService.prototype.compileReview;
  const native=vi.spyOn(GcTaskService.prototype,'compileReview').mockImplementation(function(this:GcTaskService,id,raw){
   const request=raw as any;return compile.call(this,id,{...request,intent:{operation:'attach-gc-package',runId:'RUN-GC-TASK',methodId:'GCM-GC-TASK',deviceId:'source',directoryKey:request.intent.directory,note:request.intent.note}});
  });
  const executeTool=vi.fn(()=>{throw new Error('No execution from a proposal')}),requests:any[]=[],events:any[]=[];
  const intent={operation:fixtureOperation,note:'Fixture-only original scientist note',directory:'standard.D'};
  const orchestrator=createAgentOrchestrator({complete:vi.fn(()=>{throw new Error('No fallback')}),completeStream:async function*(request){requests.push(request);yield {id:'new-operation',choices:[{index:0,delta:{tool_calls:[{id:'proposal',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'native_proposal',proposal:intent,text:'Review the supplied fixture acquisition note.'})}}]},finish_reason:'tool_calls'}]}}},{getToolDefinitions:()=>[],executeTool},{model:'fixture'},{},{});
  const result=await new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Keep my fixture note','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'generic-native-proposal',originRoute:'/runs/RUN-GC-TASK/gc'}},async(forward,instruction,context,reads)=>orchestrator.run({surface:'analysis',prompt:'Keep my fixture note',context:{...context!,agentDiscussionInstruction:instruction},nativeReadTool:reads,onEvent:forward}),event=>events.push(event));
  expect(result).toMatchObject({success:true,usage:{turns:1}});expect(result).not.toHaveProperty('nativeProposal');expect(result.notes).toContain(contract.readyMessage);
  expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0].tools)).toContain(fixtureOperation);expect(native).toHaveBeenCalledOnce();expect(executeTool).not.toHaveBeenCalled();
  expect(events.some(event=>event.type==='gc_review_proposal')).toBe(false);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
  const current=await f.service.get(f.owner.conversationId),review=current.state.tasks[0]!.actions[0]!.review!;
  const saved=await f.service.save(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:current.state.revision,review});
  expect(saved.state.activeTaskId).toBe(task.taskId);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(1);
  expect(await f.native.accept(review)).toMatchObject({packageId:expect.any(String)});expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(1);
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
},30000);

it('refuses an invalid generic payload before native compilation and does not trust browser proposal declarations',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!;
 f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
  const contract=nativeProposalContract(f.ctx,'gc-review',enrollFixture(registry.adapters['gc-review']))!;
  vi.spyOn(InteractionController.prototype,'nativeProposalContract').mockResolvedValue(contract);
  const compile=vi.spyOn(GcTaskService.prototype,'compileReview');
  await expect(new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Review the note','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'',agentDiscussionTool:{intent:'execute_everything',inputField:'unsafe'},agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'generic-invalid',originRoute:'/runs/RUN-GC-TASK/gc'}},async(_forward,_instruction,context)=>{
   expect(context!.agentDiscussionTool!.intent).toBe('native_proposal');
   return {success:true,nativeProposal:{operation:fixtureOperation,note:42}};
  },()=>{})).rejects.toThrow(/Invalid native proposal/);
  expect(compile).not.toHaveBeenCalled();expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
},30000);


it('withholds generic answer text when native fields change during inference',async()=>{
 const f=await setup(),view=await f.service.get(f.owner.conversationId),task=view.state.tasks[0]!,action=task.actions[0]!,events:any[]=[];
 f.ctx.validator.addSchema(fixturePayloadSchema,fixtureSchema);
 try{
  const registry=parse(await readFile(new URL('../../../config/agent/interaction-adapters.yaml',import.meta.url),'utf8'));
  vi.spyOn(InteractionController.prototype,'nativeProposalContract').mockResolvedValue(nativeProposalContract(f.ctx,'gc-review',enrollFixture(registry.adapters['gc-review']))!);
  await expect(new ChatTaskService(f.ctx,taskRoot(f.ctx)).run(actor,'Explain the current fields','analysis',{runId:'RUN-GC-TASK',labwares:[],availableVerbs:[],eventSummary:'',agentTaskTurn:{...f.owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{endpoint:'event-editor',scope:'RUN-GC-TASK',threadId:'gc-contract',messageId:'generic-stale-prose',originRoute:'/runs/RUN-GC-TASK/gc'}},async(forward)=>{
   forward!({type:'text_delta',delta:'Outdated answer which must not be published.'});
   const fresh=await f.service.get(f.owner.conversationId),current=fresh.state.tasks[0]!.actions[0]!;
   await f.service.update(f.owner.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedActionRevision:current.revision,workingValues:{fields:{...current.workingValues.fields,'intake.note':'New scientist edit'}}});
   return {success:true};
  },event=>events.push(event))).rejects.toThrow(/changed while this request/);
  expect(events.some(event=>event.type==='text_delta')).toBe(false);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
 }finally{f.ctx.validator.removeSchema(fixtureSchema)}
},30000);

it('keeps a pending legacy workspace receipt on its compatible contract after the new default is enabled',async()=>{
 const f=await setup(true),view=await f.service.get(f.owner.conversationId),action=view.state.tasks[0]!.actions[0]!;
 expect(action.workflow).toMatchObject({contractVersion:'legacy-v1',consent:'legacy-review'});
 expect(f.ctx.appConfig!.analysis!.workflowVersions!['gc-review']).toBe('evidence-v2');
 expect(await f.service.chatContext(f.owner.conversationId)).toMatchObject({intake:{devices:[{id:'source'}]}});
 expect(await f.ctx.store.list({kind:'measurement'})).toHaveLength(0);
},90000);
