import {stageGcReport,registerGcReportRoutes} from './GcAnalysisReport.js';
import {stageGcComparison,registerGcComparisonRoutes} from './GcComparison.js';
import {stageGcSampleCollection,verifyGcCollectionIntegration,readGcSelectedCollection} from './GcSampleCollection.js';
import {resolveGcFormIntent,gcIdentificationFields,verifyGcReference} from './GcFormProposal.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../server.js';
import type {ReadContext} from '../readContext.js';
import type {WorkingTag} from './WorkingAnalysis.js';
import type {RecordEnvelope} from '../store/types.js';
import {object,contentHash,revisionRef} from '../revisions/RecordRevisionService.js';
import {packageAnalysisInputs} from '../storage/acquisitionPackage.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {gcAnalysisPolicy,stageGcAnalysis,normalizeGcThreshold,readGcAnalysisView,readGcSourceOptions} from './GcAnalysis.js';
import {AnalysisService} from './analysisService.js';
import {gcReviewContext,gcWorkflowPolicy,gcRevisions,stageGcAttachment,stageGcCompletion,readGcRunReview,verifyGcAnalysisSources} from './GcWorkflow.js';

const BASE='https://computable-lab.com/schema/computable-lab/';
const SCHEMA=BASE+'workflow/gc-review.schema.yaml';
export function gcReviewPolicy(){
 const recipe=parse(readFileSync(new URL('../../../'+gcWorkflowPolicy().integrationRecipe,import.meta.url),'utf8'));
 const schema=parse(readFileSync(new URL('../../../schema/workflow/gc-review.schema.yaml',import.meta.url),'utf8'));
 return {recipe,schema};
}
async function read(ctx:ReadContext,actor:string,id:unknown,kind?:string){
 if(typeof id!=='string')throw new Error('A required GC reference is missing.');
 const record=await ctx.store.get(id);
 if(!record||kind&&object(record.payload).kind!==kind||ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'read',record))throw new Error(`GC source ${id} is unavailable.`);
 return record;
}
async function save(ctx:AppContext,envelope:RecordEnvelope,before?:RecordEnvelope){
 const {meta:_oldMeta,...write}=envelope;
 const result=before?await ctx.store.update({envelope:write}):await ctx.store.create({envelope});
 if(!result.success)throw new Error(`GC review staging failed: ${JSON.stringify(result)}`);
}
export async function stageGcReview(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string,working?:WorkingTag){
 // A group is declared with `group`, never smuggled through a compound ref.
 // Catching it here turns a wall of oneOf noise into one sentence.
 for(const raw of (Array.isArray(intent.assignments)?intent.assignments:[]) as Array<Record<string,unknown>>){
  const ref=object(raw.compoundRef)
  if(String(ref.id??'').startsWith('GRP-'))throw new Error(`Peak ${String(raw.peak)}: a co-eluting group must be declared with "group", not as a compound reference (got ${String(ref.id)}).`);
 }
 const valid=ctx.validator.validate(intent,gcWorkflowPolicy().operationSchemas[String(intent.operation)]??SCHEMA);
 if(!valid.valid){
  // Report the SPECIFIC failures, not every branch of the oneOf.
  type ValidationIssue={path?:unknown;message?:unknown;keyword?:unknown;suggestion?:unknown};
  const all=(valid.errors??[]) as ValidationIssue[];
  const specific=all.filter(error=>String(error.path??'/')!=='/'&&!['oneOf','anyOf','if'].includes(String(error.keyword)));
  const picked=(specific.length?specific:all).slice(0,3);
  const message=picked.map(error=>`${String(error.path??'/')}: ${String(error.message??'invalid')}${error.suggestion?` — ${String(error.suggestion)}`:''}`).join('; ');
  throw new Error(`GC review: ${message||'the review did not validate'}`);
 }
 // A scientific operation cannot smuggle working evidence through nested sample
 // selections or reference objects. Only the trusted integration owner may use it.
 if(intent.operation==='save-working-analysis')return (await import('./GcFinalization.js')).stageWorkingAnalysisSave(ctx,actor,intent,now);
 if(intent.operation==='save-working-standard')return (await import('./GcStandardWorking.js')).stageWorkingStandardSave(ctx,actor,intent,now);
 const referenceIds=new Set<string>();
 const collect=(value:unknown):void=>{if(Array.isArray(value)){for(const child of value)collect(child);return}for(const [key,child]of Object.entries(object(value))){if(typeof child==='string'&&(key==='id'||key.endsWith('Id')))referenceIds.add(child);else if(typeof child==='object')collect(child)}};
 collect(intent);
 for(const id of referenceIds){
  const source=await ctx.store.get(id),tag=object(object(source?.payload).workingAnalysis);
  if(!tag.sessionId)continue;
  if(!source||!await ctx.authorizationService.canAccess(actor,'read',source))throw new Error('GC source access denied.');
  if(!working||tag.sessionId!==working.sessionId||tag.owner!==actor||intent.operation!=='integrate-gc')throw new Error('This working analysis is unreleased. Use its scientific Save workflow to adopt results.');
 }
 if(intent.operation==='finish-gc-comparison')return stageGcReport(ctx,actor,intent,now);
 if(intent.operation==='save-gc-comparison')return stageGcComparison(ctx,actor,intent,now);
 if(intent.operation==='save-gc-sample-collection')return stageGcSampleCollection(ctx,actor,intent,now);
 verifyGcReference(intent);
 intent=await resolveGcFormIntent(ctx,actor,intent);
 if(['attach-gc-package','use-gc-package'].includes(String(intent.operation)))return stageGcAttachment(ctx,actor,intent,now);
 if(intent.operation==='finish-gc-review')return stageGcCompletion(ctx,actor,intent,now);
 if(intent.operation==='identify-gc-standard'||intent.operation==='approve-gc-calibration'){const result=await stageGcStandardIdentities(ctx,actor,intent,now);return {...result,...(intent.operation==='identify-gc-standard'?{formValues:gcIdentificationFields(intent),formAssumption:intent.elutionOrderAssumption??null}:{})};}
 intent=normalizeGcThreshold(intent);
 if(gcAnalysisPolicy().operations.includes(String(intent.operation)))return stageGcAnalysis(ctx,actor,intent,now);
 const {recipe,schema}=gcReviewPolicy(),{target:entry,run,method,pkg,contextKey,runList,sourceContext}=await gcReviewContext(ctx,actor,intent);
 if(intent.operation==='integrate-gc'){
  if(intent.collectionRef)await verifyGcCollectionIntegration(ctx,actor,intent.collectionRef,entry.recordId);
  for(const file of (object(pkg.payload).files??[]) as Array<{dataReferenceRef:{id:string}}>)await read(ctx,actor,file.dataReferenceRef.id,'data-reference');
  const inputs=await packageAnalysisInputs(ctx,pkg.recordId);
  await read(ctx,actor,inputs.signal.id,'data-reference');
  await read(ctx,actor,recipe.engineRef.id,'analysis-engine');
  await new AnalysisService(ctx).resolveEngineRecord(recipe.engineRef);
  const snapshots=gcRevisions(ctx,actor,now);
  const engine=await snapshots.capture(await read(ctx,actor,recipe.engineRef.id,'analysis-engine'),actor,'research-use');
  const inputReferencePins=[];for(const reference of [...(object(pkg.payload).files as Array<{dataReferenceRef:{id:string}}>).map(file=>file.dataReferenceRef),object(pkg.payload).signalCollectionRef as {id:string}]){const record=await read(ctx,actor,reference.id,'data-reference');inputReferencePins.push({kind:'record',type:'data-reference',id:record.recordId,revisionRef:revisionRef((await snapshots.capture(record,actor,'derivation')).recordId)})}
  const methodSnapshot=await snapshots.capture(method,actor,'research-use');
  const packageSnapshot=await snapshots.capture(pkg,actor,'derivation'),targetSnapshot=await snapshots.capture(entry,actor,'derivation');
  const recipeHash=contentHash({recipe,parametersSchema:schema.$defs.parameters});
  const revisionId=`ANREV-GC-${contentHash({recipeHash,engine:engine.recordId,method:methodSnapshot.recordId,entry:targetSnapshot.recordId,pkg:packageSnapshot.recordId,...(intent.collectionRef?{collectionRef:intent.collectionRef}:{})}).slice(0,24).toUpperCase()}`;
  const revision={kind:'analysis-revision',id:revisionId,title:recipe.title,sdkVersion:recipe.sdkVersion,entryScript:recipe.entryScript,methodNotes:recipe.methodNotes,
   inputs:recipe.inputs,parameterSchema:schema.$defs.parameters,engineRef:{...recipe.engineRef,revisionRef:revisionRef(engine.recordId)},requiredCapabilities:recipe.requiredCapabilities,
   gcReview:{...(intent.collectionRef?{collectionRef:intent.collectionRef}:{}),inputReferencePins,[contextKey]:{kind:'record',type:String(object(entry.payload).kind),id:entry.recordId,revisionRef:revisionRef(targetSnapshot.recordId)},...(Object.keys(sourceContext).length?{sourceContext}:{}),methodRef:{kind:'record',type:'gc-method',id:method.recordId,revisionRef:revisionRef(methodSnapshot.recordId)},acquisitionPackageRef:{kind:'record',type:'acquisition-package',id:pkg.recordId,revisionRef:revisionRef(packageSnapshot.recordId)},recipeHash,...(intent.areaReject?{areaReject:intent.areaReject}:{})}};
  if(!await ctx.store.get(revisionId))await save(ctx,{recordId:revisionId,schemaId:BASE+'analysis-revision.schema.yaml',payload:revision});
  const analysisRunId=`ANR-GC-${contentHash(intent.requestId).slice(0,24).toUpperCase()}`;
  const revisionSnapshot=await snapshots.capture((await ctx.store.get(revisionId))!,actor,'derivation'),payload={kind:'analysis-run',id:analysisRunId,title:`GC review · ${object(entry.payload).sampleName??object(pkg.payload).title}`,revisionRef:{kind:'record',type:'analysis-revision',id:revisionId},status:'queued',inputs:{[recipe.inputs[0].name]:inputs.signal},parameters:intent.parameters,initiator:actor,createdBy:actor,frozenRevisionRef:revisionRef(revisionSnapshot.recordId),frozenInputRefs:{[recipe.inputs[0].name]:inputReferencePins.find(pin=>pin.id===inputs.signal.id)!.revisionRef}};
  const frozen=await snapshots.capture({recordId:analysisRunId,schemaId:BASE+'analysis-run.schema.yaml',payload},actor,'derivation');
  await save(ctx,{recordId:analysisRunId,schemaId:BASE+'analysis-run.schema.yaml',payload:{...payload,frozenExecutionRef:revisionRef(frozen.recordId)}});
  const prior=object(entry.payload),refs=Array.isArray(prior[runList])?prior[runList]:[];
  await save(ctx,{...entry,payload:{...prior,[runList]:[...refs,{kind:'record',type:'analysis-run',id:analysisRunId}]}},entry);
  return {...(contextKey==='entryRef'?{entryId:entry.recordId}:{measurementId:entry.recordId}),analysisRunId,analysisRunRevisionId:frozen.recordId,revisionId,parameters:intent.parameters,engineRef:recipe.engineRef,sourceRunId:run.recordId,summary:'Save this integration with pinned inputs and settings. Running the reviewed integration is a separate explicit action.',recordFields:[{label:'Parameters',value:JSON.stringify(intent.parameters)},{label:'Original acquisition',value:pkg.recordId},{label:'Engine',value:recipe.engineRef.id}]};
 }
 const analysisRun=await read(ctx,actor,intent.analysisRunId,'analysis-run'),rp=object(analysisRun.payload);
 if(rp.status!=='succeeded'||!((object(entry.payload)[runList]??[]) as Array<{id:string}>).some(ref=>ref.id===analysisRun.recordId))throw new Error('Choose a successful analysis belonging to this entry.');
 const revision=await read(ctx,actor,object(rp.revisionRef).id,'analysis-revision'),binding=object(object(revision.payload).gcReview);
 if(object(binding[contextKey]).id!==entry.recordId||object(binding.methodRef).id!==method.recordId||object(binding.acquisitionPackageRef).id!==pkg.recordId)throw new Error('This analysis does not bind the current entry, method and acquisition package.');
 if(contextKey==='measurementRef')await verifyGcAnalysisSources(ctx,actor,{target:entry,run,method,pkg,contextKey,runList,sourceContext},revision);
 const artifactId=object(object(object(rp.outputManifest).artifactRefs)[recipe.outputs.peaks]).artifactRecordId;
 const artifact=await read(ctx,actor,artifactId,'analysis-output-artifact'),ap=object(artifact.payload);
 if(object(ap.runRef).id!==analysisRun.recordId||ap.name!==recipe.outputs.peaks)throw new Error('The peak table belongs to another analysis.');
 let value=ap.inlineValue;
 if(value===undefined){await read(ctx,actor,object(ap.dataReferenceRef).id,'data-reference');value=(await getAnalysisArtifactContent(ctx,artifact.recordId)).content;}
 const rows=object(value).rows;
 const peak=Array.isArray(rows)?rows.find(row=>object(row)[recipe.peakFields.id]===intent.peak):undefined;
 if(!peak||typeof object(peak)[recipe.peakFields.rt]!=='number')throw new Error('The selected peak has no measured retention time in this analysis.');
 const ref=object(intent.compoundRef);
 if(!String(ref.id).startsWith(`${ref.namespace}:`))throw new Error('The compound identifier does not match its ontology.');
 const prior=object(method.payload),analysis=object(prior.analysis),assignments=Array.isArray(analysis.compound_assignments)?analysis.compound_assignments:[];
 const retained=assignments.filter(a=>object(object(a).provenance).source_peak_label!==String(intent.peak)||object(object(object(a).provenance).source_run_ref).id!==analysisRun.recordId);
 const assignment={label:ref.label,compound_ref:ref,expected_rt_min:object(peak)[recipe.peakFields.rt],rt_window_min:intent.rtWindowMin,...recipe.assignmentDefaults,
  provenance:{entered_by:{kind:'record',type:'user',id:actor},recorded_at:now(),source_run_ref:{kind:'record',type:'analysis-run',id:analysisRun.recordId},source_peak_label:String(intent.peak),source_peak_artifact_ref:{kind:'record',type:'analysis-output-artifact',id:artifact.recordId}}};
 await save(ctx,{...method,payload:{...prior,analysis:{...analysis,compound_assignments:[...retained,assignment]}}},method);
 const namedRevision=await gcRevisions(ctx,actor,now).capture((await ctx.store.get(method.recordId))!,actor,'derivation');
 return {...(contextKey==='entryRef'?{entryId:entry.recordId}:{measurementId:entry.recordId}),methodRevisionId:namedRevision.recordId,methodId:method.recordId,analysisRunId:analysisRun.recordId,assignment,peakIndex:Array.isArray(rows)?rows.indexOf(peak):-1,summary:'Review the provisional peak identity against its measured retention time.',recordFields:[{label:'Compound',value:String(ref.label)+' · '+String(ref.id)},{label:'Measured retention time',value:String(object(peak)[recipe.peakFields.rt])+' min'},{label:'Matching window',value:String(intent.rtWindowMin)+' min'},{label:'Producing artifact',value:artifact.recordId}]};
}

