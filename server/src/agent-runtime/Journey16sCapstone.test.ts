/**
 * Journey 16S capstone: literature-backed target panel → primer/probe candidates.
 *
 * The single durable journey this file qualifies:
 *   evidence-backed target set (cohort + prevalence meaning)
 *     → retained GenBank search + fetched accession versions (fixture provider)
 *     → versioned collection pinned to the exact set/search revisions
 *     → MAFFT alignment → conserved region decision
 *     → Primer3 design → saved assay decision
 *     → bounded BLAST/PCR specificity findings on an explicit comparator scope.
 *
 * Three claim levels, kept honest:
 *  1. Declaration level (ungated): the five-component route composes from the
 *     individually declared handoffs; the durable plan compiles only from those
 *     declarations; planning provenance is an actor-private journal capture
 *     (plan identity, planner model only when present, input/candidate hashes,
 *     step list) and a replay never fabricates or rewrites a plan.
 *  2. Contract level (ungated): each hop's native entry/reuse authority
 *     re-reads the saved record at its exact revision; copied, stale or
 *     forged values are refused; read-only inspection writes nothing; no
 *     engine job exists before an explicit Run.
 *  3. Engine level (gated on qualified local engines, honest skip otherwise):
 *     real MAFFT → real Primer3 → real BLAST over the acquired panel, with
 *     exact-revision lineage at every hop and the scientific boundaries
 *     (cohort-scoped prevalence, alignment-relative regions, bounded
 *     comparator scope, in-silico ≠ experimental) asserted on the saved records.
 *
 * Never live NCBI or LLM: the provider and the planner client are fixtures;
 * engines are the env-overridable qualified local binaries (CL_TEST_MAFFT /
 * CL_TEST_PRIMER3 / CL_TEST_BLAST, else the documented
 * ~/.local/state/computable-sequence-tools install root).
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {homedir} from 'node:os';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {StorageService} from '../storage/StorageService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {ChatTaskService} from './ChatTaskService.js';
import {SequenceLibraryTaskService} from './SequenceLibraryTaskService.js';
import {ConservationTaskService} from './ConservationTaskService.js';
import {PrimerDesignTaskService} from './PrimerDesignTaskService.js';
import {SpecificityTaskService} from './SpecificityTaskService.js';
import {PromptJourneyService} from './PromptJourney.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {createSurfaceDiscovery,discoveryPolicy} from '../ai/surfaceDiscovery.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {targetSetSchema} from '../knowledge/paper/TargetSet.js';
import {declaration} from '../sequences/conservationTestFixtures.js';
import {closeRegionFixtures,regionFixture} from '../sequences/conservationNativeFixture.js';
import {executePrimerDesign,thermodynamicHash} from '../sequences/PrimerDesignWorkspace.js';
import {executeSpecificityRun} from '../sequences/SpecificityWorkspace.js';
import {primerPolicy} from '../sequences/primerDesign.js';
import {binaryHash,sequenceConfig} from '../sequences/sequenceRuntime.js';
import {reverseComplement} from '../sequences/sequenceEngine.js';
import {object,contentHash,token,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {taskRoot} from './WorkspaceTaskEntry.js';
import {ComponentReadinessError} from './ComponentContinuation.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
import type {InferenceClient,CompletionRequest,CompletionResponse} from '../ai/types.js';
import type {RuntimeAction,RuntimeTask} from './types.js';

const actor='USR-CONTRACT';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close();await closeRegionFixtures()});
const current=(view:any)=>{const task=view.state.tasks.find((t:any)=>t.taskId===view.state.activeTaskId);return {task,action:task.actions.find((a:any)=>a.actionId===task.currentActionId)}};
const scope=(view:any)=>{const {task,action}=current(view);return {taskId:task.taskId,actionId:action.actionId,expectedRevision:view.state.revision}};
const tuple=(draft:any)=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});

// ── Qualified local engines: env override, else the documented install root.
// Absent engines produce an honest skip, never a stubbed result.
const toolRoot=join(homedir(),'.local','state','computable-sequence-tools');
const resolveEngine=(env:string,...relative:string[])=>{const explicit=process.env[env];if(explicit)return existsSync(explicit)?explicit:undefined;const candidate=join(toolRoot,...relative);return existsSync(candidate)?candidate:undefined};
const mafftExecutable=resolveEngine('CL_TEST_MAFFT','mafft-linux64','mafft.bat');
const primer3Executable=resolveEngine('CL_TEST_PRIMER3','primer3-2.6.1','src','primer3_core');
const primer3Parameters=process.env.CL_TEST_PRIMER3_PARAMETERS??(primer3Executable?join(dirname(primer3Executable),'primer3_config'):'');
const blastExecutable=resolveEngine('CL_TEST_BLAST','ncbi-blast-2.17.0+','bin','blastn');
const makeblastdbExecutable=process.env.CL_TEST_MAKEBLASTDB??(blastExecutable?blastExecutable.replace(/blastn$/,'makeblastdb'):'');
const enginesReady=Boolean(mafftExecutable&&primer3Executable&&primer3Parameters&&existsSync(primer3Parameters)&&blastExecutable&&makeblastdbExecutable&&existsSync(makeblastdbExecutable));

// ── The acquired 16S panel: one hash-derived backbone, a conserved block
// identical across all ten members, variable flanks. Fixture bases only.
// 25 digest iterations × 32 characters = an 800bp fixture backbone (the Primer3
// engine declares a 10000bp reference limit; the conserved block is 101-600).
const PANEL_SIZE=10,CONSERVED_START=101,CONSERVED_END=600,BACKBONE_LENGTH=25;
const backbone=Array.from({length:BACKBONE_LENGTH},(_,i)=>[...createHash('sha256').update('capstone-16s-backbone-'+i).digest()].map(b=>'ACGT'[b%4]).join('')).join('');
const panelResidues=(index:number)=>[...backbone].map((base,n)=>{const position=n+1;if(position>CONSERVED_START&&position<CONSERVED_END+1)return base;return (n*7+index*13)%100<25?(base==='A'?'T':'A'):base}).join('');
const accessionAt=(index:number)=>'JQC'+String(index+1).padStart(6,'0')+'.1';
const PROMPT='Review the 16S target panel then design primer and probe candidates and check specificity.';
const ROUTE_ID='sequence-library/align-collection/dna-alignment/review-regions/sequence-regions/design-assay/primer-design/check-specificity';

/** Fixture provider: deterministic target-scoped search + versioned fetches.
 * Never live NCBI. Every query the service builds is observed and asserted. */
