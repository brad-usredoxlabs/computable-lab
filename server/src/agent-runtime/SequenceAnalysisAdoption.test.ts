import {afterEach,expect,it,vi} from 'vitest';
import {mkdir,writeFile,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {recordHarness} from '../contracts/recordHarness.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {StorageService} from '../storage/StorageService.js';
import {binaryHash} from '../sequences/sequenceRuntime.js';
import {alignmentEvidence,inspectAlignmentWindow} from '../sequences/SequenceAnalysisInspection.js';
import {DnaAlignmentTaskService} from './DnaAlignmentTaskService.js';
import {ConservationTaskService} from './ConservationTaskService.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {GenomicsContinuationService} from './GenomicsContinuationService.js';
import {InteractionController} from './InteractionController.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {regionFixture,closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
const actor='USR-CONTRACT',fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const current=(view:any)=>{const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId)??view.state.tasks.at(-1);return {task,action:task.actions.find((a:any)=>a.actionId===task.currentActionId)??task.actions.at(-1)}};
const scope=(view:any)=>{const c=current(view);return {taskId:c.task.taskId,actionId:c.action.actionId,expectedRevision:view.state.revision}};
const tuple=(draft:any)=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
async function alignmentFixture(real=false){
 const f=await recordHarness();fixtures.push(f);const root=taskRoot(f.ctx),storage=join(f.root,'storage');await mkdir(storage);f.ctx.storageService=new StorageService([{id:'private',label:'Fixture',kind:'local-mount',mountPath:storage,default:true}]);
 const native=new SequenceService(f.ctx,actor),source=await native.apply({operation:'import_sequences',requestId:'sources',projectIds:[],sequences:[{label:'A',alphabet:'iupac_dna',topology:'linear',residues:'AACGT'},{label:'B',alphabet:'iupac_dna',topology:'linear',residues:real?'AACGTT':'AATGT'}]});
 const saved=await native.apply({operation:'save_collection',requestId:'collection',label:'Stage 4 references',projectIds:[],members:(source.sequences as any[]).map(s=>s.revisionRef)});
 let executable=process.env.CL_TEST_MAFFT!;
 if(!real){executable=join(f.root,'deterministic-passthrough-fixture');await writeFile(executable,'#!/bin/sh\nif [ "$1" = "--version" ]; then echo v7.526; exit 0; fi\nfor input do :; done\ncat "$input"\n');await chmod(executable,0o755);}
 await native.apply({operation:'configure_endpoint',requestId:'endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-STAGE4',label:real?'Real MAFFT':'Deterministic fixture, not scientific engine proof',engine:'mafft',runtime:'local',version:'7.526',executable,executableSha256:await binaryHash(executable),threads:1,timeoutSeconds:60}});
 const make=()=>new DnaAlignmentTaskService(f.ctx,root,actor),input={binding:{endpoint:'sequences',scope:'stage4-alignment',threadId:'alignment-review'},requestId:'alignment-entry',projectIds:[],library:{handoffType:'library',collectionRef:saved.revisionRef}};
 const view=await make().start(input);return {...f,root,native,saved,make,input,view,id:view.state.conversationId};
}
async function runAlignment(f:Awaited<ReturnType<typeof alignmentFixture>>){
 let view=await f.make().update(f.id,{...scope(f.view),workingValues:{fields:{...current(f.view).action.workingValues.fields,endpoint:'SEQEP-STAGE4',parameters:{strategy:'auto',maxIterations:0}}}});
 return f.make().save(f.id,{...scope(view),input:{operation:'execute-mafft'}});
}
it('reviews settings through generic native AI, freezes producing settings and inspects selected coordinates without writes',async()=>{
 const f=await alignmentFixture(),chat=new ChatTaskService(f.ctx,f.root),initial=scope(f.view);
 const result=await chat.run(actor,'Review these MAFFT settings','sequences',{labwares:[],availableVerbs:[],eventSummary:'Exact collection',agentTaskTurn:{...initial,conversationId:f.id,purpose:'continue'},journeyThread:{...f.view.state.binding,messageId:'stage4-ai-settings',originRoute:f.view.projection.route}},async(_emit,_instruction,context)=>{
  expect(context?.agentDiscussionTool?.intent).toBe('native_proposal');expect(context?.nativeInteraction?.contextVersion).toBe(1);
  return {success:true,nativeProposal:{operation:'review_alignment_settings',collectionRef:f.saved.revisionRef,endpointRef:{kind:'record',type:'sequence-endpoint',id:'SEQEP-STAGE4'},parameters:{strategy:'globalpair',maxIterations:2}}};
 },()=>{});expect(result.success).toBe(true);
 let view=await f.make().get(f.id),review=(await f.make().review(f.id))!;expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 view=await f.make().save(f.id,{...scope(view),review:tuple(review)});expect(current(view).action.workingValues.fields.parameters).toEqual({strategy:'globalpair',maxIterations:2});
 const finished=await f.make().save(f.id,{...scope(view),input:{operation:'execute-mafft'}}),runId=object(current(finished).action.continuation?.nativeSelection).alignmentRunId as string;
 const schema='https://computable-lab.com/schema/computable-lab/sequence-analysis/genomics-handoff.schema.yaml#/$defs/alignment';
 const savedAction=current(finished).action;
 const verify=()=>DnaAlignmentTaskService.verifySavedOutput(f.ctx,actor,savedAction,'alignmentHandoff',schema);
 const beforeVerification=contentHash(await f.ctx.store.list());
 expect(await verify()).toMatchObject({recordId:runId,recordKind:'analysis-run'});
 expect(contentHash(await f.ctx.store.list())).toEqual(beforeVerification);
 const stale=structuredClone(savedAction);
 stale.boundResult!.references.alignmentArtifact!.revision='stale';
 await expect(DnaAlignmentTaskService.verifySavedOutput(f.ctx,actor,stale,'alignmentHandoff',schema)).rejects.toThrow();
 expect((await f.make().save(f.id,{...scope(view),input:{operation:'execute-mafft'}})).state.activeTaskId).toBeNull();expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);
 const inspected=await f.make().start({...f.input,binding:{...f.input.binding,threadId:'inspect-saved'},requestId:'inspect-entry',alignmentRef:{kind:'record',type:'analysis-run',id:runId}}),id=inspected.state.conversationId;
 const controller=new InteractionController(f.ctx,f.root,actor),snapshot=(await controller.chatContext(id))!,tools=(await controller.chatReadTools(id,snapshot))!;
 expect(object(snapshot.producing).parameters).toEqual({strategy:'globalpair',maxIterations:2});const before=contentHash(await f.ctx.store.list());
 const window=await tools.execute('inspect_sequence_alignment',{section:'alignment',start:2,end:4}) as any;expect(window.rows[0].coordinateMap).toEqual([2,3,4]);expect(window.rows[0].strand).toBe('forward');expect(contentHash(await f.ctx.store.list())).toBe(before);
 await expect(tools.execute('inspect_sequence_alignment',{section:'alignment',start:1,end:999})).rejects.toThrow(/columns/);
 const edited=await f.make().update(id,{...scope(inspected),workingValues:{fields:{...current(inspected).action.workingValues.fields,parameters:{strategy:'localpair',maxIterations:0},alignmentSelection:{sequenceIds:[window.rows[0].sequenceId],start:2,end:3}}}});
 await expect(tools.verifyCurrent()).rejects.toThrow(/changed/);const context=await controller.chatContext(id);expect(object(context!.producing).parameters).toEqual({strategy:'globalpair',maxIterations:2});expect(object(context!.fields).parameters).toEqual({strategy:'localpair',maxIterations:0});
 await f.make().get(id);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);expect(current(edited).action.actionId).toBe(current(inspected).action.actionId);
 let revision=await f.make().revise(f.id,{...scope(finished)});revision=await f.make().update(f.id,{...scope(revision),workingValues:{fields:{...current(revision).action.workingValues.fields,parameters:{strategy:'localpair',maxIterations:0}}}});
 const selected=await f.make().compileReview(f.id,{...scope(revision),intent:{operation:'use_saved_alignment',alignmentRef:{kind:'record',type:'analysis-run',id:runId}}});revision=await f.make().save(f.id,{...scope(selected.view),review:tuple(selected.compiled)});
 const graph=await new GenomicsContinuationService(f.ctx,f.root,actor).inspect(f.id,current(revision).task.taskId);expect(graph.steps.at(-1)!.scienceChanged).toBe(false);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);

},60000);
it('independently inspects pinned legacy alignment gaps/strand with honest engine limits and generic region proposals',async()=>{
 const f=await regionFixture(),root=taskRoot(f.ctx),service=new ConservationTaskService(f.ctx,root,actor),view=await service.start({binding:{endpoint:'sequences',scope:'stage4-regions',threadId:'regions'},requestId:'region-entry',projectIds:[],alignmentRef:{kind:'record',type:'analysis-run',id:f.run.recordId}}),id=view.state.conversationId,controller=new InteractionController(f.ctx,root,actor);
 const snapshot=(await controller.chatContext(id))!,tools=(await controller.chatReadTools(id,snapshot))!,before=contentHash(await f.ctx.store.list());
 expect(snapshot.evidenceLimits).toEqual(expect.arrayContaining([expect.stringMatching(/engine contract is unknown/)]));
 const rows=await tools.execute('inspect_sequence_regions',{section:'alignment',start:1,end:3}) as any;expect(rows.rows[0].coordinateMap).toEqual([null,1,2]);expect(contentHash(await f.ctx.store.list())).toBe(before);
 const proposal=await controller.nativeDispatch(id,'compileReview',{...scope(view),intent:{...f.intent,alignmentRef:current(view).action.input.artifactRef,requestId:undefined}});expect((proposal as any).compiled.canAccept,JSON.stringify((proposal as any).compiled.diagnostics)).toBe(true);
 const saved=await service.save(id,{...scope((proposal as any).view),review:tuple((proposal as any).compiled)});expect(saved.state.activeTaskId).toBeNull();expect(await f.ctx.store.list({kind:'conservation-region-set'})).toHaveLength(1);await expect(new ConservationTaskService(f.ctx,root,'USR-OTHER').get(id)).rejects.toThrow();
});
it.skipIf(!process.env.CL_TEST_MAFFT)('carries Library → real MAFFT → Region Analysis in the original task with immutable input bases and source maps',async()=>{
 const f=await alignmentFixture(true),library=new SequenceLibraryTaskService(f.ctx,f.root,actor),started=await library.start({binding:{endpoint:'sequences',scope:'full-chain',threadId:'chain'},requestId:'library-start',projectIds:[],collectionRef:f.saved.revisionRef}),id=started.state.conversationId;
 const collection=await library.compileReview(id,{...scope(started),intent:{operation:'save_collection',label:'Reviewed chain references',members:(await alignmentEvidence(f.ctx,actor,{collectionRef:String(object(f.saved.revisionRef).id)})).members.map(m=>({kind:'record',type:'record-revision',id:m.revisionId}))}});let view=await library.save(id,{...scope(collection.view),review:tuple(collection.compiled)});
 const finish=await library.compileReview(id,{...scope(view),intent:{operation:'finish-sequence-library',collectionRef:current(view).action.workingValues.collection.revisionRef}});view=await library.save(id,{...scope(finish.view),review:tuple(finish.compiled)});
 const continuation=new GenomicsContinuationService(f.ctx,f.root,actor);view=await continuation.continue(id,{...scope(view),adapterId:'dna-alignment'});const originalTask=current(view).task.taskId;
 view=await f.make().update(id,{...scope(view),workingValues:{fields:{...current(view).action.workingValues.fields,endpoint:'SEQEP-STAGE4'}}});view=await f.make().save(id,{...scope(view),input:{operation:'execute-mafft'}});
 const runId=object(current(view).action.continuation?.nativeSelection).alignmentRunId as string,evidence=await alignmentEvidence(f.ctx,actor,{runId});expect(evidence.rows.map(row=>row.aligned.replace(/-/g,'').toUpperCase())).toEqual(['AACGT','AACGTT']);
 const port={handoffType:'alignment',runRef:await f.native.pin({id:runId},['analysis-run']),artifactRef:await f.native.pin({id:evidence.producing.artifactId},['analysis-output-artifact']),collectionRef:{kind:'record',type:'record-revision',id:evidence.collectionId}};
 const independent=new ConservationTaskService(f.ctx,f.root,actor),separate=await independent.start({binding:{endpoint:'sequences',scope:'independent-regions',threadId:'pinned-port'},requestId:'region-port',projectIds:[],alignmentHandoff:port});expect(current(separate).action.input.producingRunRef).toEqual(port.runRef);expect((await independent.source(separate.state.conversationId)).rows.map((row:any)=>({aligned:row.aligned,coordinateMap:row.coordinateMap}))).toEqual(evidence.rows.map(row=>({aligned:row.aligned,coordinateMap:row.coordinateMap})));

 view=await continuation.continue(id,{...scope(view),adapterId:'sequence-regions'});expect(current(view).task.taskId).toBe(originalTask);const regionService=new ConservationTaskService(f.ctx,f.root,actor),old=contentHash(await f.ctx.store.list({kind:'analysis-run'}));await regionService.restoreRead(id);expect(contentHash(await f.ctx.store.list({kind:'analysis-run'}))).toBe(old);
 const context=await regionService.chatContext(id),tools=await regionService.chatReadTools(id,context),window=await tools.execute('inspect_sequence_regions',{section:'alignment'}) as any;expect(window.rows.map((row:any)=>row.aligned)).toEqual(evidence.rows.map(row=>row.aligned));
 const alignmentAction=view.state.tasks[0]!.actions.find(a=>a.adapterId==='dna-alignment')!;
 view=await regionService.update(id,{...scope(view),workingValues:{fields:{...current(view).action.workingValues.fields,question:'Conserved columns in the supplied references',metric:'identical_columns_v1',denominator:'non_gap_columns',weighting:'sequence_count',gap:'exclude_column',ambiguity:'exclude_column',coverage:0,coverageDenominator:'all_columns',membership:Object.fromEntries(evidence.rows.map(row=>[row.sequenceId,{role:'target'}])),regions:[{start:1,end:2}]}}});
 view=await regionService.save(id,{...scope(view),input:{operation:'save-regions'}});const regionId=object(current(view).action.continuation?.nativeSelection).regionSetId as string,oldRegion=structuredClone((await f.ctx.store.get(regionId))!.payload);
 view=await f.make().revise(id,{taskId:originalTask,actionId:alignmentAction.actionId,expectedRevision:view.state.revision});view=await f.make().update(id,{...scope(view),workingValues:{fields:{...current(view).action.workingValues.fields,parameters:{strategy:'globalpair',maxIterations:1}}}});
 const apply=SequenceService.prototype.apply;let lost=false;vi.spyOn(SequenceService.prototype,'apply').mockImplementation(async function(...args){const result=await apply.apply(this,args);if(!lost&&object(args[0]).operation==='run_mafft'){lost=true;throw new Error('Lost result acknowledgment')}return result});
 await expect(f.make().save(id,{...scope(view),input:{operation:'execute-mafft'}})).rejects.toThrow(/Lost result acknowledgment/);
 const science=contentHash(await f.ctx.store.list());view=await f.make().restoreRead(id);expect(contentHash(await f.ctx.store.list())).toBe(science);expect(current(view).action.workingValues.execution.needsDependencyReview).toBe(true);expect(await f.ctx.store.list({kind:'scientific-dependency-review'})).toHaveLength(0);
 view=await f.make().save(id,{...scope(view),input:{operation:'execute-mafft'}});expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);expect((await f.ctx.store.get(regionId))!.payload).toEqual(oldRegion);
 const receipts=await f.ctx.store.list({kind:'scientific-dependency-review'});expect(receipts).toHaveLength(1);expect((receipts[0]!.payload.affected as any[]).some(row=>row.recordId===regionId)).toBe(true);

},60000);

it('refuses oversized windows rather than silently omitting rows, and preserves resolution in explicit subsets',()=>{
 const rows=['A','B'].map(sequenceId=>{let pos=0;const aligned='A-'.repeat(15000);return {sequenceId,aligned,coordinateMap:[...aligned].map(base=>base==='-'?null:++pos)}});
 expect(()=>inspectAlignmentWindow(rows,{})).toThrow(/50,000/);const window=inspectAlignmentWindow(rows,{sequenceIds:['A'],start:1001,end:3000});expect(window).toMatchObject({totalRows:2,totalColumns:30000,returnedRows:1,filtered:true});expect(window.rows[0]!.aligned.length).toBe(2000);expect(window.rows[0]!.coordinateMap.slice(0,4)).toEqual([501,null,502,null]);
});
