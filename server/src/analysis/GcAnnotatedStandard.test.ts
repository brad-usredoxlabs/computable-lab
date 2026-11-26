import {afterEach,expect,it} from 'vitest';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readAnnotatedStandard,listAnnotatedStandards,GC_STANDARD_SCHEMA} from './GcAnnotatedStandard.js';
import {gcComparisonSources,readGcAnalysisJob,verifyGcAnalysisJobSources} from './GcAnalysis.js';
import {promoteArtifact} from './artifactPromotion.js';
import {bindInteractionResult} from '../agent-runtime/InteractionAdapters.js';
import {gcPin} from './GcWorkflow.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const fixture of fixtures.splice(0))await fixture.close()});
async function setup(){const f=await gcAnalysisHarness();fixtures.push(f);return f}
const finish=(f:Awaited<ReturnType<typeof setup>>)=>({operation:'finish-gc-review',measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId,unassignedReason:'Unresolved content remains unknown.'});

it('publishes an accepted, schema-valid handoff with exact measured identities and source revisions',async()=>{
 const f=await setup(),standard=await readAnnotatedStandard(f.ctx,gcTestActor,f.standard.annotatedStandardRef);
 expect(f.ctx.validator.validate(standard.payload,GC_STANDARD_SCHEMA).valid).toBe(true);expect(f.ctx.validator.validate({...standard.payload,schemaVersion:2},GC_STANDARD_SCHEMA).valid).toBe(false);
 expect(standard.payload.assignments.map(a=>a.expected_rt_min)).toEqual([1,2]);
 expect(standard.payload.assignments.map(a=>a.compound_ref.id)).toEqual(f.intent.matches.map(m=>m.compoundRef.id));
 expect(standard.payload.sources.peaks.id).toBe('AOUT-STANDARD-PEAKS');
 expect(standard.payload.sources.engine.id).toBe('ENG-PEAKINTEG-2-1');
 expect(standard.payload.engineProvenance.engineVersion).toBe('2.1.0');
 expect(Object.values(standard.payload.sources).every(pin=>!!pin.revisionRef.id)).toBe(true);
 expect(standard.payload.unavailable).toEqual([]);expect(standard.payload.unassignedPeaks).toEqual([]);
 expect(standard.payload).not.toHaveProperty('concentration');
 const published=await f.review(finish(f)),bound=await bindInteractionResult(f.ctx,gcTestActor,'gc-review',{kind:'accepted-draft',review:gcTuple(published.draft)},published.result);
 expect(bound?.type).toBe('GcStandardReference');expect(bound?.references.annotatedStandard?.recordId).toBe(published.result.annotatedStandardId);
 const before=contentHash(await f.ctx.store.list());expect((await listAnnotatedStandards(f.ctx,gcTestActor)).map(s=>s.available)).toEqual([true,true]);expect(contentHash(await f.ctx.store.list())).toBe(before);
},90000);

it('preview and rejection publish nothing; acceptance retries return the same output',async()=>{
 const f=await setup(),count=(await f.ctx.store.list({kind:'gc-annotated-standard'})).length;
 const draft=await f.native.compile({adapter:'gc-review',intent:finish(f)});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 expect(draft.writes.some(w=>object(w.payload).kind==='gc-annotated-standard')).toBe(true);
 expect(await f.ctx.store.get(String(draft.result.annotatedStandardId))).toBeNull();
 await f.native.reject(gcTuple(draft));expect(await f.ctx.store.list({kind:'gc-annotated-standard'})).toHaveLength(count);
 const accepted=await f.review(finish(f));expect(await f.native.accept(gcTuple(accepted.draft))).toEqual(accepted.result);
 expect(await f.ctx.store.list({kind:'gc-annotated-standard'})).toHaveLength(count+1);
},90000);

it('retains exact labels, unavailable reasons and unassigned peaks without inventing zeros',async()=>{
 const f=await setup(),method=(await f.ctx.store.get(f.standard.methodId))!,analysis=object(method.payload.analysis),assignments=(analysis.compound_assignments as any[]).slice(0,1);
 assignments[0]={...assignments[0],label:'C6:0 caproate',compound_ref:{...assignments[0].compound_ref,label:'C6:0 caproate'}};
 const changed=await f.ctx.store.update({envelope:{...method,payload:{...method.payload,analysis:{...analysis,compound_assignments:assignments,standard:{libraryId:'restek-35077',elutionOrderAssumption:'Scientist-declared table order.',unavailable:[{label:'C4:0 butyrate',reason:'Buried in solvent front.'}]}}}},actor:gcTestActor});expect(changed.success).toBe(true);
 const blocked=await f.native.compile({adapter:'gc-review',intent:{...finish(f),unassignedReason:undefined}});expect(blocked.canAccept).toBe(false);
 const published=await f.review(finish(f)),standard=await readAnnotatedStandard(f.ctx,gcTestActor,published.result.annotatedStandardRef);
 expect(standard.payload.assignments[0]!.label).toBe('C6:0 caproate');expect(standard.payload.unassignedPeaks).toEqual([2]);
 expect(standard.payload.unavailable).toEqual([{label:'C4:0 butyrate',reason:'Buried in solvent front.'}]);
 expect(standard.payload.library?.revision).toBe(contentHash(standard.payload.library?.snapshot));
 expect(standard.payload.orderingAssumption).toBe('Scientist-declared table order.');
},90000);