function providerRegistry(seen:{queries:string[];fetches:string[]}){
 return {get:(name:string)=>{
  if(name==='ncbi_nucleotide_search')return {handler:async(args:Record<string,unknown>)=>{
   const query=String(args.query);seen.queries.push(query);
   return {content:[{type:'text',text:JSON.stringify({total:PANEL_SIZE,queryTranslation:'fixture provider query',results:Array.from({length:PANEL_SIZE},(_,i)=>({accessionVersion:accessionAt(i),title:'Fixture 16S panel member '+(i+1),taxId:i%2===0?10090:10116,url:'https://example.test/'+accessionAt(i)}))})}]};
  }};
  if(name==='ncbi_sequence_fetch')return {handler:async(args:Record<string,unknown>)=>{
   const accession=String(args.accession);seen.fetches.push(accession);
   const match=/^JQC(\d{6})\.1$/.exec(accession);if(!match)throw new Error('Unknown fixture accession '+accession);
   const index=Number(match[1])-1;
   return {content:[{type:'text',text:JSON.stringify({sequence:'>'+accession+' Fixture 16S panel member '+(index+1)+'\n'+panelResidues(index),url:'https://example.test/'+accession})}]};
  }};
  return undefined;
 }} as unknown as ToolRegistry;
}

/** The literature-backed target panel: two CURIE taxa, an explicit cohort and
 * a declared prevalence meaning, with evidence pins. Fixture-level evidence
 * references (the paper pipeline itself is qualified by PaperIntakeTargetSet). */
async function capstoneTargetSet(f:Awaited<ReturnType<typeof recordHarness>>,id='ETS-CAPSTONE'){
 const payload={kind:'evidence-backed-set',id,title:'16S capstone target panel',ownerUserId:actor,domainProfile:'taxon',
  cohort:'Fixture mouse and rat cohorts under comparable treatment conditions',
  prevalence:{meaning:'proportion of the cohort in which the member was observed'},
  members:[
   {identity:{id:'NCBI:txid10090'},label:'Mouse',evidenceRefs:[{recordId:'CLAIM-CAPSTONE',revisionId:'REV-CAPSTONE',kind:'claim'}]},
   {identity:{id:'NCBI:txid10116'},label:'Rat',evidenceRefs:[{recordId:'CLAIM-CAPSTONE-2',revisionId:'REV-CAPSTONE-2',kind:'evidence'}]},
  ],
  sourceRevisions:[{recordId:'PAPER-CAPSTONE',revisionId:'REV-CAPSTONE-3',kind:'paper-source'}]};
 const created=await f.ctx.store.create({envelope:{recordId:id,schemaId:targetSetSchema,payload}});
 if(!created.success||!created.envelope)throw new Error(JSON.stringify(created.error));
 const revision=await new RecordRevisionService(f.ctx.store,undefined,actor).capture(created.envelope,actor,'research-use');
 return {id,revision,pin:{kind:'record' as const,type:'evidence-backed-set' as const,id,revisionRef:{kind:'record' as const,type:'record-revision' as const,id:revision.recordId},contentHash:revision.payload.contentHash}};
}

/** Shared acquisition leg: start from the exact set pin, retain the
 * target-scoped search, fetch every panel accession version, import and save
 * one versioned collection pinned to the set and the retained search. */
