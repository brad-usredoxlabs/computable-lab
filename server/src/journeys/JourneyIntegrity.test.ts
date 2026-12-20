import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {parse} from 'yaml';
import {StorageService} from '../storage/StorageService.js';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import type {RuntimeCommand} from '../agent-runtime/types.js';
import {contentHash,token} from '../revisions/RecordRevisionService.js';
import {readOnlyJourneyContext} from './readOnlyContext.js';
import {applyEvidenceFloor} from './evidenceFloor.js';
import {readJourneyView} from './JourneyViewService.js';
import {assertStepConformance,definitions,isChildRoleStep,mainStepOrder,projectJourney} from './PresentationRegistry.js';
import {fact} from './JourneyFacts.js';
import type {Evidence,FactSet,FactStep} from './types.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const definition=(id:string)=>{const d=definitions().find(x=>x.id===id);if(!d)throw new Error('Missing journey definition: '+id);return d};
const stepWith=(component:string,sources:Evidence[]):FactStep=>({...fact('step:'+component,component),verified:true,sources});
const factSetWith=(...steps:FactStep[]):FactSet=>({id:'T',title:'T',completed:false,cancelled:false,lanes:[{id:'main',label:'main',steps}]});
async function materialFixture(){
 const h=await recordHarness();fixtures.push(h);
 const material=await create(h.ctx,'material',{kind:'material',id:'MAT-INTEGRITY',name:'Ethanol',domain:'chemical'});
 await h.ctx.authorizationService.ensureOwnerPolicy(material,'USR-CONTRACT');
 return {h,material};
}
/* M1 — the generic evidence floor re-verifies every emitted pin through the
 read-only context and demotes steps instead of projecting false verification. */