it('keeps a selected standard frozen across later method naming and newer completion reviews',async()=>{
 const f=await setup(),original=await readAnnotatedStandard(f.ctx,gcTestActor,f.standard.annotatedStandardRef),job=await f.review(f.intent),method=(await f.ctx.store.get(f.standard.methodId))!,analysis=object(method.payload.analysis);
 await f.ctx.store.update({envelope:{...method,payload:{...method.payload,analysis:{...analysis,compound_assignments:(analysis.compound_assignments as any[]).map(a=>({...a,label:'Later caption'}))}}},actor:gcTestActor});
 const newer=await f.review(finish(f));expect(newer.result.annotatedStandardId).not.toBe(original.record.recordId);
 const source=await gcComparisonSources(f.ctx,gcTestActor,f.intent);expect(source.annotated?.payload.assignments[0]!.label).toBe('Synthetic A');
 const bound=await readGcAnalysisJob(f.ctx,gcTestActor,job.result.analysisRunId,'RUN-GCA-TEST');expect(object(bound.binding.sources).annotatedStandard).toEqual(f.standard.annotatedStandardRef);
 await expect(verifyGcAnalysisJobSources(f.ctx,gcTestActor,bound.binding)).resolves.toBeUndefined();
},90000);

it('refuses wrong versions, mismatched selections, changed output evidence and unauthorized reads',async()=>{
 const f=await setup();await expect(readAnnotatedStandard(f.ctx,gcTestActor,{...object(f.standard.annotatedStandardRef),revisionRef:undefined})).rejects.toThrow(/revision-pinned/i);
 await expect(readAnnotatedStandard(f.ctx,'USR-OTHER',f.standard.annotatedStandardRef)).rejects.toThrow(/unavailable/i);
 await expect(gcComparisonSources(f.ctx,gcTestActor,{...f.intent,standardRunId:f.sample.analysisRunId})).rejects.toThrow(/different measurement or integration/i);
 const artifact=(await f.ctx.store.get('AOUT-STANDARD-PEAKS'))!;await f.ctx.store.update({envelope:{...artifact,payload:{...artifact.payload,title:'Changed after review'}},actor:gcTestActor});
 await expect(readAnnotatedStandard(f.ctx,gcTestActor,f.standard.annotatedStandardRef)).rejects.toThrow(/source changed/i);
 expect((await listAnnotatedStandards(f.ctx,gcTestActor))[0]!.available).toBe(false);
},90000);

it('refuses an edited handoff and preserves explicitly selected legacy inputs',async()=>{
 const f=await setup(),legacy={...f.intent};delete (legacy as any).annotatedStandardRef;
 await expect(gcComparisonSources(f.ctx,gcTestActor,legacy)).resolves.toHaveProperty('standard');
 const record=(await f.ctx.store.get(String(object(f.standard.annotatedStandardRef).id)))!;
 const forgedId='GCSTD-'+'F'.repeat(24),forged={...record,recordId:forgedId,payload:{...record.payload,id:forgedId}};
 expect((await f.ctx.store.create({envelope:forged})).success).toBe(true);await f.ctx.authorizationService.ensureOwnerPolicy(forged,gcTestActor);
 const forgedRef=await gcPin(f.ctx,gcTestActor,(await f.ctx.store.get(forgedId))!,()=>new Date().toISOString());
 await expect(readAnnotatedStandard(f.ctx,gcTestActor,forgedRef)).rejects.toThrow(/accepted native review/i);
 await f.ctx.store.update({envelope:{...record,payload:{...record.payload,title:'Forged new version'}},actor:gcTestActor});
 await expect(readAnnotatedStandard(f.ctx,gcTestActor,f.standard.annotatedStandardRef)).rejects.toThrow(/changed/i);
},90000);

it('pins promoted artifact metadata and refuses a changed backing data reference',async()=>{
 const f=await setup();await promoteArtifact(f.ctx,'AOUT-STANDARD-PEAKS');
 const artifact=(await f.ctx.store.get('AOUT-STANDARD-PEAKS'))!,reference=(await f.ctx.store.get(String(object(artifact.payload.dataReferenceRef).id)))!;
 await f.ctx.authorizationService.ensureOwnerPolicy(reference,gcTestActor);
 const published=await f.review(finish(f)),standard=await readAnnotatedStandard(f.ctx,gcTestActor,published.result.annotatedStandardRef);
 expect(standard.payload.sources.peakData?.id).toBe(reference.recordId);
 await f.ctx.store.update({envelope:{...reference,payload:{...reference.payload,path:'changed-output.json'}},actor:gcTestActor});
 await expect(readAnnotatedStandard(f.ctx,gcTestActor,published.result.annotatedStandardRef)).rejects.toThrow(/source changed: peakData/i);
},90000);
