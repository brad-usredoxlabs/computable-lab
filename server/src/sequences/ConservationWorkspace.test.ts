import {afterEach,expect,it,vi} from 'vitest';
import {SequenceService} from './SequenceService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {readConservationAlignment,readConservationSet} from './ConservationWorkspace.js';
import {regionFixture,closeRegionFixtures} from './conservationNativeFixture.js';
afterEach(closeRegionFixtures);
const review=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
it('previews without scientific writes, stages and commits native regions with pinned maps, groups, declaration and producing artifacts',async()=>{
 const f=await regionFixture(),before=contentHash(await f.ctx.store.list({}));const read=await readConservationAlignment(f.service,f.ctx,f.artifact.recordId);expect(read.rows).toEqual(f.rows);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
 const compiled=await f.native.compile({adapter:'conservation-regions',intent:f.intent});expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'conservation-interval'})).toHaveLength(0);
 const accepted=await f.native.accept(review(compiled)),saved=await readConservationSet(f.service,f.ctx,String(accepted.recordId));
 expect(saved.intervals.map(v=>v.metricValue)).toEqual([1,.5,'unresolved']);expect(saved.intervals[1]!.coverage).toBe(.5);
 expect(saved.intervals[2]!.perSequence.every((r:any)=>r.start===null&&r.end===null&&r.positions[0]===null)).toBe(true);
 expect(saved.declaration.groups).toEqual({...f.intent.declaration.groups,target:[...f.intent.declaration.groups.target].sort(),outgroup:[...f.intent.declaration.groups.outgroup].sort(),taxa:{}});expect(saved.payload.artifactRef).toMatchObject({type:'record-revision'});
 expect(await f.native.accept(review(compiled))).toMatchObject({recordId:accepted.recordId});expect(await f.ctx.store.list({kind:'conservation-interval'})).toHaveLength(3);
 await expect(readConservationSet(new SequenceService(f.ctx,'USR-OTHER'),f.ctx,String(accepted.recordId))).rejects.toThrow(/denied/);
},30000);
it('retains actual search scope, selection, rejection and unresolved candidates without claiming an exhaustive database search',async()=>{
 const f=await regionFixture(),raw={results:[{accession:'TEST0.1'},{accession:'REJECT.2'},{accession:'UNREVIEWED.1'}],total:50},search=await f.service.apply({operation:'retain_sequence_search',requestId:'search',snapshot:{kind:'sequence-search-snapshot',id:'SSRC-test',studyId:f.project.recordId,source:'ncbi_nucleotide',query:'explicit target marker',filters:{organism:'example organism'},retrievedAt:'2026-11-22T12:00:00Z',requestedLimit:20,reportedTotal:50,returnedCount:3,truncated:true,raw,contentHash:contentHash(raw),candidates:raw.results.map(r=>({...r,label:r.accession}))}});
 const intent={...f.intent,searchRefs:[search.revisionRef],searchDecisions:{[object(search.revisionRef).id as string]:{'TEST0.1':{status:'selected'},'REJECT.2':{status:'rejected',reason:'Wrong source group'},'UNREVIEWED.1':{status:'unreviewed'}}}};
 const result=await f.service.apply(intent),saved=await readConservationSet(f.service,f.ctx,String(result.recordId));expect(saved.payload.searchRefs).toEqual([search.revisionRef]);expect(saved.payload.sourceScope).toContain('no exhaustive');expect(saved.payload.searchDecisions).toEqual(intent.searchDecisions);
 await expect(f.service.apply({...intent,requestId:'forged-selected',searchDecisions:{[object(search.revisionRef).id as string]:{'REJECT.2':{status:'selected'}}}})).rejects.toThrow(/Import and align/);
},30000);
it('branches changed regions and identifies exact native descendants while preserving original results, chemistry and manual work',async()=>{
 const f=await regionFixture(),first=await f.service.apply(f.intent),saved=await readConservationSet(f.service,f.ctx,String(first.recordId)),firstHash=contentHash(saved.payload);
 const derived=await f.service.save({kind:'sequence',id:'SEQ-REGION-DESCENDANT',label:'Native descendant fixture',residues:'AA',alphabet:'iupac_dna',topology:'linear',links:{studyId:f.project.recordId},derivedFromRevisionRef:saved.intervals[0]!.revisionRef},'https://computable-lab.com/schema/bio/sequence.schema.yaml');
 const child=await f.service.apply({operation:'save_oligo',requestId:'authored-region-child',oligo:{kind:'oligo-spec',id:'OLIGO-REGION-DESCENDANT',label:'Manually reviewed primer',sequenceRef:await f.service.pin({id:derived.recordId}),modifications:[{position:'5-prime',label:'FAM',role:'reporter'}]}});
 const before=contentHash((await f.service.read(String(child.recordId))).payload);
 const unrelated=await f.service.apply({operation:'save_sequence',requestId:'unrelated',sequence:{label:'Independent manual work',residues:'ACGT',alphabet:'dna',topology:'linear',links:{studyId:f.project.recordId}}});
 const next=await f.service.apply({...f.intent,requestId:'regions-next',regions:[{start:2,end:4}],supersedes:first.revisionRef}),revised=await readConservationSet(f.service,f.ctx,String(next.recordId));
 const entries=revised.dependencyReview!.affected as any[];expect(new Set(entries.map(r=>r.recordId+':'+r.revisionRef.id)).size).toBe(entries.length);const affected=entries.map(r=>r.recordId);expect(affected).toContain(child.recordId);expect(affected).not.toContain(unrelated.recordId);
 expect(contentHash((await f.service.read(String(child.recordId))).payload)).toBe(before);expect(contentHash((await readConservationSet(f.service,f.ctx,String(first.recordId))).payload)).toBe(firstHash);
 const nameOnly=await f.service.apply({...f.intent,requestId:'rename-only',label:'Display label only',supersedes:first.revisionRef});expect((await readConservationSet(f.service,f.ctx,String(nameOnly.recordId))).dependencyReview).toBeNull();
},30000);
it('refuses request rows, source drift, invalid coordinates and forged actor decisions',async()=>{
 const f=await regionFixture();await expect(f.service.apply({...f.intent,rows:f.rows})).rejects.toThrow(/rows|additional/);
 await expect(f.service.apply({...f.intent,declaration:{...f.intent.declaration,objective:{...f.intent.declaration.objective,decided_by:'USR-OTHER'}}})).rejects.toThrow(/scientist/);
 const compiled=await f.native.compile({adapter:'conservation-regions',intent:f.intent});expect(compiled.canAccept).toBe(true);
 const env=await f.ctx.store.get(f.artifact.recordId);await f.ctx.store.update({envelope:{...env!,payload:{...object(env!.payload),title:'Changed after review'}},message:'Fixture source drift'});
 await expect(f.native.accept(review(compiled))).rejects.toThrow(/changed|review|stale/);
},30000);
it('keeps accepted region checkpoints append-only through the shared declared store policy',async()=>{
 const f=await regionFixture(),saved=await f.service.apply(f.intent),set=await f.service.read(String(saved.recordId)),region=await f.service.read(String((saved.intervalIds as string[])[0]));
 for(const record of [set,region]){
  const result=await f.ctx.store.update({envelope:{...record,payload:{...object(record.payload),label:'Overwrite attempt'}},message:'Must be refused'});expect(result.success).toBe(false);expect(result.error).toMatch(/append.only/i);
  expect((await f.ctx.store.delete({recordId:record.recordId} as any)).success).toBe(false);
 }
},30000);

