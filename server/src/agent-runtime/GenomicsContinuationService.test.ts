import {readJourneyView} from '../journeys/JourneyViewService.js';
import {InteractionController} from './InteractionController.js';
import {AgentTaskRuntime} from './AgentTaskRuntime.js';
import {afterEach,expect,it,vi} from 'vitest';
import {regionFixture,closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
import {ConservationTaskService} from './ConservationTaskService.js';
import {PrimerDesignTaskService} from './PrimerDesignTaskService.js';
import {GenomicsContinuationService} from './GenomicsContinuationService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
const actor='USR-CONTRACT';afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures()});
async function fixture(){
 const f=await regionFixture(),root=taskRoot(f.ctx),chat=new ChatTaskService(f.ctx,root),binding={endpoint:'sequences',scope:f.project.recordId,threadId:'continuous'},intent={operation:'compose-workstate',tabs:[{surface:'sequence-regions',target:{recordId:f.run.recordId}}],activeTab:{index:0}},prompt='Find discriminatory regions, design an assay and check its specificity';
 await chat.run(actor,prompt,'sequences',{studyId:f.project.recordId,labwares:[],availableVerbs:[],eventSummary:'Synthetic alignment for controller invariants',journeyThread:{...binding,messageId:'entry',originRoute:'/ingestion/dna/'+f.project.recordId}},async()=>({success:true,workstateProposal:intent}),()=>{});
 const attached=(await chat.attach(actor,binding))!,id=attached.state.conversationId,taskId=attached.state.activeTaskId!,native=new FormDraftService(f.ctx,actor),entry=await native.compile({adapter:'workstate',taskOwner:{conversationId:id,taskId},intent});expect(entry.canAccept).toBe(true);await native.accept({draftId:entry.draftId,revision:entry.revision,reviewHash:entry.reviewHash});
 const regions=new ConservationTaskService(f.ctx,root,actor),journey=new GenomicsContinuationService(f.ctx,root,actor),primer=new PrimerDesignTaskService(f.ctx,root,actor);
 const current=async()=>{const state=await regions.runtime.get(id),task=state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {state,task,action,scope:{taskId,actionId:action.actionId,expectedRevision:state.revision}}};
 const update=async(fields:Record<string,unknown>)=>{const c=await current();return regions.update(id,{...c.scope,workingValues:{fields:{...object(c.action.workingValues.fields),...fields}}})};
 await update({question:prompt,metric:'target_outgroup_separation_v1',denominator:'non_gap_columns',weighting:'sequence_count',gap:'exclude_column',ambiguity:'exclude_column',coverage:0,coverageDenominator:'all_columns',membership:Object.fromEntries(f.rows.map((r,i)=>[r.sequenceId,{role:i===2?'outgroup':'target'}])),regions:[{start:2,end:3}],notes:'Original manual grouping'});
 const before=await current();await regions.save(id,{...before.scope,input:{operation:'save-regions'}});
 return {...f,root,id,taskId,prompt,regions,journey,primer,current,update,originalActionId:before.action.actionId};
}
it('continues a completed native decision in the original task, rejects stale/foreign requests and makes retries idempotent',async()=>{
 const f=await fixture(),c=await f.current(),request={...c.scope,adapterId:'primer-design'},before=contentHash(await f.ctx.store.list({}));
 await f.journey.inspect(f.id,f.taskId);const projection=await readJourneyView(f.ctx,f.root,actor,'genomics',{conversationId:f.id,taskId:f.taskId});expect(projection.lanes[0]!.steps.find(s=>s.id==='genomics:'+f.originalActionId)?.completion).toBe('saved');expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 await expect(f.journey.continue(f.id,{...request,expectedRevision:c.state.revision-1})).rejects.toThrow(/changed/);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 await expect(new GenomicsContinuationService(f.ctx,f.root,'USR-OTHER').continue(f.id,request)).rejects.toThrow();
 const next=await f.journey.continue(f.id,request),retry=await f.journey.continue(f.id,request);expect(retry.state).toEqual(next.state);expect(next.state.tasks).toHaveLength(1);expect(next.state.tasks[0]!.prompt).toBe(f.prompt);expect(next.state.tasks[0]!.actions).toHaveLength(2);expect(next.state.activeTaskId).toBe(f.taskId);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);
},30000);
it('revises an earlier decision during later manual work, restores the exact form and reports only consumed dependencies without executing',async()=>{
 const f=await fixture();await f.journey.continue(f.id,{...(await f.current()).scope,adapterId:'primer-design'});let c=await f.current();
 await f.primer.update(f.id,{...c.scope,workingValues:{fields:{assayName:'Keep my manual assay',notes:'Later manual rationale',modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'}]}}}});c=await f.current();const later=structuredClone(c.action);
 await f.regions.revise(f.id,{taskId:f.taskId,actionId:f.originalActionId,expectedRevision:c.state.revision});let revision=await f.current();expect(revision.action.revisionReturnTo).toBe(later.actionId);expect(revision.task.actions.find(a=>a.actionId===later.actionId)?.status).toBe('suspended');
 await f.update({regions:[{start:2,end:4}],notes:'New region decision'});const staleOwner=(await f.current()).state;const saved=await f.regions.save(f.id,{...(await f.current()).scope,input:{operation:'save-regions'}});c=await f.current();expect(c.action.actionId).toBe(later.actionId);expect(c.action.workingValues).toEqual(later.workingValues);expect(c.action.input).toEqual(later.input);expect(saved.state.activeTaskId).toBe(f.taskId);expect(saved.projection.route).toContain('/sequences/design/');
 vi.spyOn(AgentTaskRuntime.prototype,'get').mockResolvedValueOnce(staleOwner);const restored=await new InteractionController(f.ctx,f.root,actor).get(f.id);expect(restored.state.tasks[0]!.currentActionId).toBe(later.actionId);vi.restoreAllMocks();
 const before=contentHash(await f.ctx.store.list({})),graph=await f.journey.inspect(f.id,f.taskId);expect(graph.steps.find(s=>s.actionId===f.originalActionId)?.affected.map(a=>a.actionId)).toEqual([later.actionId]);expect(graph.steps.at(-1)?.scienceChanged).toBe(true);expect(contentHash(await f.ctx.store.list({}))).toBe(before);expect(await f.ctx.store.list({kind:'conservation-region-set'})).toHaveLength(2);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(1);
 const revisionAction=c.task.actions.at(-1)!;
 const updated=await f.journey.continue(f.id,{taskId:f.taskId,actionId:revisionAction.actionId,expectedRevision:c.state.revision,adapterId:'primer-design',reuseActionId:later.actionId}),newAction=updated.state.tasks[0]!.actions.at(-1)!;
 expect(newAction.input.regionSetId).toBe(object(revisionAction.continuation?.nativeSelection).regionSetId);expect(object(newAction.workingValues.fields).notes).toBe(object(later.workingValues.fields).notes);expect(object(newAction.workingValues.fields).modifications).toEqual(object(later.workingValues.fields).modifications);expect(newAction.workingValues.execution).toBeNull();expect(newAction.workingValues.attemptHistory).toEqual([]);expect(updated.state.tasks[0]!.actions.find(a=>a.actionId===later.actionId)?.status).toBe('cancelled');
},30000);
it('keeps annotation-only edits distinct from scientific recomputation',async()=>{
 const f=await fixture(),c=await f.current();await f.regions.revise(f.id,{taskId:f.taskId,actionId:f.originalActionId,expectedRevision:c.state.revision});await f.update({label:'A clearer name',notes:'More interpretation'});await f.regions.save(f.id,{...(await f.current()).scope,input:{operation:'save-regions'}});const graph=await f.journey.inspect(f.id,f.taskId);expect(graph.steps.at(-1)?.scienceChanged).toBe(false);
},30000);
