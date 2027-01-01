import {afterEach,describe,expect,it,vi} from 'vitest';
import {designFixture} from '../sequences/primerDesignNativeFixture.js';
import {primerDesignEnginelessFixture} from '../sequences/primerDesignEnginelessFixture.js';
import {closeRegionFixtures} from '../sequences/conservationNativeFixture.js';
import {PrimerDesignTaskService} from './PrimerDesignTaskService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {loadInteractionAdapters,interactionInstallation} from './InteractionAdapters.js';
import {executedPrimer3Parameters,primer3EngineContract,validatePrimer3EngineSemantics} from '../sequences/PrimerDesignEngineContract.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
const actor='USR-CONTRACT',tuple=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures()});
async function setup(){
 const f=await designFixture(),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'sequences',scope:f.project.recordId,threadId:'primer-original'},intent={operation:'compose-workstate',tabs:[{surface:'primer-design',target:{recordId:f.regions.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Design primers and an internal probe from my saved regions.','sequences',{studyId:f.project.recordId,labwares:[],availableVerbs:[],eventSummary:'Pinned saved regions',journeyThread:{...binding,messageId:'primer-entry',originRoute:'/ingestion/dna/'+f.project.recordId}},async()=>({success:true,workstateProposal:intent,notes:['Review the native primer workspace.']}),()=>{});
 const attached=(await chat.attach(actor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),entry=await native.compile({adapter:'workstate',taskOwner:owner,intent});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await native.accept(tuple(entry));
 const service=new PrimerDesignTaskService(f.ctx,taskRoot(f.ctx),actor),current=async()=>{const view=await service.runtime.get(owner.conversationId),task=view.tasks.find(t=>t.taskId===view.activeTaskId)??view.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {view,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:view.revision}}},update=async(fields:Record<string,unknown>)=>{const c=await current();return service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{...c.action.workingValues,fields:{...object(c.action.workingValues.fields),...fields}}})};
 await update({referenceId:f.intent.referenceId,regionId:f.intent.regionId,endpoint:f.endpoint.recordId,settings:f.intent.settings,notes:'Keep my manual rationale'});
 const run=async()=>service.save(owner.conversationId,{...(await current()).scope,input:{operation:'run-design'}}),save=async()=>service.save(owner.conversationId,{...(await current()).scope,input:{operation:'save-assay'}});return {...f,owner,native,service,current,update,run,save};
}
async function enginelessSetup(){
 const f=await primerDesignEnginelessFixture(),chat=new ChatTaskService(f.ctx,taskRoot(f.ctx)),binding={endpoint:'sequences',scope:f.project.recordId,threadId:'primer-engineless'},intent={operation:'compose-workstate',tabs:[{surface:'primer-design',target:{recordId:f.regions.recordId}}],activeTab:{index:0}};
 await chat.run(actor,'Design primers and an internal probe from my saved regions.','sequences',{studyId:f.project.recordId,labwares:[],availableVerbs:[],eventSummary:'Pinned saved regions',journeyThread:{...binding,messageId:'primer-engineless-entry',originRoute:'/ingestion/dna/'+f.project.recordId}},async()=>({success:true,workstateProposal:intent,notes:['Review the native primer workspace.']}),()=>{});
 const attached=(await chat.attach(actor,binding))!,owner={conversationId:attached.state.conversationId,taskId:attached.state.activeTaskId!},native=new FormDraftService(f.ctx,actor),entry=await native.compile({adapter:'workstate',taskOwner:owner,intent});expect(entry.canAccept,JSON.stringify(entry.diagnostics)).toBe(true);await native.accept(tuple(entry));
 const service=new PrimerDesignTaskService(f.ctx,taskRoot(f.ctx),actor),current=async()=>{const state=await service.runtime.get(owner.conversationId),task=state.tasks.find(t=>t.taskId===state.activeTaskId)??state.tasks[0]!,action=task.actions.find(a=>a.actionId===task.currentActionId)??task.actions.at(-1)!;return {state,task,action,scope:{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.revision}}};
 const c=await current();await service.update(owner.conversationId,{...c.scope,expectedActionRevision:c.action.revision,workingValues:{...c.action.workingValues,fields:{...object(c.action.workingValues.fields),referenceId:f.intent.referenceId,regionId:f.intent.regionId,endpoint:f.endpoint.recordId,settings:f.intent.settings,notes:'Keep my manual rationale'}}});
 return {...f,owner,native,service,current};
}
// Ungated: engineless fixture lineage, context/read-tool, contract and
// proposal-only paths. Never executes Primer3; the gated describe below
// remains the real-engine proof.
describe('native-ai-v1 primer design context, read tools and proposals',()=>{
 it('validates the versioned engine-semantics contract against the executed parameter set',()=>{
  const contract=primer3EngineContract();
  expect(contract.version).toBe(1);
  expect(Object.keys(contract.operations)).toEqual(['primer3-regions']);
  expect(Object.keys(object(object(contract.operations)['primer3-regions']).parameters).length).toBe(48);
  expect(contract.limits.length).toBeGreaterThan(0);
  const missing=structuredClone(contract);delete missing.operations['primer3-regions'].parameters['PRIMER_MIN_SIZE'];
  expect(()=>validatePrimer3EngineSemantics(missing)).toThrow(/do not match the executed set/);
  const unknown=structuredClone(contract);unknown.operations['primer3-regions'].parameters['INVENTED']={unit:'x',meaning:'y'};
  expect(()=>validatePrimer3EngineSemantics(unknown)).toThrow(/do not match the executed set/);
  const version=structuredClone(contract);version.version=2;
  expect(()=>validatePrimer3EngineSemantics(version)).toThrow(/version: 1/);
  const operation=structuredClone(contract);operation.operations['blastn']={engine:'blastn',parameters:{}};
  expect(()=>validatePrimer3EngineSemantics(operation)).toThrow(/do not match the executed set/);
  const limits=structuredClone(contract);delete limits.limits;
  expect(()=>validatePrimer3EngineSemantics(limits)).toThrow(/limits/);
  const meaning=structuredClone(contract);delete meaning.operations['primer3-regions'].parameters['PRIMER_NUM_RETURN'].meaning;
  expect(()=>validatePrimer3EngineSemantics(meaning)).toThrow(/missing a parameter description/);
 },60000);
 it('installs primer-design under native-ai-v1 without admission reasons',async()=>{
  const f=await primerDesignEnginelessFixture();
  try{
   const registry=await loadInteractionAdapters(f.ctx),installation=await interactionInstallation(f.ctx,registry);
   const primer=installation.components.find(component=>component.id==='primer-design')!;
   expect(primer.reasons).toEqual([]);
   expect(primer.profile).toBe('native-ai-v1');
  }finally{await closeRegionFixtures()}
 },60000);
 it('publishes a native-ai-context snapshot with observed revisions and the versioned engine contract',async()=>{
  const f=await enginelessSetup();
  const context=await f.service.chatContext(f.owner.conversationId);
  expect(f.ctx.validator.validate(context,'https://computable-lab.com/schema/computable-lab/workflow/native-ai-context.schema.yaml').valid).toBe(true);
  expect(context.contextVersion).toBe(1);
  expect(context.engineContract).toEqual(primer3EngineContract());
  expect(context.producing).toBeNull();
  expect(context.readTool).toBe('inspect_primer_design');
  const region=context.displayedSources.find((s:any)=>s.role==='region-set');
  const regionRevisionId=String(object(f.regions.revisionRef).id);
  expect(region.recordId).toBe(regionRevisionId);
  expect(region.revision).toBe(token((await f.ctx.store.get(regionRevisionId))!));
  expect(context.displayedSources.some((s:any)=>s.role==='design-endpoint'&&s.recordId===f.endpoint.recordId)).toBe(true);
  expect(context.evidenceLimits.some((l:string)=>/off-target search/i.test(l))).toBe(true);
  expect(context.evidenceLimits.some((l:string)=>/experimental performance/i.test(l))).toBe(true);
  expect(typeof context.proposalBasis).toBe('string');
  const source=await f.service.source(f.owner.conversationId);
  expect(source.engineContract).toEqual(primer3EngineContract());
 },60000);
 it('serves inspect_primer_design with zero writes/runs and refuses stale captures, unknown tools and undeclared sections',async()=>{
  const f=await enginelessSetup();
  const snapshot=await f.service.chatContext(f.owner.conversationId),tools=(await f.service.chatReadTools(f.owner.conversationId,snapshot))!;
  expect(tools.definitions[0]!.function!.name).toBe('inspect_primer_design');
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method)),before=contentHash(await f.ctx.store.list({}));
  for(const section of ['settings','design','sources'])expect(await tools.execute('inspect_primer_design',{section})).toBeDefined();
  expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  for(const write of writes)expect(write).not.toHaveBeenCalled();
  await expect(tools.execute('inspect_primer_design',{section:'invented'})).rejects.toThrow(/section/);
  await expect(tools.execute('inspect_elsewhere',{section:'settings'})).rejects.toThrow(/Undeclared/);
  const stale=await f.service.chatReadTools(f.owner.conversationId,{...snapshot,proposalBasis:'stale-basis'});
  await expect(stale!.verifyCurrent()).rejects.toThrow(/changed/i);
  const mutated=await f.service.chatReadTools(f.owner.conversationId,{...snapshot,fields:{...object(snapshot.fields),label:'Changed while reading'}});
  await expect(mutated!.verifyCurrent()).rejects.toThrow(/changed/i);
  await tools.verifyCurrent();
 },60000);
 it('refuses invalid settings before any run record exists and freezes the reviewed settings into the queued run',async()=>{
  const f=await enginelessSetup(),c=await f.current();
  const runsBefore=(await f.ctx.store.list({kind:'analysis-run'})).length;
  const reviewed={...f.intent,regionSetRef:c.action.input.regionSetRef};
  const refused=async(intent:Record<string,unknown>,pattern:RegExp)=>{
   // Each compile persists its blocked review, advancing the runtime revision.
   const fresh=await f.current();
   const review=await f.service.compileReview(f.owner.conversationId,{...fresh.scope,intent});
   expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(false);
   expect(JSON.stringify(review.compiled.diagnostics)).toMatch(pattern);
  };
  // Unknown design criteria are refused: the executed set comes from the installed policy data.
  await refused({...reviewed,settings:{...f.intent.settings,constraints:{...object(f.intent.settings).constraints,INVENTED_CRITERION:1}}},/INVENTED_CRITERION/);
  // An out-of-order product range is refused before anything is written.
  await refused({...reviewed,settings:{...f.intent.settings,productMin:300,productMax:100}},/ordered product range/);
  expect((await f.ctx.store.list({kind:'analysis-run'})).length).toBe(runsBefore);
  const valid=await f.current();
  const review=await f.service.compileReview(f.owner.conversationId,{...valid.scope,intent:reviewed});
  expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);
  const next=await f.current();expect(object(next.action.workingValues.execution).phase).toBe('queued');
  const runId=String(object(next.action.workingValues.execution).runId);
  const run=object((await f.ctx.store.get(runId))!.payload);
  // The queued run freezes exactly the reviewed settings...
  expect(object(run.parameters).settings).toEqual(f.intent.settings);
  // ...and every frozen engine parameter is declared by the versioned contract.
  const executed=executedPrimer3Parameters();
  const frozen=object(object(run.parameters).settings);
  for(const key of Object.keys(object(frozen.constraints)))expect(executed).toContain(key);
  for(const key of Object.keys(frozen).filter(name=>name!=='constraints'))expect(executed).toContain(key);
  // Primer3 still never ran for the frozen run.
  const designArtifacts=(await f.ctx.store.list({kind:'analysis-output-artifact'})).filter(artifact=>object(object(artifact.payload).runRef).id===runId);
  expect(designArtifacts).toHaveLength(0);
 },60000);
 it('refuses captured reads once a displayed source record advances and keeps the region-set revision pinned immutable',async()=>{
  const f=await enginelessSetup();
  const snapshot=await f.service.chatContext(f.owner.conversationId);
  const tools=(await f.service.chatReadTools(f.owner.conversationId,snapshot))!;
  await tools.verifyCurrent();
  // The region-set evidence is an append-only revision: it cannot be silently edited.
  const regionEntry=snapshot.displayedSources.find((source:any)=>source.role==='region-set')!;
  const regionRecord=await f.ctx.store.get(String(regionEntry.recordId));
  expect(regionRecord).toBeDefined();
  expect((await f.ctx.store.update({envelope:{...regionRecord!,payload:{...object(regionRecord!.payload),label:'Silent edit'}}})).success).toBe(false);
  // A displayed design endpoint record advances while the capture is in flight.
  const endpointRecord=await f.ctx.store.get(f.endpoint.recordId);
  expect((await f.ctx.store.update({envelope:{...endpointRecord!,payload:{...object(endpointRecord!.payload),label:'Endpoint label advanced mid-read'}}})).success).toBe(true);
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
  await expect(tools.verifyCurrent()).rejects.toThrow(/changed/i);
  await expect(tools.execute('inspect_primer_design',{section:'settings'})).rejects.toThrow(/changed/i);
  await expect(tools.verifyCurrent()).rejects.toThrow(/changed/i);
  for(const write of writes)expect(write).not.toHaveBeenCalled();
 },60000);
 it('compiles and accepts the reviewed preparation without ever running Primer3, and refuses an assay save before a succeeded run',async()=>{
  const f=await enginelessSetup(),c=await f.current();
  const review=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.intent,regionSetRef:c.action.input.regionSetRef}});
  expect(review.compiled.canAccept,JSON.stringify(review.compiled.diagnostics)).toBe(true);
  await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);
  const next=await f.current();expect(object(next.action.workingValues.execution).phase).toBe('queued');
  const runId=String(object(next.action.workingValues.execution).runId);
  expect(object((await f.ctx.store.get(runId))!.payload).status).toBe('queued');
  // Primer3 never ran: no design artifact exists for the queued run.
  const designArtifacts=(await f.ctx.store.list({kind:'analysis-output-artifact'})).filter(artifact=>object(object(artifact.payload).runRef).id===runId);
  expect(designArtifacts).toHaveLength(0);
  const context=await f.service.chatContext(f.owner.conversationId);
  expect(object(context.producing)).toMatchObject({runId,status:'queued'});
  expect(object(object(context.producing).endpoint)).toMatchObject({engine:'primer3',version:'2.6.1'});
  expect(context.displayedSources.some((s:any)=>s.role==='design-run'&&s.recordId===runId)).toBe(true);
  await expect(f.service.compileReview(f.owner.conversationId,{...(await f.current()).scope,intent:{operation:'save_primer_design_assay',label:'Premature assay',designRunRef:{kind:'record',type:'analysis-run',id:runId},candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:f.readout.recordId},modifications:{}}})).rejects.toThrow(/Run the reviewed current design settings/);
  const tools=(await f.service.chatReadTools(f.owner.conversationId,await f.service.chatContext(f.owner.conversationId)))!;
  expect(object(await tools.execute('inspect_primer_design',{section:'design'}))).toMatchObject({status:'queued',result:null});
 },60000);
});
describe.skipIf(!process.env.CL_TEST_PRIMER3)('native Primer3 task adoption',()=>{
 it('retains unfinished fields without execution, rejects stale/server-owned input and preserves the original actor scope',async()=>{const f=await setup(),c=await f.current(),before=contentHash(await f.ctx.store.list({}));await f.service.get(f.owner.conversationId);expect(contentHash(await f.ctx.store.list({}))).toBe(before);expect((await f.current()).action.workingValues.fields).toEqual(c.action.workingValues.fields);await expect(f.service.update(f.owner.conversationId,{...c.scope,expectedRevision:0,workingValues:{fields:{notes:'stale'}}})).rejects.toThrow(/device|changed/);await expect(f.service.update(f.owner.conversationId,{...c.scope,workingValues:{execution:{runId:'forged'},fields:{}}})).rejects.toThrow(/server-owned/);await expect(new PrimerDesignTaskService(f.ctx,taskRoot(f.ctx),'USR-OTHER').get(f.owner.conversationId)).rejects.toThrow();},120000);
 it('runs once, requires explicit candidate choice, saves exact native chemistry after a lost acknowledgement and revises without recomputing old design',async()=>{
  const f=await setup();await f.run();let c=await f.current();expect(c.action.workingValues.execution).toMatchObject({phase:'succeeded'});expect(c.action.workingValues.fields).toMatchObject({candidateIndex:null});expect(c.task.status).not.toBe('completed');const before=contentHash(await f.ctx.store.list({}));await f.run();expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  const evidence=await f.service.result(f.owner.conversationId);expect(evidence?.artifactRecordId).toBeTruthy();const reads=vi.spyOn(f.ctx.store,'get');await f.service.get(f.owner.conversationId);expect(reads.mock.calls.some(([id])=>id===evidence!.artifactRecordId)).toBe(false);await f.service.result(f.owner.conversationId);expect(reads.mock.calls.some(([id])=>id===evidence!.artifactRecordId)).toBe(true);reads.mockRestore();
  await f.update({candidateIndex:0,readoutId:f.readout.recordId,assayName:'Reviewed native assay',modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'}]}});
  const original=FormDraftService.prototype.accept;vi.spyOn(FormDraftService.prototype,'accept').mockImplementationOnce(async function(this:FormDraftService,...args:Parameters<FormDraftService['accept']>){await original.apply(this,args);throw new Error('lost native assay save response')});await expect(f.save()).rejects.toThrow(/lost/);vi.restoreAllMocks();const done=await f.service.get(f.owner.conversationId);expect(done.state.activeTaskId).toBeNull();c=await f.current();expect(c.action.boundResult?.type).toBe('PrimerDesignReference');const selection=object(c.action.continuation?.nativeSelection);expect(selection.url).toContain('agentInspect=');const decision=await f.service.source(f.owner.conversationId,c.action.actionId);expect(decision.regionSetId).toBe(f.regions.recordId);
  const runId=object(c.action.workingValues.execution).runId;await f.service.revise(f.owner.conversationId,{...c.scope,expectedRevision:done.state.revision});await f.update({notes:'Later review, same computation'});await f.save();expect((await f.current()).task.actions.filter(a=>a.adapterId==='primer-design')).toHaveLength(2);expect(object((await f.current()).action.workingValues.execution).runId).toBe(runId);expect(await f.ctx.store.list({kind:'primer-design-decision'})).toHaveLength(2);
 },120000);
 it('restores an accepted prepared run without auto-execution and refuses to start a duplicate while its status is uncertain',async()=>{
  const f=await setup(),c=await f.current(),review=await f.service.compileReview(f.owner.conversationId,{...c.scope,intent:{...f.intent,regionSetRef:c.action.input.regionSetRef}});expect(review.compiled.canAccept).toBe(true);await f.native.accept(tuple(review.compiled));await f.service.get(f.owner.conversationId);let next=await f.current();expect(next.action.workingValues.execution).toMatchObject({phase:'queued'});const id=String(object(next.action.workingValues.execution).runId);expect(object((await f.ctx.store.get(id))!.payload).status).toBe('queued');await f.run();next=await f.current();expect(object(next.action.workingValues.execution).runId).toBe(id);
  const run=(await f.ctx.store.get(id))!;expect((await f.ctx.store.update({envelope:{...run,payload:{...object(run.payload),status:'running'}}})).success).toBe(true);await expect(f.service.save(f.owner.conversationId,{...next.scope,input:{operation:'run-design',newAttempt:true}})).rejects.toThrow(/not finished|duplicate/);
 },120000);
});
