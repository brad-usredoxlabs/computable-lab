import {afterEach, expect, it, vi} from 'vitest';
import {recordHarness, create} from '../contracts/recordHarness.js';
import {SequenceService} from './SequenceService.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {contentHash, object} from '../revisions/RecordRevisionService.js';
import {alignmentCatalog, reopenAlignment} from './AlignmentWorkspace.js';
import {sequenceProjectIds} from './SequenceProjectScope.js';
import {GENOMICS_HANDOFF_SCHEMA, inspectGenomicsHandoff} from './GenomicsHandoff.js';
import {regionFixture, closeRegionFixtures} from './conservationNativeFixture.js';
import {readConservationAlignment, readConservationSet} from './ConservationWorkspace.js';

const actor='USR-CONTRACT', bio='https://computable-lab.com/schema/bio/';
const fixtures: Array<Awaited<ReturnType<typeof recordHarness>>> = [];
afterEach(async()=>{await closeRegionFixtures();await Promise.all(fixtures.splice(0).map(f=>f.close()));});
async function fixture() {
  const h=await recordHarness();fixtures.push(h);
  for(const id of ['STU-A','STU-B']) {
    const p=await create(h.ctx,'study',{kind:'study',recordId:id,title:id,shortSlug:id.toLowerCase()});
    await h.ctx.authorizationService.ensureOwnerPolicy(p,actor);
  }
  return {...h, service:new SequenceService(h.ctx,actor), native:new FormDraftService(h.ctx,actor)};
}
const seq=(name:string,projectIds?:string[])=>({operation:'save_sequence',requestId:name,sequence:{label:name,residues:'AACGT',alphabet:'dna',topology:'linear',...(projectIds?{projectIds}:{})}});
const tuple=(draft:any)=>({draftId:draft.draftId,revision:draft.revision,reviewHash:draft.reviewHash});

it('reads legacy filing and treats an explicit empty list as unfiled',()=>{
  expect(sequenceProjectIds({links:{studyId:'STU-A'}})).toEqual(['STU-A']);
  expect(sequenceProjectIds({studyId:'STU-B'})).toEqual(['STU-B']);
  expect(sequenceProjectIds({projectIds:[],studyId:'STU-A'})).toEqual([]);
  expect(sequenceProjectIds({})).toEqual([]);
  expect(()=>sequenceProjectIds({projectIds:['STU-A','STU-A']})).toThrow(/distinct/);
});

it('defaults new work to the active project, honors explicit unfiled work, and stamps origin independently',async()=>{
  const f=await fixture();
  const a=await f.service.apply(seq('default-project'),{activeProjectId:'STU-A'});
  expect(object((await f.service.read(String(a.recordId))).payload)).toMatchObject({projectIds:['STU-A'],originProjectIds:['STU-A'],links:{studyId:'STU-A'}});
  const b=await f.service.apply(seq('explicit-unfiled',[]),{activeProjectId:'STU-A'});
  const p=object((await f.service.read(String(b.recordId))).payload);
  expect(p).toMatchObject({projectIds:[],originProjectIds:[]});expect(p.links).toBeUndefined();
  expect((await alignmentCatalog(f.ctx,actor)).candidates.map(row=>row.recordId)).toContain(b.recordId);
  expect(await f.service.apply(seq('default-project'),{activeProjectId:'STU-A'})).toEqual(a);
},30000);

it('accepts mixed project and unfiled inputs through native review without refiling or copying sources',async()=>{
  const f=await fixture(), a=await f.service.apply(seq('source-a',['STU-A'])),b=await f.service.apply(seq('source-b',['STU-B'])),c=await f.service.apply(seq('source-unfiled',[]));
  const refs=[a,b,c].map(row=>row.revisionRef),before=contentHash(await f.ctx.store.list({kind:'sequence'}));
  const draft=await f.native.compile({adapter:'sequence-collection',intent:{operation:'save_collection',label:'Shared reviewed sources',projectIds:['STU-B'],members:refs}});
  expect(draft.canAccept,JSON.stringify(draft.diagnostics)).toBe(true);
  expect(contentHash(await f.ctx.store.list({kind:'sequence'}))).toBe(before);
  const accepted=await f.native.accept(tuple(draft)),saved=object((await f.service.read(String(accepted.recordId))).payload);
  expect(saved).toMatchObject({projectIds:['STU-B'],originProjectIds:['STU-B'],members:refs});
  const source=await f.service.read(String(a.recordId));
  expect((await f.ctx.store.update({envelope:{...source,payload:{...object(source.payload),projectIds:['STU-B'],links:{studyId:'STU-B'},residues:'TTTTT'}}})).success).toBe(true);
  const reopened=await reopenAlignment(f.ctx,actor,String(accepted.recordId));
  expect(reopened.members.map(row=>row.revisionId)).toEqual(refs.map(ref=>object(ref).id));
  const inspected=await inspectGenomicsHandoff(f.ctx,actor,{handoffType:'library',collectionRef:accepted.revisionRef});
  expect(inspected.sources.find(row=>row.ref.id===object(a.revisionRef).id)?.payload.residues).toBe('AACGT');
  expect(object((await f.service.read(String(a.recordId))).payload).originProjectIds).toEqual(['STU-A']);
  expect(await f.native.accept(tuple(draft))).toEqual(accepted);
},30000);