it('keeps a step verified while every emitted pin re-verifies, without writing',async()=>{
 const {h,material}=await materialFixture(),rc=readOnlyJourneyContext(h.ctx),actor='USR-CONTRACT';
 const facts=factSetWith(stepWith('material-acquisition',[{recordId:material.recordId,label:'material',revision:token(material)!}]));
 const before=contentHash(await h.ctx.store.list({}));
 await applyEvidenceFloor(rc,actor,facts);
 expect(facts.lanes[0]!.steps[0]!.verified).toBe(true);
 expect(facts.lanes[0]!.steps[0]!.freshness).toBe('current');
 expect(contentHash(await h.ctx.store.list({}))).toBe(before);
});
it('keeps a revision-record pin verified even when the source record later changed, and demotes a broken revision pin',async()=>{
 const {h,material}=await materialFixture(),rc=readOnlyJourneyContext(h.ctx),actor='USR-CONTRACT';
 const {RecordRevisionService}=await import('../revisions/RecordRevisionService.js');
 const revision=await new RecordRevisionService(h.ctx.store).capture(material,actor,'research-use');
 const pinned=factSetWith(stepWith('material-acquisition',[{recordId:material.recordId,label:'pinned version',revision:revision.recordId}]));
 await applyEvidenceFloor(rc,actor,pinned);
 expect(pinned.lanes[0]!.steps[0]!.verified).toBe(true);
 // The source moved on; the immutable revision pin still names valid evidence.
 expect((await h.ctx.store.update({envelope:{...material,payload:{...material.payload as any,name:'Later edit'}}})).success).toBe(true);
 await applyEvidenceFloor(rc,actor,pinned);
 expect(pinned.lanes[0]!.steps[0]!.verified).toBe(true);
 // A revision pin that names no revision of the source is broken.
 const brokenPin=factSetWith(stepWith('material-acquisition',[{recordId:material.recordId,label:'broken',revision:'REV-DOES-NOT-EXIST'}]));
 await applyEvidenceFloor(rc,actor,brokenPin);
 expect(brokenPin.lanes[0]!.steps[0]).toMatchObject({verified:false,freshness:'unresolved'});
 // A revision of a different source does not validate this pin.
 const other=await create(h.ctx,'material',{kind:'material',id:'MAT-OTHER-PIN',name:'Methanol',domain:'chemical'});
 await h.ctx.authorizationService.ensureOwnerPolicy(other,actor);
 const otherRevision=await new RecordRevisionService(h.ctx.store).capture(other,actor,'research-use');
 const mismatched=factSetWith(stepWith('material-acquisition',[{recordId:material.recordId,label:'mismatched',revision:otherRevision.recordId}]));
 await applyEvidenceFloor(rc,actor,mismatched);
 expect(mismatched.lanes[0]!.steps[0]).toMatchObject({verified:false,freshness:'unresolved'});
});
it('demotes a step whose emitted evidence changed, went missing, or lost read access',async()=>{
 const {h,material}=await materialFixture(),rc=readOnlyJourneyContext(h.ctx),actor='USR-CONTRACT';
 const pin={recordId:material.recordId,label:'material',revision:token(material)!};
 const changed=factSetWith(stepWith('material-acquisition',[pin]));
 expect((await h.ctx.store.update({envelope:{...material,payload:{...material.payload as any,name:'Changed identity'}}})).success).toBe(true);
 await applyEvidenceFloor(rc,actor,changed);
 expect(changed.lanes[0]!.steps[0]).toMatchObject({verified:false,freshness:'unresolved'});
 expect(changed.lanes[0]!.steps[0]!.attention).toMatch(/could not be re-verified/);
 const missing=factSetWith(stepWith('material-acquisition',[{recordId:'MAT-ABSENT',label:'gone',revision:'rev-1'}]));
 await applyEvidenceFloor(rc,actor,missing);
 expect(missing.lanes[0]!.steps[0]).toMatchObject({verified:false,freshness:'unresolved'});
 const revoked=factSetWith(stepWith('material-acquisition',[{recordId:material.recordId,label:'material',revision:token(material)!}]));
 vi.spyOn(h.ctx.authorizationService,'canAccess').mockResolvedValue(false);
 await applyEvidenceFloor(readOnlyJourneyContext(h.ctx),actor,revoked);
 expect(revoked.lanes[0]!.steps[0]).toMatchObject({verified:false,freshness:'unresolved'});
 expect(revoked.lanes[0]!.steps[0]!.attention).toMatch(/read access was refused/);
});
it('never projects a step as verified once its evidence no longer re-verifies, end to end',async()=>{
 const h=await recordHarness();fixtures.push(h);const actor='USR-CONTRACT',root=join(h.root,'var/ai-threads'),runtime=new AgentTaskRuntime(h.ctx,root,actor);
 const attached=await runtime.attach({binding:{endpoint:'event-editor',scope:'RUN-INTEGRITY',threadId:'integrity-floor'}}),id=attached.conversationId;
 const send=async(command:RuntimeCommand)=>runtime.command(id,{commandId:randomUUID(),expectedRevision:(await runtime.get(id)).revision,command});
 const started=await send({type:'start-task',requestId:'original',prompt:'Choose material.',context:{originRoute:'/runs/RUN-INTEGRITY'}}),taskId=started.state.activeTaskId!;
 await send({type:'request-action',taskId,actionId:'material',capabilityId:'journey.material-create',surfaceId:'material-acquisition',input:{query:'Ethanol'}});
 const material=await create(h.ctx,'material',{kind:'material',id:'MAT-FLOOR-E2E',name:'Ethanol',domain:'chemical'});
 await h.ctx.authorizationService.ensureOwnerPolicy(material,actor);
 await send({type:'record-result',taskId,actionId:'material',result:{kind:'selection',records:[{recordId:material.recordId,revision:token(material)!}]}});
 await send({type:'consume-result',taskId,actionId:'material'});
 const view=()=>readJourneyView(h.ctx,root,actor,'controller',{conversationId:id,taskId});
 expect((await view()).lanes[0]!.steps[0]!.completion).toBe('saved');
 await h.ctx.store.update({envelope:{...material,payload:{...material.payload as any,name:'Changed identity'}}});
 const demoted=(await view()).lanes[0]!.steps[0]!;
 expect(demoted).toMatchObject({completion:'absent',freshness:'unresolved',status:'attention'});
 expect(demoted.attention).toMatch(/could not be re-verified|cannot be verified/);
});
/* M2 — the journey context is an allowlisted read-only surface: mutation and
 authority-issuing capabilities are absent by construction, and store reads are
 bounded by the configured maxReadRecords. */