type RefLike={kind:'ontology';id:string;namespace:string;label:string;uri?:string};
/**
 * Stage 3/4 of the standard review — keep the identification draft, or approve
 * the quantitative calibration.
 *
 * Identity assignment writes the working method's `analysis.compound_assignments`
 * (the declared home for FAME identities). The compound library is DECLARED
 * DATA: this handler never invents an identity, never infers elution order, and
 * never records an unresolved component as zero — components that cannot be
 * determined are written to `analysis.standard.unavailable` with their reason.
 *
 * Calibration approval records the stock concentration, certificate provenance
 * and dilution arithmetic. A missing input stays absent; nothing defaults to
 * zero and no quantity is derived here.
 */
/** Build the drafted assignment rows for one identified peak (declared data only). */
/** Validate a declared co-eluting group and return the stored shape. */
function normalizeGroup(raw:unknown):{id:string;basis:string;members:Array<Record<string,unknown>>;label:string}{
 const group=object(raw)
 const basis=String(group.basis??'')
 if(!['unresolved','declared-fraction'].includes(basis))throw new Error(`Unknown group basis: ${basis||'(absent)'}`)
 const members=(Array.isArray(group.members)?group.members:[]).map(object)
 if(members.length<2)throw new Error('A co-eluting group needs at least two declared members.')
 const labels:string[]=[]
 const identities=new Set<string>()
 const out:Array<Record<string,unknown>>=[]
 for(const member of members){
  const ref=object(member.compoundRef) as unknown as RefLike
  if(!String(ref.id).startsWith(`${ref.namespace}:`))throw new Error(`Group member ${String(ref.id)} does not match namespace ${String(ref.namespace)}.`)
  if(identities.has(String(ref.id)))throw new Error('A co-eluting group must contain distinct compound identities.');identities.add(String(ref.id))
  const fraction=member.declaredFraction===undefined?undefined:Number(member.declaredFraction)
  if(basis==='unresolved'&&fraction!==undefined)throw new Error('A group with basis "unresolved" cannot carry declared fractions — use basis "declared-fraction" or omit them.')
  if(basis==='declared-fraction'&&!(typeof fraction==='number'&&fraction>0&&fraction<=1))throw new Error(`Group member ${String(ref.label)} needs a declared fraction between 0 and 1.`)
  labels.push(String(ref.label))
  out.push({compound_ref:{kind:'ontology',id:String(ref.id),namespace:String(ref.namespace),label:String(ref.label),...(ref.uri?{uri:ref.uri}:{})},...(fraction!==undefined?{declared_fraction:fraction}:{})})
 }
 if(basis==='declared-fraction'){
  const total=out.reduce((sum,member)=>sum+Number(member.declared_fraction),0)
  if(Math.abs(total-1)>1e-6)throw new Error(`Declared group fractions must sum to 1 (got ${total.toFixed(6)}).`)
 }
 const id=String(group.id??'').trim()||`GRP-${contentHash({basis,members:out}).slice(0,20).toUpperCase()}`
 return {id,basis,members:out,label:String(group.label??`${labels.join(' + ')} (co-eluting)`)}
}

