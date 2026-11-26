import {afterEach,expect,it,vi} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {GcTaskService} from './GcTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {InteractionController} from './InteractionController.js';
import {object} from '../revisions/RecordRevisionService.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});
it('persists all 36 confirmations in the first accepted transaction, clears native drafts and restores saved statuses without integrating again',async()=>{
 const f=await gcAnalysisHarness();fixtures.push(f);
 const source=await f.integration('CONFIRMATIONS',Array(36).fill(10));
 const assignments=Array.from({length:36},(_,i)=>({peak:i+1,compoundRef:{kind:'ontology',id:`FAME-LOCAL:confirmation-${i+1}`,namespace:'FAME-LOCAL',label:`Synthetic component ${i+1}`},assignmentState:'provisional',rtWindowMin:.15}));
 await f.review({operation:'identify-gc-standard',measurementId:source.measurementId,methodId:source.methodId,analysisRunId:source.analysisRunId,assignments});
 const root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'event-editor' as const,scope:'RUN-GCA-TEST',threadId:'confirmations-save'},intent={operation:'compose-workstate',tabs:[{surface:'gc-review',target:{recordId:'RUN-GCA-TEST'}}],activeTab:{index:0}};
 await chat.run(gcTestActor,'Confirm the standard identities','run-workspace',{runId:'RUN-GCA-TEST',labwares:[],availableVerbs:[],eventSummary:'Synthetic save-flow fixture',journeyThread:{...binding,messageId:'confirmations-start',originRoute:'/runs/RUN-GCA-TEST'}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const attached=(await chat.attach(gcTestActor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},entry=await f.native.compile({adapter:'workstate',intent,taskOwner:owner});await f.native.accept(gcTuple(entry));
 const service=new GcTaskService(f.ctx,root,gcTestActor);let view=await service.get(owner.conversationId),action=view.state.tasks[0]!.actions[0]!;
 const confirmed=assignments.map(a=>({...a,assignmentState:'verified'}));
 view=await service.update(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedActionRevision:action.revision,workingValues:{fields:{measurementId:source.measurementId,'gc.selectedRunId':source.analysisRunId,'gc.draftNames':Object.fromEntries(confirmed.map(a=>[a.peak,{...a,sourceRunId:source.analysisRunId,state:'confirmed'}]))}}});
 const peakHash=contentHash((await f.ctx.store.get(source.peakId))!.payload),runs=(await f.ctx.store.list({kind:'analysis-run'})).length;
 for(let cycle=0;cycle<2;cycle++){
  const compiled=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'identify-gc-standard',measurementId:source.measurementId,methodId:source.methodId,analysisRunId:source.analysisRunId,assignments:confirmed,complete:{}}});
  expect(compiled.compiled.canAccept,JSON.stringify(compiled.compiled.diagnostics)).toBe(true);
  await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:compiled.view.state.revision,review:gcTuple(compiled.compiled)});
  view=await new GcTaskService(f.ctx,root,gcTestActor).get(owner.conversationId);action=view.state.tasks[0]!.actions[0]!;
  expect(action.review).toBeUndefined();expect(action.workingValues.fields['gc.draftNames']).toEqual({});expect(action.workingValues.fields['gc.clearedNames']).toEqual({});
  const stored=((await f.ctx.store.get(source.methodId))!.payload.analysis as any).compound_assignments.filter((a:any)=>a.provenance.source_run_ref.id===source.analysisRunId);
  expect(stored).toHaveLength(36);expect(stored.every((a:any)=>a.assignment_state==='verified')).toBe(true);
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
  const controller=new InteractionController(f.ctx,root,gcTestActor),context=await controller.chatContext(owner.conversationId),lifecycle=object(context!.lifecycle);
  const acceptedStandard=object(object(object(action.workingValues.lastAccepted).result).completion).annotatedStandardRef;
  expect(acceptedStandard).toBeDefined();
  expect(lifecycle).toMatchObject({pendingReview:null,completion:{status:'available'},position:{taskStatus:'waiting',sourceActionStatus:'pending'},acceptedOutputs:{annotatedStandard:{status:'ready',value:acceptedStandard}},destinations:[{component:'gc-analysis',status:'ready',transitionSupported:false,executionAuthorized:false}]});
  expect(object(context!.modelContext).lifecycle).toEqual(lifecycle);
  const reads=await controller.chatReadTools(owner.conversationId,context!);
  expect(reads!.definitions.map(d=>d.function.name)).toContain('inspect_component_continuation');
  expect(await reads!.execute('inspect_component_continuation',{section:'completion'})).toMatchObject({completion:{status:'available'}});
  expect(await reads!.execute('inspect_component_continuation',{section:'destination',destination:'compare-multiple-samples'})).toMatchObject({readiness:{status:'ready'},component:{id:'gc-analysis'}});
  await expect(reads!.execute('inspect_component_continuation',{section:'destination',destination:'invented'})).rejects.toThrow(/declared destination/);
  if(cycle===1){
   const canAccess=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService),standardId=String(object(acceptedStandard).id);
   const acl=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(actor,permission,record,...rest)=>record.recordId===standardId?false:canAccess(actor,permission,record,...rest));
   await expect(reads!.verifyCurrent()).rejects.toThrow(/access denied/);
   expect(await controller.chatContext(owner.conversationId)).toMatchObject({lifecycle:{acceptedOutputs:{annotatedStandard:{status:'forbidden'}},destinations:[{status:'forbidden',inputs:{}}]}});
   acl.mockRestore();
  }
  for(const write of writes){expect(write).not.toHaveBeenCalled();write.mockRestore()}
 }
 expect((await f.ctx.store.list({kind:'analysis-run'}))).toHaveLength(runs);expect(contentHash((await f.ctx.store.get(source.peakId))!.payload)).toBe(peakHash);
 const finish=await service.compileReview(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:view.state.revision,intent:{operation:'finish-gc-review',measurementId:source.measurementId,analysisRunId:source.analysisRunId}});
 expect(finish.compiled.canAccept,JSON.stringify(finish.compiled.diagnostics)).toBe(true);
 view=await service.save(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId,expectedRevision:finish.view.state.revision,review:gcTuple(finish.compiled)});
 const before=contentHash(view.state),writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
 const snapshot=await new InteractionController(f.ctx,root,gcTestActor).continuationContext(owner.conversationId,{taskId:owner.taskId,actionId:action.actionId});
 expect(snapshot).toMatchObject({pendingReview:null,completion:{status:'available'},position:{taskStatus:'completed',sourceActionStatus:'consumed',activeActionId:null},acceptedOutputs:{annotatedStandard:{status:'ready',value:finish.compiled.result.annotatedStandardRef}},destinations:[{status:'ready',transitionSupported:false}]});
 expect(contentHash((await service.get(owner.conversationId)).state)).toBe(before);for(const write of writes){expect(write).not.toHaveBeenCalled();write.mockRestore()}
},180000);
