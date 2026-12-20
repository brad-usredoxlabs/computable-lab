import {afterEach,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {object,contentHash,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {targetSetSchema} from '../knowledge/paper/TargetSet.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';

const fixtures:Awaited<ReturnType<typeof recordHarness>>[]=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(fixtures.splice(0).map(f=>f.close()))});
const ACTOR='USR-CONTRACT';

/** A saved two-taxon evidence-backed set (CURIE identities) plus its exact pin. */
async function savedTargetSet(f:Awaited<ReturnType<typeof recordHarness>>,id='ETS-LIB'){
 const payload={kind:'evidence-backed-set',id,title:'Two-taxon fixture',ownerUserId:ACTOR,domainProfile:'taxon',
  cohort:'Fixture cohort under comparable treatment conditions',
  prevalence:{meaning:'proportion of the cohort in which the member was observed'},
  members:[
   {identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-FIXTURE',revisionId:'REV-FIXTURE',kind:'claim'}]},
   {identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'CLAIM-FIXTURE-2',revisionId:'REV-FIXTURE-2',kind:'evidence'}]},
  ],
  sourceRevisions:[{recordId:'PAPER-SOURCE-FIXTURE',revisionId:'REV-FIXTURE-3',kind:'paper-source'}]};
 const created=await f.ctx.store.create({envelope:{recordId:id,schemaId:targetSetSchema,payload}});
 if(!created.success||!created.envelope)throw new Error(JSON.stringify(created.error));
 const revision=await new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture(created.envelope,ACTOR,'research-use');
 return {id,revision,pin:{kind:'record' as const,type:'evidence-backed-set' as const,id,revisionRef:{kind:'record' as const,type:'record-revision' as const,id:revision.recordId},contentHash:revision.payload.contentHash}};
}
async function reviseTargetSet(f:Awaited<ReturnType<typeof recordHarness>>,id:string){
 const record=(await f.ctx.store.get(id))!;
 const updated=await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),title:'Two-taxon fixture (revised)'}}});
 expect(updated.success).toBe(true);
 return new RecordRevisionService(f.ctx.store,undefined,ACTOR).capture((await f.ctx.store.get(id))!,ACTOR,'research-use');
}

const current=(view:any)=>{const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {task,action:task.actions.find((a:any)=>a.actionId===task.currentActionId)}};
const scope=(view:any)=>{const {task,action}=current(view);return {taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision}};
const tuple=(draft:any)=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});

/** Fixture provider: deterministic search + accession fetch responses. Never live NCBI. */
function providerRegistry(seen:string[]){
 return {get:(name:string)=>{
  if(name==='ncbi_nucleotide_search')return {handler:async(args:Record<string,unknown>)=>{
   seen.push(String(args.query));
   return {content:[{type:'text',text:JSON.stringify({total:20,queryTranslation:'fixture provider query',results:[
    {accessionVersion:'AB123456.2',title:'Fixture mouse reference',taxId:10090,url:'https://example.test/AB123456.2'},
    {accessionVersion:'AB987654.1',title:'Fixture rat reference',taxId:10116},
   ]})}]};
  }};
  if(name==='ncbi_sequence_fetch')return {handler:async()=>({content:[{type:'text',text:JSON.stringify({sequence:'>AB123456.2 Fixture mouse reference\nACGT',url:'https://example.test/AB123456.2'})}]})};
  return undefined;
 }} as unknown as ToolRegistry;
}

async function setup(){
 const f=await recordHarness();fixtures.push(f);
 const saved=await savedTargetSet(f);
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 const view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'library-target-set'},requestId:'library-target-entry',projectIds:[],targetSet:saved.pin});
 return {...f,service,saved,view,id:view.state.conversationId};
}