function draftAssignments(actor:string,now:()=>string,intent:Record<string,unknown>,existing:Array<Record<string,unknown>>,assignments:Array<unknown>,measuredRt:Map<string,number>=new Map(),peakArtifactId:string=''){
 const declared=Array.isArray(intent.assignments)?intent.assignments:[];
 const peaks=new Set<number>();
 const drafted:Array<Record<string,unknown>>=[];
 const replacedPeakLabels=new Set<string>();
 const sameRun=(candidate:Record<string,unknown>)=>!intent.analysisRunId||object(object(candidate.provenance).source_run_ref).id===intent.analysisRunId;
 for(const peak of (Array.isArray(intent.unassignedPeaks)?intent.unassignedPeaks:[]) as number[]){
  if(!intent.analysisRunId||!measuredRt.has(String(peak)))throw new Error('Clearing an identity requires a measured peak in the selected integration.');
  if(declared.some(raw=>Number(object(raw).peak)===peak))throw new Error('A peak cannot be assigned and cleared in the same review.');
  replacedPeakLabels.add(String(peak));
 }
 for(const raw of declared){
  const entry=object(raw),peak=Number(entry.peak);
  if(!Number.isInteger(peak)||peak<1)throw new Error('Each assignment needs its measured peak number.');
  if(peaks.has(peak))throw new Error(`${entry.group?'Group':'Compound'} for peak ${peak} is declared twice in one draft.`);
  peaks.add(peak);
  const group=entry.group!==undefined?normalizeGroup(entry.group):null;
  const ref=object(entry.compoundRef) as unknown as RefLike;
  if(!group&&!String(ref.id).startsWith(`${ref.namespace}:`))throw new Error(`Compound ${String(ref.id)} does not match namespace ${String(ref.namespace)}.`);
  const state=String(entry.assignmentState??'provisional');
  if(!['verified','provisional'].includes(state))throw new Error(`Unknown assignment state: ${state}`);
  const peakLabel=String(peak);
  replacedPeakLabels.add(peakLabel);
  const prior=existing.find(candidate=>sameRun(candidate)&&String(object(object(candidate).provenance).source_peak_label)===peakLabel);
  const measuredRow=measuredRt.has(peakLabel)
  const measured=measuredRow?Number(measuredRt.get(peakLabel)):entry.measuredRtMin!==undefined?Number(entry.measuredRtMin):Number(object(prior).expected_rt_min);
  const window=entry.rtWindowMin!==undefined?Number(entry.rtWindowMin):Number(object(prior).rt_window_min);
  drafted.push({
   label:group?group.label:String(ref.label),
   ...(group?{group:{id:group.id,basis:group.basis,members:group.members}}:{compound_ref:{kind:'ontology',id:String(ref.id),namespace:String(ref.namespace),label:String(ref.label),...(ref.uri?{uri:ref.uri}:{})}}),
   ...(Number.isFinite(measured)?{expected_rt_min:measured}:{}),
   ...(Number.isFinite(window)&&window>0?{rt_window_min:window}:{}),
   assignment_state:state,
   ...(entry.evidence?{reporting_basis_ref:{kind:'ontology',id:'FAME-LOCAL:evidence-note',namespace:'FAME-LOCAL',label:String(entry.evidence)}}:object(prior).reporting_basis_ref?{reporting_basis_ref:object(prior).reporting_basis_ref}:{}),
   provenance:{
    entered_by:{kind:'record',type:'user',id:actor},
    recorded_at:now(),
    ...(intent.analysisRunId?{source_run_ref:{kind:'record',type:'analysis-run',id:String(intent.analysisRunId)}}:{}),
    ...(peakArtifactId?{source_peak_artifact_ref:{kind:'record',type:'analysis-output-artifact',id:peakArtifactId}}:{}),
    source_peak_label:peakLabel,
   },
  });
 }
 void assignments;
 // Retain every pre-existing assignment this draft did not re-declare.
 const retained=existing.filter(candidate=>!sameRun(candidate)||!replacedPeakLabels.has(String(object(object(candidate).provenance).source_peak_label)));
 return [...retained,...drafted];
}

