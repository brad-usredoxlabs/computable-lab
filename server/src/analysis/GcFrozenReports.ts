import type {AppContext} from '../server.js';
import {RecordRevisionReader, contentHash, object} from '../revisions/RecordRevisionService.js';
import {readGcRecord} from './GcWorkflow.js';
import type {ReadContext} from '../readContext.js';
import {readAnalysisDecisionCore,gcFinalizationPolicy} from './GcFinalization.js';
import type {GcStandardPin} from './GcAnnotatedStandard.js';
import type {GcDecisionSnapshot} from './GcDecisionTypes.js';
import type {GcReport} from './GcAnalysisReport.js';
import {computeGcSampleSummary} from './GcSampleSummary.js';
import {AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';

export function frozenReportScope(snapshot:GcDecisionSnapshot){return {standard:snapshot.standard,samples:snapshot.samples,issues:snapshot.issues,unavailable:snapshot.unavailable,configuration:snapshot.configuration}}
export function frozenReportValues(snapshot:GcDecisionSnapshot){
 const columns=snapshot.matrix.columns.filter(c=>snapshot.includeStandard||c.role!=='standard-reference'),rows=snapshot.matrix.rows.map(r=>({...r,cells:Object.fromEntries(columns.map(c=>{const cell=r.cells[c.id]!,value=cell[snapshot.metric.id as keyof typeof cell];return [c.id,{value:typeof value==='number'?value:null,state:cell.state,peak:cell.peak,diagnostic:cell.diagnostic,...(cell.alignmentSourceSampleId?{alignmentSourceSampleId:cell.alignmentSourceSampleId}:{}),...(cell.matchBasis?{rtMin:typeof cell.rt_min==='number'?cell.rt_min:null,matchBasis:cell.matchBasis,alignedExpectedRtMin:typeof cell.alignedExpectedRtMin==='number'?cell.alignedExpectedRtMin:null}:{})}]}))}));
 return {columns,rows};
}
/** Version-2 readers verify frozen native lineage, never reinterpret it as a
 * legacy separately-reviewed collection or recalculate historical values. */
export async function readFrozenGcResult(ctx:ReadContext,actor:string,raw:unknown,role:'collection'|'comparison'|'report'){
 const schema=gcFinalizationPolicy(ctx).outputs[role].schema;if(!ctx.validator.validate(raw,schema+'#/$defs/reference').valid)throw new AgentRuntimeError('Choose the exact saved analysis version.',400);
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id),frozen=await new RecordRevisionReader(ctx.store).read(ref.revisionRef,ref.id),payload=object(frozen.payload.snapshot);
 if(payload.schemaVersion!==2||!ctx.validator.validate(payload,schema).valid||contentHash(record.payload)!==frozen.payload.contentHash)throw new AgentRuntimeError('The frozen GC result changed.',409);
 const receipt=await readGcRecord(ctx,actor,object(payload.review).draftId,'form-draft'),p=object(receipt.payload),compiled=object(p.compiled),result=object(compiled.result),intent=object(object(p.input).intent),writes=Array.isArray(compiled.writes)?compiled.writes:[];
 if(p.status!=='accepted'||p.revision!==object(payload.review).revision||object(p.input).adapter!=='gc-review'||intent.operation!==gcFinalizationPolicy(ctx).saveOperation||!writes.some(w=>object(w).recordId===ref.id&&contentHash(object(w).payload)===contentHash(payload))||contentHash(result[role+'Ref'])!==contentHash(ref))throw new AgentRuntimeError('The saved analysis has no matching accepted native decision.',409);
 const adoption=object(payload.adoption),decision=await readAnalysisDecisionCore(ctx,actor,adoption.decisionRef),d=decision.payload,snapshot=d.snapshot;
 if(adoption.decisionHash!==d.decisionHash||adoption.actorId!==p.actor||contentHash(intent.decisionRef)!==contentHash(decision.ref)||contentHash(payload.standardSource)!==contentHash(snapshot.standard)||object(payload.runRef).id!==d.runId)throw new AgentRuntimeError('The saved analysis decision lineage changed.',409);
 if(role==='collection'&&contentHash(payload.samples)!==contentHash(snapshot.samples)||role==='comparison'&&(contentHash(payload.matrix)!==contentHash(snapshot.matrix)||contentHash(payload.matches)!==contentHash(snapshot.matches)))throw new AgentRuntimeError('Saved GC values differ from their frozen scientific decision.',409);
 if(role==='report'){
  const values=frozenReportValues(snapshot);
  if(contentHash(payload.columns)!==contentHash(values.columns)||contentHash(payload.rows)!==contentHash(values.rows)||contentHash(payload.metric)!==contentHash(snapshot.metric)||contentHash(payload.scope)!==contentHash(frozenReportScope(snapshot)))throw new AgentRuntimeError('Saved report values differ from their exact scientific decision.',409);
  for(const sourceRole of ['collection','comparison'] as const){const sourceRef=payload[sourceRole+'Ref'],source=await readFrozenGcResult(ctx,actor,sourceRef,sourceRole);if(contentHash(source.payload.review)!==contentHash(payload.review)||contentHash(source.payload.adoption)!==contentHash(adoption))throw new AgentRuntimeError('The saved result is not one coherent scientific decision.',409)}
 }
 return {record,payload,ref,decision};
}
export async function frozenGcReportJson(ctx:AppContext,actor:string,ref:unknown){
 const saved=await readFrozenGcResult(ctx,actor,ref,'report'),comparison=await readFrozenGcResult(ctx,actor,saved.payload.comparisonRef,'comparison'),collection=await readFrozenGcResult(ctx,actor,saved.payload.collectionRef,'collection'),d=saved.decision;
 // Derived at export time from the authorized frozen payload; the stored, hash-locked v2 payload is never modified.
 return {format:'computable-lab-gc-analysis-report',version:2,reportRef:saved.ref,report:saved.payload,sampleSummary:computeGcSampleSummary({columns:saved.payload.columns as GcReport['columns'],rows:saved.payload.rows as GcReport['rows'],metric:saved.payload.metric as GcReport['metric']}),comparison:comparison.payload,collection:collection.payload,decisionRef:d.ref,decision:d.payload,sampleIntegrations:d.payload.snapshot.samples.map(s=>({sampleId:s.id,state:s.state,integration:s.bindings.integrationRef?{ref:s.bindings.integrationRef,parameters:s.parameters,engineRef:s.bindings.engineRef}:null}))};
}
export function asFrozenReport(payload:Record<string,unknown>):GcReport{return payload as unknown as GcReport}
