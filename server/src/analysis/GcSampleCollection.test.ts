import {afterEach,expect,it,vi} from 'vitest';
import {cp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gcAnalysisHarness,gcTestActor,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {AnalysisRunner} from './analysisRunner.js';
import {readGcSampleCollection,readGcSampleCollectionView,readGcSelectedCollection,verifyGcCollectionIntegration,gcCollectionSourceOptions} from './GcSampleCollection.js';
import {create} from '../contracts/recordHarness.js';
import {readGcAnalysisView} from './GcAnalysis.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{vi.restoreAllMocks();for(const f of fixtures.splice(0))await f.close()});
async function setup(){const f=await gcAnalysisHarness();fixtures.push(f);await cp(join(f.source,'SAMPLE.D'),join(f.source,'RAW.D'),{recursive:true});return f}
const intent=(f:Awaited<ReturnType<typeof setup>>)=>({operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',title:'Synthetic sample collection',annotatedStandardRef:f.standard.annotatedStandardRef,samples:[{measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,label:'Saved sample'},{folder:{deviceId:'source',directoryKey:'RAW.D'},label:'Original folder'}]});

it('previews and rejects mixed inputs without scientific writes or computation, then accepts once',async()=>{
 const f=await setup(),execute=vi.spyOn(AnalysisRunner.prototype,'executeRun'),before=(await f.ctx.store.list({kind:'measurement'})).length,draft=await f.native.compile({adapter:'gc-review',intent:intent(f)});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'gc-sample-collection'})).toHaveLength(0);expect(await f.ctx.store.list({kind:'measurement'})).toHaveLength(before);
 await f.native.reject(gcTuple(draft));expect(await f.ctx.store.list({kind:'measurement'})).toHaveLength(before);
 const saved=await f.review(intent(f));expect(await f.native.accept(gcTuple(saved.draft))).toEqual(saved.result);
 const collection=await readGcSampleCollection(f.ctx,gcTestActor,saved.result.collectionRef);expect(collection.payload.samples.map(s=>s.state)).toEqual(['ready','awaiting-integration']);expect(collection.payload.annotatedStandardRef).toEqual(f.standard.annotatedStandardRef);
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);expect(await f.ctx.store.list({kind:'measurement'})).toHaveLength(before+1);expect(execute).not.toHaveBeenCalled();expect(collection.payload).not.toHaveProperty('matrix');
},90000);

it('refuses duplicate, standard, wrong-source and unsuccessful integration selections',async()=>{
 const f=await setup(),base=intent(f);
 for(const samples of [[base.samples[0],base.samples[0]],[{measurementId:f.standard.measurementId,analysisRunId:f.standard.analysisRunId}],[{measurementId:f.sample.measurementId,analysisRunId:f.standard.analysisRunId}]]){
  const draft=await f.native.compile({adapter:'gc-review',intent:{...base,samples}});expect(draft.canAccept).toBe(false);
 }
 const run=(await f.ctx.store.get(f.sample.analysisRunId))!;await f.ctx.store.update({envelope:{...run,payload:{...run.payload,status:'failed'}},actor:gcTestActor});
 const failed=await f.native.compile({adapter:'gc-review',intent:{...base,samples:[base.samples[0]]}});expect(failed.canAccept).toBe(false);expect(await f.ctx.store.list({kind:'gc-sample-collection'})).toHaveLength(0);
},90000);

it('rejects incompatible folders and changed bytes before acceptance without publishing a collection',async()=>{
 const f=await setup();await writeFile(join(f.source,'RAW.D/ACQ.M/ACQ.TXT'),'Acq. Method: DIFFERENT.M\n');
 const incompatible=await f.native.compile({adapter:'gc-review',intent:intent(f)});expect(incompatible.canAccept).toBe(false);
 await writeFile(join(f.source,'RAW.D/ACQ.M/ACQ.TXT'),'Acq. Method: TEST.M\n');const good=await f.native.compile({adapter:'gc-review',intent:intent(f)});expect(good.canAccept,JSON.stringify(good.diagnostics)).toBe(true);
 await writeFile(join(f.source,'RAW.D/FID1A.CH'),'Changed original source after review.');await expect(f.native.accept(gcTuple(good))).rejects.toThrow(/changed|review|hash|blocked/i);expect(await f.ctx.store.list({kind:'gc-sample-collection'})).toHaveLength(0);
},90000);

it('retains immutable versions and permits explicit removal of an unavailable member',async()=>{
 const f=await setup(),first=await f.review(intent(f)),collection=await readGcSampleCollection(f.ctx,gcTestActor,first.result.collectionRef),hash=contentHash(collection.payload);
 await expect(readGcSampleCollection(f.ctx,'USR-OTHER',first.result.collectionRef)).rejects.toThrow(/unavailable/i);
 const source=(await f.ctx.store.get(f.sample.methodId))!;await f.ctx.store.update({envelope:{...source,payload:{...source.payload,name:'Changed sample method'}},actor:gcTestActor});
 const before=contentHash(await f.ctx.store.list()),view=await readGcSampleCollectionView(f.ctx,gcTestActor,first.result.collectionRef);expect(view.payload.samples[0]!.available).toBe(false);expect(contentHash(await f.ctx.store.list())).toBe(before);
 const empty=await f.review({...intent(f),previousRef:first.result.collectionRef,samples:[]});expect((await readGcSampleCollection(f.ctx,gcTestActor,empty.result.collectionRef)).payload.samples).toEqual([]);expect(contentHash((await readGcSampleCollection(f.ctx,gcTestActor,first.result.collectionRef)).payload)).toBe(hash);
},90000);