/** Apply naming rules equally to a private draft and to a deliberately saved method. */
export function projectGcIdentities(actor:string,now:()=>string,intent:Record<string,unknown>,analysis:Record<string,unknown>,measuredRt:Map<string,number>,peakArtifactId:string){
 const assignments=(Array.isArray(analysis.compound_assignments)?analysis.compound_assignments:[]) as Array<Record<string,unknown>>;
 const declared=Array.isArray(intent.assignments)?intent.assignments:[];
 const merging=declared.length>0||(Array.isArray(intent.unassignedPeaks)&&intent.unassignedPeaks.length>0);
 if(intent.operation==='identify-gc-standard'&&!merging&&intent.unavailable===undefined)throw new Error('An identification draft needs assignments, explicit measured peaks to clear or a declared unavailable component.');
 const merged=merging?draftAssignments(actor,now,intent,assignments,assignments,measuredRt,peakArtifactId):assignments;
 const unavailable=Array.isArray(intent.unavailable)?intent.unavailable:Array.isArray(object(analysis.standard).unavailable)?object(analysis.standard).unavailable as unknown[]:[];
 const standard:Record<string,unknown>={...(object(analysis.standard)),...(intent.libraryId?{libraryId:String(intent.libraryId)}:{}),...(intent.elutionOrderAssumption?{elutionOrderAssumption:String(intent.elutionOrderAssumption)}:{})};
 if(intent.unavailable!==undefined)standard.unavailable=unavailable;
 return {merged, unavailable, standard};
}

