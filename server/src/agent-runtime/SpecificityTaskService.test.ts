import {afterEach,describe,expect,it,vi} from 'vitest';
import {specificityFixture} from '../sequences/specificityNativeFixture.js';
import {closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
import {SpecificityTaskService} from './SpecificityTaskService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
const actor='USR-CONTRACT',tuple=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures()});
async function setup(){
 const f=await specificityFixture(),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'sequences',scope:f.project.recordId,threadId:'specificity-original'},intent={operation:'compose-workstate',tabs:[{surface:'sequence-specificity',target:{recordId:f.design.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Check my saved assay against the explicit comparator collection.','sequences',{studyId:f.project.recordId,labwares:[],availableVerbs:[],eventSummary:'Pinned native assay',journeyThread:{...binding,messageId:'specificity-entry',originRoute:'/ingestion/dna/'+f.project.recordId}},async()=>({success:true,workstateProposal:intent,notes:['Review the native specificity workspace.']}),()=>{});
 const attached=(await chat.attach(actor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),entry=await native.compile({adapter:'workstate',taskOwner:owner,intent});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await native.accept(tuple(entry));
 const service=new SpecificityTaskService(f.ctx,taskRoot(f.ctx),actor),current=async()=>{const state=await service.runtime.get(owner.conversationId),task=state.tasks.find(t=>t.taskId===state.activeTaskId)??state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {state,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.revision}}},update=async(fields:Record<string,unknown>)=>{const c=await current();return service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{...c.action.workingValues,fields:{...object(c.action.workingValues.fields),...fields}}})};
 await update({collectionId:f.collection.recordId,scopeDescription:f.specificityIntent.scopeDescription,checks:f.checks,notes:'Keep my original interpretation'});
 const run=async()=>service.save(owner.conversationId,{...(await current()).scope,input:{operation:'run-checks'}}),save=async()=>service.save(owner.conversationId,{...(await current()).scope,input:{operation:'save-findings'}});return {...f,owner,native,service,current,update,run,save};
}
describe.skipIf(!process.env.CL_TEST_BLAST||!process.env.CL_TEST_PRIMER3)('native specificity task adoption',()=>{
 it('retains dirty science fields, rejects stale/forged execution and restores accepted preparation without running it',async()=>{
  const f=await setup(),c=await f.current(),before=contentHash(await f.ctx.store.list({}));await f.service.get(f.owner.conversationId);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  await expect(f.service.update(f.owner.conversationId,{...c.scope,expectedRevision:0,workingValues:{fields:{notes:'stale'}}})).rejects.toThrow(/changed|device/);
  await expect(f.service.update(f.owner.conversationId,{...c.scope,workingValues:{...c.action.workingValues,execution:{scopeId:'forged'}}})).rejects.toThrow(/server-owned/);
  await expect(new SpecificityTaskService(f.ctx,taskRoot(f.ctx),'USR-OTHER').get(f.owner.conversationId)).rejects.toThrow();
  const review=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.specificityIntent,designRef:c.action.input.designRef}});expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);let next=await f.current();expect(object(next.action.workingValues.execution).phase).toBe('queued');for(const id of Object.values(object(object(next.action.workingValues.execution).runIds)))expect(object((await f.ctx.store.get(String(id)))?.payload).status).toBe('queued');
 },180000);
 it('runs selected checks once, recovers a lost native Save and appends a metadata revision without recomputing',async()=>{
  const f=await setup();await f.run();let c=await f.current();expect(object(c.action.workingValues.execution).phase).toBe('succeeded');expect(c.task.status).not.toBe('completed');const ex=c.action.workingValues.execution,before=contentHash(await f.ctx.store.list({}));await f.run();expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  const original=FormDraftService.prototype.accept;vi.spyOn(FormDraftService.prototype,'accept').mockImplementationOnce(async function(this:FormDraftService,...args:Parameters<FormDraftService['accept']>){await original.apply(this,args);throw new Error('lost specificity Save acknowledgement')});await expect(f.save()).rejects.toThrow(/lost/);vi.restoreAllMocks();const complete=await f.service.get(f.owner.conversationId);expect(complete.state.activeTaskId).toBeNull();c=await f.current();expect(c.action.boundResult?.type).toBe('SpecificityReference');const oldId=String(object(c.action.continuation?.nativeSelection).decisionId),old=await f.service.result(f.owner.conversationId,c.action.actionId);
  await f.service.revise(f.owner.conversationId,{...c.scope,expectedRevision:complete.state.revision});await f.update({notes:'Later interpretation, same searched scope'});await f.save();c=await f.current();expect(c.action.workingValues.execution).toEqual(ex);expect(await f.ctx.store.list({kind:'specificity-decision'})).toHaveLength(2);expect(await f.service.result(f.owner.conversationId,c.task.actions[0]!.actionId)).toEqual(old);expect(object((await f.ctx.store.get(oldId))!.payload).notes).toBe('Keep my original interpretation');
 },180000);
});
