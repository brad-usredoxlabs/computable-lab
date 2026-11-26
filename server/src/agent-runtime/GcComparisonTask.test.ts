import {afterEach,expect,it} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {GcAnalysisTaskService} from './GcTaskService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});

it('carries source-bound comparison inspection and a schema-defined AI proposal through the real owner, acceptance and restoration',async()=>{
 const f=await gcAnalysisHarness();fixtures.push(f);
 const collection=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:f.standard.annotatedStandardRef,title:'Synthetic collection',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId}]});
 const chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'matrix-contract'},workspace={operation:'compose-workstate',tabs:[{surface:'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Compare GC samples','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic matrix',journeyThread:{...binding,messageId:'matrix-start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:workspace}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent:workspace,taskOwner:owner});await f.native.accept(gcTuple(entry));
 const service=new GcAnalysisTaskService(f.ctx,taskRoot(f.ctx),gcTestActor);let view=await service.start({taskOwner:owner,review:gcTuple(entry)});
 const edit=async(patch:Record<string,unknown>)=>{const action=view.state.tasks[0]!.actions[0]!;view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...object(action.workingValues.fields),...patch}}})};
 await edit({'analysis.collectionRef':collection.result.collectionRef});
 const snapshot=await service.chatContext(owner.conversationId),tools=(await service.chatReadTools(owner.conversationId,snapshot))!,before=contentHash(await f.ctx.store.list()),read=await tools.execute('inspect_gc_context',{section:'comparison'}),inspection=object(read.value);
 expect(contentHash(await f.ctx.store.list())).toBe(before);expect(object(snapshot.comparison).inspection).toContain('inspect_gc_context');expect(object(inspection.matrix).rows).toHaveLength(2);
 const action=view.state.tasks[0]!.actions[0]!,intent={operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.result.collectionRef,evidenceHash:inspection.evidenceHash,title:'My selected-area comparison',notes:'Two provisional compound matches.',selectedPeaks:inspection.selectedPeaks,matches:inspection.matches};
 const response=await chat.run(gcTestActor,'Save these within-sample percentages','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic matrix',agentTaskTurn:{...owner,actionId:action.actionId,expectedRevision:view.state.revision,purpose:'continue'},journeyThread:{...binding,messageId:'matrix-proposal',originRoute:'/runs/RUN-GCA-TEST/gc-analysis'}},async(_forward,_instruction,context)=>{
  expect(context?.agentDiscussionTool?.intent).toBe('native_proposal');expect(JSON.stringify(context?.agentDiscussionTool?.schema)).toContain('save-gc-comparison');return {success:true,nativeProposal:intent};
 },()=>{});
 expect(response.success).toBe(true);const review=(await service.review(owner.conversationId))!;expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);
 view=await service.get(owner.conversationId);const activeReview=view.state.tasks[0]!.actions[0]!.review;
 await edit({'analysis.matrixMetric':'area_pa_min','analysis.matrixShowStandard':true});expect(view.state.tasks[0]!.actions[0]!.review).toEqual(activeReview);
 view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,review:gcTuple(review)});
 const restored=await new GcAnalysisTaskService(f.ctx,taskRoot(f.ctx),gcTestActor).restoreRead(owner.conversationId),fields=object(restored.state.tasks[0]!.actions[0]!.workingValues.fields);
 expect(object(fields['analysis.matrixRef']).id).toBe(review.result.comparisonId);expect(object(fields['analysis.matrixDraft']).matches).toEqual(intent.matches);expect(fields['analysis.matrixMetric']).toBe('area_pa_min');expect(fields['analysis.matrixShowStandard']).toBe(true);expect(restored.state.tasks[0]!.status).toBe('waiting');
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);
 view=restored;await edit({'analysis.collectionRef':null});expect(view.state.tasks[0]!.actions[0]!.workingValues.fields['analysis.matrixRef']).toBeNull();
},120000);