export async function stageGcStandardIdentities(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string,adoption?:Record<string,unknown>){
 const method=await read(ctx,actor,intent.methodId,'gc-method');
 if(intent.operation==='identify-gc-standard'&&intent.analysisRunId){
  const run=await read(ctx,actor,intent.analysisRunId,'analysis-run'),revision=await read(ctx,actor,object(object(run.payload).revisionRef).id,'analysis-revision'),binding=object(object(revision.payload).gcReview);
  // Older callers supplied the method and integration only. Resolve their
  // acquisition from the producing revision, preserving peak-only history.
  const selected=intent.measurementId||intent.entryId?intent:binding.measurementRef?{...intent,measurementId:object(binding.measurementRef).id}:{...intent,entryId:object(binding.entryRef).id};
  const context=await gcReviewContext(ctx,actor,selected);
  if(context.method.recordId!==method.recordId||object(binding.methodRef).id!==method.recordId||object(binding[context.contextKey]).id!==context.target.recordId||object(binding.acquisitionPackageRef).id!==context.pkg.recordId||object(run.payload).status!=='succeeded'||!((object(context.target.payload)[context.runList]??[]) as Array<{id:string}>).some(ref=>ref.id===run.recordId))throw new Error('Choose a successful integration belonging to this acquisition and method.');
  if(context.contextKey==='measurementRef')await verifyGcAnalysisSources(ctx,actor,context,revision);
 }
 // The measured peaks of the reviewed integration: their exact retention times
 // and the artifact that produced them. Naming is anchored to MEASURED values,
 // never to a number typed into the form (and never to the preview).
 let peakArtifactId=''
 const measuredRt=new Map<string,number>()
 if(intent.analysisRunId){
  const run=await read(ctx,actor,intent.analysisRunId,'analysis-run')
  const refs=object(object(run.payload).outputManifest).artifactRefs
  const {recipe}=gcReviewPolicy()
  peakArtifactId=String(object(object(refs)[recipe.outputs.peaks]).artifactRecordId??'')
  if(peakArtifactId){
   const artifact=await read(ctx,actor,peakArtifactId,'analysis-output-artifact')
   const ap=object(artifact.payload)
   if(object(ap.runRef).id!==intent.analysisRunId||ap.name!==recipe.outputs.peaks)throw new Error('The measured peak table belongs to another integration.');
   const value=ap.inlineValue!==undefined?ap.inlineValue:(await getAnalysisArtifactContent(ctx,artifact.recordId)).content
   for(const row of (Array.isArray(object(value).rows)?object(value).rows:[]) as Array<Record<string,unknown>>){
    const id=row[recipe.peakFields.id],rt=row[recipe.peakFields.rt]
    if(id!==undefined&&typeof rt==='number')measuredRt.set(String(id),rt)
   }
  }
 }
 const prior=object(method.payload),analysis=object(prior.analysis);
 const {merged, unavailable, standard}=projectGcIdentities(actor,now,intent,analysis,measuredRt,peakArtifactId);
 if(intent.operation==='identify-gc-standard'){
  await save(ctx,{...method,payload:{...prior,analysis:{...analysis,compound_assignments:merged,standard}}},method);
  const revision=await gcRevisions(ctx,actor,now).capture((await ctx.store.get(method.recordId))!,actor,'derivation');
  // ONE accepted save may also finish the standard: the completion is folded
  // into the same act so the scientist never meets a fifth gate for the same
  // decision. The completion's own policy checks still run (minimum named
  // peaks, artifact correspondence, the unassigned explanation).
  let completion:Record<string,unknown>|undefined;
  const complete=object(intent.complete);
  if(intent.complete!==undefined&&intent.complete!==null){
   const targetId=String(intent.measurementId??'');
   if(!targetId)throw new Error('Finishing the standard needs its measurement reference.');
   if(!intent.analysisRunId)throw new Error('Finishing the standard needs the successful integration it was reviewed from.');
   const reason=String(complete.unassignedReason??'');
   completion=await stageGcCompletion(ctx,actor,{operation:'finish-gc-review',measurementId:targetId,analysisRunId:String(intent.analysisRunId),...(intent.requestId?{requestId:String(intent.requestId)}:{}),...(reason?{unassignedReason:reason}:{})},now,adoption) as Record<string,unknown>;
  }
  const namedCount=intent.analysisRunId?merged.filter(item=>object(object(item.provenance).source_run_ref).id===intent.analysisRunId).length:merged.length;
  return {methodId:method.recordId,methodRevisionId:revision.recordId,...(intent.libraryId?{libraryId:String(intent.libraryId)}:{}),assignmentCount:namedCount,unavailableCount:unavailable.length,...(completion?{completion}:{}),summary:completion?`Save ${namedCount} named peak(s) and finish this standard review.`:`Save the identification draft: ${namedCount} assigned peak(s), ${unavailable.length} declared unavailable.`,recordFields:[{label:'Library',value:String(intent.libraryId??'none declared')},{label:'Assignments',value:String(namedCount)},{label:'Unavailable components',value:(unavailable as Array<Record<string,unknown>>).map(item=>String(object(item).label)).join(', ')||'none'},{label:'Working method',value:method.recordId}]};
 }
 const stock=object(intent.stock),concentration=object(stock.concentration);
 if(!concentration.unit)throw new Error('The certified stock concentration needs a unit.');
 if(!(Number(concentration.value)>0))throw new Error('The certified stock concentration must be a positive number.');
 const dilution=stock.dilutionFactor!==undefined?Number(stock.dilutionFactor):undefined;
 if(dilution!==undefined&&!(dilution>0))throw new Error('The dilution factor must be positive.');
 const calibration={stock:{concentration:{value:Number(concentration.value),unit:String(concentration.unit)},fractionBasis:String(stock.fractionBasis),...(stock.lot?{lot:String(stock.lot)}:{}),...(stock.certificate?{certificate:String(stock.certificate)}:{}),...(dilution!==undefined?{dilution_factor:dilution}:{})},...(stock.scope?{scope:String(stock.scope)}:{})};
 const calibratedStandard={...standard,calibration,approvedAt:now(),approvedBy:actor};
 await save(ctx,{...method,payload:{...prior,analysis:{...analysis,compound_assignments:merged,calibration,standard:calibratedStandard}}},method);
 const revision=await gcRevisions(ctx,actor,now).capture((await ctx.store.get(method.recordId))!,actor,'derivation');
 return {methodId:method.recordId,methodRevisionId:revision.recordId,libraryId:String(intent.libraryId),assignmentCount:merged.length,summary:'Approve the quantitative calibration for its stated scope.',recordFields:[{label:'Stock',value:`${Number(concentration.value)} ${String(concentration.unit)}`},{label:'Basis',value:String(stock.fractionBasis)},{label:'Dilution factor',value:String(dilution??'none')},{label:'Lot',value:String(stock.lot??'not recorded')},{label:'Assignments',value:String(merged.length)},{label:'Working method',value:method.recordId}]};
}