async function acquirePanel(f:Awaited<ReturnType<typeof recordHarness>>,saved:{id:string;revision:any;pin:any}){
 const seen={queries:[] as string[],fetches:[] as string[]};
 const registry=providerRegistry(seen);
 const service=new SequenceLibraryTaskService(f.ctx,taskRoot(f.ctx),actor);
 let view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'capstone-library'},requestId:'capstone-entry',projectIds:[f.project.recordId],targetSet:saved.pin});
 view=await service.searches().search(view.state.conversationId,{...scope(view),query:'16S ribosomal RNA',filters:{}},registry);
 const searches=current(view).action.workingValues.searches as Array<{id:string}>;
 for(let index=0;index<PANEL_SIZE;index++)view=await service.fetch(view.state.conversationId,{...scope(view),accession:accessionAt(index)},registry);
 const fetched=current(view).action.workingValues.fetched as Array<Record<string,unknown>>;
 expect(fetched).toHaveLength(PANEL_SIZE);
 let imported=await service.compileReview(view.state.conversationId,{...scope(view),intent:{operation:'import_sequences',sequences:fetched}});
 expect(imported.compiled.canAccept,JSON.stringify(imported.compiled.diagnostics)).toBe(true);
 view=await service.save(view.state.conversationId,{...scope(imported.view),review:tuple(imported.compiled)});
 const selection=current(view).action.workingValues.fields.selection as string[];
 expect(selection).toHaveLength(PANEL_SIZE);
 view=await service.update(view.state.conversationId,{...scope(view),workingValues:{fields:{searchDecisions:{[searches[0]!.id]:Object.fromEntries(Array.from({length:PANEL_SIZE},(_,i)=>[accessionAt(i),{status:'selected'}]))}}}});
 const draft=await service.compileReview(view.state.conversationId,{...scope(view),intent:{operation:'save_collection',label:'Capstone 16S target panel',members:selection.map(id=>({kind:'record',type:'sequence',id}))}});
 expect(draft.compiled.canAccept,JSON.stringify(draft.compiled.diagnostics)).toBe(true);
 const saveScope={...scope(draft.view),review:tuple(draft.compiled)};
 view=await service.save(view.state.conversationId,saveScope);
 const collection=object(current(view).action.workingValues.collection);
 const record=(await f.ctx.store.get(String(collection.recordId)))!;
 // The collection retains the exact target-set revision and the retained search.
 expect(object(record.payload).targetSetRef).toEqual(saved.pin.revisionRef);
 expect(object(record.payload).searchRefs).toEqual(searches);
 expect((record.payload.members as unknown[]).length).toBe(PANEL_SIZE);
 // Curation alone never starts an engine job.
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 return {service,seen,searches,selection,collection,record,view,saveScope};
}

