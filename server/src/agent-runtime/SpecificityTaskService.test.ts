import {afterEach,describe,expect,it,vi} from 'vitest';
import {specificityFixture} from '../sequences/specificityNativeFixture.js';
import {enginelessSpecificityFixture} from '../sequences/specificityEnginelessFixture.js';
import {closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
import {SpecificityTaskService} from './SpecificityTaskService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {specificityEngineContract} from '../sequences/SpecificityEngineContract.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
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
async function enginelessSetup(){
 const f=await enginelessSpecificityFixture(),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'sequences',scope:f.project.recordId,threadId:'specificity-engineless'},intent={operation:'compose-workstate',tabs:[{surface:'sequence-specificity',target:{recordId:f.design.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Check my saved assay against the explicit comparator collection.','sequences',{studyId:f.project.recordId,labwares:[],availableVerbs:[],eventSummary:'Pinned native assay',journeyThread:{...binding,messageId:'specificity-engineless-entry',originRoute:'/ingestion/dna/'+f.project.recordId}},async()=>({success:true,workstateProposal:intent,notes:['Review the native specificity workspace.']}),()=>{});
 const attached=(await chat.attach(actor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),entry=await native.compile({adapter:'workstate',taskOwner:owner,intent});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await native.accept(tuple(entry));
 const service=new SpecificityTaskService(f.ctx,taskRoot(f.ctx),actor),current=async()=>{const state=await service.runtime.get(owner.conversationId),task=state.tasks.find(t=>t.taskId===state.activeTaskId)??state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {state,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.revision}}};
 const c=await current();await service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{...c.action.workingValues,fields:{...object(c.action.workingValues.fields),collectionId:f.collection.recordId,scopeDescription:f.specificityIntent.scopeDescription,checks:f.checks,notes:'Keep my original interpretation'}}});
 return {...f,owner,native,service,current};
}
// Ungated: engineless fixture lineage, context/read-tool and semantics-only
// paths. Never executes Primer3 or BLAST; the gated describes below remain the
// real-engine proofs.
describe('native-ai-v1 specificity context, read tools and proposals',()=>{
 it('publishes a native-ai-context snapshot with observed revisions and the versioned engine contract',async()=>{
  const f=await enginelessSetup();
  const context=await f.service.chatContext(f.owner.conversationId);
  expect(f.ctx.validator.validate(context,'https://computable-lab.com/schema/computable-lab/workflow/native-ai-context.schema.yaml').valid).toBe(true);
  expect(context.contextVersion).toBe(1);
  expect(context.engineContract).toEqual(specificityEngineContract());
  expect(context.producing).toBeNull();
  const design=context.displayedSources.find((s:any)=>s.role==='design-decision'),designRevisionId=String(object(f.design.revisionRef).id);
  expect(design.recordId).toBe(designRevisionId);
  expect(design.revision).toBe(token((await f.ctx.store.get(designRevisionId))!));
  expect(context.displayedSources.some((s:any)=>s.role==='comparator-collection'&&s.recordId===f.collection.recordId)).toBe(true);
  expect(context.evidenceLimits.some((l:string)=>/external databases/i.test(l))).toBe(true);
  expect(context.evidenceLimits.some((l:string)=>/heuristic local alignments/i.test(l))).toBe(true);
 },60000);
 it('compiles the reviewed preparation only, refuses invalid parameters and stale designs, and never runs an engine',async()=>{
  const f=await enginelessSetup(),c=await f.current();
  const bad=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.specificityIntent,designRef:c.action.input.designRef,checks:{...f.checks,blastn:{...f.checks.blastn,parameters:{...f.checks.blastn.parameters,maxHits:-5}}}}});
  expect(bad.compiled.canAccept).toBe(false);
  expect(JSON.stringify(bad.compiled.diagnostics)).toMatch(/maxHits/);
  await expect(f.native.accept(tuple(bad.compiled))).rejects.toThrow();
  await expect(f.service.compileReview(f.owner.conversationId,{...(await f.current()).scope,intent:{...f.specificityIntent,designRef:{kind:'record',type:'primer-design-decision',id:'PDD-OTHER'}}})).rejects.toThrow(/pinned/);
  const review=await f.service.compileReview(f.owner.conversationId,{...(await f.current()).scope,intent:{...f.specificityIntent,designRef:c.action.input.designRef}});
  expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  const before=contentHash(await f.ctx.store.list({}));
  await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);
  const next=await f.current();expect(object(next.action.workingValues.execution).phase).toBe('queued');
  for(const id of Object.values(object(object(next.action.workingValues.execution).runIds)))expect(object((await f.ctx.store.get(String(id)))?.payload).status).toBe('queued');
  const context=await f.service.chatContext(f.owner.conversationId);
  expect(object(context.producing).checks).toBeTruthy();
  expect(object(object(context.producing).checks).blastn).toMatchObject({parameters:f.checks.blastn.parameters});
  expect(object(object(object(context.producing).checks).blastn).endpoint).toMatchObject({engine:'blastn',version:'2.17.0'});
  expect(context.displayedSources.filter((s:any)=>s.role==='specificity-run')).toHaveLength(2);
  expect(context.displayedSources.some((s:any)=>s.role==='specificity-scope')).toBe(true);
  expect(contentHash(await f.ctx.store.list({}))).not.toBe(before);
 },60000);
 it('serves inspect_specificity with zero writes/runs and refuses stale captures, unknown tools and undeclared sections',async()=>{
  const f=await enginelessSetup();
  const snapshot=await f.service.chatContext(f.owner.conversationId),tools=(await f.service.chatReadTools(f.owner.conversationId,snapshot))!;
  expect(tools.definitions[0]!.function!.name).toBe('inspect_specificity');
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method)),before=contentHash(await f.ctx.store.list({}));
  for(const section of ['settings','scope','findings','sources'])expect(await tools.execute('inspect_specificity',{section})).toBeDefined();
  expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  for(const write of writes)expect(write).not.toHaveBeenCalled();
  await expect(tools.execute('inspect_specificity',{section:'invented'})).rejects.toThrow(/section/);
  await expect(tools.execute('inspect_elsewhere',{section:'settings'})).rejects.toThrow(/Undeclared/);
  const stale=await f.service.chatReadTools(f.owner.conversationId,{...snapshot,proposalBasis:'stale-basis'});
  await expect(stale!.verifyCurrent()).rejects.toThrow(/changed/i);
  const mutated=await f.service.chatReadTools(f.owner.conversationId,{...snapshot,fields:{...object(snapshot.fields),label:'Changed while reading'}});
  await expect(mutated!.verifyCurrent()).rejects.toThrow(/changed/i);
  await tools.verifyCurrent();
 },60000);
 it('refuses read publication once the saved preparation drifts from its reviewed scope',async()=>{
  const f=await enginelessSetup(),c=await f.current();
  const review=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.specificityIntent,designRef:c.action.input.designRef}});
  expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);
  const snapshot=await f.service.chatContext(f.owner.conversationId);
  const tools=(await f.service.chatReadTools(f.owner.conversationId,snapshot))!;
  await tools.verifyCurrent();
  const result=await f.service.result(f.owner.conversationId),runId=String(object(object(result!.runs).blastn).recordId??Object.values(object(result!.runs).blastn)[0]),run=await f.ctx.store.get(runId);
  expect((await f.ctx.store.update({envelope:{...run!,payload:{...object(run!.payload),parameters:{task:'blastn',evalue:1,maxHits:5,dust:true}}}})).success).toBe(true);
  await expect(f.service.result(f.owner.conversationId)).rejects.toThrow(/frozen specificity input changed/);
  const tools2=await f.service.chatReadTools(f.owner.conversationId,await f.service.chatContext(f.owner.conversationId));
  await expect(tools2!.execute('inspect_specificity',{section:'findings'})).rejects.toThrow(/frozen specificity input changed/);
  // The tampered run changes an observed source revision: the stale capture is refused.
  await expect(tools.execute('inspect_specificity',{section:'settings'})).rejects.toThrow(/changed/i);
  await expect(tools2!.execute('inspect_specificity',{section:'settings'})).resolves.toBeDefined();
 },60000);
});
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