export async function readGcReview(ctx:ReadContext,actor:string,input:{entryId?:string;measurementId?:string}){
 const {target:entry,method,pkg,contextKey,runList}=await gcReviewContext(ctx,actor,input),{recipe,schema}=gcReviewPolicy(),runs=[];
 for(const ref of (object(entry.payload)[runList]??[]) as Array<{id:string}>){const run=await read(ctx,actor,ref.id,'analysis-run'),revision=await read(ctx,actor,object(object(run.payload).revisionRef).id,'analysis-revision');if(object(object(object(revision.payload).gcReview)[contextKey]).id===entry.recordId)runs.push({recordId:run.recordId,status:object(run.payload).status,title:object(run.payload).title})}
 return {entry,method,package:pkg,runs,sourceContext:object(object(entry.payload).gcSourceContext),policy:{areaUnits:gcAnalysisPolicy().areaUnits,areaRejectField:gcAnalysisPolicy().areaRejectField,title:recipe.title,methodNotes:recipe.methodNotes,parameterSchema:schema.$defs.parameters,assignmentSchema:schema.$defs.assignment,identitySearch:recipe.identitySearch,outputs:recipe.outputs,peakFields:recipe.peakFields,peakColumns:recipe.peakColumns}};
}
export function registerGcReviewRoutes(app:FastifyInstance,ctx:AppContext){
 registerGcComparisonRoutes(app,ctx);
 registerGcReportRoutes(app,ctx);
 app.get<{Params:{runId:string;collectionId:string;revisionId:string}}>('/runs/:runId/gc-analysis/collections/:collectionId/revisions/:revisionId',async(request,reply)=>{
  reply.header('Cache-Control','no-store');
  const actor=await ctx.localIdentityService.resolveRequestUser(request);
  if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  const {runId,collectionId,revisionId}=request.params;
  try{return await readGcSelectedCollection(ctx,actor.userId,runId,collectionId,revisionId)}
  catch(error){return reply.code(404).send({error:'GC_COLLECTION_UNAVAILABLE',message:(error as Error).message})}
 });
 app.get<{Params:{runId:string};Querystring:{view?:string}}>('/runs/:runId/gc-analysis',async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{const view=request.query.view;if(view==='sources'||view==='standards')return await readGcSourceOptions(ctx,actor.userId,request.params.runId,view);return await readGcAnalysisView(ctx,actor.userId,request.params.runId)}catch(error){return reply.code(404).send({error:'GC_ANALYSIS_UNAVAILABLE',message:(error as Error).message})}});
 for(const [path,key] of [['entries','entryId'],['measurements','measurementId']] as const)app.get<{Params:{id:string}}>(`/gc-review/${path}/:id`,async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{return await readGcReview(ctx,actor.userId,{[key]:request.params.id})}catch(error){return reply.code(404).send({error:'GC_REVIEW_UNAVAILABLE',message:(error as Error).message})}});
 app.get<{Params:{runId:string}}>('/runs/:runId/gc-review',async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{return await readGcRunReview(ctx,actor.userId,request.params.runId)}catch(error){return reply.code(404).send({error:'GC_REVIEW_UNAVAILABLE',message:(error as Error).message})}});
}
