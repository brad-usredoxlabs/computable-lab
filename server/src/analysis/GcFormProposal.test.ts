import {getOntologyTermRegistry} from '../registry/OntologyTermRegistry.js';
import {gcAnalysisHarness,gcTuple} from '../contracts/gcAnalysisHarness.js';
import {contentHash,token,object} from '../revisions/RecordRevisionService.js';
import {it,expect} from 'vitest';
import {gcReferenceTable,referenceTable,expandPeakMapping,formatExistingGcIdentities,gcIdentificationFields,gcAssignmentsFromFields} from './GcFormProposal.js';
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

it('compiles and accepts 36 formatted names from caproate once, pins sources and rejects a later changed artifact',async()=>{
 const f=await gcAnalysisHarness();
 try{
  const artifact=(await f.ctx.store.get(f.sample.peakId))!;
  const namedRows=[...rows,{peak:36,rt_min:42}];
  await f.ctx.store.update({envelope:{...artifact,payload:{...object(artifact.payload),inlineValue:{rows:namedRows}}}});
  const peaks=(await f.ctx.store.get(f.sample.peakId))!,method=(await f.ctx.store.get(String(f.sample.methodId)))!,before=contentHash(method.payload),runCount=(await f.ctx.store.list({kind:'analysis-run'})).length;
  const proposal={...intent,methodId:f.sample.methodId,measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,mapping:{...intent.mapping,firstComponent:2,count:36,labelFormat:'structure-name-without-methyl',instruction:'Peak 1 is caproate; follow the declared component order.',peakArtifactId:peaks.recordId,peakArtifactRevision:token(peaks)},complete:{}};
  const draft=await f.native.compile({adapter:'gc-review',intent:proposal});expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(contentHash((await f.ctx.store.get(method.recordId))!.payload)).toBe(before);
  expect(Object.keys(draft.result.formValues['gc.draftNames'])).toHaveLength(36);
  expect(draft.result.formValues['gc.draftNames']['1'].compoundRef).toMatchObject({id:reference.components[1]!.compoundId,label:'C6:0 caproate'});
  const accepted=await f.native.accept(gcTuple(draft));expect(await f.native.accept(gcTuple(draft))).toEqual(accepted);
  const saved=object(object((await f.ctx.store.get(method.recordId))!.payload).analysis);
  expect(saved.compound_assignments).toHaveLength(36);expect(saved.standard.unavailable).toHaveLength(1);
  expect(saved.compound_assignments[0]).toMatchObject({label:'C6:0 caproate',compound_ref:{id:reference.components[1]!.compoundId,label:'C6:0 caproate'}});
  expect(saved.compound_assignments.every((item:any)=>!item.label.includes('Methyl')&&!item.reporting_basis_ref.label.includes(proposal.mapping.instruction))).toBe(true);
  expect(saved.standard.elutionOrderAssumption).toContain(proposal.mapping.instruction);
  const formatted=await f.native.compile({adapter:'gc-review',intent:{operation:'identify-gc-standard',methodId:f.sample.methodId,measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId,libraryId:reference.libraryId,referenceRevision:reference.revision,labelFormat:'structure-name'}});
  expect(formatted.canAccept,JSON.stringify(formatted.diagnostics)).toBe(true);
  const relabelled=object(object(formatted.writes.find(write=>write.recordId===method.recordId)!.payload).analysis).compound_assignments;
  expect(relabelled[0].label).toBe('C6:0 Methyl caproate');
  expect(relabelled.map((item:any)=>item.compound_ref.id)).toEqual(saved.compound_assignments.map((item:any)=>item.compound_ref.id));
  expect(relabelled.map((item:any)=>[item.assignment_state,item.expected_rt_min,item.reporting_basis_ref])).toEqual(saved.compound_assignments.map((item:any)=>[item.assignment_state,item.expected_rt_min,item.reporting_basis_ref]));
  expect(object(object((await f.ctx.store.get(method.recordId))!.payload).analysis).compound_assignments[0].label).toBe('C6:0 caproate');
  expect(saved.compound_assignments.every((item:any)=>item.assignment_state==='provisional'&&item.provenance.entered_by.id==='USR-CONTRACT'&&item.provenance.source_peak_artifact_ref.id===peaks.recordId)).toBe(true);
  expect(await f.ctx.store.list({kind:'analysis-run'})).toHaveLength(runCount);
  const {unavailableBeforeFirst:_omission,...withoutOmission}=proposal.mapping;
  const cleared=await f.native.compile({adapter:'gc-review',intent:{...proposal,mapping:withoutOmission,unavailable:[]}});expect(cleared.canAccept,JSON.stringify(cleared.diagnostics)).toBe(true);
  expect(object(object(cleared.writes.find(write=>write.recordId===method.recordId)!.payload).analysis).standard.unavailable).toEqual([]);
  const next=await f.native.compile({adapter:'gc-review',intent:proposal});expect(next.canAccept,JSON.stringify(next.diagnostics)).toBe(true);
  await f.ctx.store.update({envelope:{...peaks,payload:{...object(peaks.payload),title:'A changed artifact'}}});
  await expect(f.native.accept(gcTuple(next))).rejects.toThrow(/Source changed|changed/);
 }finally{await f.close()}
},180000);