it('starts from the exact set revision, retains the deterministic query and saves a versioned collection pinned to the set and search',async()=>{
 const f=await setup(),seen:string[]=[];
 // M1: the set revision is retained in the action input (provenance carries it).
 const {action:started}=current(f.view);expect(object(started.input).targetSet).toEqual(f.saved.pin);
 // M2: the registered search runs with the declared deterministic query.
 let view=await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},providerRegistry(seen));
 expect(seen).toEqual(['(NCBI:txid10090 OR NCBI:txid10116) AND (16S ribosomal RNA[Title/Abstract])']);
 const searches=current(view).action.workingValues.searches as Array<{id:string}>;
 expect(searches).toHaveLength(1);
 // M3: retrieve, import and save through the existing native review path.
 view=await f.service.fetch(f.id,{...scope(view),accession:'AB123456.2'},providerRegistry(seen));
 const fetched=current(view).action.workingValues.fetched as Array<Record<string,unknown>>;
 expect(fetched[0]!.source).toMatchObject({accession:'AB123456.2'});
 const imported=await f.service.compileReview(f.id,{...scope(view),intent:{operation:'import_sequences',sequences:fetched}});
 expect(imported.compiled.canAccept,JSON.stringify(imported.compiled.diagnostics)).toBe(true);
 view=await f.service.save(f.id,{...scope(imported.view),review:tuple(imported.compiled)});
 const selection=current(view).action.workingValues.fields.selection as string[];
 expect(selection).toHaveLength(1);
 // The scientist's decision against the retained search stays explicit.
 view=await f.service.update(f.id,{...scope(view),workingValues:{fields:{searchDecisions:{[searches[0]!.id]:{'AB123456.2':{status:'selected'},'AB987654.1':{status:'rejected',reason:'Outside the reviewed target scope'}}}}}});
 const draft=await f.service.compileReview(f.id,{...scope(view),intent:{operation:'save_collection',label:'Target-set collection',members:selection.map(id=>({kind:'record',type:'sequence',id}))}});
 expect(draft.compiled.canAccept,JSON.stringify(draft.compiled.diagnostics)).toBe(true);
 view=await f.service.save(f.id,{...scope(draft.view),review:tuple(draft.compiled)});
 const collection=object(current(view).action.workingValues.collection);
 const record=(await f.ctx.store.get(String(collection.recordId)))!;
 // The collection retains the exact target-set revision and the search refs.
 expect(object(record.payload).targetSetRef).toEqual(f.saved.pin.revisionRef);
 expect(object(record.payload).searchRefs).toEqual(searches);
 // Members match the selected accession version with its retained source pin.
 const memberRef=(record.payload.members as Array<{id:string}>)[0]!;
 const member=(await f.ctx.store.get(String(memberRef.id)))!;
 expect(object(member.payload).kind).toBe('record-revision');
 expect(object(object(member.payload).snapshot).source).toMatchObject({accession:'AB123456.2'});
 // Duplicate save notifications create no duplicate collection or search record.
 const collectionsBefore=(await f.ctx.store.list({kind:'sequence-collection'})).length;
 const snapshotsBefore=(await f.ctx.store.list({kind:'sequence-search-snapshot'})).length;
 await f.service.save(f.id,{...scope(view),review:tuple(draft.compiled)});
 expect((await f.ctx.store.list({kind:'sequence-collection'}))).toHaveLength(collectionsBefore);
 expect((await f.ctx.store.list({kind:'sequence-search-snapshot'}))).toHaveLength(snapshotsBefore);
 // Search, selection and navigation never start an alignment.
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},60000);

it('refuses a stale or unreadable set pin at start',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const saved=await savedTargetSet(f);
 await reviseTargetSet(f,saved.id);
 const stale=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),ACTOR);
 await expect(stale.start({binding:{endpoint:'sequences',scope:'library',threadId:'stale-pin'},requestId:'stale-entry',projectIds:[],targetSet:saved.pin})).rejects.toThrow(/changed/i);
 await expect(stale.start({binding:{endpoint:'sequences',scope:'library',threadId:'missing-pin'},requestId:'missing-entry',projectIds:[],targetSet:{kind:'record',type:'evidence-backed-set',id:'ETS-MISSING',revisionRef:{kind:'record',type:'record-revision',id:saved.revision.recordId},contentHash:saved.pin.contentHash}})).rejects.toThrow(/unavailable/i);
 // The existing manual entry path is unchanged: no pin, no target-set input.
 const plain=await stale.start({binding:{endpoint:'sequences',scope:'library',threadId:'plain-entry'},requestId:'plain-entry',projectIds:[]});
 expect(object(current(plain).action.input).targetSet).toBeUndefined();
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},60000);

