import {afterEach,expect,it,vi} from 'vitest';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {object,contentHash,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {targetSetSchema} from '../knowledge/paper/TargetSet.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';

const fixtures:Awaited<ReturnType<typeof recordHarness>>[]=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const ACTOR='USR-CONTRACT';

/** A saved evidence-backed set with two CURIE-identified taxon members, plus
 * the exact revision pin a curation would carry. Fixture data only. */
async function savedTargetSet(f:Awaited<ReturnType<typeof recordHarness>>,id='ETS-FIXTURE'){
 const payload={kind:'evidence-backed-set',id,title:'Two-taxon fixture',ownerUserId:ACTOR,domainProfile:'taxon',
  cohort:'Fixture cohort under comparable treatment conditions',
  prevalence:{meaning:'proportion of the cohort in which the member was observed'},
  members:[
   {identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-FIXTURE',revisionId:'REV-FIXTURE',kind:'claim'}]},
   {identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'CLAIM-FIXTURE-2',revisionId:'REV-FIXTURE-2',kind:'evidence'}]},
  ],
  sourceRevisions:[{recordId:'PAPER-SOURCE-FIXTURE',revisionId:'REV-FIXTURE-3',kind:'paper-source'}]};
 const checked=f.ctx.validator.validate(payload,targetSetSchema);
 expect(checked.valid,JSON.stringify(checked.errors)).toBe(true);
 const created=await f.ctx.store.create({envelope:{recordId:id,schemaId:targetSetSchema,payload}});
 if(!created.success||!created.envelope)throw new Error(JSON.stringify(created.error));
 const revision=await new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture(created.envelope,ACTOR,'research-use');
 return {id,revision,pin:{kind:'record' as const,type:'evidence-backed-set' as const,id,revisionRef:{kind:'record' as const,type:'record-revision' as const,id:revision.recordId},contentHash:revision.payload.contentHash}};
}
/** Revise the set after the pin was captured (the pin is now stale). */
async function reviseTargetSet(f:Awaited<ReturnType<typeof recordHarness>>,id:string){
 const record=(await f.ctx.store.get(id))!;
 const updated=await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),title:'Two-taxon fixture (revised)'}}});
 expect(updated.success).toBe(true);
 return new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture((await f.ctx.store.get(id))!,ACTOR,'research-use');
}

const current=(view:any)=>{const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {task,action:task.actions.find((a:any)=>a.actionId===task.currentActionId)}};
const scope=(view:any)=>{const {task,action}=current(view);return {taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision}};

async function setup(){
 const f=await recordHarness();fixtures.push(f);
 const saved=await savedTargetSet(f);
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 const view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'retained-search-contract'},requestId:'retained-search-entry',projectIds:[],targetSet:saved.pin});
 return {...f,service,saved,view,id:view.state.conversationId};
}

/** Deterministic fixture provider response (never a live NCBI call). */
function providerRegistry(seen:string[]){
 return {get:(name:string)=>name==='ncbi_nucleotide_search'?{handler:async(args:Record<string,unknown>)=>{
  seen.push(String(args.query));
  return {content:[{type:'text',text:JSON.stringify({total:20,queryTranslation:'fixture provider query',results:[
   {accessionVersion:'AB123456.2',title:'Fixture mouse reference',taxId:10090,url:'https://example.test/AB123456.2'},
   {accessionVersion:'AB987654.1',title:'Fixture rat reference',taxId:10116},
  ]})}]};
 }}:undefined} as unknown as ToolRegistry;
}

it('retains the exact target-set-scoped query and reproduces the response hash from saved evidence',async()=>{
 const f=await setup(),seen:string[]=[];
 const view=await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},providerRegistry(seen));
 // The declared template (config data) builds the deterministic query over the
 // stably sorted accepted member identities and the declared marker.
 expect(seen).toEqual(['(NCBI:txid10090 OR NCBI:txid10116) AND (16S ribosomal RNA[Title/Abstract])']);
 const evidence=(await f.service.searches().searchEvidence(f.id))[0];
 expect(evidence).toMatchObject({kind:'sequence-search-snapshot',query:seen[0],reportedTotal:20,returnedCount:2,truncated:true,source:'ncbi_nucleotide'});
 expect(evidence.targetSetRef).toEqual(f.saved.pin.revisionRef);
 // The saved evidence reproduces the exact query and response hash.
 expect(evidence.contentHash).toBe(contentHash(evidence.raw));
 expect(evidence.raw.queryTranslation).toBe('fixture provider query');
 expect((evidence.candidates as Array<{accession:string;taxonId?:string}>).map(c=>c.accession)).toEqual(['AB123456.2','AB987654.1']);
 expect((evidence.candidates as Array<{taxonId?:string}>)[0]!.taxonId).toBe('NCBITaxon:10090');
 // Truncation and provider scope stay visible; never a coverage claim.
 expect(evidence.truncated).toBe(true);
 // The retained set revision lives in the action input (provenance carries it).
 const {action}=current(view);expect(object(action.input).targetSet).toEqual(f.saved.pin);
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},60000);

it('does not repeat the provider call on reload or on a duplicate search request',async()=>{
 const f=await setup(),seen:string[]=[];const registry=providerRegistry(seen);
 const view=await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},registry);
 expect(seen).toHaveLength(1);
 // Reload: restoring the task never re-invokes the provider.
 await f.service.restoreRead(f.id);
 expect(seen).toHaveLength(1);
 // A duplicate search request (same revision+query, e.g. a repeated
 // notification) returns the retained state without re-invoking the handler.
 await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},registry);
 expect(seen).toHaveLength(1);
 expect(current(view).action.workingValues.searches).toHaveLength(1);
},60000);

