import {afterEach,describe,expect,it} from 'vitest';
import {closeRegionFixtures} from './conservationNativeFixture.js';
import {designFixture} from './primerDesignNativeFixture.js';
import {executePrimerDesign,reopenPrimerDesign,readPrimerDecision} from './PrimerDesignWorkspace.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
const executable=process.env.CL_TEST_PRIMER3;
afterEach(closeRegionFixtures);
const tuple=(c:any)=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
describe.skipIf(!executable)('qualified real Primer3 native workflow',()=>{
 it('stages without execution, runs the real engine, preserves maps and saves native oligos/assay with exact versioned lineage',async()=>{
  const f=await designFixture(),compiled=await f.native.compile({adapter:'primer-design',intent:f.intent});expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true);expect(await f.ctx.store.list({kind:'primer-design-candidate'})).toHaveLength(0);
  const accepted=await f.native.accept(tuple(compiled)),id=String(accepted.recordId);expect((await reopenPrimerDesign(f.service,f.ctx,id)).status).toBe('queued');const run=await executePrimerDesign(f.service,f.ctx,'USR-CONTRACT',id);expect(run.status).toBe('succeeded');expect(run.result!.candidates.length).toBeGreaterThan(0);expect(run.result!.raw).toContain('BEGIN GLOBAL ARGS');expect(run.result!.candidates[0].oligos.reverse_primer.sourcePositions[0]).toBeGreaterThan(run.result!.candidates[0].oligos.reverse_primer.sourcePositions.at(-1));
  const before=contentHash(await f.ctx.store.list({}));await reopenPrimerDesign(f.service,f.ctx,id);expect(contentHash(await f.ctx.store.list({}))).toBe(before);
  const review=await f.native.compile({adapter:'primer-design',intent:{operation:'save_primer_design_assay',label:'Reviewed real design',designRunRef:{kind:'record',type:'analysis-run',id},candidateIndex:0,readoutRef:{kind:'record',type:'readout-definition',id:f.readout.recordId},modifications:{probe:[{position:'5-prime',label:'FAM',role:'reporter'},{position:'3-prime',label:'BHQ1',role:'quencher'}]},notes:'Manual rationale survives'}});expect(review.canAccept,JSON.stringify(review.diagnostics)).toBe(true);
  const saved=await f.native.accept(tuple(review)),decision=await readPrimerDecision(f.service,f.ctx,String(saved.recordId));expect(decision.candidate.origin).toBe('algorithm-designed');expect(object(decision.oligos.probe).modifications).toHaveLength(2);expect(decision.assay.notes).toBe('Manual rationale survives');expect(decision.specificityInputs.forward_primer).toBeTruthy();expect(await f.native.accept(tuple(review))).toMatchObject({recordId:saved.recordId});
 },120000);
 it('checks supplied primers as authored, refuses forged source/endpoint/request results and retains bounded no-candidate evidence',async()=>{
  const f=await designFixture(),first=await f.service.apply({...f.intent,requestId:'generate-native'}),generated=await executePrimerDesign(f.service,f.ctx,'USR-CONTRACT',String(first.recordId)),candidate=generated.result!.candidates[0];
  const authored={...f.intent,requestId:'check-native',settings:{...f.intent.settings,mode:'check',authored:Object.fromEntries(Object.entries(candidate.oligos).map(([role,o])=>[role,(o as any).sequence]))}},next=await f.service.apply(authored),checked=await executePrimerDesign(f.service,f.ctx,'USR-CONTRACT',String(next.recordId));expect(checked.result!.candidates[0].origin).toBe('authored');
  await expect(f.service.apply({...f.intent,requestId:'forged-native',candidates:[]})).rejects.toThrow(/additional|Unknown/);
  await expect(f.service.apply({...f.intent,requestId:'outgroup-template',referenceId:f.rows[2]!.sequenceId})).rejects.toThrow(/target reference/);
  const impossible=await f.service.apply({...f.intent,requestId:'impossible-native',settings:{...f.intent.settings,constraints:{...f.intent.settings.constraints,PRIMER_MIN_GC:100,PRIMER_MAX_GC:100}}}),none=await executePrimerDesign(f.service,f.ctx,'USR-CONTRACT',String(impossible.recordId));expect(none.status).toBe('succeeded');expect(none.result!.candidates).toEqual([]);expect(none.result!.outcome).toContain('no-candidates');
 },120000);
});