it('imports unfiled batches and rejects inaccessible or nonexistent destination projects before saving sequences',async()=>{
  const f=await fixture(),sequence=seq('row').sequence;
  const result=await f.service.apply({operation:'import_sequences',requestId:'unfiled-batch',projectIds:[],sequences:[sequence,{...sequence,label:'second row'}]},{activeProjectId:'STU-A'});
  expect(result.sequences).toHaveLength(2);
  for(const row of result.sequences as any[])expect(object((await f.service.read(row.recordId)).payload).projectIds).toEqual([]);
  const before=contentHash(await f.ctx.store.list({kind:'sequence'}));
  await expect(f.service.apply({...seq('missing-destination',['STU-MISSING'])})).rejects.toThrow(/not found/i);
  await expect(new SequenceService(f.ctx,'USR-OTHER').apply(seq('denied-destination',['STU-A']))).rejects.toThrow(/denied/i);
  expect(contentHash(await f.ctx.store.list({kind:'sequence'}))).toBe(before);
},30000);

it('retains default filing through explicit sequence revisions and oligo definitions without copying physical stock',async()=>{
  const f=await fixture(),source=await f.service.apply(seq('revision-source',['STU-A','STU-B']));
  const revised=await f.service.apply({...seq('revision-child'),sequence:{...seq('revision-child').sequence,parentRevisionRef:source.revisionRef}});
  expect(object((await f.service.read(String(revised.recordId))).payload).projectIds).toEqual(['STU-A','STU-B']);
  const oligo=await f.service.apply({operation:'save_oligo',requestId:'filed-oligo',oligo:{kind:'oligo-spec',id:'OLIGO-SCOPED',sequenceRef:source.revisionRef,modifications:[]}});
  expect(object((await f.service.read(String(oligo.recordId))).payload)).toMatchObject({projectIds:['STU-A','STU-B'],originProjectIds:['STU-A','STU-B']});
  expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(0);
},30000);

it('rechecks source authorization at native acceptance and read-only handoff inspection',async()=>{
  const f=await fixture(),a=await f.service.apply(seq('authorized-a',['STU-A'])),b=await f.service.apply(seq('shared-b',['STU-B']));
  const draft=await f.native.compile({adapter:'sequence-collection',intent:{operation:'save_collection',label:'Selected shared sources',projectIds:[],members:[a.revisionRef,b.revisionRef]}});
  expect(draft.canAccept).toBe(true);
  const original=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);
  const spy=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(user,action,record,snapshot)=>record.recordId===b.recordId?false:original(user,action,record,snapshot));
  try { await expect(f.native.accept(tuple(draft))).rejects.toThrow(/denied|changed|stale/i); }
  finally {spy.mockRestore();}
  const accepted=await f.native.accept(tuple(draft));
  const next=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(user,action,record,snapshot)=>record.recordId===b.recordId?false:original(user,action,record,snapshot));
  try {await expect(inspectGenomicsHandoff(f.ctx,actor,{handoffType:'library',collectionRef:accepted.revisionRef})).rejects.toThrow(/denied/i);}
  finally {next.mockRestore();}
},30000);