it('refuses mutation, authority issuance and unknown surfaces by named refusal',async()=>{
 const {h,material}=await materialFixture(),rc=readOnlyJourneyContext(h.ctx);
 expect(()=>(rc.store as any).create({envelope:material})).toThrow(/cannot mutate/);
 expect(()=>(rc.store as any).update({envelope:material})).toThrow(/cannot mutate/);
 expect(()=>(rc.store as any).delete(material.recordId)).toThrow(/cannot mutate/);
 expect(()=>(rc as any).repoAdapter).toThrow(/authorized read store/);
 expect(()=>(rc as any).lintEngine).toThrow(/allowlisted read-only context/);
 expect(()=>(rc.authorizationService as any).ensureOwnerPolicy(material,'USR-CONTRACT')).toThrow(/cannot issue authority/);
 expect(contentHash(await h.ctx.store.list({}))).toBeDefined();
});
it('refuses storage writes and revision capture on the narrow context',async()=>{
 const {h,material}=await materialFixture(),actor='USR-CONTRACT';
 const mount=await mkdtemp(join(tmpdir(),'journey-storage-'));
 try{
  h.ctx.storageService=new StorageService([{id:'integrity-source',label:'Integrity test source',kind:'local-mount',mountPath:mount,default:true}]);
  const rc=readOnlyJourneyContext(h.ctx);
  const provider=rc.storageService.getProvider('integrity-source');
  // Read capabilities are delegated to the real provider...
  expect(provider.kind).toBe('local-mount');
  await expect(provider.list('')).resolves.toEqual([]);
  // ...while write and delete are named refusals, not silent no-ops.
  expect(()=>(provider as any).write('probe.txt',Readable.from(['x']))).toThrow(/read-only storage access/);
  expect(()=>(provider as any).delete('probe.txt')).toThrow(/read-only storage access/);
  // Revision capture persists through store.create, which the narrow store refuses by name.
  const {RecordRevisionService}=await import('../revisions/RecordRevisionService.js');
  const before=contentHash(await h.ctx.store.list({}));
  await expect(new RecordRevisionService(rc.store).capture(material,actor,'research-use')).rejects.toThrow(/cannot mutate scientific records/);
  expect(contentHash(await h.ctx.store.list({}))).toBe(before);
 }finally{await rm(mount,{recursive:true,force:true})}
});
it('delegates reads to the real store and refuses an over-budget set of direct reads',async()=>{
 const {h,material}=await materialFixture(),policy=parse(await readFile(new URL('../../../config/journey/presentation-policy.yaml',import.meta.url),'utf8'));
 const delegated=readOnlyJourneyContext(h.ctx);
 expect((await delegated.store.get(material.recordId))!.recordId).toBe(material.recordId);
 const reads=vi.spyOn(h.ctx.store,'get').mockResolvedValue(null),rc=readOnlyJourneyContext(h.ctx);
 for(let i=0;i<policy.maxReadRecords;i++)await rc.store.get('missing-'+i);
 await expect(rc.store.get('over-budget')).rejects.toThrow(/read bound.*no partial/);
 expect(reads).toHaveBeenCalledTimes(policy.maxReadRecords);
});
/* M3 — the step skeleton and order come from the presentation declaration,
 never from hard-coded arrays; declared steps the reader drops are a hole. */
it('derives each journey main step order from its declaration',()=>{
 expect(mainStepOrder(definition('gc-review'))).toEqual(['attach','integrate','identify','compare']);
 expect(mainStepOrder(definition('gc-analysis'))).toEqual(['select','integrate-compare','publish']);
 const genomics=definition('genomics');
 expect(mainStepOrder(genomics)).toEqual(['objective','sequence-library','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity']);
 expect(Object.keys(genomics.steps).filter(id=>isChildRoleStep(genomics.steps[id]!))).toEqual(['oligo-intake']);
 expect(isChildRoleStep(genomics.steps['sequence-library']!)).toBe(false);
});
it('refuses declared milestones a fact reader does not emit and undeclared ones it projects',()=>{
 const genomics=definition('genomics'),complete=factSetWith(...mainStepOrder(genomics).map(component=>fact('s:'+component,component)));
 expect(()=>assertStepConformance(genomics,complete)).not.toThrow();
 // Child-role steps are emitted only in child lanes, so they never block conformance.
 const withoutChild=factSetWith(...mainStepOrder(genomics).map(component=>fact('s:'+component,component)));
 expect(()=>assertStepConformance(genomics,withoutChild)).not.toThrow();
 const hole=factSetWith(...mainStepOrder(genomics).slice(0,-1).map(component=>fact('s:'+component,component)));
 expect(()=>assertStepConformance(genomics,hole)).toThrow(/did not emit declared milestones: sequence-specificity/);
 const gc=definition('gc-review');
 expect(()=>assertStepConformance(gc,factSetWith(fact('s:attach','attach')))).toThrow(/did not emit declared milestones: integrate, identify, compare/);
 const facts=factSetWith(fact('s:unknown','not-a-milestone'));
 expect(()=>projectJourney(genomics,facts)).toThrow(/Undeclared journey milestone: not-a-milestone/);
});
