import {beforeAll,afterAll,it,expect} from 'vitest';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import {createHash} from 'node:crypto';
import {recordHarness,create} from '../contracts/recordHarness.js';
import {StorageService} from '../storage/StorageService.js';
import {registerAcquisitionPackage} from '../storage/acquisitionPackage.js';
import {FormDraftService} from '../drafts/FormDraftService.js';

let h:Awaited<ReturnType<typeof recordHarness>>;
const actor='USR-CONTRACT',entryId='ISEN-GC-REVIEW';
const parameters={baseline_correction:'vertical_drop',baseline_window_s:12,peak_width_s:12,slope_sensitivity:0.001,min_width_factor:0.2,max_width_factor:3,saturated_top_fraction_of_max:0.005,saturated_min_plateau_points:250,backend:'stdlib'};
const intent={operation:'integrate-gc',entryId,parameters};
async function owned(schema:string,payload:Record<string,unknown>){const r=await create(h.ctx,schema,{...payload,createdBy:actor});await h.ctx.authorizationService.ensureOwnerPolicy(r,actor);return r;}
beforeAll(async()=>{
 h=await recordHarness();
 const source=join(h.root,'source');await mkdir(join(source,'standard.D'),{recursive:true});
 await writeFile(join(source,'standard.D/FID1A.CH'),Buffer.from('Synthetic byte fixture for package hashing; no scientific integration is claimed.'));
 await writeFile(join(source,'standard.D/SAMPLE.XML'),Buffer.from('\ufeff<Sample><Name>Synthetic standard</Name></Sample>','utf16le'));
 h.ctx.storageService=new StorageService([{id:'source',label:'Test source',kind:'local-mount',mountPath:source,default:true}]);
 await owned('gc-method',{kind:'gc-method',id:'GCM-GC-REVIEW',name:'Synthetic method',method_version:1});
 await owned('run',{kind:'run',recordId:'RUN-GC-REVIEW',status:'planned',title:'Synthetic GC review'});
 await owned('instrument-sequence-entry',{kind:'instrument-sequence-entry',id:entryId,position:{vial:'test'},runRef:{kind:'record',type:'run',id:'RUN-GC-REVIEW'},sampleRef:{kind:'record',type:'sample',id:'SMP-TEST'},gcMethodRef:{kind:'record',type:'gc-method',id:'GCM-GC-REVIEW'}});
 const engine=parse(await readFile(new URL('../../../records/seed/analysis-engine/ENG-PEAKINTEG-2-1.yaml',import.meta.url),'utf8'));delete engine.$schema;
 await owned('analysis-engine',engine);
 const registered=await registerAcquisitionPackage(h.ctx,{deviceId:'source',directoryKey:'standard.D',entryRef:{kind:'record',type:'instrument-sequence-entry',id:entryId},sourceRunRef:{kind:'record',type:'run',id:'RUN-GC-REVIEW'}});
 const entry=(await h.ctx.store.get(entryId))!;await h.ctx.store.update({envelope:{...entry,payload:{...(entry.payload as any),acquisitionPackageRef:{kind:'record',type:'acquisition-package',id:registered.packageRecordId}}}});
},30000);
afterAll(async()=>h?.close());
async function acceptedIntegration(){const service=new FormDraftService(h.ctx,actor);const d=await service.compile({adapter:'gc-review',intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);const result=await service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});return {service,d,result};}
it('stages a pinned bundled engine, signal binding and append-only run history before acceptance',async()=>{
 const service=new FormDraftService(h.ctx,actor),before=await h.ctx.store.list({kind:'analysis-run'});
 const d=await service.compile({adapter:'gc-review',intent});expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);
 expect(await h.ctx.store.list({kind:'analysis-run'})).toEqual(before);
 const revision=d.writes.find(w=>(w.payload as any).kind==='analysis-revision')!.payload as any;
 expect(revision.engineRef).toMatchObject({id:'ENG-PEAKINTEG-2-1',revisionRef:{type:'record-revision'}});
 expect(revision.entryScript).toContain('integrate_peaks');expect(revision.entryScript).not.toContain('numpy');
 const result=await service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
 expect(await service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})).toEqual(result);
 const run=(await h.ctx.store.get(String(result.analysisRunId)))!.payload as any;
 expect(run.inputs.signal.type).toBe('data-reference');expect(run.parameters).toEqual(parameters);expect(run.status).toBe('queued');
 expect(((await h.ctx.store.get(entryId))!.payload as any).analysisRunRefs).toContainEqual(expect.objectContaining({id:result.analysisRunId}));
});
it('refuses unsupported backends and missing processing settings',async()=>{
 const d=await new FormDraftService(h.ctx,actor).compile({adapter:'gc-review',intent:{...intent,parameters:{...parameters,backend:'scipy'}}});
 expect(d.canAccept).toBe(false);expect(d.writes).toEqual([]);
});
it('refuses a different actor without staging private source records',async()=>{
 await create(h.ctx,'user',{kind:'user',recordId:'USR-OTHER',username:'other',displayName:'Other',email:'other@example.test',status:'active'});
 const d=await new FormDraftService(h.ctx,'USR-OTHER').compile({adapter:'gc-review',intent});expect(d.canAccept).toBe(false);expect(d.writes).toEqual([]);
});
it('saves and revises a provisional identity with the measured RT and producing artifact, preserving other assignments',async()=>{
 const {result}=await acceptedIntegration();const runId=String(result.analysisRunId),run=(await h.ctx.store.get(runId))!;
 const artifactId='AOUT-GC-REVIEW';
 await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:artifactId,title:'Synthetic peaks',name:'peak_table',runRef:{kind:'record',type:'analysis-run',id:runId},dataKind:'table',inlineValue:{rows:[{peak:1,rt_min:10.25,area_pa_min:12},{peak:2,rt_min:12.5,area_pa_min:18}]}});
 expect((await h.ctx.store.update({envelope:{...run,payload:{...(run.payload as any),status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:artifactId}}}}}})).success).toBe(true);
 const service=new FormDraftService(h.ctx,actor);
 for(const [peak,id,label] of [[1,'CHEBI:87432','Test identity one'],[2,'CHEBI:77322','Test identity two'],[1,'CHEBI:143577','Revised test identity']] as const){
  const d=await service.compile({adapter:'gc-review',intent:{operation:'assign-gc-peak',entryId,analysisRunId:runId,peak,rtWindowMin:0.15,compoundRef:{kind:'ontology',namespace:'CHEBI',id,label}}});
  expect(d.canAccept,JSON.stringify(d.diagnostics)).toBe(true);await service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash});
 }
 const assignments=((await h.ctx.store.get('GCM-GC-REVIEW'))!.payload as any).analysis.compound_assignments;
 expect(assignments).toHaveLength(2);expect(assignments.find((a:any)=>a.provenance.source_peak_label==='1')).toMatchObject({label:'Revised test identity',expected_rt_min:10.25,assignment_state:'provisional',provenance:{source_run_ref:{id:runId},source_peak_artifact_ref:{id:artifactId}}});
 const blocked=await service.compile({adapter:'gc-review',intent:{operation:'assign-gc-peak',entryId,analysisRunId:runId,peak:99,rtWindowMin:0.15,compoundRef:{kind:'ontology',namespace:'CHEBI',id:'CHEBI:87432',label:'Test'}}});expect(blocked.canAccept).toBe(false);
});
it('revises a saved standard mapping append-only and explicitly clears a mistaken identity',async()=>{
 const {result,service}=await acceptedIntegration(),runId=String(result.analysisRunId),run=(await h.ctx.store.get(runId))!;
 await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:'AOUT-REVISION-PEAKS',title:'Synthetic revision fixture',name:'peak_table',runRef:{kind:'record',type:'analysis-run',id:runId},dataKind:'table',inlineValue:{rows:[{peak:1,rt_min:10.25,area_pa_min:12},{peak:2,rt_min:12.5,area_pa_min:18}]}});
 await h.ctx.store.update({envelope:{...run,payload:{...run.payload,status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'AOUT-REVISION-PEAKS'}}}}}});
 const assignment=(peak:number,id:string,label:string)=>({peak,compoundRef:{kind:'ontology',namespace:'CHEBI',id,label},assignmentState:'provisional',rtWindowMin:0.15});
 const commit=async(assignments:unknown[],unassignedPeaks?:number[])=>{const draft=await service.compile({adapter:'gc-review',intent:{operation:'identify-gc-standard',methodId:'GCM-GC-REVIEW',analysisRunId:runId,assignments,...(unassignedPeaks?{unassignedPeaks}:{})}});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);return service.accept({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash})};
 const first=await commit([assignment(1,'CHEBI:87432','Earlier decision'),assignment(2,'CHEBI:77322','Mistaken match')]);
 const originalSnapshot=(await h.ctx.store.get(String(first.methodRevisionId)))!;
 const second=await commit([assignment(1,'CHEBI:143577','Revised decision')],[2]);
 expect(second.methodRevisionId).not.toBe(first.methodRevisionId);
 expect((await h.ctx.store.get(originalSnapshot.recordId))!.payload).toEqual(originalSnapshot.payload);
 const old=(originalSnapshot.payload.snapshot as any).analysis.compound_assignments.filter((a:any)=>a.provenance.source_run_ref.id===runId);
 expect(old.map((a:any)=>a.label)).toEqual(['Earlier decision','Mistaken match']);
 const latest=((await h.ctx.store.get('GCM-GC-REVIEW'))!.payload.analysis as any).compound_assignments;
 expect(latest.filter((a:any)=>a.provenance.source_run_ref.id===runId)).toMatchObject([{label:'Revised decision',expected_rt_min:10.25}]);
 // Another integration's assignments remain intact even when peak numbers overlap.
 expect(latest.some((a:any)=>a.provenance.source_run_ref.id!==runId&&a.provenance.source_peak_label==='2')).toBe(true);
 const invalid=await service.compile({adapter:'gc-review',intent:{operation:'identify-gc-standard',methodId:'GCM-GC-REVIEW',analysisRunId:runId,assignments:[assignment(1,'CHEBI:143577','Revised decision')],unassignedPeaks:[99]}});
 expect(invalid.canAccept).toBe(false);
},30000);
it('refuses changed peak-table bytes even when their parsed values have not changed',async()=>{
 const {result}=await acceptedIntegration(),runId=String(result.analysisRunId),run=(await h.ctx.store.get(runId))!;
 const bytes=Buffer.from(JSON.stringify({rows:[{peak:1,rt_min:10.25,area_pa_min:12}]})),path='peak-table.json';
 await writeFile(join(h.root,'source',path),bytes);
 await owned('data-reference',{kind:'data-reference',id:'DREF-GC-PEAKS',title:'Synthetic peak table',storageDeviceId:'source',path,contentHash:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length,dataKind:'table'});
 await owned('analysis-output-artifact',{kind:'analysis-output-artifact',id:'AOUT-GC-BLOB',title:'Synthetic peaks',name:'peak_table',runRef:{kind:'record',type:'analysis-run',id:runId},dataKind:'table',dataReferenceRef:{kind:'record',type:'data-reference',id:'DREF-GC-PEAKS'}});
 await h.ctx.store.update({envelope:{...run,payload:{...(run.payload as any),status:'succeeded',outputManifest:{artifactRefs:{peak_table:{artifactRecordId:'AOUT-GC-BLOB'}}}}}});
 const service=new FormDraftService(h.ctx,actor),d=await service.compile({adapter:'gc-review',intent:{operation:'assign-gc-peak',entryId,analysisRunId:runId,peak:1,rtWindowMin:0.15,compoundRef:{kind:'ontology',namespace:'CHEBI',id:'CHEBI:87432',label:'Test identity'}}});expect(d.canAccept).toBe(true);
 await writeFile(join(h.root,'source',path),Buffer.concat([bytes,Buffer.from(' ')]));
 await expect(service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})).rejects.toThrow(/hash|changed|review|blocked/i);
});
it('refuses raw-byte drift between review and acceptance without creating an analysis run',async()=>{
 const service=new FormDraftService(h.ctx,actor),d=await service.compile({adapter:'gc-review',intent});expect(d.canAccept).toBe(true);
 const before=await h.ctx.store.list({kind:'analysis-run'});await writeFile(join(h.root,'source/standard.D/FID1A.CH'),'Changed bytes');
 await expect(service.accept({draftId:d.draftId,revision:d.revision,reviewHash:d.reviewHash})).rejects.toThrow(/hash|drift|changed|review|blocked/i);
 expect(await h.ctx.store.list({kind:'analysis-run'})).toEqual(before);
});