it('preserves legacy records without a data migration and rejects wrong kinds at the typed handoff',async()=>{
  const f=await fixture();
  const old={kind:'sequence',id:'SEQ-LEGACY',label:'Legacy',residues:'AACGT',alphabet:'dna',topology:'linear',links:{studyId:'STU-A'}};
  const result=await f.ctx.store.create({envelope:{recordId:old.id,schemaId:bio+'sequence.schema.yaml',payload:old}});expect(result.success).toBe(true);
  await f.ctx.authorizationService.ensureOwnerPolicy((await f.ctx.store.get(old.id))!,actor);
  const before=contentHash((await f.ctx.store.get(old.id))!.payload),pin=await f.service.pin({id:old.id},['sequence']);
  const saved=await f.service.apply({operation:'save_collection',requestId:'legacy-members',label:'Legacy reuse',projectIds:['STU-B'],members:[pin]});
  await inspectGenomicsHandoff(f.ctx,actor,{handoffType:'library',collectionRef:saved.revisionRef});
  expect(contentHash((await f.ctx.store.get(old.id))!.payload)).toBe(before);
  await expect(inspectGenomicsHandoff(f.ctx,actor,{handoffType:'library',collectionRef:pin})).rejects.toThrow(/Expected sequence-collection/);
},30000);

it('defines imported and designed assay ports without requiring invented design evidence for imported primers',async()=>{
  const f=await fixture();
  const refs:Record<string,any>={};
  for(const role of ['forward_primer','reverse_primer']) {
    const result=await f.service.apply({operation:'create_oligo',requestId:role,sequence:seq(role).sequence,modifications:[]});refs[role]=result.revisionRef;
  }
  await f.service.apply({operation:'save_readout',requestId:'readout',readout:{kind:'readout-definition',id:'RDEF-GENOMICS',name:'PCR result',instrument_type:'qpcr',mode:'ct',units:'cycles'}});
  const saved=await f.service.apply({operation:'save_assay',requestId:'imported-assay',assay:{kind:'assay-definition',id:'ASSAY-IMPORTED',name:'Imported primers',assay_type:'PCR',instrument_type:'qpcr',readout_def_refs:[{kind:'record',type:'readout-definition',id:'RDEF-GENOMICS'}],oligos:Object.entries(refs).map(([role,oligoRef])=>({role,oligoRef}))}});
  const input={handoffType:'assay',origin:'imported',assayRef:await f.service.pin({id:String(saved.recordId)},['assay-definition']),oligoRefs:refs};
  const before=contentHash(await f.ctx.store.list());
  expect((await inspectGenomicsHandoff(f.ctx,actor,input)).handoff).toEqual(input);
  expect(contentHash(await f.ctx.store.list())).toBe(before);
  expect(f.ctx.validator.validate({...input,origin:'designed'},GENOMICS_HANDOFF_SCHEMA).valid).toBe(false);
  await expect(inspectGenomicsHandoff(f.ctx,actor,{...input,oligoRefs:{forward_primer:refs.reverse_primer,reverse_primer:refs.forward_primer}})).rejects.toThrow(/roles/);
  expect(await f.ctx.store.list({kind:'material-instance'})).toHaveLength(0);
},30000);

it('saves a project-scoped region decision over an unfiled alignment with shared pinned rows',async()=>{
  const f=await regionFixture();
  const project=await create(f.ctx,'study',{kind:'study',recordId:'STU-REUSE',title:'Reuse',shortSlug:'reuse'});
  await f.ctx.authorizationService.ensureOwnerPolicy(project,actor);
  const row=f.rows[1]!,source=await f.service.read(row.sequenceId);
  expect((await f.ctx.store.update({envelope:{...source,payload:{...object(source.payload),projectIds:['STU-REUSE'],links:{studyId:'STU-REUSE'}}}})).success).toBe(true);
  const rows=structuredClone(f.rows);rows[1]!.revisionId=(await f.service.pin({id:row.sequenceId},['sequence'])).id;
  for(const record of [f.artifact,f.run]) {
    const p=object(record.payload),payload=record.recordId===f.artifact.recordId?{...p,inlineValue:rows}:{...p,outputManifest:{...object(p.outputManifest),artifacts:[{name:'alignment',dataKind:'alignment',value:rows}]}};
    expect((await f.ctx.store.update({envelope:{...record,payload}})).success).toBe(true);
  }
  expect((await readConservationAlignment(f.service,f.ctx,f.artifact.recordId)).projectIds).toEqual([]);
  const result=await f.service.apply({...f.intent,projectIds:['STU-REUSE']}),saved=await readConservationSet(f.service,f.ctx,String(result.recordId));
  expect(saved.payload).toMatchObject({projectIds:['STU-REUSE'],originProjectIds:['STU-REUSE']});
  expect(saved.source.rows).toEqual(rows);
  expect(saved.source.studyId).toBe('STU-REUSE');
},30000);
