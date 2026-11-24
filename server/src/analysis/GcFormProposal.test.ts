import {getOntologyTermRegistry} from '../registry/OntologyTermRegistry.js';
import {gcAnalysisHarness,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {contentHash,token,object} from '../revisions/RecordRevisionService.js';
import {it,expect} from 'vitest';
import {gcReferenceTable,expandPeakMapping,gcIdentificationFields,gcAssignmentsFromFields} from './GcFormProposal.js';
const reference=gcReferenceTable('restek-35077');
const rows=Array.from({length:35},(_,index)=>({peak:index+1,rt_min:7+index}));
const artifact={id:'PEAKS-35',revision:'peak-revision'};
const intent={operation:'identify-gc-standard',methodId:'GCM-1',libraryId:reference.libraryId,mapping:{order:'table',libraryRevision:reference.revision,peakArtifactId:artifact.id,peakArtifactRevision:artifact.revision,firstPeak:1,firstComponent:3,count:35,instruction:'Peak 1 is the third compound; go up from there',unavailableBeforeFirst:'Lost to the solvent front'}};
it('expands 35 measured peaks against all 37 real Restek components, with explicit unavailable facts and provisional names',()=>{
 expect(reference.components).toHaveLength(37);
 const next=expandPeakMapping(intent,reference,rows,'peak','rt_min',artifact) as Record<string,any>;
 expect(next.assignments).toHaveLength(35);
 expect(next.assignments[0]).toMatchObject({peak:1,compoundRef:{id:reference.components[2]!.compoundId},assignmentState:'provisional',measuredRtMin:7});
 expect(next.assignments[34]).toMatchObject({peak:35,compoundRef:{id:reference.components[36]!.compoundId}});
 expect(next.unavailable).toHaveLength(2);expect(next.unavailable[0].reason).toBe('Lost to the solvent front');
 expect(next.assignments.every((item:any)=>item.evidence.includes(reference.revision)&&item.evidence.includes(artifact.revision))).toBe(true);
 expect(gcIdentificationFields(next)['gc.draftNames']['35'].state).toBe('suggested');
 expect(JSON.stringify(next)).not.toContain('concentration');
});
it.each([
 {libraryRevision:'changed'}, {peakArtifactId:'OTHER'}, {peakArtifactRevision:'changed'},
 {firstComponent:4}, {firstPeak:100}, {count:36}, {count:0}, {instruction:''},
])('refuses changed sources or invalid mapping bounds: %j',patch=>{
 expect(()=>expandPeakMapping({...intent,mapping:{...intent.mapping,...patch}},reference,rows,'peak','rt_min',artifact)).toThrow();
});
it('uses measured row IDs, preserves unrelated manual names, and never infers unavailable components',()=>{
 const next=expandPeakMapping({...intent,assignments:[{peak:90,compoundRef:{id:'CHEBI:1'}}],mapping:{...intent.mapping,firstPeak:7,count:2,unavailableBeforeFirst:undefined}},reference,[{peak:7,rt_min:10},{peak:12,rt_min:11}],'peak','rt_min',artifact) as Record<string,any>;
 expect(next.assignments.map((item:any)=>item.peak)).toEqual([90,7,12]);expect(next.unavailable).toBeUndefined();
});

it('compiles and accepts a 35-name native batch once, pins sources and rejects a later changed artifact',async()=>{
 const f=await gcAnalysisHarness();
 try{
  const artifact=(await f.ctx.store.get(f.sample.peakId))!;
  await f.ctx.store.update({envelope:{...artifact,payload:{...object(artifact.payload),inlineValue:{rows}}}});
  const peaks=(await f.ctx.store.get(f.sample.peakId))!,method=(await f.ctx.store.get(String(f.sample.methodId)))!,before=contentHash(method.payload),runCount=(await f.ctx.store.list({kind:'analysis-run'})).length;
  const proposal={...intent,methodId:f.sample.methodId,measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,mapping:{...intent.mapping,peakArtifactId:peaks.recordId,peakArtifactRevision:token(peaks)},complete:{}};
  const draft=await f.native.compile({adapter:'gc-review',intent:proposal});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(contentHash((await f.ctx.store.get(method.recordId))!.payload)).toBe(before);
  expect(Object.keys(draft.result.formValues['gc.draftNames'])).toHaveLength(35);
  const accepted=await f.native.accept(gcTuple(draft));expect(await f.native.accept(gcTuple(draft))).toEqual(accepted);
  const saved=object(object((await f.ctx.store.get(method.recordId))!.payload).analysis);
  expect(saved.compound_assignments).toHaveLength(35);expect(saved.standard.unavailable).toHaveLength(2);
  expect(saved.compound_assignments.every((item:any)=>item.assignment_state==='provisional'&&item.provenance.entered_by.id==='USR-CONTRACT'&&item.provenance.source_peak_artifact_ref.id===peaks.recordId)).toBe(true);
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(runCount);
  const {unavailableBeforeFirst:_omission,...withoutOmission}=proposal.mapping;
  const cleared=await f.native.compile({adapter:'gc-review',intent:{...proposal,mapping:withoutOmission,unavailable:[]}});expect(cleared.canAccept,JSON.stringify(cleared.diagnostics)).toBe(true);
  expect(object(object(cleared.writes.find(write=>write.recordId===method.recordId)!.payload).analysis).standard.unavailable).toEqual([]);
  const next=await f.native.compile({adapter:'gc-review',intent:proposal});expect(next.canAccept,JSON.stringify(next.diagnostics)).toBe(true);
  await f.ctx.store.update({envelope:{...peaks,payload:{...object(peaks.payload),title:'A changed artifact'}}});
  await expect(f.native.accept(gcTuple(next))).rejects.toThrow(/Source changed|changed/);
 }finally{await f.close()}
},30000);

it('retains native co-eluting group drafts and filters names from other integrations',()=>{
 const group={id:'GROUP',basis:'unresolved',members:[{compoundRef:{kind:'ontology',id:'FAME-LOCAL:a',label:'A'}},{compoundRef:{kind:'ontology',id:'FAME-LOCAL:b',label:'B'}}]};
 const fields=gcIdentificationFields({analysisRunId:'ANR-1',assignments:[{peak:1,group,assignmentState:'provisional',rtWindowMin:.15}]});
 expect(gcAssignmentsFromFields(fields,'ANR-1')).toMatchObject([{peak:1,group,assignmentState:'provisional'}]);
 expect(gcAssignmentsFromFields(fields,'ANR-OTHER')).toEqual([]);
});

it('keeps historical isomer-unspecified references resolvable without silently choosing either specific isomer',()=>{
 const registry=getOntologyTermRegistry();registry.reload();
 expect(registry.get('FAME-LOCAL:methyl-eicosatrienoate-n20')?.label).toBe('Methyl eicosatrienoate (isomer unspecified)');
 expect(registry.get('FAME-LOCAL:methyl-eicosatrienoate-n20-8-11-14')?.meta?.cas).toBe('21061-10-9');
 expect(registry.get('FAME-LOCAL:methyl-eicosatrienoate-n20-11-14-17')?.meta?.cas).toBe('55682-88-7');
});

it('preserves unrelated unavailable facts when adding explicit solvent-front omissions',()=>{
 const next=expandPeakMapping({...intent,unavailable:[{label:'A different compound',reason:'Not determined independently'}]},reference,rows,'peak','rt_min',artifact) as Record<string,any>;
 expect(next.unavailable).toHaveLength(3);expect(next.unavailable[0]).toEqual({label:'A different compound',reason:'Not determined independently'});
});
