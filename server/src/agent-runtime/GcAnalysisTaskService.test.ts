import {afterEach,expect,it} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {openGcAnalysisWorkspace,taskRoot} from './WorkspaceTaskEntry.js';
import {GcAnalysisTaskService} from './GcTaskService.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});
async function openAcceptedWorkspace(workflowVersion:'legacy-v1'|'evidence-v2'){
 const f=await gcAnalysisHarness(undefined,workflowVersion);fixtures.push(f);const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'comparison-contract'},intent={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Compare this GC sample with my reviewed standard','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic source context',journeyThread:{...binding,messageId:'gc-compare-start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent,taskOwner:owner});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await f.native.accept(gcTuple(entry));const service=new GcAnalysisTaskService(f.ctx,root,gcTestActor);const view=await service.start({taskOwner:owner,review:gcTuple(entry)}),action=view.state.tasks[0]!.actions[0]!;
 return {f,root,owner,entry,service,view,action};
}
it('keeps native comparison fields/reviews and explicit execution in the original conversation',async()=>{
 const opened=await openAcceptedWorkspace('legacy-v1');const {f,service,owner,action,root}=opened;let {view}=opened;
 expect(action.adapterId).toBe('gc-analysis');view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{'analysis.standardMeasurementId':f.standard.measurementId,'analysis.sampleMeasurementId':f.sample.measurementId,'analysis.matches':f.intent.matches}}});
 const preparation=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'finish-gc-review',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,unassignedReason:f.intent.unassignedReason}});expect(preparation.compiled.canAccept,JSON.stringify(preparation.compiled.diagnostics)).toBe(true);view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:preparation.view.state.revision,review:gcTuple(preparation.compiled)});expect(view.state.activeTaskId).toBe(owner.taskId);expect(view.state.tasks[0]!.currentActionId).toBe(action.actionId);
 const preparedAction=view.state.tasks[0]!.actions[0]!;
 expect(preparedAction.workingValues.fields['analysis.annotatedStandardRef']).toEqual(preparation.compiled.result.annotatedStandardRef);
 view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:preparedAction.revision,workingValues:{fields:{...preparedAction.workingValues.fields,'analysis.annotatedStandardRef':f.standard.annotatedStandardRef,'analysis.standardMeasurementId':'MSR-WRONG','analysis.standardRunId':'ANR-WRONG'}}});
 const selected=view.state.tasks[0]!.actions[0]!.workingValues.fields;
 expect(selected['analysis.standardMeasurementId']).toBe(f.standard.measurementId);expect(selected['analysis.standardRunId']).toBe(f.standard.analysisRunId);expect(selected['analysis.matches']).toEqual([]);
 const comparisonIntent={...f.intent};delete (comparisonIntent as any).annotatedStandardRef;
 const reviewed=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:comparisonIntent});expect(reviewed.compiled.canAccept,JSON.stringify(reviewed.compiled.diagnostics)).toBe(true);const actionAfterReview=reviewed.view.state.tasks[0]!.actions[0]!;reviewed.view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:actionAfterReview.revision,workingValues:{fields:{...actionAfterReview.workingValues.fields,'analysis.compareOpen':true}}});expect((await service.review(owner.conversationId))?.draftId).toBe(reviewed.compiled.draftId);const restored=await new GcAnalysisTaskService(f.ctx,root,gcTestActor).get(owner.conversationId);expect(restored.state.tasks[0]!.actions[0]!.review).toEqual(gcTuple(reviewed.compiled));expect(restored.state.tasks[0]!.actions[0]!.workingValues.fields['analysis.matches']).toEqual(f.intent.matches);const context=await service.chatContext(owner.conversationId);expect((context.sources as any).standard.rows).toHaveLength(2);expect((context.sources as any).standard.annotatedStandardRef).toEqual(f.standard.annotatedStandardRef);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);
 view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:reviewed.view.state.revision,review:gcTuple(reviewed.compiled)});const job=String(reviewed.compiled.result.analysisRunId);expect((await f.ctx.store.get(job))!.payload.status).toBe('queued');view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,input:{operation:'execute-gc-analysis',analysisRunId:job}});expect((await f.ctx.store.get(job))!.payload.status).toBe('succeeded');expect(view.state.activeTaskId).toBe(owner.taskId);
 const finish=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'finish-gc-analysis',runId:'RUN-GCA-TEST',measurementId:f.sample.measurementId,analysisRunId:job,unassignedReason:f.intent.unassignedReason}});view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:finish.view.state.revision,review:gcTuple(finish.compiled)});expect(view.state.activeTaskId).toBeNull();expect(view.state.tasks[0]!.actions[0]!.boundResult?.type).toBe('GcAnalysisReference');
},90000);

it('starts a newly accepted analysis journey in the visual workflow and reuses its owner on reload',async()=>{
 const {service,owner,entry,view,action}=await openAcceptedWorkspace('evidence-v2');
 expect(action.workflow?.presentation).toBe('evidence-first');
 expect(action.workingValues.workingAnalysisId).toBeUndefined();
 const reopened=await service.start({taskOwner:owner,review:gcTuple(entry)});
 expect(reopened.state).toEqual(view.state);
},90000);

it('continues a retained comparison once and keeps its pending review and selections on their original action',async()=>{
 const {f,owner,service,action,view,root}=await openAcceptedWorkspace('legacy-v1');
 f.ctx.appConfig!.analysis!.workflowVersions!['gc-analysis']='evidence-v2';
 const runId='RUN-GCA-TEST';
 const open=(fromActionId:string)=>openGcAnalysisWorkspace(f.ctx,root,gcTestActor,runId,{conversationId:owner.conversationId,fromActionId});
 const args={taskId:owner.taskId,actionId:action.actionId};
 const fields={'analysis.annotatedStandardRef':f.standard.annotatedStandardRef};
 const updated=await service.update(owner.conversationId,{...args,expectedRevision:view.state.revision,workingValues:{fields}});
 const reviewed=await service.compileReview(owner.conversationId,{...args,expectedRevision:updated.state.revision,intent:{operation:'finish-gc-review',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,unassignedReason:f.intent.unassignedReason}});
 await expect(open(action.actionId)).rejects.toThrow(/pending|review/i);
 const rejected=await service.reject(owner.conversationId,{...args,expectedRevision:reviewed.view.state.revision,workingValues:{}});
 await expect(open('wrong-action')).rejects.toThrow();
 const continued=await open(action.actionId);
 const retained=continued.state.tasks[0]!.actions.find(a=>a.actionId===action.actionId)!;
 expect(retained.status).toBe('suspended');
 expect(retained.workingValues).toEqual(rejected.state.tasks[0]!.actions[0]!.workingValues);
 const next=continued.state.tasks[0]!.actions.at(-1)!;
 expect(next.actionId).toBe(continued.state.tasks[0]!.currentActionId);
 expect(next.workspaceSourceActionId).toBe(action.actionId);
 expect(next.workflow?.presentation).toBe('evidence-first');
 expect(next.workingValues.workingAnalysisId).toBeUndefined();
 expect((await open(action.actionId)).state).toEqual(continued.state);
},90000);
