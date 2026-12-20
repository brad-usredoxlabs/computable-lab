import type {AclSnapshot} from '../security/AuthorizationService.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import {object,contentHash,RecordRevisionReader,RecordRevisionService,revisionRef,token} from '../revisions/RecordRevisionService.js';
import type {ReadContext} from '../readContext.js';
import {registerAcquisitionPackage,verifyAcquisitionPackage} from '../storage/acquisitionPackage.js';
import {acquireDataReference,hashStream} from '../storage/acquisition.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import type {WorkingTag} from './WorkingAnalysis.js';

export const gcWorkflowPolicy=()=>parse(readFileSync(new URL('../../../config/analysis/gc-review-workflow.yaml',import.meta.url),'utf8'));
// Snapshot content can be shared while its creator ACL stays private. Scope
// native GC derivations to their scientist without broadening any source ACL.
export const gcRevisions=(ctx:AppContext,actor:string,now:()=>string=()=>new Date().toISOString())=>new RecordRevisionService(ctx.store,now,gcWorkflowPolicy().revisionScope+':'+actor);
export async function readGcRecord(ctx:ReadContext,actor:string,id:unknown,kind?:string,snapshot?:AclSnapshot){
 if(typeof id!=='string'||!id)throw new Error('A required GC reference is missing.');
 const record=await ctx.store.get(id);
 if(!record||kind&&object(record.payload).kind!==kind||!await ctx.authorizationService.canAccess(actor,'read',record,snapshot))throw new Error('The GC source is unavailable: '+id);
 return record;
}
export async function writeGcRecord(ctx:AppContext,actor:string,envelope:RecordEnvelope,before?:RecordEnvelope){
 envelope=ctx.actionProvenance?.attachLinkage(envelope)??envelope;
 const {meta:_oldMeta,...write}=envelope;
 const result=before?await ctx.store.update({envelope:write,...(token(before)?{expectedSha:token(before)!}:{}),actor}):await ctx.store.create({envelope});
 if(!result.success)throw new Error('GC save failed: '+JSON.stringify(result.validation??result.lint??result.error));return (await ctx.store.get(envelope.recordId))!;
}
export const gcRef=(id:string,type:string)=>({kind:'record' as const,id,type});
export async function gcPin(ctx:AppContext,actor:string,record:RecordEnvelope,now:()=>string){return {...gcRef(record.recordId,String(object(record.payload).kind)),revisionRef:revisionRef((await gcRevisions(ctx,actor,now).capture(record,actor,'derivation')).recordId)}};
export async function stageGcAttachment(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string,methodSource?:RecordEnvelope,working?:WorkingTag){
 const policy=gcWorkflowPolicy(),run=await readGcRecord(ctx,actor,intent.runId,'run');if(!await ctx.authorizationService.canAccess(actor,working?'read':policy.attachmentRunAccess,run))throw new Error('Write access to the original run is required to attach data.');const currentMethod=await readGcRecord(ctx,actor,intent.methodId,'gc-method'),method=methodSource??currentMethod,seed=[actor,intent.requestId],identity=(prefix:string,value:unknown)=>prefix+contentHash([seed,value]).slice(0,24).toUpperCase();
 if(method.recordId!==currentMethod.recordId)throw new Error('The attachment method snapshot belongs to another method.');
 let pkg:RecordEnvelope;
 if(intent.operation==='attach-gc-package'){
  const registered=await registerAcquisitionPackage(ctx,{deviceId:String(intent.deviceId),directoryKey:String(intent.directoryKey),sourceRunRef:gcRef(run.recordId,'run')},{packageId:identity(policy.prefixes.package,'package'),manifestId:identity(policy.prefixes.reference,'manifest'),referenceId:path=>identity(policy.prefixes.reference,['file',intent.deviceId,path]),now});
  pkg=(await ctx.store.get(registered.packageRecordId))!;
 }else{pkg=await readGcRecord(ctx,actor,intent.packageId,'acquisition-package');if(object(object(pkg.payload).sourceRunRef).id!==run.recordId)throw new Error('Choose an acquisition attached to this run.');await verifyAcquisitionPackage(ctx,pkg.recordId);for(const file of object(pkg.payload).files as Array<{dataReferenceRef:{id:string}}>)await readGcRecord(ctx,actor,file.dataReferenceRef.id,'data-reference')}
 const documents=[];for(const document of (intent.sourceDocuments??[]) as Array<{deviceId:string;path:string;role:string}>){const result=await acquireDataReference(ctx,{deviceId:document.deviceId,path:document.path,dataKind:'binary'},{recordId:identity(policy.prefixes.reference,['document',document.deviceId,document.path]),now});documents.push({role:document.role,ref:await gcPin(ctx,actor,(await ctx.store.get(result.recordId))!,now)})}
 const rp=object(run.payload),context:Record<string,unknown>={availability:policy.context.historical,sourceRunRef:await gcPin(ctx,actor,run,now),sourceDocuments:documents,...(intent.note?{note:intent.note}:{})};
 if(rp.methodEventGraphId)context.plannedGraphRef=await gcPin(ctx,actor,await readGcRecord(ctx,actor,rp.methodEventGraphId,'event-graph'),now);
 if(rp.activeExecutionRunRef){const {readExecutionAttempt}=await import('../execution/RunExecution.js'),attempt=await readExecutionAttempt(ctx,actor,run.recordId,String(object(rp.activeExecutionRunRef).id));if(attempt?.saveIncomplete||attempt&&!attempt.coherent)throw new Error('Finish or reconcile the incomplete execution save before attaching data.');if(attempt?.executionComplete){context.availability=policy.context.linked;context.actualExecutionRef=await gcPin(ctx,actor,await readGcRecord(ctx,actor,attempt.attemptId,'execution-run'),now);context.actualGraphRef=await gcPin(ctx,actor,await readGcRecord(ctx,actor,attempt.actual.id,'event-graph'),now)}}
 if(intent.measurementContextId)context.measurementContextRef=await gcPin(ctx,actor,await readGcRecord(ctx,actor,intent.measurementContextId,'measurement-context'),now);
 const source=object(method.payload),methodId=identity(policy.prefixes.method,'method'),copy=Object.fromEntries((policy.methodWorkingFields as string[]).filter(key=>source[key]!==undefined).map(key=>[key,structuredClone(source[key])]));
 if(working){const analysis={...object(copy.analysis)};delete analysis.compound_assignments;delete analysis.standard;delete analysis.calibration;copy.analysis=analysis;}
 await writeGcRecord(ctx,actor,{recordId:methodId,schemaId:policy.schemas.method,payload:{...copy,kind:'gc-method',id:methodId,name:String(source.name)+' · '+String(object(pkg.payload).directoryKey),method_version:1,createdBy:actor,sourceMethodRef:await gcPin(ctx,actor,method,now)}});
 const measurementId=identity(policy.prefixes.measurement,'measurement'),payload={kind:'measurement',recordId:measurementId,title:String(object(pkg.payload).title),createdBy:actor,assayType:policy.assayType,sourceRunRef:gcRef(run.recordId,'run'),acquisitionPackageRef:gcRef(pkg.recordId,'acquisition-package'),gcMethodRef:gcRef(methodId,'gc-method'),gcSourceContext:context,...(context.actualGraphRef?{eventGraphRef:context.actualGraphRef}:{}),...(context.measurementContextRef?{measurementContextRef:context.measurementContextRef}:{}),gcRunRefs:[]};
 await writeGcRecord(ctx,actor,{recordId:measurementId,schemaId:policy.schemas.measurement,payload});
 return {measurementId,packageId:pkg.recordId,methodId,sourceRunId:run.recordId,summary:'Attach the original acquisition and its checksums. Review settings before running integration.',recordFields:[{label:'Original acquisition',value:String(object(pkg.payload).storageDeviceId)+' · '+String(object(pkg.payload).directoryKey)},{label:'Experimental context',value:context.availability===policy.context.linked?'Pinned accepted actual execution':policy.context.historicalMessage},{label:'Working method',value:methodId},{label:'Reference documents',value:documents.length.toString()}]};
}
/** Read-only, authorized run catalogue. Opening it does not acquire files or run an engine. */
export async function readGcRunReview(ctx:ReadContext,actor:string,runId:string){
 const acl=await ctx.authorizationService.buildAclSnapshot?.();
 const run=await readGcRecord(ctx,actor,runId,'run'),measurements:RecordEnvelope<Record<string,any>>[]=[],methods:RecordEnvelope<Record<string,any>>[]=[],packages:RecordEnvelope<Record<string,any>>[]=[],entries:RecordEnvelope<Record<string,any>>[]=[];
 for(const [kind,result] of [['measurement',measurements],['gc-method',methods],['acquisition-package',packages],['instrument-sequence-entry',entries]] as const)for(const record of await ctx.store.list({kind})){if(object(record.payload).workingAnalysis||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;const p=object(record.payload);if(kind==='gc-method'||object(p.sourceRunRef).id===runId||object(p.runRef).id===runId)result.push({...record,payload:p})}
 return {run,policy:{sourceDocumentRoles:gcWorkflowPolicy().sourceDocumentRoles},measurements:measurements.filter(record=>!!record.payload.gcMethodRef),methods,packages,entries};
}
export async function gcReviewContext(ctx:ReadContext,actor:string,input:{entryId?:unknown;measurementId?:unknown;runId?:unknown},snapshot?:AclSnapshot){
 const target=await readGcRecord(ctx,actor,input.entryId??input.measurementId,input.entryId?'instrument-sequence-entry':'measurement',snapshot),p=object(target.payload),run=await readGcRecord(ctx,actor,object(p.runRef??p.sourceRunRef).id,'run',snapshot),method=await readGcRecord(ctx,actor,object(p.gcMethodRef).id,'gc-method',snapshot),pkg=await readGcRecord(ctx,actor,object(p.acquisitionPackageRef).id,'acquisition-package',snapshot);
 if(object(object(pkg.payload).sourceRunRef).id!==run.recordId||input.runId&&input.runId!==run.recordId)throw new Error('GC input belongs to another run.');
 return {target,run,method,pkg,contextKey:input.entryId?'entryRef':'measurementRef',runList:input.entryId?'analysisRunRefs':'gcRunRefs',sourceContext:object(p.gcSourceContext)};
}
async function measuredResult(ctx:ReadContext,actor:string,input:{entryId?:unknown;measurementId?:unknown;runId?:unknown;analysisRunId?:unknown},historical=false,allowEmpty=false,snapshot?:AclSnapshot,peaksOnly=false){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 const context=await gcReviewContext(ctx,actor,input,acl),run=await readGcRecord(ctx,actor,input.analysisRunId,'analysis-run',acl),p=object(run.payload),revision=await readGcRecord(ctx,actor,object(p.revisionRef).id,'analysis-revision',acl),binding=object(object(revision.payload).gcReview),refs=object(object(p.outputManifest).artifactRefs);
 if(p.status!=='succeeded'||!((object(context.target.payload)[context.runList]??[]) as Array<{id:string}>).some(ref=>ref.id===run.recordId)||object(binding[context.contextKey]).id!==context.target.recordId||object(binding.methodRef).id!==context.method.recordId||object(binding.acquisitionPackageRef).id!==context.pkg.recordId)throw new Error('Choose a successful integration belonging to this acquisition and method.');
 if(historical){
  // Historical inspection verifies immutable source snapshots and output ownership.
  // Current source bytes/settings are still required by every native Save/Run owner.
  const pins=[binding.methodRef,binding.acquisitionPackageRef,binding[context.contextKey],...(binding.inputReferencePins as unknown[]??[])] as Array<{id:string;revisionRef?:{id:string}}>;
  for(const pin of pins){if(!pin.revisionRef)throw new Error('Historical integration source has no pinned revision.');await readGcRecord(ctx,actor,pin.id,undefined,acl);await readGcRecord(ctx,actor,pin.revisionRef.id,'record-revision',acl);await new RecordRevisionReader(ctx.store).read(pin.revisionRef,pin.id)}
 }else await verifyGcAnalysisSources(ctx,actor,context,revision,acl);
 const recipe=parse(readFileSync(new URL('../../../config/analysis/gc-integration.yaml',import.meta.url),'utf8')),artifacts:Record<string,RecordEnvelope>={},values:Record<string,unknown>={};
 for(const name of [recipe.outputs.signal,recipe.outputs.peaks]){const artifact=await readGcRecord(ctx,actor,object(refs[name]).artifactRecordId,'analysis-output-artifact',acl),ap=object(artifact.payload);if(object(ap.runRef).id!==run.recordId||ap.name!==name)throw new Error('The GC artifact belongs to another integration.');if(ap.dataReferenceRef)await readGcRecord(ctx,actor,object(ap.dataReferenceRef).id,'data-reference',acl);artifacts[name]=artifact;if(peaksOnly && name===recipe.outputs.signal)continue;const content=ap.inlineValue!==undefined?ap.inlineValue:(await getAnalysisArtifactContent(ctx,artifact.recordId)).content;values[name]=content}
 const table=object(values[recipe.outputs.peaks]),rows=table.rows;if(!Array.isArray(rows)||!allowEmpty&&!rows.length)throw new Error('The integration has no measured peak table.');return {...context,analysisRun:run,revision,artifacts,values,rows:rows as Record<string,unknown>[],columns:table.columns??[],recipe};
}
export const gcWorkingResult=(ctx:ReadContext,actor:string,input:Parameters<typeof measuredResult>[2])=>measuredResult(ctx,actor,input,false,true);
/** Private naming needs only the measured rows. Still authorize both output references. */
export const gcIdentityResult=(ctx:ReadContext,actor:string,input:Parameters<typeof measuredResult>[2])=>measuredResult(ctx,actor,input,false,true,undefined,true);
export const gcMeasuredResult=(ctx:ReadContext,actor:string,input:Parameters<typeof measuredResult>[2])=>measuredResult(ctx,actor,input);
/** Read-only historical evidence; never used to admit a new save or execution. */
export const gcHistoricalResult=(ctx:ReadContext,actor:string,input:Parameters<typeof measuredResult>[2],snapshot?:AclSnapshot,peaksOnly=false)=>measuredResult(ctx,actor,input,true,false,snapshot,peaksOnly);
/** A saved result keeps its original input identities even if a mutable NAS
 * file or a source record is subsequently edited. Drift requires new review. */
export async function verifyGcAnalysisSources(ctx:ReadContext,actor:string,context:Awaited<ReturnType<typeof gcReviewContext>>,revision:RecordEnvelope,snapshot?:AclSnapshot){
 const acl=snapshot??await ctx.authorizationService.buildAclSnapshot();
 const binding=object(object(revision.payload).gcReview),pins=[binding.acquisitionPackageRef,...(binding.inputReferencePins as unknown[]??[])] as Array<{id:string;revisionRef?:{id:string}}>;
 for(const pin of pins){if(!pin.revisionRef)continue;const current=await readGcRecord(ctx,actor,pin.id,undefined,acl);await readGcRecord(ctx,actor,pin.revisionRef.id,'record-revision',acl);const frozen=await new RecordRevisionReader(ctx.store).read(pin.revisionRef,pin.id);if(contentHash(current.payload)!==frozen.payload.contentHash)throw new Error('A pinned GC input changed. Review a new integration.');}
 await verifyAcquisitionPackage(ctx,context.pkg.recordId);
 const methodPin=object(object(binding.methodRef).revisionRef);if(typeof methodPin.id==='string'){
  const old=await new RecordRevisionReader(ctx.store).read({id:methodPin.id},context.method.recordId),recipe=(value:unknown)=>{
   // The integration's identity is the METHOD as integrated. Peak naming and
   // the declared-standard provenance are review work written AFTER the run, so
   // they are stripped from both sides — otherwise the act of naming a peak
   // would report the method as "changed" and block its own completion.
   const copy=structuredClone(object(value)),analysis={...object(copy.analysis)};
   delete analysis.compound_assignments;
   delete analysis.standard;
   if(Object.keys(analysis).length)copy.analysis=analysis;else delete copy.analysis;
   return copy
  };
  if(contentHash(recipe(old.payload.snapshot))!==contentHash(recipe(context.method.payload)))throw new Error('The GC method changed after integration. Review a new integration before naming peaks.');
 }
 for(const document of (context.sourceContext.sourceDocuments??[]) as Array<{ref:{id:string;revisionRef:{id:string}}}>){await readGcRecord(ctx,actor,document.ref.id,'data-reference',acl);const frozen=await new RecordRevisionReader(ctx.store).read(document.ref.revisionRef,document.ref.id),p=object(frozen.payload.snapshot),hash=await hashStream(await ctx.storageService.getProvider(String(p.storageDeviceId)).read(String(p.path)));if(hash.contentHash!==p.contentHash||hash.sizeBytes!==p.sizeBytes)throw new Error('A pinned GC reference document changed. Review its original source.');}
}
export async function stageGcCompletion(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string,adoption?:Record<string,unknown>){
 const policy=gcWorkflowPolicy(),result=await gcMeasuredResult(ctx,actor,intent),assignments=((object(object(result.method.payload).analysis).compound_assignments??[]) as Record<string,any>[]).filter(assignment=>object(object(assignment.provenance).source_run_ref).id===result.analysisRun.recordId),named=new Set(assignments.map(assignment=>String(object(assignment.provenance).source_peak_label)));
 if(policy.requireEngineProvenanceForCompletion&&object(object(result.analysisRun.payload).engineProvenance).engineRecordId!==object(object(result.revision.payload).engineRef).id)throw new Error('The integration has no matching execution-engine provenance.');
 if(named.size<policy.minimumNamedPeaks)throw new Error('Review at least '+policy.minimumNamedPeaks+' ontology-linked peak identity before returning this standard.');
 if(assignments.some(assignment=>!result.rows.some(row=>String(row[result.recipe.peakFields.id])===object(assignment.provenance).source_peak_label&&row[result.recipe.peakFields.rt]===assignment.expected_rt_min)||object(object(assignment.provenance).source_peak_artifact_ref).id!==result.artifacts[result.recipe.outputs.peaks]!.recordId))throw new Error('Peak assignments do not match the producing measured artifact.');
 if(policy.requireUnassignedReason&&named.size<result.rows.length&&!String(intent.unassignedReason??'').trim())throw new Error('Explain which remaining peaks are unassigned; do not infer identities from their order.');
 const reviewId=String(intent.requestId??''),last=reviewId.lastIndexOf('-');
 // The completion cites the reviewed draft identity. A missing/malformed
 // identity is a NAMED refusal — never NaN written into a record.
 if(last<=0||!/^\d+$/.test(reviewId.slice(last+1)))throw new Error('This review has no reviewed-draft identity; reopen the review and save again.');
 const methodRef=await gcPin(ctx,actor,result.method,now),runRef=await gcPin(ctx,actor,result.analysisRun,now),artifacts=[];for(const record of Object.values(result.artifacts))artifacts.push(await gcPin(ctx,actor,record,now));
 const review={draftId:reviewId.slice(0,last),revision:Number(reviewId.slice(last+1))};
 const {stageAnnotatedStandard}=await import('./GcAnnotatedStandard.js'),annotated=await stageAnnotatedStandard(ctx,actor,result,assignments,review,intent.unassignedReason,now,adoption);
 const completion={version:1,state:'reviewed',review,annotatedStandardRef:annotated.ref,methodRef,analysisRunRef:runRef,artifacts,namedPeaks:named.size,detectedPeaks:result.rows.length,assignmentHash:contentHash(assignments),reviewedBy:actor,reviewedAt:now(),...(intent.unassignedReason?{unassignedReason:intent.unassignedReason}:{})};
 const saved=await writeGcRecord(ctx,actor,{...result.target,payload:{...object(result.target.payload),gcReview:completion}},result.target),measurementRevision=await gcPin(ctx,actor,saved,now);
 return {annotatedStandardId:annotated.record.recordId,annotatedStandardRevisionId:annotated.ref.revisionRef.id,annotatedStandardRef:annotated.ref,measurementId:saved.recordId,measurementRevisionId:measurementRevision.revisionRef.id,packageId:result.pkg.recordId,methodId:result.method.recordId,methodRevisionId:methodRef.revisionRef.id,analysisRunId:result.analysisRun.recordId,analysisRunRevisionId:runRef.revisionRef.id,signalArtifactId:result.artifacts[result.recipe.outputs.signal]!.recordId,peakArtifactId:result.artifacts[result.recipe.outputs.peaks]!.recordId,summary:'Reviewed '+named.size+' peak identities and published a versioned annotated standard for GC Analysis.',recordFields:[{label:'Annotated standard',value:annotated.record.recordId},{label:'Integration',value:result.analysisRun.recordId},{label:'Named / detected peaks',value:named.size+' / '+result.rows.length},{label:'Unassigned peaks',value:String(intent.unassignedReason??'None')},{label:'Method revision',value:methodRef.revisionRef.id}]};
}
