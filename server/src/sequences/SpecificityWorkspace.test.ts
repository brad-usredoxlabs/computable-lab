import * as engine from './sequenceEngine.js';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {specificityFixture} from './specificityNativeFixture.js';
import {closeRegionFixtures} from './conservationNativeFixture.js';
import {executeSpecificityRun,reopenSpecificityRun,readSpecificityDecision,readSpecificityScope} from './SpecificityWorkspace.js';
import {readPrimerDecision} from './PrimerDesignWorkspace.js';
import {contentHash,object,RecordRevisionService} from '../revisions/RecordRevisionService.js';
const tuple=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
afterEach(async()=>{vi.restoreAllMocks();await closeRegionFixtures()});
describe.skipIf(!process.env.CL_TEST_BLAST||!process.env.CL_TEST_PRIMER3)('actual native bounded specificity',()=>{
 it('stages without execution, runs actual BLAST/PCR, retains exact scope/chemistry and saves immutable findings',async()=>{
  const f=await specificityFixture(),compiled=await f.native.compile({adapter:'sequence-specificity',intent:f.specificityIntent});expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);
  const prepared=await f.native.accept(tuple(compiled)),runs=prepared.runs as any;expect((await reopenSpecificityRun(f.service,f.ctx,runs.blastn.recordId)).status).toBe('queued');
  const blast=await executeSpecificityRun(f.service,f.ctx,'USR-CONTRACT',runs.blastn.recordId),pcr=await executeSpecificityRun(f.service,f.ctx,'USR-CONTRACT',runs.pcr.recordId);
  expect(blast.report.evidence.raw).toContain('# BLAST processed 3 queries');expect(blast.report.evidence.hits.some((h:any)=>h.subjectStart>h.subjectEnd)).toBe(true);
  expect(pcr.report.evidence.some((p:any)=>p.wrapsOrigin)).toBe(true);expect(pcr.report.evidence.some((p:any)=>p.strand==='-')).toBe(true);expect(pcr.report.evidence.some((p:any)=>p.probeSites.length)).toBe(true);
  const negative=String(f.extras[2]!.recordId);expect(blast.report.summary.rows.filter((r:any)=>r.sequenceId===negative).every((r:any)=>r.status==='no-hit-reported-under-settings')).toBe(true);expect(pcr.report.summary.rows.find((r:any)=>r.sequenceId===negative).status).toBe('no-product-reported-under-settings');expect(pcr.report.summary.rows.find((r:any)=>r.sequenceId===f.extras[3]!.recordId).status).toBe('unresolved-ambiguous-reference');
  const scan=vi.spyOn(engine,'virtualPcr'),before=contentHash(await f.ctx.store.list({}));await reopenSpecificityRun(f.service,f.ctx,runs.blastn.recordId);expect(contentHash(await f.ctx.store.list({}))).toBe(before);expect(scan).not.toHaveBeenCalled();
  const save=await f.native.compile({adapter:'sequence-specificity',intent:{operation:'save_specificity_findings',label:'Saved bounded findings',scopeRef:prepared.scopeRef,runRefs:Object.fromEntries(Object.entries(runs).map(([k,r]:[string,any])=>[k,{kind:'record',type:'analysis-run',id:r.recordId}])),notes:'Keep the scientist interpretation bounded'}});expect(save.canAccept,JSON.stringify(save.diagnostics)).toBe(true);const accepted=await f.native.accept(tuple(save)),decision=await readSpecificityDecision(f.service,f.ctx,String(accepted.recordId));expect(object(decision.design.oligos.probe).modifications).toHaveLength(2);expect(decision.scope.coverage.externalDatabases).toBe('not-searched');expect(decision.payload.notes).toContain('scientist');expect(await f.native.accept(tuple(save))).toMatchObject({recordId:accepted.recordId});
  // A later assay chemistry revision must stage its exact downstream dependency
  // review through the real draft boundary, without overwriting or rerunning it.
  const scientificRecords=async()=>contentHash((await f.ctx.store.list({})).filter(r=>!['form-draft','access-policy'].includes(String(object(r.payload).kind)))),beforeRevision=await scientificRecords(),revision=await f.native.compile({adapter:'primer-design',intent:{operation:'save_primer_design_assay',label:'Reviewed assay chemistry',designRunRef:f.design.analysisRunRef,candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:f.readout.recordId},modifications:{probe:[{position:'5-prime',label:'6-FAM',role:'reporter'},{position:'3-prime',label:'BHQ1',role:'quencher'}]},notes:'Preserve the later specificity interpretation',supersedes:f.design.revisionRef}});
  expect(revision.canAccept,JSON.stringify(revision.diagnostics)).toBe(true);expect(await scientificRecords()).toBe(beforeRevision);
  const revised=await f.native.accept(tuple(revision)),assay=await readPrimerDecision(f.service,f.ctx,String(revised.recordId)),review=object((await f.service.read(String(object(assay.payload.dependencyReviewRef).id))).payload).snapshot as any;
  expect(review.affected.some((row:any)=>row.recordId===accepted.recordId)).toBe(true);expect(await readSpecificityDecision(f.service,f.ctx,String(accepted.recordId))).toEqual(decision);expect(scan).not.toHaveBeenCalled();
 },180000);
 it('keeps hit-limit, excluded/missing comparators, ambiguous bases and PCR product-limit failures distinct',async()=>{
  const f=await specificityFixture(),one=object(f.collection.revisionRef),collection=(await f.service.read(String(one.id))).payload as any,excluded=collection.snapshot.members[1].id;
  const prepared=await f.service.apply({...f.specificityIntent,requestId:'bounded-capped',exclusions:{[excluded]:'Deliberately outside this reviewed test scope'},checks:{...f.checks,blastn:{...f.checks.blastn,parameters:{...f.checks.blastn.parameters,maxHits:1}}}}),runs=prepared.runs as any;
  const blast=await executeSpecificityRun(f.service,f.ctx,'USR-CONTRACT',runs.blastn.recordId);expect(blast.report.evidence.queries.some((q:any)=>q.limitMayHaveBeenReached)).toBe(true);expect(blast.report.summary.rows.some((r:any)=>r.status==='unresolved-hit-limit')).toBe(true);expect(blast.report.summary.rows.some((r:any)=>r.status==='unsearched-excluded')).toBe(true);
  await expect(f.service.apply({operation:'save_specificity_findings',requestId:'save-premature',label:'Cannot save unfinished',scopeRef:prepared.scopeRef,runRefs:{blastn:{kind:'record',type:'analysis-run',id:runs.blastn.recordId}}})).rejects.toThrow(/every selected/);
  const limited=await f.service.apply({...f.specificityIntent,requestId:'pcr-refusal',checks:{pcr:{...f.checks.pcr,parameters:{...f.checks.pcr.parameters,maxProducts:1}}}});await expect(executeSpecificityRun(f.service,f.ctx,'USR-CONTRACT',(limited.runs as any).pcr.recordId)).rejects.toThrow(/limit/i);expect(object((await f.service.read((limited.runs as any).pcr.recordId)).payload).status).toBe('failed');
  await expect(f.service.apply({...f.specificityIntent,requestId:'forged-results',findings:[]})).rejects.toThrow();
 },180000);
 it('treats a different revision of an original target as a separate scope member and preserves the old objective',async()=>{
  const f=await specificityFixture(),original=await f.service.read(f.rows[0]!.sequenceId),payload=object(original.payload),residues=String(payload.residues),changed=(residues[0]==='A'?'T':'A')+residues.slice(1);
  expect((await f.ctx.store.update({envelope:{...original,payload:{...payload,residues:changed}}})).success).toBe(true);
  const revision=await new RecordRevisionService(f.ctx.store).capture((await f.ctx.store.get(original.recordId))!,'USR-CONTRACT','research-use'),collection=await f.service.apply({operation:'save_collection',requestId:'new-target-version',label:'Explicit newer target version',links:{studyId:f.project.recordId},members:[{kind:'record',type:'record-revision',id:revision.recordId}]});
  const prepared=await f.service.apply({...f.specificityIntent,requestId:'new-revision-scope',comparatorRef:collection.revisionRef,checks:{pcr:f.checks.pcr}}),scope=await readSpecificityScope(f.service,f.ctx,String(prepared.recordId));
  expect(scope.payload.members[0].matchesObjectiveRevision).toBe(false);expect(scope.payload.coverage.missingObjectiveMembers.some((r:any)=>r.sequenceId===original.recordId&&r.revisionId===f.rows[0]!.revisionId)).toBe(true);
  const stored=(await f.ctx.store.get(String(prepared.recordId)))!;expect((await f.ctx.store.update({envelope:{...stored,payload:{...object(stored.payload),label:'overwrite'}}})).success).toBe(false);
 },180000);

});
