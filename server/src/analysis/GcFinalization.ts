import {frozenReportScope,frozenReportValues} from './GcFrozenReports.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import type {ReadContext} from '../readContext.js';
import {contentHash, object, token, RecordRevisionReader} from '../revisions/RecordRevisionService.js';
import {retryRecordDecision} from '../transactions/recordOperation.js';
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import {taskRoot} from '../agent-runtime/WorkspaceTaskEntry.js';
import {WorkingAnalysisStore,type WorkingSession,type WorkingPin} from './WorkingAnalysis.js';
import {GcWorkingAnalysis} from './GcWorkingAnalysis.js';
import {readWorkingGcEvidence} from './GcWorkingEvidence.js';
import {readWorkingStandard,WORKING_STANDARD_ID} from './GcWorkingStandard.js';
import type {GcWorkingConfiguration,GcWorkingEvidence,WorkingSample} from './GcWorkingTypes.js';
import {gcWorkingResult,gcPin,readGcRecord,writeGcRecord} from './GcWorkflow.js';
import {scientificSavePolicy,verifyDecisionSignatures} from './ScientificCommitment.js';
import type {GcAnalysisDecision,GcDecisionSnapshot,GcDecisionSource,GcDecisionView} from './GcDecisionTypes.js';
import type {GcStandardPin} from './GcAnnotatedStandard.js';
export const GC_FINALIZATION='https://computable-lab.com/schema/computable-lab/workflow/gc-finalization.schema.yaml';
export const ANALYSIS_DECISION='https://computable-lab.com/schema/computable-lab/analysis-decision.schema.yaml';
export function gcFinalizationPolicy(ctx:{validator:ReadContext['validator']}){
 const value=parse(readFileSync(new URL('../../../config/analysis/gc-finalization.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(value,GC_FINALIZATION).valid)throw new AgentRuntimeError('The GC final Save contract is invalid.',503);
 return value as {component:string;freezeOperation:string;saveOperation:string;decisionSchema:string;snapshotSchema:string;defaultTitle:string;includeStandard:boolean;minimumSuccessfulSamples:number;minimumIncludedPeaks:number;interpretation:string;outputs:Record<'collection'|'comparison'|'report',{schema:string;kind:string;prefix:string}>};
}
const decisionIdentity=(p:GcAnalysisDecision)=>contentHash({component:p.component,runId:p.runId,sessionId:p.sessionId,workingVersion:p.workingVersion,configurationHash:p.configurationHash,evidenceHash:p.evidenceHash,snapshot:p.snapshot,workingRevisionRef:p.workingRevisionRef,sources:p.sources});
async function activeOwner(ctx:AppContext,actor:string,owner:WorkingSession['taskOwner'],component:string,runId:string){
 const state=await new AgentTaskRuntime(ctx,taskRoot(ctx),actor).get(owner.conversationId),task=state.tasks.find(t=>t.taskId===state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);
 if(task?.taskId!==owner.taskId||action?.actionId!==owner.actionId||action.adapterId!==component||action.input.runId!==runId||!['pending','saving'].includes(action.status))throw new AgentRuntimeError('This Save belongs to a different active scientific task.',409);
}

/** Read the frozen decision, validate its identity and re-verify current read
 * access for every original source. No task-state or working-session guards:
 * those live in readAnalysisDecision, which writers use before a Save. */
export async function readAnalysisDecisionCore(ctx:ReadContext,actor:string,raw:unknown){
 if(!ctx.validator.validate(raw,ANALYSIS_DECISION+'#/$defs/reference').valid)throw new AgentRuntimeError('Choose an exact frozen analysis decision.',400);
 const ref=raw as GcStandardPin,record=await readGcRecord(ctx,actor,ref.id,'analysis-decision'),revision=await readGcRecord(ctx,actor,ref.revisionRef.id,'record-revision'),frozen=await new RecordRevisionReader(ctx.store).read(ref.revisionRef,ref.id),payload=frozen.payload.snapshot as unknown as GcAnalysisDecision,policy=gcFinalizationPolicy(ctx);
 if(!ctx.validator.validate(payload,policy.decisionSchema).valid||!ctx.validator.validate(payload.snapshot,policy.snapshotSchema).valid||payload.snapshotSchema!==policy.snapshotSchema||payload.component!==policy.component||contentHash(record.payload)!==frozen.payload.contentHash||decisionIdentity(payload)!==payload.decisionHash)throw new AgentRuntimeError('The frozen analysis decision changed or is invalid.',409);
 // Signatures and reports retain immutable snapshots; current read access is
 // still required for every original source, even on historical exports.
 for(const source of payload.sources)await readGcRecord(ctx,actor,source.recordId);
 return {record,revision,payload,ref};
}
export async function readAnalysisDecision(ctx:AppContext,actor:string,raw:unknown,options:{currentInput?:boolean;verifyEvidence?:boolean}={}){
 const {record,revision,payload,ref}=await readAnalysisDecisionCore(ctx,actor,raw);
 if(options.currentInput){
  if(payload.owner!==actor)throw new AgentRuntimeError('This decision belongs to another scientist.',403);
  await activeOwner(ctx,actor,payload.taskOwner,payload.component,payload.runId);
  const input=await readGcRecord(ctx,actor,payload.inputRef,'working-analysis-input'),p=object(input.payload);
  if(p.owner!==actor||p.sessionId!==payload.sessionId||p.version!==payload.workingVersion||p.configurationHash!==payload.configurationHash)throw new AgentRuntimeError('Analysis inputs changed. Return to the viewer and review its current values; your working data are retained.',409);
 }
 if(options.verifyEvidence){
  const savedSession=await new RecordRevisionReader(ctx.store).read(payload.workingRevisionRef.revisionRef,payload.sessionId),session=object(savedSession.payload.snapshot) as unknown as WorkingSession;
  if(session.owner!==actor||session.id!==payload.sessionId||session.component!==payload.component||session.runId!==payload.runId||contentHash(session.taskOwner)!==contentHash(payload.taskOwner)||session.version!==payload.workingVersion||contentHash(session.configuration)!==payload.configurationHash)throw new AgentRuntimeError('The frozen working version is inconsistent.',409);
  const reconstructed=await frozenSnapshot(ctx,actor,session);
  if(reconstructed.evidence.evidenceHash!==payload.evidenceHash||contentHash(reconstructed.snapshot)!==contentHash(payload.snapshot)||contentHash([...reconstructed.pins.values()].sort((a,b)=>a.recordId.localeCompare(b.recordId)))!==contentHash(payload.sources))throw new AgentRuntimeError('A frozen source or calculation changed. Review the current evidence without reselecting your samples.',409);
  for(const pin of payload.sources){const current=(await ctx.store.get(pin.recordId))!;if(contentHash(current.payload)!==pin.fingerprint)throw new AgentRuntimeError('A frozen analysis source changed: '+pin.recordId+'. Review its current evidence.',409)}
 }
 return {record,revision,payload,ref};
}
async function decisionView(ctx:AppContext,actor:string,raw:unknown):Promise<GcDecisionView>{const d=await readAnalysisDecision(ctx,actor,raw);return {ref:d.ref,workingVersion:d.payload.workingVersion,evidenceHash:d.payload.evidenceHash,decisionHash:d.payload.decisionHash,snapshot:d.payload.snapshot,policy:await scientificSavePolicy(ctx,actor,d.payload.runId,{component:d.payload.component,operation:gcFinalizationPolicy(ctx).saveOperation},d.payload.snapshot.completeness==='partial')}}
async function sourceScope(ctx:AppContext,actor:string,session:WorkingSession,evidence:GcWorkingEvidence,sample:WorkingSample,now:()=>string,pins:Map<string,WorkingPin>):Promise<GcDecisionSource>{
 const trace=evidence.traces.find(t=>t.id===sample.id),job=session.jobs[session.desiredJobs[sample.id]??''],bindings:Record<string,GcStandardPin>={};
 const pin=async(name:string,record:RecordEnvelope)=>{const ref=await gcPin(ctx,actor,record,now);bindings[name]=ref;pins.set(record.recordId,{recordId:record.recordId,revision:token(record)??ref.revisionRef.id,fingerprint:contentHash(record.payload)});return ref};
 const result=trace?.analysisRunId?await gcWorkingResult(ctx,actor,{analysisRunId:trace.analysisRunId,measurementId:session.selectedResults[sample.id]?.measurementId??session.previousResults?.[sample.id]?.measurementId??sample.source.measurementId}):undefined;
 if(result){
  await pin('measurementRef',result.target);await pin('methodRef',result.method);await pin('acquisitionRef',result.pkg);await pin('sourceRunRef',result.run);await pin('integrationRef',result.analysisRun);await pin('integrationRevisionRef',result.revision);
  for(const [role,artifact]of Object.entries(result.artifacts)){await pin(role===result.recipe.outputs.peaks?'peakArtifactRef':'signalArtifactRef',artifact);const data=object(object(artifact.payload).dataReferenceRef);if(typeof data.id==='string')await pin(role+'DataRef',await readGcRecord(ctx,actor,data.id,'data-reference'))}
  for(const [i,file]of (object(result.pkg.payload).files as Array<{dataReferenceRef:{id:string}}>).entries())await pin('acquisitionFile'+i,await readGcRecord(ctx,actor,file.dataReferenceRef.id,'data-reference'));
  const producing=object(object(result.revision.payload).engineRef);if(!ctx.validator.validate(producing,'https://computable-lab.com/schema/computable-lab/gc-annotated-standard.schema.yaml#/$defs/pin').valid)throw new AgentRuntimeError('The integration has no pinned producing engine.',409);bindings.engineRef=producing as GcStandardPin;await pin('engineRevisionRef',await readGcRecord(ctx,actor,object(producing.revisionRef).id,'record-revision'));
 }
 return {id:sample.id,label:sample.label,selection:structuredClone(sample.source),state:!result?'unresolved':session.selectedResults[sample.id]||sample.source.analysisRunId===result.analysisRun.recordId?'current':'previous',diagnostic:evidence.diagnostics[sample.id]??trace?.diagnostic??job?.error??'',...(job?{attempt:{jobId:job.id,...(job.analysisRunId?{analysisRunId:job.analysisRunId}:{}),status:job.status,diagnostic:job.error??''}}:{}),jobStatus:job?.status??(result?'succeeded':'not-run'),bindings,...(result?{parameters:structuredClone(object(object(result.analysisRun.payload).parameters))}:{}),...(sample.parameters?{requestedParameters:structuredClone(sample.parameters)}:{})};
}
async function frozenSnapshot(ctx:AppContext,actor:string,session:WorkingSession){
 const policy=gcFinalizationPolicy(ctx),config=session.configuration as GcWorkingConfiguration,evidence=await readWorkingGcEvidence(ctx,actor,session);
 const available=config.samples.filter(s=>evidence.traces.find(t=>t.id===s.id)?.analysisRunId);if(available.length<policy.minimumSuccessfulSamples)throw new AgentRuntimeError('Wait for at least one successful sample result before saving the analysis.',409);
   if(evidence.targets.filter(t=>!config.excludedStandardPeaks?.includes(t.standardPeak)).length<policy.minimumIncludedPeaks)throw new AgentRuntimeError('Include at least one reference peak before saving the analysis.',409);
   const metricId=config.display?.metric??evidence.presentation.defaultMetric,metric=evidence.presentation.metrics.find(m=>m.id===metricId);if(!metric)throw new AgentRuntimeError('The displayed metric is not declared.',409);
   const standard=await readWorkingStandard(ctx,actor,config,true),pins=new Map<string,WorkingPin>(),now=()=>new Date().toISOString(),std=await sourceScope(ctx,actor,session,evidence,{id:WORKING_STANDARD_ID,label:standard.label,source:config.standardSource?.source??{measurementId:standard.source!.target.recordId,analysisRunId:standard.source!.analysisRun.recordId},parameters:config.standardSource?.parameters??standard.parameters},now,pins),samples:GcDecisionSource[]=[];
   for(const sample of config.samples)samples.push(await sourceScope(ctx,actor,session,evidence,sample,now,pins));
   if(config.standardRef){for(const ref of [config.standardRef,object(config.standardRef).revisionRef]){const record=await readGcRecord(ctx,actor,object(ref).id);pins.set(record.recordId,{recordId:record.recordId,revision:token(record)!,fingerprint:contentHash(record.payload)})}}
   const issues=[...samples.filter(s=>s.state!=='current'||['queued','running','failed','cancelled','interrupted'].includes(s.jobStatus)).map(s=>s.label+': '+(s.diagnostic||(s.state==='previous'?'A prior result is displayed; the requested trial is not the saved result.':s.jobStatus))),...(evidence.standardStatus==='provisional'?['The reference is provisional; no adopted compound identities are asserted.']:[])];
   const includeStandard=config.reporting?.includeStandard??policy.includeStandard,columns=evidence.matrix.columns.filter(c=>includeStandard||c.role!=='standard-reference'),unresolvedCells=evidence.matrix.rows.reduce((n,r)=>n+columns.filter(c=>{const cell=r.cells[c.id]!;return cell.state!=='excluded'&&(cell.state!=='matched'||typeof cell[metricId as keyof typeof cell]!=='number')}).length,0);
   const snapshot:GcDecisionSnapshot={title:config.title?.trim()||policy.defaultTitle,notes:config.reporting?.notes??'',configuration:structuredClone(config),standard:{status:evidence.standardStatus,source:std,...(config.standardRef?{annotatedStandardRef:config.standardRef as GcStandardPin}:{})},samples,matrix:evidence.matrix,matches:evidence.matches,metric,includeStandard,interpretation:policy.interpretation,completeness:issues.length||unresolvedCells?'partial':'complete',unresolvedCells,issues,unavailable:evidence.unavailable,resultSelection:structuredClone(session.selectedResults),previousResults:structuredClone(session.previousResults??{})};
   if(!ctx.validator.validate(snapshot,policy.snapshotSchema).valid)throw new AgentRuntimeError('The frozen scientific values are invalid: '+JSON.stringify(ctx.validator.validate(snapshot,policy.snapshotSchema).errors),422);
 return {snapshot,pins,evidence};
}
export class GcFinalization {
 readonly sessions:WorkingAnalysisStore;
 constructor(readonly ctx:AppContext,readonly actor:string){this.sessions=new WorkingAnalysisStore(ctx,actor)}
 async freeze(id:string,intent:{expectedVersion:number;evidenceHash:string;operation:string},requestId:string){
  const policy=gcFinalizationPolicy(this.ctx),decisionId='ADCS-'+contentHash([this.actor,id,requestId]).slice(0,32).toUpperCase(),requestFingerprint=contentHash(intent),prior=await this.ctx.store.get(decisionId);
  if(prior){if(object(prior.payload).requestFingerprint!==requestFingerprint)throw new AgentRuntimeError('This freeze request ID has different input.',409);const ref=await this.ctx.store.withActor(this.actor,()=>gcPin(this.ctx,this.actor,prior,()=>new Date().toISOString()));return decisionView(this.ctx,this.actor,ref)}
  let session=await new GcWorkingAnalysis(this.ctx,this.actor,async()=>{}).get(id);const config=session.configuration as GcWorkingConfiguration;
  if(session.component!==policy.component||session.version!==intent.expectedVersion)throw new AgentRuntimeError('The analysis inputs changed. Review the current viewer.',409);
  await activeOwner(this.ctx,this.actor,session.taskOwner,session.component,session.runId);
  // This short guard bootstrap also supports sessions created before Phase 5.
  await this.sessions.change(id,'freeze-input/'+requestId,intent,async current=>{if(current.version!==session.version||contentHash(current.configuration)!==contentHash(config))throw new AgentRuntimeError('The inputs changed while preparing Save.',409);await this.sessions.ensureInput(current);return null});
  const operation={actorId:this.actor,operationId:'analysis-freeze/'+decisionId,input:{id,intent,requestId},message:'Freeze private analysis decision'};
  const outcome=await retryRecordDecision(this.ctx.store,operation,async()=>{
   const existing=await this.ctx.store.get(decisionId);if(existing)return gcPin(this.ctx,this.actor,existing,()=>new Date().toISOString());
   const input=await readGcRecord(this.ctx,this.actor,this.sessions.inputId(id),'working-analysis-input');if(object(input.payload).version!==session.version||object(input.payload).configurationHash!==contentHash(config))throw new AgentRuntimeError('Analysis inputs changed before their freeze completed.',409);
   session=(await this.sessions.read(id)).session;
   const {snapshot,pins,evidence}=await frozenSnapshot(this.ctx,this.actor,session);if(evidence.evidenceHash!==intent.evidenceHash)throw new AgentRuntimeError('The displayed results changed before Save could freeze them. Inspect the current viewer and save again.',409);
   const workingRecord=(await this.sessions.read(id)).record,workingRevisionRef=await gcPin(this.ctx,this.actor,workingRecord,()=>new Date().toISOString());
   const payload:GcAnalysisDecision={kind:'analysis-decision',id:decisionId,schemaVersion:1,owner:this.actor,component:session.component,runId:session.runId,taskOwner:session.taskOwner,sessionId:id,workingVersion:session.version,configurationHash:contentHash(config),evidenceHash:evidence.evidenceHash,decisionHash:'',snapshotSchema:policy.snapshotSchema,snapshot,workingRevisionRef,sources:[...pins.values()].sort((a,b)=>a.recordId.localeCompare(b.recordId)),inputRef:input.recordId,requestId,requestFingerprint};payload.decisionHash=decisionIdentity(payload);
   const saved=await writeGcRecord(this.ctx,this.actor,{recordId:decisionId,schemaId:policy.decisionSchema,payload});await this.ctx.authorizationService.ensureOwnerPolicy(saved,this.actor);return gcPin(this.ctx,this.actor,saved,()=>new Date().toISOString());
  });return decisionView(this.ctx,this.actor,outcome);
 }
}
export async function stageWorkingAnalysisSave(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 if(!ctx.validator.validate(intent,GC_FINALIZATION+'#/$defs/save').valid)throw new AgentRuntimeError('Invalid final analysis Save.',400);
 const decision=await readAnalysisDecision(ctx,actor,intent.decisionRef,{currentInput:true,verifyEvidence:true}),d=decision.payload,policy=await scientificSavePolicy(ctx,actor,d.runId,{component:d.component,operation:gcFinalizationPolicy(ctx).saveOperation},d.snapshot.completeness==='partial');
 if(!policy.canSave)throw new AgentRuntimeError(policy.diagnostic,403);if(intent.runId&&intent.runId!==d.runId)throw new AgentRuntimeError('This decision belongs to another run.',409);
 const request=String(intent.requestId),split=request.lastIndexOf('-');if(split<=0||!/^\d+$/.test(request.slice(split+1)))throw new AgentRuntimeError('The analysis has no native draft identity.',409);
 const review={draftId:request.slice(0,split),revision:Number(request.slice(split+1))},id=(prefix:string)=>prefix+contentHash([actor,request]).slice(0,24).toUpperCase(),snapshot=d.snapshot,run=await readGcRecord(ctx,actor,d.runId,'run');
 if(!await ctx.authorizationService.canAccess(actor,'write',run))throw new AgentRuntimeError('Write access to this analysis run is required to save.',403);
 const outputs=gcFinalizationPolicy(ctx).outputs;
 const adoption={decisionRef:decision.ref,decisionHash:d.decisionHash,actorId:actor,meaning:'save-analysis',policy,...(intent.acknowledgement?{acknowledgement:intent.acknowledgement}:{}),signatureRefs:Array.isArray(intent.signatureRefs)?intent.signatureRefs:[]};
 const common={schemaVersion:2,title:snapshot.title,createdAt:now(),createdBy:actor,review,runRef:await gcPin(ctx,actor,run,now),adoption,standardSource:snapshot.standard,...(snapshot.standard.annotatedStandardRef?{annotatedStandardRef:snapshot.standard.annotatedStandardRef}:{})};
 const collection=await writeGcRecord(ctx,actor,{recordId:id(outputs.collection.prefix),schemaId:outputs.collection.schema,payload:{...common,kind:outputs.collection.kind,id:id(outputs.collection.prefix),samples:snapshot.samples}}),collectionRef=await gcPin(ctx,actor,collection,now);
 const comparison=await writeGcRecord(ctx,actor,{recordId:id(outputs.comparison.prefix),schemaId:outputs.comparison.schema,payload:{...common,kind:outputs.comparison.kind,id:id(outputs.comparison.prefix),collectionRef,evidenceHash:d.evidenceHash,selectedPeaks:snapshot.matrix.rows.filter(r=>!snapshot.configuration.excludedStandardPeaks?.includes(r.standardPeak)).map(r=>r.standardPeak),matches:snapshot.matches,notes:snapshot.notes,matrix:snapshot.matrix,metrics:[snapshot.metric],interpretation:snapshot.interpretation}}),comparisonRef=await gcPin(ctx,actor,comparison,now);
 const {columns,rows}=frozenReportValues(snapshot);
 const alignedCells=snapshot.matrix.rows.reduce((sum,row)=>sum+Object.values(row.cells).filter(c=>c.matchBasis==='aligned-rt').length,0);
 const summary=`${snapshot.completeness==='complete'?'Complete':'Partial'} GC analysis: ${snapshot.samples.length} sample(s), ${snapshot.matrix.rows.length} reference peak(s), ${snapshot.metric.label} (${snapshot.metric.unit}); ${snapshot.unresolvedCells} unresolved cell(s).${alignedCells?` ${alignedCells} cell(s) matched on an alignment-expected retention-time basis; measured retention times are unchanged.`:''}`;
 const report=await writeGcRecord(ctx,actor,{recordId:id(outputs.report.prefix),schemaId:outputs.report.schema,payload:{...common,kind:outputs.report.kind,id:id(outputs.report.prefix),notes:snapshot.notes,scope:frozenReportScope(snapshot),collectionRef,comparisonRef,evidenceHash:d.evidenceHash,metric:snapshot.metric,includeStandard:snapshot.includeStandard,completeness:snapshot.completeness,unresolvedCells:snapshot.unresolvedCells,summary,interpretation:snapshot.interpretation,columns,rows}}),reportRef=await gcPin(ctx,actor,report,now);
 return {decisionRef:decision.ref,decisionHash:d.decisionHash,evidenceHash:d.evidenceHash,workingVersion:d.workingVersion,collectionId:collection.recordId,collectionRef,comparisonId:comparison.recordId,comparisonRef,reportId:report.recordId,reportRef,reportRevisionId:reportRef.revisionRef.id,scientificReview:{...snapshot,decisionRef:decision.ref,decisionHash:d.decisionHash,workingVersion:d.workingVersion,evidenceHash:d.evidenceHash,policy},summary};
}
/** Guard runs inside the existing native acceptance transaction. Progress may
 * advance; changing the actual scientific inputs invalidates this decision. */
export async function guardWorkingAnalysisSave(ctx:AppContext,actor:string,intent:Record<string,unknown>){
 const decision=await readAnalysisDecision(ctx,actor,intent.decisionRef,{currentInput:true,verifyEvidence:true}),d=decision.payload,session=(await new WorkingAnalysisStore(ctx,actor).read(d.sessionId)).session;
 if(session.version!==d.workingVersion||contentHash(session.configuration)!==d.configurationHash)throw new AgentRuntimeError('The working inputs changed. Review the current analysis before saving.',409);
 const policy=await scientificSavePolicy(ctx,actor,d.runId,{component:d.component,operation:gcFinalizationPolicy(ctx).saveOperation},d.snapshot.completeness==='partial');if(!policy.canSave)throw new AgentRuntimeError(policy.diagnostic,403);
 if(policy.additionalReview&&object(intent.acknowledgement).decisionHash!==d.decisionHash)throw new AgentRuntimeError('Confirm the exact scientific values in the final review before saving.',403);
 await verifyDecisionSignatures(ctx,actor,decision.record,policy.signatureRequirements,Array.isArray(intent.signatureRefs)?intent.signatureRefs as string[]:[]);
}