it('retains native co-eluting group drafts and filters names from other integrations',()=>{
 const group={id:'GROUP',basis:'unresolved',members:[{compoundRef:{kind:'ontology',id:'FAME-LOCAL:a',label:'A'}},{compoundRef:{kind:'ontology',id:'FAME-LOCAL:b',label:'B'}}]};
 const fields=gcIdentificationFields({analysisRunId:'ANR-1',assignments:[{peak:1,group,assignmentState:'provisional',rtWindowMin:.15}]});
 expect(gcAssignmentsFromFields(fields,'ANR-1')).toMatchObject([{peak:1,group,assignmentState:'provisional'}]);
 expect(gcAssignmentsFromFields(fields,'ANR-OTHER')).toEqual([]);
});

it('formats current identities and groups while preserving verification, manual overrides, clear flags and evidence',()=>{
 const ref=referenceTable({id:'format-fixture',name:'Format fixture',candidates:[
  {compoundId:'FAME-LOCAL:a',name:'Methyl caproate',chain:'C6:0'},
  {compoundId:'FAME-LOCAL:b',name:'Methyl caprylate',chain:'C8:0'},
 ]});
 const compound=(id:string)=>({kind:'ontology',id,namespace:'FAME-LOCAL',label:'Old label'});
 const saved=[1,2,3].map(peak=>({compound_ref:compound('FAME-LOCAL:a'),assignment_state:'verified',expected_rt_min:7+peak,rt_window_min:.12,reporting_basis_ref:{label:'Independent identity evidence'},provenance:{source_peak_label:peak,source_run_ref:{id:'ANR-current'}}}));
 const manual={peak:2,compoundRef:compound('FAME-LOCAL:b'),assignmentState:'provisional',measuredRtMin:9,rtWindowMin:.11,evidence:'Manual correction'};
 const group={peak:4,group:{id:'group',basis:'declared',members:[{compoundRef:compound('FAME-LOCAL:a'),declaredFraction:.4},{compoundRef:compound('FAME-LOCAL:b'),declaredFraction:.6}]},assignmentState:'provisional',evidence:'Co-elution declared'};
 const request={analysisRunId:'ANR-current',labelFormat:'structure-name-without-methyl',unassignedPeaks:[3],assignments:[manual,group]};
 const original=structuredClone({request,saved});
 const result=formatExistingGcIdentities(request,ref,rows,'peak',[...saved,{...saved[0],provenance:{source_peak_label:5,source_run_ref:{id:'ANR-old'}}}]) as any;
 expect(result.assignments.map((a:any)=>a.peak)).toEqual([1,2,4]);
 expect(result.assignments[0]).toMatchObject({compoundRef:{id:'FAME-LOCAL:a',label:'C6:0 caproate'},assignmentState:'verified',measuredRtMin:8,rtWindowMin:.12,evidence:'Independent identity evidence'});
 expect(result.assignments[1]).toEqual({...manual,compoundRef:{...manual.compoundRef,label:'C8:0 caprylate'}});
 expect(result.assignments[2].group).toEqual({...group.group,members:group.group.members.map((member,index)=>({...member,compoundRef:{...member.compoundRef,label:index?'C8:0 caprylate':'C6:0 caproate'}}))});
 expect({request,saved}).toEqual(original);
 expect(()=>formatExistingGcIdentities({...request,assignments:[{...manual,compoundRef:compound('UNKNOWN:identity')}]},ref,rows,'peak',saved)).toThrow(/not in the selected reference library/);
});

it.each([
 [undefined,'Methyl caproate','Methyl oleate'],
 ['library-name','Methyl caproate','Methyl oleate'],
 ['structure-name','C6:0 Methyl caproate','C18:1 (c9) Methyl oleate'],
 ['structure-name-without-methyl','C6:0 caproate','C18:1 (c9) oleate'],
])('generates %s display labels from declared structure while keeping library IDs', (labelFormat,first,last)=>{
 const ref=referenceTable({id:'test',name:'Test standard',gcLibrary:true,candidates:[
  {compoundId:'FAME-LOCAL:caproate',name:'Methyl caproate',chain:'C6:0'},
  {compoundId:'FAME-LOCAL:oleate',name:'Methyl oleate',chain:'C18:1',structuralNomenclature:'C18:1 (c9)'},
 ]});
 const expanded=expandPeakMapping({...intent,mapping:{...intent.mapping,libraryRevision:ref.revision,firstComponent:1,count:2,labelFormat,instruction:'Start with caproate; follow the scientist-declared order.'}},ref,rows,'peak','rt_min',artifact) as Record<string,any>;
 expect(expanded.assignments.map((a:any)=>a.compoundRef.label)).toEqual([first,last]);
 expect(expanded.assignments.map((a:any)=>a.compoundRef.id)).toEqual(ref.components.map(c=>c.compoundId));
 expect(expanded.assignments.every((a:any)=>a.assignmentState==='provisional'&&!a.evidence.includes('Start with caproate'))).toBe(true);
 expect(expanded.elutionOrderAssumption).toContain('Start with caproate');
});