it('refuses a stale target-set pin and a wrong-kind pin before any provider call',async()=>{
 const f=await setup(),seen:string[]=[];const registry=providerRegistry(seen);
 await reviseTargetSet(f,f.saved.id);
 await expect(f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},registry)).rejects.toThrow(/changed|unavailable/i);
 expect(seen).toHaveLength(0);
 // A pin naming a record that is not an evidence-backed-set is refused too.
 const study=await create(f.ctx,'study',{kind:'study',recordId:'STU-WRONG-KIND',title:'Wrong kind',shortSlug:'wrong-kind'});
 const revision=await new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture(study,ACTOR,'research-use');
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 await expect(service.start({binding:{endpoint:'sequences',scope:'library',threadId:'wrong-kind'},requestId:'wrong-kind-entry',projectIds:[],targetSet:{kind:'record',type:'evidence-backed-set',id:study.recordId,revisionRef:{kind:'record',type:'record-revision',id:revision.recordId},contentHash:revision.payload.contentHash}})).rejects.toThrow(/evidence-backed/i);
 expect(seen).toHaveLength(0);
},60000);

it('refuses a search when a member identity is ambiguous — never a guessed query',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const payload={kind:'evidence-backed-set',id:'ETS-GAPS',title:'Gap fixture',ownerUserId:ACTOR,domainProfile:'taxon',
  cohort:'Fixture cohort',prevalence:{meaning:'fixture meaning'},
  members:[
   {identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-FIXTURE',revisionId:'REV-FIXTURE',kind:'claim'}]},
   {identity:{id:'mouse'},label:'Bare-name member',evidenceRefs:[{recordId:'CLAIM-FIXTURE',revisionId:'REV-FIXTURE',kind:'claim'}]},
   {identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'CLAIM-FIXTURE',revisionId:'REV-FIXTURE',kind:'claim'}]},
  ],
  sourceRevisions:[{recordId:'PAPER-SOURCE-FIXTURE',revisionId:'REV-FIXTURE-3',kind:'paper-source'}]};
 const created=await f.ctx.store.create({envelope:{recordId:'ETS-GAPS',schemaId:targetSetSchema,payload}});
 if(!created.success)throw new Error(JSON.stringify(created.error));
 const revision=await new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture(created.envelope,ACTOR,'research-use');
 const pin={kind:'record' as const,type:'evidence-backed-set' as const,id:'ETS-GAPS',revisionRef:{kind:'record' as const,type:'record-revision' as const,id:revision.recordId},contentHash:revision.payload.contentHash};
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 const view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'gap-fixture'},requestId:'gap-entry',projectIds:[],targetSet:pin});
 const seen:string[]=[];
 // The visible gap diagnostic names the offending member; no query is guessed.
 await expect(service.searches().search(view.state.conversationId,{...scope(view),query:'16S ribosomal RNA',filters:{}},providerRegistry(seen))).rejects.toThrow(/Bare-name member|CURIE shape/);
 expect(seen).toHaveLength(0);
},60000);

it('restores a retained search without repeating the provider call and refuses a stale pin on restore',async()=>{
 const f=await setup(),seen:string[]=[];const registry=providerRegistry(seen);
 // Capture the accepted sequence-search draft tuple the retained search produced.
 let captured:{draftId:string;revision:number;reviewHash:string}|undefined;
 const compile=FormDraftService.prototype.compile;
 vi.spyOn(FormDraftService.prototype,'compile').mockImplementation(async function(...args){
  const draft=await (compile as any).apply(this,args as never);
  if(args[0]&&object(args[0] as Record<string,unknown>).adapter==='sequence-search')captured={draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash};
  return draft;
 });
 let view=await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},registry);
 expect(captured).toBeTruthy();
 expect(current(view).action.workingValues.searches).toHaveLength(1);
 const evidence=(await f.service.searches().searchEvidence(f.id))[0];
 // Reload restores the retained search from saved evidence; no new provider call.
 view=await f.service.restoreRead(f.id);
 expect(seen).toHaveLength(1);
 expect(current(view).action.workingValues.searches).toHaveLength(1);
 // A stale pin on a pending restore is a visible refusal, not a silent re-search.
 await reviseTargetSet(f,f.saved.id);
 const staleState=structuredClone(await f.service.runtime.get(f.id));
 const staleTask=staleState.tasks.find((t:any)=>t.taskId===staleState.activeTaskId)!;
 const staleAction=staleTask.actions.find((a:any)=>a.actionId===staleTask.currentActionId)!;
 staleAction.workingValues={...staleAction.workingValues,pendingSearch:{key:'restore-fixture',hash:'x',requestRevision:staleState.revision,review:captured,snapshot:{contentHash:evidence.contentHash,query:evidence.query}}};
 await expect(f.service.searches().recoverSearch(f.id,staleState as never)).rejects.toThrow(/changed|unavailable/);
 expect(seen).toHaveLength(1);
},60000);

it('keeps non-targeted retention unchanged',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 const view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'no-target-set'},requestId:'no-target-entry',projectIds:[]});
 const seen:string[]=[];
 const view2=await service.searches().search(view.state.conversationId,{...scope(view),query:'reference sequences',filters:{}},providerRegistry(seen));
 const evidence=(await service.searches().searchEvidence(view.state.conversationId))[0];
 expect(evidence.query).toBe('reference sequences');
 expect(evidence.targetSetRef).toBeUndefined();
 expect(object(current(view2).action.input).targetSet).toBeUndefined();
 expect(seen).toEqual(['reference sequences']);
},60000);