it('uses canonical source authority for pinned revisions and rechecks revoked access at acceptance',async()=>{
 const f=await regionFixture(),original=f.ctx.authorizationService.canAccess.bind(f.ctx.authorizationService);let revoked=false;
 const sourceId=f.rows[0]!.sequenceId;
 const spy=vi.spyOn(f.ctx.authorizationService,'canAccess').mockImplementation(async(actor,action,record)=>{
  if(object(record.payload).kind==='record-revision')return revoked;
  if(revoked&&record.recordId===sourceId)return false;
  return original(actor,action,record);
 });
 try{
  const compiled=await f.native.compile({adapter:'conservation-regions',intent:f.intent});expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);
  const saved=await f.native.accept(review(compiled));expect(saved.recordId).toBeTruthy();
  const next=await f.native.compile({adapter:'conservation-regions',intent:{...f.intent,regions:[{start:2,end:4}],supersedes:saved.revisionRef}});expect(next.canAccept).toBe(true);revoked=true;
  await expect(f.native.accept(review(next))).rejects.toThrow(/access denied/i);
 }finally{spy.mockRestore()}
},30000);

async function replaceFixtureRows(f:Awaited<ReturnType<typeof regionFixture>>,rows:unknown){
 for(const record of [f.artifact,f.run]){
  const payload=object(record.payload),next=record.recordId===f.artifact.recordId?{...payload,inlineValue:rows}:{...payload,outputManifest:{...object(payload.outputManifest),artifacts:[{name:'alignment',dataKind:'alignment',value:rows}]}};
  expect((await f.ctx.store.update({envelope:{...record,payload:next},message:'Explicit malformed or reverse alignment fixture'})).success).toBe(true);
 }
}
it.each(['base mismatch','out of bounds'])('refuses a saved artifact with %s against the pinned original bases',async(mode)=>{
 const f=await regionFixture(),rows=structuredClone(f.rows);
 if(mode==='base mismatch')rows[0]!.aligned='-CACG-T';else rows[0]!.coordinateMap[6]=99;
 await replaceFixtureRows(f,rows);
 await expect(f.service.apply(f.intent)).rejects.toThrow(mode==='base mismatch'?/base disagrees/:/coordinate exceeds/);
 expect(await f.ctx.store.list({kind:'conservation-interval'})).toHaveLength(0);
},30000);
it('saves native reverse source positions without relabelling them as forward bounds',async()=>{
 const f=await regionFixture(),rows=structuredClone(f.rows);Object.assign(rows[0]!,{aligned:'-ACGT-T',coordinateMap:[null,5,4,3,2,null,1],strand:'reverse_complement'});
 await replaceFixtureRows(f,rows);
 const result=await f.service.apply({...f.intent,regions:[{start:2,end:4}]}),saved=await readConservationSet(f.service,f.ctx,String(result.recordId));
 expect(saved.intervals[0]!.perSequence[0]).toMatchObject({start:5,end:3,strand:'reverse_complement',positions:[5,4,3],segments:[{start:5,end:3}]});
},30000);