it('refuses an unknown format or missing declared structure instead of silently ignoring formatting',()=>{
 expect(()=>expandPeakMapping({...intent,mapping:{...intent.mapping,labelFormat:'invented'}},reference,rows,'peak','rt_min',artifact)).toThrow(/declared GC mapping label format/);
 const missing={...reference,components:reference.components.map(c=>({...c,chain:undefined,structuralNomenclature:undefined}))};
 expect(()=>expandPeakMapping({...intent,mapping:{...intent.mapping,labelFormat:'structure-name-without-methyl'}},missing,rows,'peak','rt_min',artifact)).toThrow(/no declared structural nomenclature/);
 expect(()=>expandPeakMapping(intent,missing,rows,'peak','rt_min',artifact)).not.toThrow();
});

it('moves an existing structural suffix to the front without duplicating it or editing the library',()=>{
 const ref=referenceTable({id:'decorated',name:'Decorated standard',candidates:[{compoundId:'FAME-LOCAL:oleate',name:'Methyl oleate — C18:1 (c9)',structuralNomenclature:'C18:1 (c9)'}]});
 const proposal={...intent,mapping:{...intent.mapping,libraryRevision:ref.revision,firstComponent:1,count:1,labelFormat:'structure-name-without-methyl'}};
 const result=expandPeakMapping(proposal,ref,rows,'peak','rt_min',artifact) as Record<string,any>;
 expect(result.assignments[0].compoundRef).toMatchObject({id:'FAME-LOCAL:oleate',label:'C18:1 (c9) oleate'});
 expect(ref.components[0]!.name).toBe('Methyl oleate — C18:1 (c9)');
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

it('reviews and accepts clearing every measured assignment while retaining another integration and unavailable facts',async()=>{
 const f=await gcAnalysisHarness();
 try{
  const source={operation:'identify-gc-standard',methodId:f.sample.methodId,measurementId:f.sample.measurementId,analysisRunId:f.sample.analysisRunId};
  const named=await f.native.compile({adapter:'gc-review',intent:{...source,assignments:[1,2].map(peak=>({peak,compoundRef:{kind:'ontology',id:'FAME-LOCAL:synthetic-'+peak,namespace:'FAME-LOCAL',label:'Synthetic '+peak},assignmentState:'provisional',rtWindowMin:.15})),unavailable:[{label:'Butyrate',reason:'Solvent interference'}]}});
  expect(named.canAccept,JSON.stringify(named.diagnostics)).toBe(true);await f.native.accept(gcTuple(named));
  const method=(await f.ctx.store.get(String(f.sample.methodId)))!,payload=object(method.payload),analysis=object(payload.analysis);
  const historical={...analysis.compound_assignments[0],provenance:{...analysis.compound_assignments[0].provenance,source_run_ref:{kind:'record',type:'analysis-run',id:f.standard.analysisRunId}}};
  await f.ctx.store.update({envelope:{...method,payload:{...payload,analysis:{...analysis,compound_assignments:[...analysis.compound_assignments,historical]}}}});
  const before=contentHash((await f.ctx.store.get(method.recordId))!.payload);
  const cleared=await f.native.compile({adapter:'gc-review',intent:{...source,unassignedPeaks:[1,2]}});
  expect(cleared.canAccept,JSON.stringify(cleared.diagnostics)).toBe(true);
  expect(cleared.result.formValues['gc.draftNames']).toEqual({});expect(cleared.result.formValues['gc.clearedNames']).toEqual({'1':true,'2':true});
  expect(contentHash((await f.ctx.store.get(method.recordId))!.payload)).toBe(before);
  const receipt=await f.native.accept(gcTuple(cleared));expect(await f.native.accept(gcTuple(cleared))).toEqual(receipt);
  const saved=object(object((await f.ctx.store.get(method.recordId))!.payload).analysis);
  expect(saved.compound_assignments).toEqual([historical]);expect(saved.standard.unavailable).toEqual([{label:'Butyrate',reason:'Solvent interference'}]);
  expect((await f.native.compile({adapter:'gc-review',intent:{...source,unassignedPeaks:[999]}})).canAccept).toBe(false);
  expect((await f.native.compile({adapter:'gc-review',intent:{...source,unassignedPeaks:[]}})).canAccept).toBe(false);
 }finally{await f.close()}
},180000);
