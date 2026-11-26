import {afterEach,expect,it} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {inspectGcComparison} from '../analysis/GcComparison.js';
import {exportGcReport} from '../analysis/GcAnalysisReport.js';
import {ChatTaskService} from './ChatTaskService.js';
import {GcAnalysisTaskService} from './GcTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});

it('finishes the original task from a typed AI report proposal, recovers a lost save response, and retains downloadable reports',async()=>{
 const f=await gcAnalysisHarness();fixtures.push(f);
 const collection=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Report inputs',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId}]});
 const inspection=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:collection.result.collectionRef});
 const comparison=await f.review({operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.result.collectionRef,evidenceHash:inspection.evidenceHash,selectedPeaks:inspection.selectedPeaks,matches:inspection.matches,title:'Saved comparison',notes:'Provisional selected compound areas.'});
 const chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'report-contract'},workspace={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Finish my GC report','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic report',journeyThread:{...binding,messageId:'report-start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:workspace}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent:workspace,taskOwner:owner});await f.native.accept(gcTuple(entry));
 const service=new GcAnalysisTaskService(f.ctx,taskRoot(f.ctx),gcTestActor);let view=await service.start({taskOwner:owner,review:gcTuple(entry)});
 const edit=async(patch:Record<string,unknown>)=>{const action=view.state.tasks[0]!.actions[0]!;view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...object(action.workingValues.fields),...patch}}})};
 await edit({'analysis.collectionRef':collection.result.collectionRef});await edit({'analysis.matrixRef':comparison.result.comparisonRef});await edit({'analysis.reportTitle':'My report','analysis.reportNotes':'Reviewed selected areas, no concentration claim.'});
 const tools=(await service.chatReadTools(owner.conversationId))!,before=contentHash(await f.ctx.store.list()),read=await tools.execute('inspect_gc_context',{section:'report'});expect(object(read.value).completeness).toBe('complete');expect(contentHash(await f.ctx.store.list())).toBe(before);
 const action=view.state.tasks[0]!.actions[0]!,intent={operation:'finish-gc-comparison',runId:'RUN-GCA-TEST',comparisonRef:comparison.result.comparisonRef,metricId:'selected_area_percent',includeStandard:false,title:'My report',notes:'Reviewed selected areas, no concentration claim.',completeness:'complete'};
 const response=await chat.run(gcTestActor,'Finish this report','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic report',agentTaskTurn:{...owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{...binding,messageId:'report-proposal',originRoute:'/runs/RUN-GCA-TEST/gc-analysis'}},async(_forward,_instruction,context)=>{expect(JSON.stringify(context?.agentDiscussionTool?.schema)).toContain('finish-gc-comparison');return {success:true,nativeProposal:intent}},()=>{});
 expect(response.success).toBe(true);const reviewed=(await service.review(owner.conversationId))!;expect(reviewed.canAccept,JSON.stringify(reviewed.diagnostics)).toBe(true);
 // The server saved the exact native receipt; the client's save response was lost.
 await f.native.accept(gcTuple(reviewed));view=await new GcAnalysisTaskService(f.ctx,taskRoot(f.ctx),gcTestActor).restoreRead(owner.conversationId);
 expect(view.state.tasks[0]!.status).toBe('completed');expect(view.state.activeTaskId).toBeNull();expect(view.projection.route).toContain('/runs/RUN-GCA-TEST/analysis?');const done=view.state.tasks[0]!.actions[0]!;
 expect(done.boundResult?.references.report?.recordId).toBe(reviewed.result.reportId);expect(done.boundResult?.references.reportRevision?.recordId).toBe(reviewed.result.reportRevisionId);expect(done.boundResult?.references.analysisRunRevision).toBeUndefined();expect(done.continuation?.nativeSelection).toBeDefined();
 const restored=await new GcAnalysisTaskService(f.ctx,taskRoot(f.ctx),gcTestActor).restoreRead(owner.conversationId);expect(restored.state.tasks[0]!.status).toBe('completed');expect(await f.ctx.store.list({kind:'gc-analysis-report'})).toHaveLength(1);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);
 expect(JSON.parse((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(reviewed.result.reportId),'json')).content).report.completeness).toBe('complete');
},120000);
