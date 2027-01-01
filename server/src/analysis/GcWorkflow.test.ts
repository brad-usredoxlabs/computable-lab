import {afterEach,expect,it} from 'vitest';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {StorageService} from '../storage/StorageService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {RecordRevisionService,contentHash} from '../revisions/RecordRevisionService.js';
import {readGcRunReview} from './GcWorkflow.js';
const actor='USR-CONTRACT',fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
const tuple=(draft:{draftId:string;revision:number;reviewHash:string})=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
async function setup(){
 const f=await recordHarness();fixtures.push(f);const source=join(f.root,'source');await mkdir(join(source,'standard.D'),{recursive:true});
 // Integrity fixtures only. These bytes cannot be scientifically integrated.
 await writeFile(join(source,'standard.D/FID1A.CH'),'Synthetic integrity fixture; not a chromatogram.');await writeFile(join(source,'standard.D/SAMPLE.XML'),'<Sample><Name>Contract fixture</Name></Sample>');await writeFile(join(source,'manual.txt'),'Contract fixture reference.');
 f.ctx.storageService=new StorageService([{id:'source',label:'Contract source',kind:'local-mount',mountPath:source,default:true}]);
 const owned=async(schema:string,payload:Record<string,unknown>)=>{const record=await create(f.ctx,schema,payload);await f.ctx.authorizationService.ensureOwnerPolicy(record,actor);return record};
 await owned('run',{kind:'run',recordId:'RUN-GC-CONTRACT',status:'planned',title:'GC contract run',createdBy:actor});await owned('gc-method',{kind:'gc-method',id:'GCM-CONTRACT',name:'Contract method',method_version:1});
 const engine=parse(await readFile(new URL('../../../records/seed/analysis-engine/ENG-PEAKINTEG-2-1.yaml',import.meta.url),'utf8'));delete engine.$schema;await owned('analysis-engine',engine);
 const native=new FormDraftService(f.ctx,actor),intent={operation:'attach-gc-package',runId:'RUN-GC-CONTRACT',deviceId:'source',directoryKey:'standard.D',methodId:'GCM-CONTRACT',sourceDocuments:[{deviceId:'source',path:'manual.txt',role:'manual'}]};
 return {...f,source,native,intent,owned};
}
it('previews and rejects attachment without creating a sample, execution, package, reference or method',async()=>{
 const f=await setup(),before=await f.ctx.store.list(),draft=await f.native.compile({adapter:'gc-review',intent:f.intent});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
 expect(draft.writes.some(record=>(record.payload as any).kind==='acquisition-package')).toBe(true);await f.native.reject(tuple(draft));
 const after=(await f.ctx.store.list()).filter(record=>(record.payload as any).kind!=='form-draft'&&(record.payload as any).kind!=='access-policy');expect(after.map(record=>record.recordId).sort()).toEqual(before.filter(record=>(record.payload as any).kind!=='access-policy').map(record=>record.recordId).sort());
},30000);
it('accepts one run-owned historical acquisition, preserves bytes and leaves the source method and run unchanged',async()=>{
 const f=await setup(),runHash=contentHash((await f.ctx.store.get('RUN-GC-CONTRACT'))!.payload),methodHash=contentHash((await f.ctx.store.get('GCM-CONTRACT'))!.payload),bytes=await readFile(join(f.source,'standard.D/FID1A.CH'));
 const draft=await f.native.compile({adapter:'gc-review',intent:f.intent});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);const accepted=await f.native.accept(tuple(draft));expect(await f.native.accept(tuple(draft))).toEqual(accepted);
 const view=await readGcRunReview(f.ctx,actor,'RUN-GC-CONTRACT');expect(view.measurements).toHaveLength(1);expect(view.measurements[0].recordId).toBe(accepted.measurementId);expect(view.measurements[0].payload.gcSourceContext.availability).toBe('historical-import');expect(view.measurements[0].payload.gcSourceContext.sourceDocuments).toHaveLength(1);
 expect((await f.ctx.store.list({kind:'sample'}))).toHaveLength(0);expect((await f.ctx.store.list({kind:'execution-run'}))).toHaveLength(0);expect(contentHash((await f.ctx.store.get('RUN-GC-CONTRACT'))!.payload)).toBe(runHash);expect(contentHash((await f.ctx.store.get('GCM-CONTRACT'))!.payload)).toBe(methodHash);expect(await readFile(join(f.source,'standard.D/FID1A.CH'))).toEqual(bytes);
},30000);
it('blocks changed source bytes between attachment review and acceptance',async()=>{
 const f=await setup(),draft=await f.native.compile({adapter:'gc-review',intent:f.intent});expect(draft.canAccept).toBe(true);await writeFile(join(f.source,'standard.D/FID1A.CH'),'Changed source');await expect(f.native.accept(tuple(draft))).rejects.toThrow(/changed|review|hash|blocked/i);expect(await f.ctx.store.list({kind:'acquisition-package'})).toHaveLength(0);
},30000);
it('queues a frozen integration through review and refuses completion without a successful measured result',async()=>{
 const f=await setup(),attach=await f.native.compile({adapter:'gc-review',intent:f.intent}),accepted=await f.native.accept(tuple(attach)),{gcReviewPolicy}=await import('./GcReview.js'),schema=gcReviewPolicy().schema;
 const parameters=Object.fromEntries(Object.entries(schema.$defs.parameters.properties).filter(([,value])=>(value as any).default!==undefined).map(([name,value])=>[name,(value as any).default]));
 const draft=await f.native.compile({adapter:'gc-review',intent:{operation:'integrate-gc',measurementId:accepted.measurementId,parameters}});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(0);const queued=await f.native.accept(tuple(draft)),run=(await f.ctx.store.get(String(queued.analysisRunId)))!.payload as any;expect(run.status).toBe('queued');expect(run.frozenRevisionRef.id).toBeTruthy();expect(run.frozenExecutionRef.id).toBeTruthy();expect(run.frozenInputRefs.signal.id).toBeTruthy();const frozen=(await f.ctx.store.get(run.frozenExecutionRef.id))!.payload as any;expect(frozen.snapshot.frozenRevisionRef).toEqual(run.frozenRevisionRef);
 const finish=await f.native.compile({adapter:'gc-review',intent:{operation:'finish-gc-review',measurementId:accepted.measurementId,analysisRunId:queued.analysisRunId}});expect(finish.canAccept).toBe(false);
},30000);
it('retains string off/on integration events and refuses changed input records before any engine invocation',async()=>{
 const f=await setup(),attach=await f.native.compile({adapter:'gc-review',intent:f.intent}),accepted=await f.native.accept(tuple(attach)),{gcReviewPolicy}=await import('./GcReview.js'),schema=gcReviewPolicy().schema;
 expect(schema.$defs.parameters.properties.timed_events.items.properties.integration.enum).toEqual(['off','on']);
 const parameters=Object.fromEntries(Object.entries(schema.$defs.parameters.properties).filter(([,value])=>(value as any).default!==undefined).map(([name,value])=>[name,(value as any).default]));parameters.timed_events=[{at_min:1.788,integration:'off'},{at_min:6.802,integration:'on'}];
 const draft=await f.native.compile({adapter:'gc-review',intent:{operation:'integrate-gc',measurementId:accepted.measurementId,parameters}});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);const queued=await f.native.accept(tuple(draft)),run=(await f.ctx.store.get(String(queued.analysisRunId)))!.payload as any,input=(await f.ctx.store.get(run.inputs.signal.id))!;
 await f.ctx.store.update({envelope:{...input,payload:{...input.payload,title:'Changed input after review'}},actor});const {AnalysisRunner}=await import('./analysisRunner.js');await expect(new AnalysisRunner(f.ctx).executeRun(String(queued.analysisRunId))).rejects.toThrow(/pinned analysis input changed/i);expect((await f.ctx.store.get(String(queued.analysisRunId)))!.payload.status).toBe('queued');expect(await f.ctx.store.list({kind:'analysis-output-artifact'})).toHaveLength(0);
},30000);
it('pins available accepted actual execution while leaving its run and actual graph unchanged',async()=>{
 const f=await setup(),graph=await f.owned('event-graph',{kind:'event-graph',id:'EVG-GC-CONTEXT',runId:'RUN-GC-CONTRACT',events:[{eventId:'observed',event_type:'other',details:{description:'Disposable contract observation'}}],labwares:[]}),run=(await f.ctx.store.get('RUN-GC-CONTRACT'))!;await f.ctx.store.update({envelope:{...run,payload:{...run.payload,methodEventGraphId:graph.recordId}},actor});
 const command=(operation:string,extra:Record<string,unknown>={})=>f.native.compile({adapter:'run-execution',intent:{operation,runId:'RUN-GC-CONTRACT',commandId:crypto.randomUUID(),observedAt:'2026-11-20T13:00:00Z',...extra}}),start=await command('start-execution'),begun=await f.native.accept(tuple(start)),outcome=await command('record-outcome',{attemptId:begun.attemptId,eventId:'observed',state:'completed'});await f.native.accept(tuple(outcome));const finish=await command('complete-execution',{attemptId:begun.attemptId});await f.native.accept(tuple(finish));const before=contentHash((await f.ctx.store.get('RUN-GC-CONTRACT'))!.payload);
 const attachment=await f.native.compile({adapter:'gc-review',intent:f.intent});expect(attachment.canAccept,JSON.stringify(attachment.diagnostics)).toBe(true);const saved=await f.native.accept(tuple(attachment)),measurement=(await f.ctx.store.get(String(saved.measurementId)))!.payload as any;expect(measurement.gcSourceContext.availability).toBe('linked-actual');expect(measurement.gcSourceContext.actualExecutionRef.id).toBe(begun.attemptId);expect(measurement.gcSourceContext.actualGraphRef.revisionRef.id).toBeTruthy();expect(contentHash((await f.ctx.store.get('RUN-GC-CONTRACT'))!.payload)).toBe(before);
},30000);

it('can pin a shared engine without reusing another scientists private snapshot',async()=>{
 const f=await setup(),engine=(await f.ctx.store.get('ENG-PEAKINTEG-2-1'))!,older=await new RecordRevisionService(f.ctx.store).capture(engine,'USR-OTHER','research-use');await f.ctx.authorizationService.ensureOwnerPolicy(older,'USR-OTHER');
 expect(await f.ctx.authorizationService.canAccess(actor,'read',older)).toBe(false);
 const attachment=await f.native.compile({adapter:'gc-review',intent:f.intent}),saved=await f.native.accept(tuple(attachment));
 const {gcReviewPolicy}=await import('./GcReview.js'),parameters=Object.fromEntries(Object.entries(gcReviewPolicy().schema.$defs.parameters.properties).filter(([,value])=>(value as any).default!==undefined).map(([name,value])=>[name,(value as any).default]));const draft=await f.native.compile({adapter:'gc-review',intent:{operation:'integrate-gc',measurementId:saved.measurementId,parameters}});
 expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);await expect(f.native.accept(tuple(draft))).resolves.toHaveProperty('analysisRunId');
 expect(await f.ctx.authorizationService.canAccess(actor,'read',older)).toBe(false);
},30000);