it('records queued attempts separately and never selects them or starts them on read',async()=>{
 const f=await setup(),saved=await f.review(intent(f)),collection=await readGcSampleCollection(f.ctx,gcTestActor,saved.result.collectionRef),member=collection.payload.samples[1]!,standard=await verifyGcCollectionIntegration(f.ctx,gcTestActor,saved.result.collectionRef,member.measurementRef.id);
 const queued=await f.review({operation:'integrate-gc',measurementId:member.measurementRef.id,collectionRef:saved.result.collectionRef,parameters:standard.standard.payload.parameters});
 const execute=vi.spyOn(AnalysisRunner.prototype,'executeRun'),view=await readGcSampleCollectionView(f.ctx,gcTestActor,saved.result.collectionRef),row=view.payload.samples[1]!;
 expect(row.state).toBe('awaiting-integration');expect(row.integrationRef).toBeUndefined();expect(row.attempts).toContainEqual({analysisRunId:queued.result.analysisRunId,status:'queued',error:null});expect(execute).not.toHaveBeenCalled();
 await expect(verifyGcCollectionIntegration(f.ctx,gcTestActor,saved.result.collectionRef,f.standard.measurementId)).rejects.toThrow(/belonging/);
},90000);

it('keeps an existing integration from another run attached to its original experimental context',async()=>{
 const f=await setup(),otherRun=await create(f.ctx,'run',{kind:'run',recordId:'RUN-GCA-OTHER',title:'Other synthetic experimental run',status:'planned',createdBy:gcTestActor});await f.ctx.authorizationService.ensureOwnerPolicy(otherRun,gcTestActor);
 const other=await f.integration('OTHER',[8,4],'RUN-GCA-OTHER'),before=contentHash((await f.ctx.store.get(other.measurementId))!.payload),saved=await f.review({...intent(f),samples:[{measurementId:other.measurementId,analysisRunId:other.analysisRunId}]}),collection=await readGcSampleCollection(f.ctx,gcTestActor,saved.result.collectionRef);
 expect(collection.payload.runRef.id).toBe('RUN-GCA-TEST');expect(collection.payload.samples[0]!.sourceRunRef.id).toBe('RUN-GCA-OTHER');expect(contentHash((await f.ctx.store.get(other.measurementId))!.payload)).toBe(before);
},90000);

it('builds one permission snapshot per source catalogue request and checks each integration against it',async()=>{
 const f=await setup();await f.review(intent(f));const measurements=await f.ctx.store.list({kind:'measurement'}),snapshots=vi.spyOn(f.ctx.authorizationService,'buildAclSnapshot'),access=vi.spyOn(f.ctx.authorizationService,'canAccess');
 const sources=await gcCollectionSourceOptions(f.ctx,gcTestActor,measurements);expect(snapshots).toHaveBeenCalledTimes(1);expect(sources.find(s=>s.measurementId===f.sample.measurementId)?.runs).toContainEqual({analysisRunId:f.sample.analysisRunId,status:'succeeded'});
 expect(access.mock.calls.every(call=>call[3]!==undefined)).toBe(true);
 const view=await readGcAnalysisView(f.ctx,gcTestActor,'RUN-GCA-TEST');expect(view.sampleCollections).toHaveLength(1);expect(snapshots).toHaveBeenCalledTimes(2);expect(access.mock.calls.every(call=>call[3]!==undefined)).toBe(true);
 await gcCollectionSourceOptions(f.ctx,gcTestActor,measurements);expect(snapshots).toHaveBeenCalledTimes(3);
},90000);

it('reopens just the authorized collection revision for the requested run',async()=>{
 const f=await setup(),saved=await f.review(intent(f));
 const ref=saved.result.collectionRef;
 const otherRun=await create(f.ctx,'run',{kind:'run',recordId:'RUN-ANOTHER-COLLECTION',title:'Other run',status:'planned',createdBy:gcTestActor});
 await f.ctx.authorizationService.ensureOwnerPolicy(otherRun,gcTestActor);
 const catalog=await readGcSelectedCollection(f.ctx,gcTestActor,'RUN-GCA-TEST',ref.id,ref.revisionRef.id);
 expect(catalog.sampleCollections.map(c=>c.ref)).toEqual([ref]);
 expect(catalog.annotatedStandards.map(s=>s.ref)).toEqual([catalog.sampleCollections[0]!.payload.annotatedStandardRef]);
 await expect(readGcSelectedCollection(f.ctx,gcTestActor,otherRun.recordId,ref.id,ref.revisionRef.id)).rejects.toThrow(/another run/);
 await expect(readGcSelectedCollection(f.ctx,gcTestActor,'RUN-GCA-TEST',ref.id,'REV-wrong')).rejects.toThrow();
 await expect(readGcSelectedCollection(f.ctx,'USR-no-access','RUN-GCA-TEST',ref.id,ref.revisionRef.id)).rejects.toThrow();
},90000);
