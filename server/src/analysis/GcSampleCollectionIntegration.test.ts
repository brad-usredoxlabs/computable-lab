/** Executor-backed synthetic acquisition. Run this file separately from other
 * Python-spawn suites. It establishes control-plane behavior, not instrument qualification. */
import {afterEach,expect,it} from 'vitest';
import {cp,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gcAnalysisHarness,gcTestActor} from '../contracts/gcAnalysisHarness.js';
import {AnalysisRunner} from './analysisRunner.js';
import {object} from '../revisions/RecordRevisionService.js';
import {readGcSampleCollection,readGcSampleCollectionView} from './GcSampleCollection.js';
const fixtures:Array<Awaited<ReturnType<typeof gcAnalysisHarness>>>=[];
afterEach(async()=>{for(const f of fixtures.splice(0))await f.close()});
function syntheticCh(){
 const n=6000,header=Buffer.alloc(6144),body=Buffer.alloc(n*2);
 header.writeUInt32BE(13,264);header[326]=3;Buffer.from([0x31,0,0x38,0]).copy(header,327);header.writeFloatBE(3000,282);header.writeFloatBE(300000,286);header.writeDoubleBE(0,4724);header.writeDoubleBE(1.302083401242271e-4,4732);
 let priorRaw=0,priorDelta=0;
 for(let i=0;i<n;i++){
  const time=.05+4.95*i/(n-1),raw=Math.round(10000+20000*Math.exp(-.5*((time-1)/.05)**2)+12000*Math.exp(-.5*((time-3)/.06)**2)),delta=raw-priorRaw,second=delta-priorDelta;
  if(second< -32768||second>=32767)throw new Error('Synthetic acquisition delta is outside its encoding.');
  body.writeInt16BE(second,i*2);priorRaw=raw;priorDelta=delta;
 }
 return Buffer.concat([header,body]);
}
it('runs only the explicitly accepted integration and selects its successful output through a new collection review',async()=>{
 const f=await gcAnalysisHarness();fixtures.push(f);await cp(join(f.source,'SAMPLE.D'),join(f.source,'RAW.D'),{recursive:true});await writeFile(join(f.source,'RAW.D/FID1A.CH'),syntheticCh());
 const intent={operation:'save-gc-sample-collection',runId:'RUN-GCA-TEST',title:'Synthetic executor collection',annotatedStandardRef:f.standard.annotatedStandardRef,samples:[{folder:{deviceId:'source',directoryKey:'RAW.D'}}]},first=await f.review(intent),collection=await readGcSampleCollection(f.ctx,gcTestActor,first.result.collectionRef),member=collection.payload.samples[0]!;
 expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(2);
 const standard=(await f.ctx.store.get(f.standard.analysisRunId))!,parameters={...object(standard.payload.parameters),area_reject_pa_min:0},queued=await f.review({operation:'integrate-gc',measurementId:member.measurementRef.id,collectionRef:first.result.collectionRef,parameters});
 expect((await f.ctx.store.get(String(queued.result.analysisRunId)))!.payload.status).toBe('queued');
 const runner=new AnalysisRunner(f.ctx,'/usr/bin/python3',fileURLToPath(new URL('../../python-executor-service/src',import.meta.url)),gcTestActor);await runner.executeRun(String(queued.result.analysisRunId));
 expect((await f.ctx.store.get(String(queued.result.analysisRunId)))!.payload.status).toBe('succeeded');
 expect((await readGcSampleCollectionView(f.ctx,gcTestActor,first.result.collectionRef)).payload.samples[0]!.state).toBe('awaiting-integration');
 const selected=await f.review({...intent,previousRef:first.result.collectionRef,samples:[{measurementId:member.measurementRef.id,analysisRunId:queued.result.analysisRunId}]}),ready=await readGcSampleCollection(f.ctx,gcTestActor,selected.result.collectionRef);
 expect(ready.payload.samples[0]!.state).toBe('ready');expect(ready.payload.samples[0]!.peakArtifactRef?.revisionRef.id).toBeTruthy();
 const failed=await f.review({operation:'integrate-gc',measurementId:member.measurementRef.id,collectionRef:selected.result.collectionRef,parameters});
 const unavailable=new AnalysisRunner(f.ctx,'/no-such-stage-c-test-interpreter',fileURLToPath(new URL('../../python-executor-service/src',import.meta.url)),gcTestActor);
 await expect(unavailable.executeRun(String(failed.result.analysisRunId))).rejects.toThrow();expect((await f.ctx.store.get(String(failed.result.analysisRunId)))!.payload.status).toBe('failed');
 expect((await readGcSampleCollection(f.ctx,gcTestActor,selected.result.collectionRef)).payload.samples[0]!.integrationRef?.id).toBe(queued.result.analysisRunId);
},90000);
