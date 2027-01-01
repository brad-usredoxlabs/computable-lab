import {listGcReports,readGcReport} from './GcAnalysisReport.js';
import {listGcComparisons} from './GcComparison.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,revisionRef,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {gcMeasuredResult,gcPin,gcRef,gcRevisions,readGcRecord,writeGcRecord} from './GcWorkflow.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {hashStream} from '../storage/acquisition.js';
import {AnalysisService} from './analysisService.js';
import {listGcSampleCollections,gcCollectionSourceOptions} from './GcSampleCollection.js';
import {verifyGcAcquisitionCompatibility} from './GcAcquisitionCompatibility.js';
import {readAnnotatedStandard,listAnnotatedStandards} from './GcAnnotatedStandard.js';
const BASE='https://computable-lab.com/schema/computable-lab/';
export const gcAnalysisPolicy=()=>parse(readFileSync(new URL('../../../config/analysis/gc-analysis.yaml',import.meta.url),'utf8'));
export function normalizeGcThreshold(intent:Record<string,any>){
 if(!intent.areaReject)return intent;
 const policy=gcAnalysisPolicy(),factor=policy.areaUnits[intent.areaReject.unit],value=intent.areaReject.value*factor,parameters={...object(intent.parameters)};
 if(typeof factor!=='number'||!Number.isFinite(value))throw new Error('Unsupported area threshold unit.');
 if(parameters[policy.areaRejectField]!==undefined&&parameters[policy.areaRejectField]!==value)throw new Error('Conflicting area thresholds; choose one explicit value and unit.');
 parameters[policy.areaRejectField]=value;return {...intent,parameters};
}
async function artifactValue(ctx:AppContext,actor:string,id:unknown){const record=await readGcRecord(ctx,actor,id,'analysis-output-artifact');const p=object(record.payload);if(p.dataReferenceRef)await readGcRecord(ctx,actor,object(p.dataReferenceRef).id,'data-reference');return {record,value:p.inlineValue??(await getAnalysisArtifactContent(ctx,record.recordId)).content}}
async function acceptedReview(ctx:AppContext,actor:string,review:Record<string,any>,analysisRunId:string){
 const record=await readGcRecord(ctx,actor,review.draftId,'form-draft'),p=object(record.payload),result=object(object(p.compiled).result);
 if(p.status!=='accepted'||p.revision!==review.revision||object(p.input).adapter!=='gc-review'||result.analysisRunId!==analysisRunId)throw new Error('The scientific source has no matching accepted native review.');return p;
}
async function verifySampleExecutionContext(ctx:AppContext,actor:string,sample:Awaited<ReturnType<typeof gcMeasuredResult>>){
 const active=object(object(sample.run.payload).activeExecutionRunRef).id,context=sample.sourceContext,actual=object(context.actualExecutionRef);
 if(active!==actual.id&&(active||actual.id))throw new Error('The sample analysis belongs to a different or historical experimental execution. Attach data for the current accepted execution.');
 if(actual.id){const {readExecutionAttempt}=await import('../execution/RunExecution.js'),attempt=await readExecutionAttempt(ctx,actor,sample.run.recordId,String(actual.id));if(!attempt.executionComplete||!attempt.coherent)throw new Error('The linked actual execution is not coherently complete.');for(const pin of [actual,object(context.actualGraphRef)]){const head=await readGcRecord(ctx,actor,pin.id),frozen=await new RecordRevisionService(ctx.store).read({id:String(object(pin.revisionRef).id)},head.recordId);if(contentHash(head.payload)!==frozen.payload.contentHash)throw new Error('The actual experimental context changed after data attachment.');}}
}
export async function gcComparisonSources(ctx:AppContext,actor:string,intent:Record<string,any>){
 const annotated=intent.annotatedStandardRef?await readAnnotatedStandard(ctx,actor,intent.annotatedStandardRef):undefined;
 if(annotated&&(annotated.payload.sources.measurement.id!==intent.standardMeasurementId||annotated.payload.sources.integration.id!==intent.standardRunId))throw new Error('The selected annotated standard belongs to a different measurement or integration.');
 const standard=annotated?.source??await gcMeasuredResult(ctx,actor,{measurementId:intent.standardMeasurementId,analysisRunId:intent.standardRunId}),sample=await gcMeasuredResult(ctx,actor,{measurementId:intent.sampleMeasurementId,analysisRunId:intent.sampleRunId,runId:intent.runId});
 for(const source of [standard,sample])if(object(object(source.analysisRun.payload).engineProvenance).engineRecordId!==object(object(source.revision.payload).engineRef).id)throw new Error('A source integration has no matching execution-engine provenance.');
 await verifySampleExecutionContext(ctx,actor,sample);
 if(standard.analysisRun.recordId===sample.analysisRun.recordId)throw new Error('Choose distinct standard and sample integrations.');
 const compatibility=await verifyGcAcquisitionCompatibility(ctx,actor,object(standard.pkg.payload),object(sample.pkg.payload));
 if(!await ctx.authorizationService.canAccess(actor,'write',sample.target))throw new Error('Write access to the sample measurement is required.');
 const standardReview=object(object(standard.target.payload).gcReview);
 if(!annotated){if(object(standardReview.analysisRunRef).id!==standard.analysisRun.recordId)throw new Error('Finish the selected standard review before using it for sample analysis.');const standardReceipt=await acceptedReview(ctx,actor,object(standardReview.review),standard.analysisRun.recordId),standardWrite=(object(standardReceipt.compiled).writes as Record<string,any>[]).find(write=>write.recordId===standard.target.recordId);if(contentHash(object(object(standardWrite).payload).gcReview)!==contentHash(standardReview))throw new Error('The standard differs from its accepted review.');}
 if((intent.matches as Record<string,any>[]).reduce((sum,match)=>sum+match.nominalFraction,0)>1.00000001)throw new Error('Selected reference fractions exceed the complete mixture denominator.');
 const assignments=annotated?.payload.assignments??(object(object(standard.method.payload).analysis).compound_assignments??[]) as Record<string,any>[],seenStandard=new Set(),seenSample=new Set(),seenCompounds=new Set();
 if(!annotated&&contentHash(assignments.filter(row=>object(object(row.provenance).source_run_ref).id===standard.analysisRun.recordId))!==standardReview.assignmentHash)throw new Error('Standard peak identities changed after qualification. Review the standard again.');
 for(const match of intent.matches as Record<string,any>[]){
  const sr=standard.rows.filter(row=>row.peak===match.standardPeak),tr=sample.rows.filter(row=>row.peak===match.samplePeak),identity=object(match.compoundRef).id;
  if(sr.length!==1||tr.length!==1||seenStandard.has(match.standardPeak)||seenSample.has(match.samplePeak)||seenCompounds.has(identity))throw new Error('Choose one unambiguous standard/sample peak per compound.');
  if(!assignments.some(row=>object(row.compound_ref).id===identity&&object(row.provenance).source_peak_label===String(match.standardPeak)&&object(object(row.provenance).source_run_ref).id===standard.analysisRun.recordId))throw new Error('The selected compound has no reviewed identity on this standard peak.');
  if(annotated&&!assignments.some(row=>contentHash(row.compound_ref)===contentHash(match.compoundRef)&&object(row.provenance).source_peak_label===String(match.standardPeak)))throw new Error('Use the exact compound identity and label from the annotated standard.');
  for(const row of [sr[0]!,tr[0]!])if(row.saturated||typeof row.area_pa_min!=='number'||!Number.isFinite(row.area_pa_min)||row.area_pa_min<=0)throw new Error('A matched peak has no usable positive unsaturated area.');
  seenStandard.add(match.standardPeak);seenSample.add(match.samplePeak);seenCompounds.add(identity);
 }
 return {standard,sample,annotated,compatibility};
}
async function freezeSources(ctx:AppContext,actor:string,sources:Awaited<ReturnType<typeof gcComparisonSources>>,now:()=>string){
 const {standard:a,sample:b,annotated}=sources,pin=(record:any)=>gcPin(ctx,actor,record,now),dataPins:Record<string,unknown>={};
 for(const [role,source]of [['standard',a],['sample',b]] as const){
  const ref=object(object(source.artifacts[source.recipe.outputs.peaks]!.payload).dataReferenceRef);
  if(ref.id)dataPins[role+'ArtifactDataReference']=await pin(await readGcRecord(ctx,actor,ref.id,'data-reference'));
 }
 const standardPins=annotated?{annotatedStandard:annotated.ref,standardMeasurement:annotated.payload.sources.measurement,standardRun:annotated.payload.sources.integration,standardMethod:annotated.payload.sources.method,standardArtifact:annotated.payload.sources.peaks}:{standardMeasurement:await pin(a.target),standardRun:await pin(a.analysisRun),standardMethod:await pin(a.method),standardArtifact:await pin(a.artifacts[a.recipe.outputs.peaks])};
 return {...dataPins,...standardPins,sampleMeasurement:await pin(b.target),sampleRun:await pin(b.analysisRun),sampleMethod:await pin(b.method),sampleArtifact:await pin(b.artifacts[b.recipe.outputs.peaks])};
}
export async function readGcAnalysisJob(ctx:AppContext,actor:string,id:unknown,runId:string){const run=await readGcRecord(ctx,actor,id,'analysis-run'),revision=await readGcRecord(ctx,actor,object(object(run.payload).revisionRef).id,'analysis-revision'),binding=object(object(revision.payload).gcAnalysis);if(object(binding.sourceRunRef).id!==runId)throw new Error('The analysis belongs to another source run.');return {run,revision,binding}}
export async function verifyGcAnalysisJobSources(ctx:AppContext,actor:string,binding:Record<string,any>){
 const policy=gcAnalysisPolicy(),snapshots=new RecordRevisionService(ctx.store);
 for(const [name,raw]of Object.entries(object(binding.sources))){const pin=object(raw),current=await readGcRecord(ctx,actor,pin.id);await readGcRecord(ctx,actor,object(pin.revisionRef).id,'record-revision');const frozen=await snapshots.read({id:String(object(pin.revisionRef).id)},current.recordId);let head=object(current.payload),old=object(frozen.payload.snapshot);
  if(name.endsWith('Measurement')){const select=(value:Record<string,unknown>)=>Object.fromEntries((policy.sourceContextFields as string[]).filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));head=select(head);old=select(old)}
  if(!(name==='standardMethod'&&object(binding.sources).annotatedStandard)&&contentHash(head)!==contentHash(old))throw new Error('A pinned GC comparison source changed: '+name+'. Review a new analysis.');
  if(object(current.payload).kind==='data-reference'){const p=object(current.payload),hash=await hashStream(await ctx.storageService.getProvider(String(p.storageDeviceId)).read(String(p.path)));if(!p.contentHash||hash.contentHash!==p.contentHash||hash.sizeBytes!==p.sizeBytes)throw new Error('Pinned GC artifact bytes changed: '+name+'.');}
 }
 await gcComparisonSources(ctx,actor,object(binding.reviewedInput));
 if(binding.certificatePin){const pin=object(binding.certificatePin),record=await readGcRecord(ctx,actor,pin.id,'data-reference'),frozen=await snapshots.read({id:String(object(pin.revisionRef).id)},record.recordId),p=object(record.payload);if(contentHash(p)!==frozen.payload.contentHash)throw new Error('The pinned calibration certificate changed.');const hash=await hashStream(await ctx.storageService.getProvider(String(p.storageDeviceId)).read(String(p.path)));if(hash.contentHash!==p.contentHash||hash.sizeBytes!==p.sizeBytes)throw new Error('The calibration certificate bytes changed.');}
 if(binding.calibrationRunRef){const pin=object(binding.calibrationRunRef),job=await readGcAnalysisJob(ctx,actor,pin.id,String(object(binding.sourceRunRef).id));if(job.binding.operation!=='calibrate-gc')throw new Error('The calibration lineage is invalid.');const frozen=await snapshots.read({id:String(object(pin.revisionRef).id)},job.run.recordId);if(contentHash(job.run.payload)!==frozen.payload.contentHash)throw new Error('The calibration result changed.');await verifyGcAnalysisJobSources(ctx,actor,job.binding)}
}
export async function stageGcAnalysis(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 const policy=gcAnalysisPolicy();if(intent.operation===policy.completionOperation)return finishGcAnalysis(ctx,actor,intent,now);
 const recipe=policy.recipes[intent.operation];if(!recipe)throw new Error('This GC analysis operation is unavailable.');
 const context=await gcComparisonSources(ctx,actor,intent),sources=await freezeSources(ctx,actor,context,now),{standard,sample}=context;
 const inputs:Record<string,any>={},params:Record<string,any>={allow_inline_inputs:true},extra:Record<string,unknown>={};
 if(intent.operation==='compare-gc'){inputs.standard=gcRef(sources.standardArtifact.id,'analysis-output-artifact');inputs.sample=gcRef(sources.sampleArtifact.id,'analysis-output-artifact');params.matches=intent.matches;params.attestations=intent.attestations}
 if(intent.operation==='calibrate-gc'){
  const facts=object(intent.facts);const certificate=await readGcRecord(ctx,actor,object(facts.certificateRef).id,'data-reference');extra.certificatePin=await gcPin(ctx,actor,certificate,now);
  inputs.level_1=gcRef(sources.standardArtifact.id,'analysis-output-artifact');Object.assign(params,{facts,model:intent.model,weighting:'none',origin_constraint:true,correlation_statistic:'max_abs_relative_residual',amount_unit:policy.absoluteUnit,istd:{role:'none'},extrapolation:'reject',fail_on_out_of_range:false,levels:(intent.matches as Record<string,any>[]).map(match=>({level:1,compound_label:object(match.compoundRef).label??object(match.compoundRef).id,compound_ref:match.compoundRef,nominal_fraction:match.nominalFraction,rt_target_min:standard.rows.find(row=>row.peak===match.standardPeak)!.rt_min,rt_window_min:match.rtWindowMin,fit:true,required:true}))});
 }
 if(intent.operation==='quantify-gc'){
  const calibration=await readGcAnalysisJob(ctx,actor,intent.calibrationRunId,intent.runId),cp=object(calibration.run.payload);
  if(cp.status!=='succeeded'||calibration.binding.operation!=='calibrate-gc'||contentHash(object(calibration.binding.sources).standardArtifact)!==contentHash(sources.standardArtifact))throw new Error('Choose a successful reviewed calibration for this exact standard.');
  const composition=(matches:Record<string,any>[])=>matches.map(match=>({id:object(match.compoundRef).id,standardPeak:match.standardPeak,fraction:match.nominalFraction})).sort((a,b)=>String(a.id).localeCompare(String(b.id)));if(contentHash(composition(intent.matches))!==contentHash(composition(object(calibration.binding.reviewedInput).matches as Record<string,any>[])))throw new Error('Calibration composition or standard identities differ from the reviewed sample comparison.');
  await acceptedReview(ctx,actor,object(calibration.binding.review),calibration.run.recordId);await verifyGcAnalysisJobSources(ctx,actor,calibration.binding);extra.calibrationRunRef=await gcPin(ctx,actor,calibration.run,now);
  const output=object(object(cp.outputManifest).artifactRefs),modelId=object(output.calibration_model).artifactRecordId;const model=await artifactValue(ctx,actor,modelId);if(object(object(model.record.payload).runRef).id!==calibration.run.recordId||object(model.value).amount_unit!==policy.absoluteUnit)throw new Error('The calibration model has incompatible source or quantity units.');
  (sources as Record<string,unknown>).calibrationModel=await gcPin(ctx,actor,model.record,now);const modelDref=object(object(model.record.payload).dataReferenceRef);if(modelDref.id)(sources as Record<string,unknown>).calibrationModelDataReference=await gcPin(ctx,actor,await readGcRecord(ctx,actor,modelDref.id,'data-reference'),now);
  inputs.calibration_model=gcRef(String(modelId),'analysis-output-artifact');inputs.peak_table=gcRef(sources.sampleArtifact.id,'analysis-output-artifact');
  Object.assign(params,{istd:{role:'none'},targets:(intent.matches as Record<string,any>[]).map(match=>({compound_label:object(match.compoundRef).label??object(match.compoundRef).id,compound_ref:match.compoundRef,rt_target_min:sample.rows.find(row=>row.peak===match.samplePeak)!.rt_min,rt_window_min:match.rtWindowMin})),extrapolation:intent.extrapolation,fail_on_out_of_range:false,amount_semantics:'model_amount_as_reported',report:{dilutionFactor:intent.sampleDilution,multiplier:intent.sampleMultiplier,...(intent.sampleExtractVolumeUl?{extractVolumeUl:intent.sampleExtractVolumeUl}:{}),...(intent.sampleMassMg?{sampleMassMg:intent.sampleMassMg}:{})},...(intent.extensionLow!==undefined?{extension_low:intent.extensionLow}:{}),...(intent.extensionHigh!==undefined?{extension_high:intent.extensionHigh}:{})});
 }
 const snapshots=gcRevisions(ctx,actor,now),engine=await readGcRecord(ctx,actor,recipe.engineId,'analysis-engine');await new AnalysisService(ctx).resolveEngineRecord({id:engine.recordId});const enginePin=await snapshots.capture(engine,actor,'research-use');
 const nativeRequest=String(intent.requestId),split=nativeRequest.lastIndexOf('-');
 const native={...extra,review:{draftId:nativeRequest.slice(0,split),revision:Number(nativeRequest.slice(split+1))},operation:intent.operation,sourceRunRef:await gcPin(ctx,actor,sample.run,now),sources,reviewedInput:intent,compatibility:context.compatibility,sourceContext:sample.sourceContext};
 const nativeSchema=parse(readFileSync(new URL('../../../schema/workflow/gc-analysis.schema.yaml',import.meta.url),'utf8'));const validation=ctx.validator.validate(params,policy.schema+'#/$defs/'+recipe.parameterDefinition);if(!validation.valid)throw new Error('Analysis parameters need review: '+JSON.stringify(validation.errors));
 const revisionId='ANREV-GCA-'+contentHash([native,recipe,enginePin.recordId]).slice(0,24).toUpperCase(),parameterSchema={...nativeSchema.$defs[recipe.parameterDefinition],$defs:nativeSchema.$defs};
 const revision={kind:'analysis-revision',id:revisionId,title:recipe.title,sdkVersion:recipe.sdkVersion,entryScript:recipe.entryScript,methodNotes:intent.operation==='compare-gc'?policy.relativeInterpretation:'Reviewed analytical calibration; single-level origin constraint is an assumption, not demonstrated linearity.',inputs:Object.keys(inputs).map(name=>({name,dataKind:'table',required:true})),parameterSchema,engineRef:{kind:'record',type:'analysis-engine',id:engine.recordId,revisionRef:revisionRef(enginePin.recordId)},requiredCapabilities:recipe.capabilities,gcAnalysis:native};
 if(!await ctx.store.get(revisionId))await writeGcRecord(ctx,actor,{recordId:revisionId,schemaId:BASE+'analysis-revision.schema.yaml',payload:revision});
 const revisionPin=await snapshots.capture((await ctx.store.get(revisionId))!,actor,'derivation'),id='ANR-GCA-'+contentHash(intent.requestId).slice(0,24).toUpperCase(),frozenInputRefs:Record<string,any>={};for(const [name,input]of Object.entries(inputs))frozenInputRefs[name]=revisionRef((await snapshots.capture(await readGcRecord(ctx,actor,input.id),actor,'derivation')).recordId);
 const payload={kind:'analysis-run',id,title:recipe.title,revisionRef:gcRef(revisionId,'analysis-revision'),frozenRevisionRef:revisionRef(revisionPin.recordId),inputs,parameters:params,frozenInputRefs,status:'queued',initiator:actor,createdBy:actor};const frozen=await snapshots.capture({recordId:id,schemaId:BASE+'analysis-run.schema.yaml',payload},actor,'derivation');await writeGcRecord(ctx,actor,{recordId:id,schemaId:BASE+'analysis-run.schema.yaml',payload:{...payload,frozenExecutionRef:revisionRef(frozen.recordId)}});
 const prior=object(sample.target.payload),list=(prior[policy.runList]??[]) as any[];await writeGcRecord(ctx,actor,{...sample.target,payload:{...prior,[policy.runList]:[...list,gcRef(id,'analysis-run')]}},sample.target);
 return {analysisRunId:id,analysisRunRevisionId:frozen.recordId,measurementId:sample.target.recordId,summary:'Save this reviewed analysis with pinned source artifacts. Execution is a separate explicit action.',recordFields:[{label:'Operation',value:recipe.title},{label:'Acquisition method',value:context.compatibility.method},{label:'Selected matches',value:String(intent.matches.length)},{label:'Unassigned content',value:intent.unassignedReason},{label:'Parameters',value:JSON.stringify(params)}]};
}
async function finishGcAnalysis(ctx:AppContext,actor:string,intent:Record<string,any>,now:()=>string){
 const policy=gcAnalysisPolicy(),job=await readGcAnalysisJob(ctx,actor,intent.analysisRunId,intent.runId),p=object(job.run.payload),binding=job.binding,input=object(binding.reviewedInput);if(p.status!=='succeeded'||!['compare-gc','quantify-gc'].includes(String(binding.operation)))throw new Error('Choose a successful sample comparison or quantification.');
 await acceptedReview(ctx,actor,object(binding.review),job.run.recordId);await verifyGcAnalysisJobSources(ctx,actor,binding);
 const context=await gcComparisonSources(ctx,actor,input);if(context.sample.target.recordId!==intent.measurementId)throw new Error('The result belongs to another measurement.');
 const recipe=policy.recipes[String(binding.operation)],output=object(object(p.outputManifest).artifactRefs),artifact=await artifactValue(ctx,actor,object(output[recipe.output]).artifactRecordId),value=object(artifact.value),rows=Array.isArray(value.rows)?value.rows as Record<string,any>[]:[];
 if(!rows.length)throw new Error('The selected analysis has no result rows.');const wanted=(input.matches as Record<string,any>[]).map(match=>object(match.compoundRef).id),identity=policy.resultIdentityField,numeric=policy.resultNumericFields[String(binding.operation)];if(rows.length!==wanted.length||wanted.some(id=>rows.filter(row=>object(row[identity]).id===id).length!==1)||rows.some(row=>typeof row[numeric]!=='number'||!Number.isFinite(row[numeric])||row[numeric]<0))throw new Error('Some requested quantities or identities remain unresolved.');if(object(object(artifact.record.payload).runRef).id!==job.run.recordId)throw new Error('The result artifact belongs to another analysis.');if(binding.operation==='quantify-gc'&&rows.some(row=>row.compound_label&&row.vial_concentration_ng_ul==null))throw new Error('Some requested quantities remain unresolved. Review calibration, matching and range before finishing.');
 if(object(p.engineProvenance).engineRecordId!==object(object(job.revision.payload).engineRef).id)throw new Error('The analysis has no matching execution-engine provenance.');
 const request=String(intent.requestId),last=request.lastIndexOf('-'),review={draftId:request.slice(0,last),revision:Number(request.slice(last+1))},mode=binding.operation==='compare-gc'?'relative_profile':'calibrated_quantity',analysisRunRef=await gcPin(ctx,actor,job.run,now),artifactRef=await gcPin(ctx,actor,artifact.record,now),entry={id:request,mode,review,analysisRunRef,artifactRef,sources:binding.sources,sourceContext:context.sample.sourceContext,parametersHash:contentHash(p.parameters),unassignedReason:intent.unassignedReason,interpretation:mode==='relative_profile'?policy.relativeInterpretation:'Provisional single-level calibrated quantities with declared sample factors; not validated linearity or complete original-sample composition.',reviewedAt:now(),reviewedBy:actor};
 if(object(artifact.record.payload).dataReferenceRef)(entry as Record<string,unknown>).artifactDataReferenceRef=await gcPin(ctx,actor,await readGcRecord(ctx,actor,object(object(artifact.record.payload).dataReferenceRef).id,'data-reference'),now);
 const prior=object(context.sample.target.payload),entries=(prior[policy.resultField]??[]) as any[];const measurement=await writeGcRecord(ctx,actor,{...context.sample.target,payload:{...prior,[policy.resultField]:[...entries,entry]}},context.sample.target),pin=await gcPin(ctx,actor,measurement,now);
 return {mode,measurementId:measurement.recordId,measurementRevisionId:pin.revisionRef.id,analysisRunId:job.run.recordId,analysisRunRevisionId:analysisRunRef.revisionRef.id,artifactId:artifact.record.recordId,artifactRevisionId:artifactRef.revisionRef.id,summary:entry.interpretation,recordFields:[{label:'Interpretation',value:entry.interpretation},{label:'Reviewed result rows',value:String(rows.length)},{label:'Unassigned content',value:intent.unassignedReason}]};
}
async function gcAnalysisMeasurements(ctx:AppContext,actor:string,acl:Awaited<ReturnType<AppContext["authorizationService"]["buildAclSnapshot"]>>){
 const measurements=[];
 for(const record of await ctx.store.list({kind:'measurement'})){const p=object(record.payload);if(p.workingAnalysis||!p.gcMethodRef||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;measurements.push(record)}
 return measurements;
}
export async function readGcSourceOptions(ctx:AppContext,actor:string,runId:string,view:'sources'|'standards'){
 const acl=await ctx.authorizationService.buildAclSnapshot();
 const run=await readGcRecord(ctx,actor,runId,'run',acl);
 const annotatedStandards=await listAnnotatedStandards(ctx,actor,acl);
 if(view==='standards') return {run,annotatedStandards};
 const measurements=await gcAnalysisMeasurements(ctx,actor,acl);
 return {run,annotatedStandards,sampleSources:await gcCollectionSourceOptions(ctx,actor,measurements,acl)};
}
export async function readGcAnalysisView(ctx:AppContext,actor:string,runId:string){
 const acl=await ctx.authorizationService.buildAclSnapshot(),run=await readGcRecord(ctx,actor,runId,'run',acl),measurements=await gcAnalysisMeasurements(ctx,actor,acl),jobs=[];
 for(const record of await ctx.store.list({kind:'analysis-run'})){if(object(record.payload).workingAnalysis||!await ctx.authorizationService.canAccess(actor,'read',record,acl))continue;const revision=await ctx.store.get(String(object(object(record.payload).revisionRef).id));if(object(object(object(revision?.payload).gcAnalysis).sourceRunRef).id===runId)jobs.push(record)}
 return {run,measurements,jobs,reports:await listGcReports(ctx,actor,runId,acl),comparisons:await listGcComparisons(ctx,actor,runId,acl),sampleSources:await gcCollectionSourceOptions(ctx,actor,measurements,acl),sampleCollections:await listGcSampleCollections(ctx,actor,runId,acl),annotatedStandards:await listAnnotatedStandards(ctx,actor,acl),policy:gcAnalysisPolicy()};
}

/** Read-only milestone evidence: accepted results and immutable inputs. */
export async function readGcAnalysisResults(ctx:AppContext,actor:string,runId:string){
 const policy=gcAnalysisPolicy(),results:Record<string,any>[]=[],snapshots=new RecordRevisionService(ctx.store);
 for(const measurement of await ctx.store.list({kind:'measurement'})){
  const payload=object(measurement.payload);if(payload.workingAnalysis||object(payload.sourceRunRef).id!==runId||!await ctx.authorizationService.canAccess(actor,'read',measurement))continue;
  for(const entry of (payload[policy.resultField]??[]) as Record<string,any>[]){
   let verified=false,reason='';try{
    const review=await acceptedReview(ctx,actor,object(entry.review),String(object(entry.analysisRunRef).id)),write=(object(review.compiled).writes as Record<string,any>[]).find(w=>w.recordId===measurement.recordId),accepted=(object(object(write).payload)[policy.resultField]??[]) as Record<string,any>[];
    if(!accepted.some(saved=>contentHash(saved)===contentHash(entry)))throw new Error('The result differs from its accepted review.');
    const job=await readGcAnalysisJob(ctx,actor,object(entry.analysisRunRef).id,runId);if(object(job.run.payload).status!=='succeeded')throw new Error('The saved analysis is not successful.');
    for(const pin of [entry.analysisRunRef,entry.artifactRef,...(entry.artifactDataReferenceRef?[entry.artifactDataReferenceRef]:[])]){const current=await readGcRecord(ctx,actor,pin.id),frozen=await snapshots.read({id:pin.revisionRef.id},pin.id);if(contentHash(current.payload)!==frozen.payload.contentHash)throw new Error('A saved analysis result changed.');}
    await artifactValue(ctx,actor,object(entry.artifactRef).id);await verifyGcAnalysisJobSources(ctx,actor,job.binding);verified=true;
   }catch(error){reason=(error as Error).message}
   results.push({measurementId:measurement.recordId,analysisRunId:object(entry.analysisRunRef).id,artifactId:object(entry.artifactRef).id,mode:entry.mode,interpretation:entry.interpretation,sourceContext:entry.sourceContext,review:entry.review,verified,...(reason?{reason}:{})});
  }
 }
 const reports=await listGcReports(ctx,actor,runId);
 for(const report of reports){let verified=false,reason=report.diagnostic??'';if(report.available){try{const saved=await readGcReport(ctx,actor,report.ref,true);verified=saved.payload.completeness==='complete';if(!verified)reason='Accepted partial report; unresolved selected results do not establish complete analysis.'}catch(error){reason=(error as Error).message}}results.push({reportId:object(report.ref).id,mode:'selected_compound_report',verified,...(reason?{reason}:{})});}
 return {available:results.length>0,verified:results.some(result=>result.verified),results,reason:results.some(result=>result.verified)?'Accepted, source-pinned analytical result; separate from experimental execution and biological claims.':'No current accepted, successful, source-pinned analytical result.'};
}