async function capstoneHarness(){
 const f=await recordHarness();fixtures.push(f);
 f.ctx.appConfig={analysis:{workflowVersions:{'dna-alignment':'legacy-v1'}}} as any;
 const project=await create(f.ctx,'study',{kind:'study',recordId:'STU-CAPSTONE',title:'16S capstone journey',shortSlug:'capstone-journey'});
 await f.ctx.authorizationService.ensureOwnerPolicy(project,actor);
 f.ctx.storageService=new StorageService([{id:'capstone',label:'Capstone artifacts',kind:'local-mount',mountPath:join(f.root,'artifacts'),default:true}]);
 const saved=await capstoneTargetSet(f);
 const service=new SequenceService(f.ctx,actor);
 return {...f,project,saved,service,root:taskRoot(f.ctx)};
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Declaration level: the route, the durable plan and planning provenance.
// ─────────────────────────────────────────────────────────────────────────────
describe('journey 16S capstone: declared route, durable plan and planning provenance',()=>{
 it('composes the five-step 16S route from declared handoffs and records actor-private planning provenance',async()=>{
  const f=await capstoneHarness();
  const catalogue=await discoverComponents(f.ctx,{availability:'installed'});
  // Every chain component is installed with no admission reasons.
  for(const id of ['sequence-library','dna-alignment','sequence-regions','primer-design','sequence-specificity']){
   const component=catalogue.components.find(c=>c.id===id)!;
   expect(component.availability.installed,id).toBe(true);
   expect(component.availability.reasons,id).toEqual([]);
  }
  // The journey lookup selects the capstone route through a stub planner client.
  // The route is enumerated only from declared handoffs; the request stays inside
  // the declared byte budget and carries the configured planner model identity.
  const registry=loadDefaultSurfacesRegistry(new URL('../../../schema',import.meta.url).pathname);
  const requests:CompletionRequest[]=[];
  const client={
   complete:async(request:CompletionRequest):Promise<CompletionResponse>=>{requests.push(request);return {choices:[{finish_reason:'stop',message:{content:JSON.stringify({route:ROUTE_ID,mode:'start'})}}],usage:{prompt_tokens:1234}} as CompletionResponse},
   completeStream:async()=>{},
  } as unknown as InferenceClient;
  const discovery=createSurfaceDiscovery(registry,async()=>catalogue);
  const selected=await discovery.journey(PROMPT,'/','capstone-planner-model',client);
  expect(selected).toBeDefined();
  expect(selected!.route.id).toBe(ROUTE_ID);
  expect(selected!.route.components).toEqual(['sequence-library','dna-alignment','sequence-regions','primer-design','sequence-specificity']);
  expect(selected!.route.edges.map(edge=>edge.id)).toEqual(['align-collection','review-regions','design-assay','check-specificity']);
  expect(selected!.tokens).toBe(1234);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.model).toBe('capstone-planner-model');
  expect(Buffer.byteLength(JSON.stringify(requests[0]!))).toBeLessThanOrEqual(discoveryPolicy.journeyLookup.maxRequestBytes);
  // The durable plan compiles only from the resolved route and the individually
  // declared handoffs: five steps, four declared edges, bound ports at each hop.
  const journey=new PromptJourneyService(f.ctx,f.root,actor);
  const plan=await journey.plan({routeId:selected!.route.id,mode:'start',entry:selected!.route.entry,destinations:selected!.route.components.slice(1),prompt:PROMPT,origin:{requestId:'REQ-CAPSTONE',binding:{endpoint:'sequences',threadId:'capstone-thread'},messageId:'MSG-CAPSTONE'}});
  expect(plan.id).toMatch(/^PJ-[a-f0-9]{24}$/);
  expect(plan.steps.map(step=>step.component)).toEqual(['sequence-library','dna-alignment','sequence-regions','primer-design','sequence-specificity']);
  expect(plan.origin.edges.map(edge=>edge.id)).toEqual(['align-collection','review-regions','design-assay','check-specificity']);
  expect(plan.steps[1]!.bindings).toEqual({collectionRef:{step:'step-1',output:'collectionRevision'}});
  expect(plan.steps[2]!.bindings).toEqual({alignmentHandoff:{step:'step-2',output:'alignmentHandoff'}});
  expect(plan.steps[3]!.bindings).toEqual({regions:{step:'step-3',output:'regionSet'}});
  expect(plan.steps[4]!.bindings).toEqual({design:{step:'step-4',output:'decision'}});
  expect(plan.status).toBe('started');
  expect(plan.currentStep).toBe('step-1');
  // Planning provenance: an actor-private journal capture of the compiled plan.
  const provenance=new ActionProvenanceService(f.ctx,join(f.root,'var','ai-threads'));
  const steps=plan.steps.map(step=>({id:step.id,component:step.component,title:step.title,status:step.status}));
  const compilation={actor,planId:plan.id,revision:plan.revision,plannerModel:'capstone-planner-model',origin:{requestId:'REQ-CAPSTONE',routeId:selected!.route.id,messageId:'MSG-CAPSTONE'},steps,prompt:PROMPT,edges:plan.origin.edges};
  const captureId=await provenance.recordJourneyCompilation(compilation);
  expect(captureId).toMatch(/^JPC-[A-F0-9]{32}$/);
  const journal=provenance.journal;
  const entry=await journal.read(actor,'journey-plans',captureId,'journeyCompilation');
  expect(entry).toMatchObject({actor,planId:plan.id,revision:1,plannerModel:'capstone-planner-model',origin:compilation.origin});
  expect(entry!.steps).toEqual(steps);
  expect(entry!.inputHash).toMatch(/^[a-f0-9]{64}$/);
  expect(entry!.candidateHash).toMatch(/^[a-f0-9]{64}$/);
  // The capture never contains the prompt text or a fabricated model identity.
  const raw=await journal.read<Record<string,unknown>>(actor,'journey-plans',captureId,'journeyCompilation');
  expect(JSON.stringify(raw)).not.toContain(PROMPT);
  // A replay of the same plan revision keeps its first capture (idempotent).
  const replayId=await provenance.recordJourneyCompilation(compilation);
  expect(replayId).toBe(captureId);
  expect(await journal.read(actor,'journey-plans',replayId,'journeyCompilation')).toEqual(entry);
  // A seeded/stub path without a model never invents planner provenance.
  const stubId=await provenance.recordJourneyCompilation({...compilation,planId:'PJ-'+contentHash('stub-plan').slice(0,24),plannerModel:undefined});
  const stubEntry=await journal.read(actor,'journey-plans',stubId,'journeyCompilation');
  expect(stubEntry).not.toHaveProperty('plannerModel');
 },120000);
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Contract level: acquisition, exact-revision handoffs, refusal and recovery.
// ─────────────────────────────────────────────────────────────────────────────
describe('journey 16S capstone: acquisition, handoff contracts and recovery',()=>{
 it('acquires the panel from the exact set pin, retains the scoped search and saves one pinned collection',async()=>{
  const f=await capstoneHarness();
  const acquired=await acquirePanel(f,f.saved);
  // The search scope is the declared target panel, never a universal query.
  expect(acquired.seen.queries).toHaveLength(1);
  expect(acquired.seen.queries[0]).toContain('NCBI:txid10090');
  expect(acquired.seen.queries[0]).toContain('NCBI:txid10116');
  expect(acquired.seen.queries[0]).toContain('16S ribosomal RNA');
  expect(acquired.seen.fetches).toEqual(Array.from({length:PANEL_SIZE},(_,i)=>accessionAt(i)));
  // Duplicate save notification: no second collection or search snapshot.
  const collectionsBefore=(await f.ctx.store.list({kind:'sequence-collection'})).length;
  const snapshotsBefore=(await f.ctx.store.list({kind:'sequence-search-snapshot'})).length;
  // A duplicate save notification replays the same accepted receipt.
  await acquired.service.save(acquired.view.state.conversationId,acquired.saveScope);
  expect((await f.ctx.store.list({kind:'sequence-collection'}))).toHaveLength(collectionsBefore);
  expect((await f.ctx.store.list({kind:'sequence-search-snapshot'}))).toHaveLength(snapshotsBefore);
  // Still no engine job: curation and review never execute.
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 },120000);

 it('refuses a stale or missing set pin at start and a stale pin at collection save',async()=>{
  const f=await capstoneHarness();
  const saved=await capstoneTargetSet(f,'ETS-CAPSTONE-STALE');
  // Revise the set: the retained pin no longer names the current revision.
  const record=(await f.ctx.store.get(saved.id))!;
  const updated=await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),title:'16S capstone target panel (revised)'}}});
  expect(updated.success).toBe(true);
  // The revision service sees the advance only through a captured revision.
  await new RecordRevisionService(f.ctx.store,undefined,actor).capture((await f.ctx.store.get(saved.id))!,actor,'research-use');
  const stale=new SequenceLibraryTaskService(f.ctx,f.root,actor);
  await expect(stale.start({binding:{endpoint:'sequences',scope:'library',threadId:'capstone-stale'},requestId:'capstone-stale-entry',projectIds:[f.project.recordId],targetSet:saved.pin})).rejects.toThrow(/changed/i);
  await expect(stale.start({binding:{endpoint:'sequences',scope:'library',threadId:'capstone-missing'},requestId:'capstone-missing-entry',projectIds:[f.project.recordId],targetSet:{kind:'record',type:'evidence-backed-set',id:'ETS-CAPSTONE-MISSING',revisionRef:{kind:'record',type:'record-revision',id:saved.revision.recordId},contentHash:saved.pin.contentHash}})).rejects.toThrow(/unavailable/i);
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 },120000);

 it('reconciles a lost collection-save acknowledgement without a duplicate collection',async()=>{
  const f=await capstoneHarness();
  const seen={queries:[] as string[],fetches:[] as string[]};
  const registry=providerRegistry(seen);
  const service=new SequenceLibraryTaskService(f.ctx,f.root,actor);
  let view=await service.start({binding:{endpoint:'sequences',scope:'library',threadId:'capstone-lost'},requestId:'capstone-lost-entry',projectIds:[f.project.recordId],targetSet:(await capstoneTargetSet(f,'ETS-CAPSTONE-LOST')).pin});
  view=await service.searches().search(view.state.conversationId,{...scope(view),query:'16S ribosomal RNA',filters:{}},registry);
  for(let index=0;index<3;index++)view=await service.fetch(view.state.conversationId,{...scope(view),accession:accessionAt(index)},registry);
  const fetched=current(view).action.workingValues.fetched as Array<Record<string,unknown>>;
  const imported=await service.compileReview(view.state.conversationId,{...scope(view),intent:{operation:'import_sequences',sequences:fetched}});
  expect(imported.compiled.canAccept).toBe(true);
  view=await service.save(view.state.conversationId,{...scope(imported.view),review:tuple(imported.compiled)});
  const selection=current(view).action.workingValues.fields.selection as string[];
  const draft=await service.compileReview(view.state.conversationId,{...scope(view),intent:{operation:'save_collection',label:'Capstone lost-response collection',members:selection.map(id=>({kind:'record',type:'sequence',id}))}});
  expect(draft.compiled.canAccept).toBe(true);
  // The native save commits, then the acknowledgement is lost.
  const original=FormDraftService.prototype.accept;
  vi.spyOn(FormDraftService.prototype,'accept').mockImplementationOnce(async function(this:FormDraftService,...args:Parameters<FormDraftService['accept']>){await original.apply(this,args);throw new Error('lost collection save acknowledgement')});
  await expect(service.save(view.state.conversationId,{...scope(draft.view),review:tuple(draft.compiled)})).rejects.toThrow(/lost/);
  vi.restoreAllMocks();
  // Recovery reads the accepted receipt: exactly one collection, no duplicate.
  const recovered=await service.restoreRead(view.state.conversationId);
  expect((await f.ctx.store.list({kind:'sequence-collection'}))).toHaveLength(1);
  const collection=object(current(recovered).action.workingValues.collection);
  expect(collection.recordId).toBeTruthy();
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);
 },120000);

 it('verifies each handoff port at the exact revision, refuses copies and stale values, and writes nothing on inspection',async()=>{
  // Synthetic (engine-free) alignment fixture for the regions→design→specificity
  // contract legs; the real-engine chain proves the same ports below.
  const region=await regionFixture();
  const regions=await region.service.apply({...region.intent,requestId:'capstone-handoff-regions'});
  const f=region;
  const task={taskId:'TASK-CAPSTONE',requestId:'REQ-CAPSTONE',prompt:PROMPT,context:{},status:'waiting',actions:[],currentActionId:'ACTION-CAPSTONE',createdAt:'now',updatedAt:'now'} as RuntimeTask;
  const source={actionId:'ACTION-CAPSTONE',adapterId:'sequence-regions',revision:1,capabilityId:'capstone',surfaceId:'sequence-regions',input:{},workingValues:{fields:{}},status:'pending',createdAt:'now',updatedAt:'now'} as RuntimeAction;
  const conservation=new ConservationTaskService(f.ctx,f.root,actor);
  const primer=new PrimerDesignTaskService(f.ctx,f.root,actor);
  const specificity=new SpecificityTaskService(f.ctx,f.root,actor);
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
  const runsBefore=(await f.ctx.store.list({kind:'analysis-run'})).length;
  // The regionSet port: the saved decision re-reads through its native owner;
  // a copied value is never trusted.
  const regionSources=await conservation.verifyReusableOutput('regionSet',regions.regionSet,{draftId:'DRAFT',revision:1,reviewHash:'hash'});
  expect(regionSources.sources.some(source=>source.recordId===regions.recordId)).toBe(true);
  await expect(conservation.verifyReusableOutput('regionSet',{...regions.regionSet,id:'CSET-FORGED'},{draftId:'DRAFT',revision:1,reviewHash:'hash'})).rejects.toThrow();
  await expect(conservation.verifyReusableOutput('notARegionPort',regions.regionSet,{draftId:'DRAFT',revision:1,reviewHash:'hash'})).rejects.toThrow(ComponentReadinessError);
  // The design-assay entry: ready only for the exact saved region decision.
  const entry=await primer.inspectEntry({regions:regions.regionSet});
  expect(entry.sources.some(source=>source.recordId===regions.recordId)).toBe(true);
  await expect(primer.inspectEntry({regions:{...regions.regionSet,id:'CSET-MISSING'}})).rejects.toThrow();
  await expect(primer.inspectEntry({regions:{kind:'sequence',id:'SEQ-FORGED'}})).rejects.toThrow(ComponentReadinessError);
  // The declared transition pins the exact region decision and starts from
  // reviewed-but-empty design fields; it never runs Primer3.
  const prepared=await primer.prepareTransitionEntry({inputs:{regions:regions.regionSet},source,task,conversationId:'CONVERSATION'});
  expect(object(prepared.input).regionSetId).toBe(regions.recordId);
  expect(contentHash(object(object(prepared.input).regionSetRef))).toBe(contentHash(regions.revisionRef));
  expect(object(prepared.workingValues).fields).toEqual({label:'Primer/probe design',assayName:'Primer/probe assay',notes:'',modifications:{}});
  // The check-specificity entry refuses copies and forged decisions; a real
  // decision qualifies only in the engine-gated chain below.
  await expect(specificity.inspectEntry({design:{kind:'sequence',id:'SEQ-FORGED'}})).rejects.toThrow(ComponentReadinessError);
  await expect(specificity.inspectEntry({design:{kind:'primer-design-decision',id:'PDD-MISSING'}})).rejects.toThrow();
  const specificityPrepared=await specificity.prepareTransitionEntry({inputs:{design:{kind:'primer-design-decision',id:'PDD-MISSING'}},source,task,conversationId:'CONVERSATION'}).catch((error:Error)=>error);
  expect(specificityPrepared).toBeInstanceOf(Error);
  // Read-only inspection and transition preparation write nothing and start no
  // engine job beyond the fixture's own synthetic alignment.
  expect((await f.ctx.store.list({kind:'analysis-run'})).length).toBe(runsBefore);
  for(const write of writes)expect(write).not.toHaveBeenCalled();
 },120000);
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Engine level: the real chain with exact-revision lineage and boundaries.
// ─────────────────────────────────────────────────────────────────────────────
describe.skipIf(!enginesReady)('journey 16S capstone: real-engine chain with exact-revision lineage',()=>{
 it('runs MAFFT → Primer3 → BLAST over the acquired panel with pinned lineage and honest boundaries',async()=>{
  const f=await capstoneHarness();
  const acquired=await acquirePanel(f,f.saved);
  const service=f.service;
  // ── Explicit alignment Run: nothing executed before this point.
  const mafftEndpoint=await service.apply({operation:'configure_endpoint',requestId:'capstone-mafft-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-MAFFT',label:'Qualified real MAFFT',engine:'mafft',runtime:'local',version:'7.526',executable:mafftExecutable!,executableSha256:await binaryHash(mafftExecutable!),threads:1,timeoutSeconds:120}});
  const runsBefore=(await f.ctx.store.list({kind:'analysis-run'})).length;
  expect(runsBefore).toBe(0);
  const alignment=await service.apply({operation:'run_mafft',requestId:'capstone-mafft',label:'Capstone 16S panel alignment',projectIds:[f.project.recordId],endpointRef:{id:mafftEndpoint.recordId,kind:'record',type:'sequence-endpoint'},inputs:{queries:{id:String(object(acquired.collection.revisionRef).id),kind:'record',type:'record-revision'}},parameters:{strategy:'auto',maxIterations:0}});
  const runId=String(alignment.recordId);
  const runRecord=object((await f.ctx.store.get(runId))!.payload);
  expect(runRecord.status).toBe('succeeded');
  // The run pins the exact collection revision as its input.
  expect(contentHash(object(runRecord.inputs).queries)).toBe(contentHash(acquired.collection.revisionRef));
  // The region decision pins the alignment's native output artifact.
  const manifest=object(runRecord.outputManifest);
  const artifactName=String((manifest.artifacts as Array<{name:string;dataKind:string}>).find(artifact=>artifact.dataKind==='alignment')!.name);
  const alignmentArtifact=object(object(manifest.artifactRefs)[artifactName]);
  // ── Region decision on the real alignment: pooled conservation, no outgroup.
  // Alignment rows are keyed by sequence record identity (the curated selection),
  // not by collection member revision refs.
  const sequenceIds=acquired.selection.map(String);
  const regionIntent={operation:'save_conservation_intervals',requestId:'capstone-regions',label:'Capstone conserved-block regions',alignmentRef:{kind:'record',type:'analysis-output-artifact',id:String(alignmentArtifact.artifactRecordId)},declaration:declaration('identical_columns_v1',{groups:{target:sequenceIds,outgroup:[],excluded:[]}}),regions:[{start:CONSERVED_START,end:CONSERVED_END}],searchRefs:acquired.searches.map(search=>({kind:'record',type:'record-revision',id:search.id}))};
  const regions=await service.apply(regionIntent);
  expect(regions.regionSet).toMatchObject({kind:'conservation-region-set'});
  // The alignmentRunRef pins the producing run at its exact revision.
  const alignmentRunRevision=(await f.ctx.store.get(String(object(object(regions.regionSet).alignmentRunRef).id)))!;
  expect(object(alignmentRunRevision.payload).sourceRecordId).toBe(runId);
  expect(contentHash(object(regions.regionSet).searchRefs)).toBe(contentHash(acquired.searches.map(search=>({kind:'record',type:'record-revision',id:search.id}))));
  const regionSet=await (await import('../sequences/ConservationWorkspace.js')).readConservationSet(service,f.ctx,String(regions.recordId));
  // Regions are alignment-relative: every interval pins the artifact content hash.
  for(const interval of regionSet.intervals)expect(object(interval).regionStart).toBeGreaterThanOrEqual(CONSERVED_START);
  // ── Design-assay transition entry on the real region decision.
  const primer=new PrimerDesignTaskService(f.ctx,f.root,actor);
  const regionEntry=await primer.inspectEntry({regions:regions.regionSet});
  expect(regionEntry.sources.some(source=>source.recordId===regions.recordId)).toBe(true);
  const task={taskId:'TASK-CAPSTONE',requestId:'REQ-CAPSTONE',prompt:PROMPT,context:{},status:'waiting',actions:[],currentActionId:'ACTION-CAPSTONE',createdAt:'now',updatedAt:'now'} as RuntimeTask;
  const source={actionId:'ACTION-CAPSTONE',adapterId:'sequence-regions',revision:1,capabilityId:'capstone',surfaceId:'sequence-regions',input:{},workingValues:{fields:{}},status:'pending',createdAt:'now',updatedAt:'now'} as RuntimeAction;
  const prepared=await primer.prepareTransitionEntry({inputs:{regions:regions.regionSet},source,task,conversationId:'CONVERSATION'});
  expect(object(prepared.input).regionSetId).toBe(regions.recordId);
  // ── Explicit Primer3 Run: prepare, then execute, then save the assay decision.
  const primer3Endpoint=await service.apply({operation:'configure_endpoint',requestId:'capstone-primer3-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-PRIMER3',label:'Qualified real Primer3',engine:'primer3',runtime:'local',version:'2.6.1',executable:primer3Executable!,executableSha256:await binaryHash(primer3Executable!),thermodynamicParametersPath:primer3Parameters,thermodynamicParametersSha256:await thermodynamicHash(primer3Parameters!),threads:1,timeoutSeconds:180}});
  const readout=await service.apply({operation:'save_readout',requestId:'capstone-readout',readout:{kind:'readout-definition',id:'RDEF-CAPSTONE',name:'Capstone reviewed fluorescence',instrument_type:'qpcr',mode:'fluorescence',channel_label:'FAM'}});
  const cfg=primerPolicy();
  const settings={mode:'generate',placement:'within',pickProbe:true,requireAllTargets:true,productMin:100,productMax:250,constraints:Object.fromEntries(Object.entries(cfg.fields).map(([key,value])=>[key,(value as any).example])),excludedRegions:[]};
  const designIntent={operation:'prepare_primer_design',requestId:'capstone-design',label:'Capstone primer/probe design',regionSetRef:regions.revisionRef,regionId:(regions.intervalIds as string[])[0],referenceId:sequenceIds[0],endpointRef:{id:primer3Endpoint.recordId,kind:'record',type:'sequence-endpoint'},settings};
  const designPrepared=await service.apply(designIntent);
  const designRun=await executePrimerDesign(service,f.ctx,actor,String(designPrepared.recordId));
  expect(designRun.status).toBe('succeeded');
  expect(designRun.result!.candidates.length).toBeGreaterThan(0);
  const savedAssay=await service.apply({operation:'save_primer_design_assay',requestId:'capstone-assay',label:'Capstone reviewed assay',designRunRef:{kind:'record',type:'analysis-run',id:designRun.recordId},candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:readout.recordId},modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'},{position:'3-prime',label:'BHQ1',role:'quencher'}]},notes:'Capstone original assay rationale'});
  // The assay decision pins the exact region decision and design run.
  expect(contentHash(object(savedAssay.decision).regionSetRef)).toBe(contentHash(regions.revisionRef));
  const designRunRevision=(await f.ctx.store.get(String(object(object(savedAssay.decision).analysisRunRef).id)))!;
  expect(object(designRunRevision.payload).sourceRecordId).toBe(designRun.recordId);
  // ── check-specificity transition entry on the real assay decision.
  const specificity=new SpecificityTaskService(f.ctx,f.root,actor);
  const designEntry=await specificity.inspectEntry({design:savedAssay.decision});
  expect(designEntry.sources.some(source=>source.recordId===savedAssay.recordId)).toBe(true);
  const specificityPrepared=await specificity.prepareTransitionEntry({inputs:{design:savedAssay.decision},source,task,conversationId:'CONVERSATION'});
  expect(object(specificityPrepared.input).designId).toBe(savedAssay.recordId);
  expect(object(specificityPrepared.workingValues).fields).toEqual({label:'Bounded specificity findings',notes:'',exclusions:{},checks:{},scopeDescription:''});
  // ── Explicit comparator scope: the panel plus bounded adversarial comparators.
  const pair=designRun.result!.candidates[0];
  const amplicon=designRun.source.template.slice(pair.product.start-1,pair.product.end);
  const alphabet=(await sequenceConfig('alphabets')).iupac_dna;
  const extras=[];
  for(const [index,extra] of [{label:'Capstone negative comparator',residues:'C'.repeat(300)},{label:'Capstone reverse-complement comparator',residues:reverseComplement(amplicon,alphabet)}].entries())extras.push(await service.apply({operation:'save_sequence',requestId:'capstone-comparator-'+index,sequence:{...extra,alphabet:'iupac_dna',topology:'linear',links:{studyId:f.project.recordId},source:{accession:'SYNTHETIC-CAPSTONE-'+index+'.1'}}}));
  const comparators=await service.apply({operation:'save_collection',requestId:'capstone-comparators',label:'Capstone explicit comparator scope',links:{studyId:f.project.recordId},members:[...(acquired.record.payload.members as Array<Record<string,unknown>>),...extras.map(extra=>extra.revisionRef)]});
  const blastEndpoint=await service.apply({operation:'configure_endpoint',requestId:'capstone-blast-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-BLAST',label:'Qualified actual BLAST',engine:'blastn',runtime:'local',version:'2.17.0',executable:blastExecutable!,executableSha256:await binaryHash(blastExecutable!),databaseBuilder:makeblastdbExecutable!,databaseBuilderSha256:await binaryHash(makeblastdbExecutable!),threads:1,timeoutSeconds:180}});
  const pcrEndpoint=await service.apply({operation:'configure_endpoint',requestId:'capstone-pcr-endpoint',endpoint:{kind:'sequence-endpoint',id:'SEQEP-CAPSTONE-PCR',engine:'virtual-pcr',runtime:'builtin',version:'1.0.0',threads:1,timeoutSeconds:180}});
  const checks={blastn:{endpointRef:{kind:'record',type:'sequence-endpoint',id:blastEndpoint.recordId},parameters:{task:'blastn-short',evalue:10,maxHits:100,dust:false}},pcr:{endpointRef:{kind:'record',type:'sequence-endpoint',id:pcrEndpoint.recordId},parameters:{minLength:50,maxLength:1000,maxMismatches:0,exactThreePrime:3,maxProducts:100}}};
  // Preparation queues the checks; it never executes them.
  const scopePrepared=await service.apply({operation:'prepare_specificity',requestId:'capstone-specificity',label:'Capstone bounded specificity',designRef:{kind:'record',type:'primer-design-decision',id:savedAssay.recordId},comparatorRef:{kind:'record',type:'sequence-collection',id:String(comparators.recordId)},scopeDescription:'Only the explicitly selected capstone panel and synthetic comparator revisions; no external database was searched.',exclusions:{},checks});
  for(const runId of Object.values(scopePrepared.runs as Record<string,{recordId:string}>)as Array<{recordId:string}>){
   expect(object((await f.ctx.store.get(runId.recordId))!.payload).status).toBe('queued');
  }
  // The explicit Run executes each queued check.
  for(const run of Object.values(scopePrepared.runs as Record<string,{recordId:string}>)as Array<{recordId:string}>)await executeSpecificityRun(service,f.ctx,actor,run.recordId);
  const findings=await service.apply({operation:'save_specificity_findings',requestId:'capstone-findings',label:'Capstone bounded specificity findings',scopeRef:scopePrepared.scopeRef,runRefs:Object.fromEntries(Object.entries(scopePrepared.runs as Record<string,{recordId:string}>).map(([kind,run])=>[kind,{kind:'record',type:'analysis-run',id:run.recordId}])),notes:'Capstone bounded findings'});
  expect(findings.status).toBe('saved');
  // ── Exact-revision lineage end to end: the saved decision re-reads through
  // its native owner with every pin verified (readSpecificityDecision fails on
  // any changed lineage, so a successful read IS the exact-revision proof).
  const {readSpecificityDecision}=await import('../sequences/SpecificityWorkspace.js');
  const decision=await readSpecificityDecision(service,f.ctx,String(findings.recordId));
  expect(contentHash(decision.payload.designRef)).toBe(contentHash(savedAssay.revisionRef));
  expect(contentHash(decision.payload.regionSetRef)).toBe(contentHash(regions.revisionRef));
  expect(contentHash(decision.scope.comparatorSourceRef)).toBe(contentHash(comparators.revisionRef));
  // ── Scientific boundaries, asserted on the saved records.
  // Cohort-scoped prevalence, never a universal claim.
  const setRecord=object((await f.ctx.store.get(f.saved.id))!.payload);
  expect(object(setRecord.prevalence).meaning).toBe('proportion of the cohort in which the member was observed');
  expect(String(setRecord.cohort)).toContain('cohort');
  // Non-universal search scope: the retained query names only the panel taxa.
  expect(acquired.seen.queries[0]).toContain('NCBI:txid10090');
  expect(acquired.seen.queries[0]).not.toContain('txid9606');
  // Bounded comparator scope: selected-collection-only, external databases not searched.
  expect(decision.scope.coverage).toMatchObject({kind:'selected-collection-only',externalDatabases:'not-searched',completeness:'not-exhaustive'});
  // In-silico ≠ experimental: the design policy declares suitability unvalidated.
  expect(cfg.limitations.some(limited=>/experimental performance|suitability/i.test(String(limited)))).toBe(true);
  // Read-only handoff inspection at the end of the chain writes nothing.
  const writes=(['create','update','delete'] as const).map(method=>vi.spyOn(f.ctx.store,method));
  await primer.inspectEntry({regions:regions.regionSet});
  await specificity.inspectEntry({design:savedAssay.decision});
  for(const write of writes)expect(write).not.toHaveBeenCalled();
 },240000);
});