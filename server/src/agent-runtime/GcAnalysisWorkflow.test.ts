import {afterEach,expect,it,vi} from 'vitest';
import {cp} from 'node:fs/promises';
import {join} from 'node:path';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {create} from '../contracts/recordHarness.js';
import {ChatTaskService} from './ChatTaskService.js';
import {GcTaskService,GcAnalysisTaskService} from './GcTaskService.js';
import {InteractionController} from './InteractionController.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readGcSampleCollection} from '../analysis/GcSampleCollection.js';
import {inspectGcComparison,readGcComparison} from '../analysis/GcComparison.js';
import {inspectGcReport,exportGcReport} from '../analysis/GcAnalysisReport.js';
import {readJourneyView} from '../journeys/JourneyViewService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';

const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});

// The executor in this test emits independently specified table truth. The
// separate GcSampleCollectionIntegration suite runs the real decoder/integrator.
it.each([['independent',1],['handoff',1],['independent',3],['handoff',3]] as const)('completes %s entry with %i samples, frozen sources, report/export and read-only journey recovery',async(door,sampleCount)=>{
 const f=await gcAnalysisHarness();fixtures.push(f);
 const run=await create(f.ctx,'run',{kind:'run',recordId:'RUN-GCA-FOREIGN',title:'Original sample execution',status:'planned'});await f.ctx.authorizationService.ensureOwnerPolicy(run,gcTestActor);
 const foreign=await f.integration('FOREIGN',[2,8,90],run.recordId),foreignHash=contentHash((await f.ctx.store.get(run.recordId))!.payload);
 await cp(join(f.source,'SAMPLE.D'),join(f.source,'RAW.D'),{recursive:true});
 const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'stage4-'+door},workspace={operation:'compose-workstate',tabs:[{surface:door==='handoff'?'gc-review':'gc-analysis',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Compare my GC samples','analysis',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic stage 4 qualification',journeyThread:{...binding,messageId:'start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:workspace}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent:workspace,taskOwner:owner});await f.native.accept(gcTuple(entry));
 const service=new GcAnalysisTaskService(f.ctx,root,gcTestActor);let standardRef=f.standard.annotatedStandardRef;
 if(door==='handoff'){
  const source=new GcTaskService(f.ctx,root,gcTestActor);let view=await source.get(owner.conversationId),action=view.state.tasks[0]!.actions[0]!;
  view=await source.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{measurementId:f.standard.measurementId,'gc.selectedRunId':f.standard.analysisRunId}}});
  const published=await source.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'identify-gc-standard',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,methodId:f.standard.methodId,assignments:f.intent.matches.map(m=>({peak:m.standardPeak,compoundRef:m.compoundRef,assignmentState:'verified',rtWindowMin:.15})),complete:{}}});
  expect(published.compiled.canAccept,JSON.stringify(published.compiled.diagnostics)).toBe(true);view=await source.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:published.view.state.revision,review:gcTuple(published.compiled)});standardRef=object(published.compiled.result.completion).annotatedStandardRef;
  expect(view.state.tasks[0]!.actions[0]!.status).toBe('pending');view=await source.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:view.state.tasks[0]!.actions[0]!.revision,workingValues:{fields:{...object(view.state.tasks[0]!.actions[0]!.workingValues.fields),'gc.windowMin':.27}}});
  const controller=new InteractionController(f.ctx,root,gcTestActor),context=await controller.componentContext(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId}),destination=context.lifecycle.destinations[0]!,before=contentHash(await f.ctx.store.list());
  await controller.transition(owner.conversationId,{taskId:owner.taskId,sourceActionId:action.actionId,transitionId:destination.id,expectedRevision:view.state.revision,commandId:'stage4-handoff',contractHash:context.lifecycle.contractHash,evidenceHash:destination.evidenceHash,disposition:'keep-working-values'});
  expect(contentHash(await f.ctx.store.list())).toBe(before);
 }
 const current=async()=>{const view=await service.get(owner.conversationId),task=view.state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)!;return {view,action}};
 const edit=async(patch:Record<string,unknown>)=>{const {action}=await current();return service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{...object(action.workingValues.fields),...patch}}})};
 const compile=async(intent:Record<string,unknown>)=>{const {view,action}=await current();return service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent})};
 const accept=async(review:Awaited<ReturnType<typeof compile>>)=>{expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);const {action}=await current();return service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:review.view.state.revision,review:gcTuple(review.compiled)})};
 const verifyCompletion=async(view:Awaited<ReturnType<typeof service.get>>,actionId:string)=>{
  const task=view.state.tasks[0]!;expect(view.projection.route).toContain('/analysis?');
  if(door==='independent'){expect(task.status).toBe('completed');expect(view.projection.componentSourceActionId).toBe(actionId);return}
  expect(task.status).toBe('active');expect(task.currentActionId).toBeUndefined();expect(task.context.componentSourceActionId).toBe(actionId);expect(task.actions[0]!.status).toBe('suspended');expect(task.actions[0]!.workingValues.fields['gc.windowMin']).toBe(.27);
  const controller=new InteractionController(f.ctx,root,gcTestActor),before=contentHash(await f.ctx.store.list());expect(await controller.chatContext(owner.conversationId)).toMatchObject({component:'gc-analysis',readOnly:true});expect((await controller.componentContext(owner.conversationId,{taskId:owner.taskId,actionId:task.actions[0]!.actionId})).resumeAvailable).toBe(true);expect(contentHash(await f.ctx.store.list())).toBe(before);
 };
 const returnToProducer=async()=>{
  if(door!=='handoff')return;const controller=new InteractionController(f.ctx,root,gcTestActor),view=await controller.get(owner.conversationId),source=view.state.tasks[0]!.actions[0]!,before=contentHash(await f.ctx.store.list());const returned=await controller.resumeComponent(owner.conversationId,{taskId:owner.taskId,actionId:source.actionId,expectedRevision:view.state.revision,commandId:'explicit-return-after-report',disposition:'keep-working-values'});expect(returned.projection.route).toContain('/gc?');expect(returned.state.tasks[0]!.currentActionId).toBe(source.actionId);expect(returned.state.tasks[0]!.actions[0]!.workingValues.fields['gc.windowMin']).toBe(.27);expect(returned.state.tasks[0]!.actions.at(-1)!.status).toBe('consumed');expect(contentHash(await f.ctx.store.list())).toBe(before);
 };
 await edit({'analysis.annotatedStandardRef':standardRef});
 if(sampleCount===1){
  const collection=await compile({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:standardRef,title:'One reviewed sample',samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId}]});await accept(collection);
  const inspection=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:collection.compiled.result.collectionRef});expect(inspection.matrix!.rows[0]!.cells[inspection.samples[0]!.id]!.selected_area_percent).toBeCloseTo(200/3);
  const comparison=await compile({operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:collection.compiled.result.collectionRef,evidenceHash:inspection.evidenceHash,selectedPeaks:inspection.selectedPeaks,matches:inspection.matches,title:'One-sample matrix',notes:'Reviewed within-sample selected areas.'});await accept(comparison);
  const finish=await compile({operation:'finish-gc-comparison',runId:'RUN-GCA-TEST',comparisonRef:comparison.compiled.result.comparisonRef,metricId:'selected_area_percent',includeStandard:false,title:'One-sample report',notes:'No concentration or biological claim.',completeness:'complete'}),actionId=(await current()).action.actionId;const done=await accept(finish);await verifyCompletion(done,actionId);
  const restored=await new GcAnalysisTaskService(f.ctx,root,gcTestActor).restoreRead(owner.conversationId);expect(restored.state.activeTaskId).toBe(door==='independent'?null:owner.taskId);expect(restored.projection.route).toContain('/analysis?');expect(restored.state.tasks[0]!.taskId).toBe(owner.taskId);
  const exported=JSON.parse((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(finish.compiled.result.reportId),'json')).content);expect(exported.report.annotatedStandardRef).toEqual(standardRef);expect(exported.report.columns).toHaveLength(1);
  const before=contentHash(await f.ctx.store.list()),journey=await readJourneyView(f.ctx,root,gcTestActor,'gc-analysis',{...owner,runId:'RUN-GCA-TEST',actionId});expect(journey.status).toBe('completed');expect(contentHash(await f.ctx.store.list())).toBe(before);await returnToProducer();return;
 }
 if(door==='independent'){
  const empty=await f.review({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:standardRef,title:'Empty draft',samples:[]}),inspected=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:empty.result.collectionRef});
  const invalid=await f.native.compile({adapter:'gc-review',intent:{operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:empty.result.collectionRef,title:'Not a complete analysis',notes:'No samples exist.',evidenceHash:inspected.evidenceHash,selectedPeaks:inspected.selectedPeaks,matches:inspected.matches}});expect(invalid.canAccept).toBe(false);
 }
 const inputs=[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,label:'First'},{measurementId:foreign.measurementId,analysisRunId:foreign.analysisRunId,label:'Foreign'},{folder:{deviceId:'source',directoryKey:'RAW.D'},label:'Raw folder'}];
 const collectionIntent={operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',annotatedStandardRef:standardRef,title:'Three mixed-source samples',samples:inputs};
 const first=await compile(collectionIntent);await accept(first);
 const firstCollection=await readGcSampleCollection(f.ctx,gcTestActor,first.compiled.result.collectionRef),raw=firstCollection.payload.samples[2]!,firstHash=contentHash(firstCollection.payload);
 expect(firstCollection.payload.samples.map(m=>m.state)).toEqual(['ready','ready','awaiting-integration']);expect(firstCollection.payload.samples[1]!.sourceRunRef.id).toBe(run.recordId);expect(contentHash((await f.ctx.store.get(run.recordId))!.payload)).toBe(foreignHash);
 await edit({'analysis.collectionSampleId':raw.id});
 const queued=await compile({operation:'integrate-gc',measurementId:raw.measurementRef.id,parameterChanges:{peak_width_s:9}});await accept(queued);
 const prepared=await current(),queuedJourney=await readJourneyView(f.ctx,root,gcTestActor,'gc-analysis',{...owner,runId:'RUN-GCA-TEST',actionId:prepared.action.actionId});expect(queuedJourney.lanes[0]!.steps.find(s=>s.id==='integrate-compare')).toMatchObject({completion:'draft',execution:'queued',pendingChanges:1});
 const execution=vi.spyOn(AnalysisRunner.prototype,'executeRun').mockImplementation(async id=>{
  expect(id).toBe(queued.compiled.result.analysisRunId);
  const template=(await f.ctx.store.get(f.sample.analysisRunId))!,record=(await f.ctx.store.get(id))!,refs:Record<string,unknown>={};
  for(const [name,key]of [['peak_table','PEAKS'],['signal_plus_baseline','SIGNAL']]){
   const original=(await f.ctx.store.get(name==='peak_table'?f.sample.peakId:String(object(object(object(template.payload).outputManifest).artifactRefs)[name]&&object(object(object(object(template.payload).outputManifest).artifactRefs)[name]).artifactRecordId)))!;
   const artifactId='AOUT-STAGE4-'+key,rows=[5,15,80].map((area,i)=>({peak:i+1,rt_min:i+1,area_pa_min:area,height_pa:area,saturated:false,flags:[]}));
   const artifact=await create(f.ctx,'analysis-output-artifact',{...object(original.payload),id:artifactId,runRef:{kind:'record',type:'analysis-run',id},...(name==='peak_table'?{inlineValue:{columns:[],rows}}:{})});await f.ctx.authorizationService.ensureOwnerPolicy(artifact,gcTestActor);refs[name]={artifactRecordId:artifactId};
  }
  expect((await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),status:'succeeded',outputManifest:{artifactRefs:refs},engineProvenance:object(template.payload).engineProvenance}},actor:gcTestActor})).success).toBe(true);
  return {recordId:id,status:'succeeded',manifest:{artifactRefs:refs},artifactRefs:refs} as Awaited<ReturnType<AnalysisRunner['executeRun']>>;
 });
 expect(execution).not.toHaveBeenCalled();const {view:beforeRun,action:runAction}=await current();await service.save(owner.conversationId,{taskId:owner.taskId,actionId:runAction.actionId,expectedRevision:beforeRun.state.revision,input:{operation:'execute-integration',analysisRunId:queued.compiled.result.analysisRunId}});expect(execution).toHaveBeenCalledOnce();
 expect((await readGcSampleCollection(f.ctx,gcTestActor,first.compiled.result.collectionRef)).payload.samples[2]!.state).toBe('awaiting-integration');
 const samples=firstCollection.payload.samples.map(m=>({measurementId:m.measurementRef.id,analysisRunId:m.integrationRef?.id??queued.compiled.result.analysisRunId,label:m.label})),selected=await compile({...collectionIntent,samples,previousRef:first.compiled.result.collectionRef});await accept(selected);
 expect(contentHash((await readGcSampleCollection(f.ctx,gcTestActor,first.compiled.result.collectionRef)).payload)).toBe(firstHash);
 if(door==='independent'){
  const later=await f.review({operation:'finish-gc-review',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,unassignedReason:'Later explicit standard publication.'});
  expect(later.result.annotatedStandardRef).not.toEqual(standardRef);await edit({'analysis.collectionStandardRef':later.result.annotatedStandardRef});
  const revision=await compile({...collectionIntent,annotatedStandardRef:later.result.annotatedStandardRef,samples,previousRef:selected.compiled.result.collectionRef});expect(revision.compiled.canAccept,JSON.stringify(revision.compiled.diagnostics)).toBe(true);
  expect(object((await current()).action.workingValues.fields)['analysis.annotatedStandardRef']).toEqual(standardRef);
  await service.reject(owner.conversationId,{taskId:owner.taskId,actionId:(await current()).action.actionId,expectedRevision:revision.view.state.revision,workingValues:{}});
 }
 const inspected=await inspectGcComparison(f.ctx,gcTestActor,'RUN-GCA-TEST',{collectionRef:selected.compiled.result.collectionRef}),ids=inspected.samples.map(s=>s.id),expected=[[200/3,100/3],[20,80],[25,75]];
 for(let s=0;s<3;s++)for(let i=0;i<2;i++)expect(inspected.matrix!.rows[i]!.cells[ids[s]!]!.selected_area_percent).toBeCloseTo(expected[s]![i]!);
 const saved=await compile({operation:'save-gc-comparison',runId:'RUN-GCA-TEST',collectionRef:selected.compiled.result.collectionRef,evidenceHash:inspected.evidenceHash,selectedPeaks:inspected.selectedPeaks,matches:inspected.matches,title:'Independently checked areas',notes:'Synthetic table truth; no calibration or biological claim.'});await accept(saved);
 for(const metricId of ['selected_area_percent','area_pa_min','rt_min','height_pa','area_percent']){
  const report=await inspectGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',{comparisonRef:saved.compiled.result.comparisonRef,metricId,includeStandard:true});expect(report.completeness).toBe('complete');
  const values:Record<string,number[]>={selected_area_percent:[200/3,20,25],area_pa_min:[20,2,5],rt_min:[1,1,1],height_pa:[20,2,5],area_percent:[200/3,2,5]};for(let i=0;i<3;i++)expect(report.rows[0]!.cells[ids[i]!]!.value).toBeCloseTo(values[metricId]![i]!);
 }
 const finish={operation:'finish-gc-comparison',runId:'RUN-GCA-TEST',comparisonRef:saved.compiled.result.comparisonRef,metricId:'selected_area_percent',includeStandard:false,title:'Three-sample report',notes:'Reviewed selected areas; missing values remain unknown.',completeness:'complete'};
 const fields=object((await current()).action.workingValues.fields);await edit({'analysis.matrixDraft':{...object(fields['analysis.matrixDraft']),notes:'Unaccepted changes'}});await expect(compile(finish)).rejects.toThrow(/Save or discard/);await edit({'analysis.matrixDraft':fields['analysis.matrixDraft']});
 const completed=await compile(finish);const done=await accept(completed);await verifyCompletion(done,runAction.actionId);
 const output=JSON.parse((await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(completed.compiled.result.reportId),'json')).content);expect(output.report.sampleSources).toHaveLength(3);expect(output.report.annotatedStandardRef).toEqual(standardRef);expect(output.collection.samples[1].sourceRunRef.id).toBe(run.recordId);
 for(const format of ['csv','html']){const file=await exportGcReport(f.ctx,gcTestActor,'RUN-GCA-TEST',String(completed.compiled.result.reportId),format);expect(file.content).toContain(object(standardRef).id);expect(file.content).toContain(queued.compiled.result.analysisRunId);expect(file.content).toContain(String(output.report.rows[0].cells[ids[0]!].value));}
 const restored=await new GcAnalysisTaskService(f.ctx,root,gcTestActor).restoreRead(owner.conversationId);expect(restored.state.tasks[0]!.taskId).toBe(owner.taskId);expect(restored.state.activeTaskId).toBe(door==='independent'?null:owner.taskId);expect(restored.projection.route).toContain('/analysis?');
 const before=contentHash(await f.ctx.store.list()),journey=await readJourneyView(f.ctx,root,gcTestActor,'gc-analysis',{...owner,runId:'RUN-GCA-TEST',actionId:runAction.actionId});expect(journey.status,JSON.stringify(journey)).toBe('completed');expect(journey.lanes[0]!.steps).toHaveLength(3);expect(journey.lanes[0]!.steps.every(s=>s.canOpen&&s.completion==='saved')).toBe(true);expect(contentHash(await f.ctx.store.list())).toBe(before);
 await expect(readJourneyView(f.ctx,root,'USR-OTHER','gc-analysis',{...owner,runId:'RUN-GCA-TEST'})).rejects.toThrow();expect((await readGcComparison(f.ctx,gcTestActor,saved.compiled.result.comparisonRef)).payload.annotatedStandardRef).toEqual(standardRef);await returnToProducer();
},180000);
