import {afterEach,expect,it,vi} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {GcTaskService,GcAnalysisTaskService} from './GcTaskService.js';
import {InteractionController} from './InteractionController.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {createAgentOrchestrator} from '../ai/AgentOrchestrator.js';
import {discoverComponents} from './ComponentCatalogue.js';
import type {CompletionRequest} from '../ai/types.js';
import Fastify from 'fastify';
import {registerMaterialTaskRoutes} from '../api/routes/material-tasks.js';
import type {AppContext} from '../server.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});
async function fixture(pendingReview=false){
 const f=await gcAnalysisHarness();fixtures.push(f);const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'component-transition'},intent={operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Review the standard','run-workspace',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic transition fixture',journeyThread:{...binding,messageId:'start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent,taskOwner:owner});await f.native.accept(gcTuple(entry));
 const source=new GcTaskService(f.ctx,root,gcTestActor),controller=()=>new InteractionController(f.ctx,root,gcTestActor);let view=await source.get(owner.conversationId),action=view.state.tasks[0]!.actions[0]!;
 view=await source.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{measurementId:f.standard.measurementId,'gc.selectedRunId':f.standard.analysisRunId}}});
 const assignments=f.intent.matches.map(m=>({peak:m.standardPeak,compoundRef:m.compoundRef,assignmentState:'provisional',rtWindowMin:.15})),compiled=await source.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'identify-gc-standard',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,methodId:f.standard.methodId,assignments,complete:{}}});
 expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
 view=await source.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:compiled.view.state.revision,review:gcTuple(compiled.compiled)});
 if(pendingReview){const next=await source.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'identify-gc-standard',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,methodId:f.standard.methodId,assignments}});view=next.view}
 action=view.state.tasks[0]!.actions[0]!;
 const command=async(commandId='transition-one')=>{const context=await controller().componentContext(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId}),destination=context.lifecycle.destinations[0]!;return {taskId:owner.taskId,sourceActionId:action.actionId,transitionId:destination.id,expectedRevision:(await source.get(owner.conversationId)).state.revision,commandId,contractHash:context.lifecycle.contractHash!,evidenceHash:destination.evidenceHash,disposition:'keep-working-values'}};
 return {...f,root,chat,binding,owner,source,controller,view,action,command};
}
it('opens the declared consumer with frozen inputs; preserves both forms through duplicate, inspection, return and restart',async()=>{
 const f=await fixture(true),original=contentHash({fields:f.action.workingValues,review:f.action.review}),command=await f.command(),writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
 let view=await f.controller().transition(f.owner.conversationId,command),task=view.state.tasks[0]!,source=task.actions[0]!,consumer=task.actions[1]!;
 expect(view.projection.route).toContain('/runs/RUN-GCA-TEST/analysis?');expect(task.taskId).toBe(f.owner.taskId);expect(source.status).toBe('suspended');expect(contentHash({fields:source.workingValues,review:source.review})).toBe(original);
 expect(consumer.adapterId).toBe('gc-analysis');expect(consumer.workingValues.fields['analysis.annotatedStandardRef']).toEqual(consumer.componentTransition!.inputs.annotatedStandard);
 expect((await f.controller().transition(f.owner.conversationId,command)).state).toEqual(view.state);
 expect((await f.controller().transition(f.owner.conversationId,{...command,commandId:'duplicate-click'})).state.tasks[0]!.actions).toHaveLength(2);
 const analysis=new GcAnalysisTaskService(f.ctx,f.root,gcTestActor);
 view=await analysis.update(f.owner.conversationId,{taskId:task.taskId,actionId:consumer.actionId,expectedActionRevision:consumer.revision,workingValues:{fields:{...object(consumer.workingValues.fields),'analysis.reportNotes':'Retained sample work'}}});
 const before=contentHash(view.state),inspection=await f.controller().componentContext(f.owner.conversationId,{taskId:task.taskId,actionId:source.actionId});
 expect(inspection.lifecycle.pendingReview).toEqual(source.review);expect(inspection.inspectionRoute).toContain('/agent/inspect/');expect(contentHash((await analysis.get(f.owner.conversationId)).state)).toBe(before);
 view=await f.controller().resumeComponent(f.owner.conversationId,{taskId:task.taskId,actionId:source.actionId,expectedRevision:view.state.revision,commandId:'return-source',disposition:'keep-working-values'});
 expect(view.projection.route).toContain('/runs/RUN-GCA-TEST/gc?');expect(contentHash({fields:view.state.tasks[0]!.actions[0]!.workingValues,review:view.state.tasks[0]!.actions[0]!.review})).toBe(original);
 view=await f.controller().transition(f.owner.conversationId,await f.command('resume-consumer'));task=view.state.tasks[0]!;expect(task.actions).toHaveLength(2);expect(task.actions[1]!.workingValues.fields['analysis.reportNotes']).toBe('Retained sample work');
 expect((await f.controller().get(f.owner.conversationId)).state).toEqual(view.state);
 for(const write of writes)expect(write).not.toHaveBeenCalled();
},90000);
it('rejects stale devices, invented destinations and revoked access before changing ownership',async()=>{
 const f=await fixture(),command=await f.command(),initial=(await f.source.get(f.owner.conversationId)).state;
 await expect(f.controller().transition(f.owner.conversationId,{...command,route:'/invented'})).rejects.toThrow(/Invalid component/);
 await expect(f.controller().transition(f.owner.conversationId,{...command,transitionId:'invented'})).rejects.toThrow(/declared next/);
 expect((await f.source.get(f.owner.conversationId)).state).toEqual(initial);
 const standardId=String(object(object(object(object(f.action.workingValues.lastAccepted).result).completion).annotatedStandardRef).id);
 const can=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService),acl=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(actor,action,record,...rest)=>record.recordId===standardId?false:can(actor,action,record,...rest));
 await expect(f.controller().transition(f.owner.conversationId,command)).rejects.toMatchObject({status:403});acl.mockRestore();
 const action=initial.tasks[0]!.actions[0]!;await f.source.update(f.owner.conversationId,{taskId:f.owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...object(action.workingValues.fields),'gc.windowMin':.2}}});
 await expect(f.controller().transition(f.owner.conversationId,command)).rejects.toThrow(/Another device/);expect((await f.source.get(f.owner.conversationId)).state.tasks[0]!.actions).toHaveLength(1);
},90000);
it('refuses busy execution and changed entry evidence without replacing the producer',async()=>{
 const f=await fixture(),command=await f.command();
 await expect(f.controller().transition(f.owner.conversationId,{...command,evidenceHash:'0'.repeat(64)})).rejects.toThrow(/inputs changed/);
 let view=await f.source.get(f.owner.conversationId),action=view.state.tasks[0]!.actions[0]!;
 const busy=await new AgentTaskRuntime(f.ctx,f.root,gcTestActor).command(f.owner.conversationId,{commandId:'native-execution-fixture',expectedRevision:view.state.revision,command:{type:'update-action',taskId:f.owner.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{phase:'running',analysisRunId:f.standard.analysisRunId}}}});
 await expect(f.controller().transition(f.owner.conversationId,{...command,expectedRevision:busy.state.revision})).rejects.toThrow(/save, execution/);
 expect((await f.source.get(f.owner.conversationId)).state.tasks[0]!.actions).toHaveLength(1);
},90000);
it('binds HTTP inspection and transition to the authenticated actor and rejects client-supplied routes',async()=>{
 const f=await fixture(),app=Fastify(),ctx={...f.ctx,localIdentityService:{resolveRequestUser:async(request:{headers:Record<string,unknown>})=>({userId:request.headers['x-cl-session']==='owner-session'?gcTestActor:request.headers['x-user-id']??null})} as AppContext};
 registerMaterialTaskRoutes(app,ctx,f.root,()=>undefined);
 try{
  const base='/agent/interactions/'+f.owner.conversationId,query='?'+new URLSearchParams({taskId:f.owner.taskId,actionId:f.action.actionId});
  expect((await app.inject({method:'GET',url:base+'/continuation'+query})).statusCode).toBe(401);
  expect((await app.inject({method:'GET',url:base+'/continuation'+query,headers:{'x-user-id':'USR-OTHER'}})).statusCode).toBe(404);
  const inspection=await app.inject({method:'GET',url:base+'/continuation'+query,headers:{'x-cl-session':'owner-session','x-user-id':'USR-SPOOF'}});expect(inspection.statusCode,inspection.body).toBe(200);expect(inspection.headers['cache-control']).toBe('no-store');
  const command=await f.command();expect((await app.inject({method:'POST',url:base+'/transition',headers:{'x-cl-session':'owner-session'},payload:{...command,route:'/invented'}})).statusCode).toBe(400);
  const opened=await app.inject({method:'POST',url:base+'/transition',headers:{'x-cl-session':'owner-session','x-user-id':'USR-SPOOF'},payload:command});expect(opened.statusCode,opened.body).toBe(200);expect(opened.json().state.tasks[0].actions[1].adapterId).toBe('gc-analysis');
 }finally{await app.close()}
},90000);
it('uses the real dialogue envelope and atomically records navigation with its answer, so cold retry never calls the model again',async()=>{
 const f=await fixture(),requests:CompletionRequest[]=[],executeTool=vi.fn(),orchestrator=createAgentOrchestrator({complete:vi.fn(),completeStream:async function*(request){requests.push(request);yield {id:'next',choices:[{index:0,delta:{tool_calls:[{id:'transition',type:'function',function:{name:'agent_intent',arguments:JSON.stringify({intent:'component_transition',transition:{transitionId:'compare-multiple-samples'}})}}]},finish_reason:'tool_calls'}]};}},{getToolDefinitions:()=>[],executeTool},{model:'test'},{},{componentDiscovery:()=>discoverComponents(f.ctx)});
 const context={runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'',agentTaskTurn:{...f.owner,actionId:f.action.actionId,expectedRevision:f.view.state.revision,purpose:'continue' as const},journeyThread:{...f.binding,messageId:'compare-request',originRoute:'/runs/RUN-GCA-TEST/gc'}};
 const run=()=>f.chat.run(gcTestActor,'I saved the standard. Now I want to compare multiple samples!','analysis',context,async(forward,instruction,effective,reads)=>orchestrator.run({surface:'analysis',prompt:'Compare multiple samples',context:{...effective!,agentDiscussionInstruction:instruction},nativeReadTool:reads,onEvent:forward}),()=>{});
 const result=await run();expect(result.success,JSON.stringify(result)).toBe(true);expect(requests).toHaveLength(1);expect(JSON.stringify(requests[0]!.tools)).toContain('component_transition');expect(executeTool).not.toHaveBeenCalled();
 const view=await f.controller().get(f.owner.conversationId),task=view.state.tasks[0]!;expect(task.currentActionId).toBe(task.actions[1]!.actionId);expect(task.turns!.at(-1)).toMatchObject({phase:'responded',delivery:{result:{componentTransition:{transitionId:'compare-multiple-samples'}}}});
 expect(await run()).toEqual(result);expect(requests).toHaveLength(1);expect((await f.controller().get(f.owner.conversationId)).state.tasks[0]!.actions).toHaveLength(2);
},90000);