it('blocks the collection save when the target-set pin has gone stale',async()=>{
 const f=await setup(),seen:string[]=[];
 let view=await f.service.searches().search(f.id,{...scope(f.view),query:'16S ribosomal RNA',filters:{}},providerRegistry(seen));
 const sequence=await new SequenceService(f.ctx,ACTOR).apply({operation:'save_sequence',requestId:'member',sequence:{label:'Fixture member',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 view=await f.service.update(f.id,{...scope(view),workingValues:{fields:{selection:[String(sequence.recordId)]}}});
 await reviseTargetSet(f,f.saved.id);
 await expect(f.service.compileReview(f.id,{...scope(view),intent:{operation:'save_collection',label:'Stale set collection',members:[{kind:'record',type:'sequence',id:String(sequence.recordId)}]}})).rejects.toThrow(/changed|unavailable/i);
 expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(0);
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
},60000);

it('blocks a save whose retained search names a different target-set revision',async()=>{
 const f=await setup();
 const sequence=await new SequenceService(f.ctx,ACTOR).apply({operation:'save_sequence',requestId:'member',sequence:{label:'Fixture member',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 const other=await savedTargetSet(f,'ETS-OTHER');
 // A snapshot retained against a different set revision (defense-in-depth case).
 const raw={results:[{accessionVersion:'ZZ000001.1',title:'Other scope'}]};
 const snapshot={kind:'sequence-search-snapshot',id:'SSRC-MISMATCH',source:'ncbi_nucleotide',query:'(NCBI:txid9606) AND (16S[Title/Abstract])',filters:{},retrievedAt:new Date().toISOString(),requestedLimit:20,reportedTotal:1,returnedCount:1,truncated:false,raw,contentHash:contentHash(raw),queryTranslation:null,candidates:[{accession:'ZZ000001.1',label:'Other scope'}],targetSetRef:other.pin.revisionRef};
 const retained=await new SequenceService(f.ctx,ACTOR).apply({operation:'retain_sequence_search',requestId:'mismatch-snapshot',snapshot});
 // Inject the mismatched ref into the curation's retained searches (test-only
 // state surgery; the native path can only retain against its own pin).
 const state=await f.service.runtime.get(f.id);
 const injectedTask=state.tasks.find(t=>t.taskId===state.activeTaskId)!;
 const injectedAction=injectedTask.actions.find(a=>a.actionId===injectedTask.currentActionId)!;
 await f.service.runtime.command(f.id,{commandId:randomUUID(),expectedRevision:state.revision,command:{type:'update-action',taskId:injectedTask.taskId,actionId:injectedAction.actionId,workingValues:{...injectedAction.workingValues,searches:[{id:String(object(retained.revisionRef).id)}]}}});
 const fresh=await f.service.runtime.get(f.id),task=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId)!;
 const action=task.actions.find(a=>a.actionId===task.currentActionId)!;
 const freshScope={taskId:task.taskId,actionId:action.actionId,expectedRevision:fresh.revision};
 await f.service.update(f.id,{...freshScope,workingValues:{fields:{selection:[String(sequence.recordId)]}}});
 const after=await f.service.runtime.get(f.id),task2=after.tasks.find(t=>t.taskId===after.activeTaskId)!;
 await expect(f.service.compileReview(f.id,{taskId:task2.taskId,actionId:task2.currentActionId!,expectedRevision:after.revision,intent:{operation:'save_collection',label:'Mismatched scope',members:[{kind:'record',type:'sequence',id:String(sequence.recordId)}]}})).rejects.toThrow(/target-set revision/i);
 expect(await f.ctx.store.list({kind:'sequence-collection'})).toHaveLength(0);
},60000);

it('refuses a targetSetRef that does not name an evidence-backed set revision',async()=>{
 const f=await recordHarness();fixtures.push(f);
 const sequence=await new SequenceService(f.ctx,ACTOR).apply({operation:'save_sequence',requestId:'member',sequence:{label:'Fixture member',residues:'ACGT',alphabet:'iupac_dna',topology:'linear'}});
 const seqRecord=(await f.ctx.store.get(String(sequence.recordId)))!;
 const seqRevision=await new RecordRevisionService(f.ctx.store).capture(seqRecord,ACTOR,'research-use');
 await expect(new SequenceService(f.ctx,ACTOR).apply({operation:'save_collection',requestId:'wrong-kind',label:'Wrong kind',members:[{kind:'record',type:'sequence',id:String(sequence.recordId)}],targetSetRef:{kind:'record',type:'record-revision',id:seqRevision.recordId}})).rejects.toThrow(/evidence-backed-set/);
},60000);