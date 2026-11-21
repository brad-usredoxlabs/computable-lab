import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import {object,contentHash,revisionRef} from '../revisions/RecordRevisionService.js';
import {packageAnalysisInputs} from '../storage/acquisitionPackage.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {gcAnalysisPolicy,stageGcAnalysis,normalizeGcThreshold,readGcAnalysisView} from './GcAnalysis.js';
import {AnalysisService} from './analysisService.js';
import {gcReviewContext,gcWorkflowPolicy,gcRevisions,stageGcAttachment,stageGcCompletion,readGcRunReview,verifyGcAnalysisSources} from './GcWorkflow.js';

const BASE='https://computable-lab.com/schema/computable-lab/';
const SCHEMA=BASE+'workflow/gc-review.schema.yaml';
export function gcReviewPolicy(){
 const recipe=parse(readFileSync(new URL('../../../'+gcWorkflowPolicy().integrationRecipe,import.meta.url),'utf8'));
 const schema=parse(readFileSync(new URL('../../../schema/workflow/gc-review.schema.yaml',import.meta.url),'utf8'));
 return {recipe,schema};
}
async function read(ctx:AppContext,actor:string,id:unknown,kind?:string){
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
export async function stageGcReview(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const valid=ctx.validator.validate(intent,gcWorkflowPolicy().operationSchemas[String(intent.operation)]??SCHEMA);if(!valid.valid)throw new Error(`GC review: ${JSON.stringify(valid.errors)}`);
 if(['attach-gc-package','use-gc-package'].includes(String(intent.operation)))return stageGcAttachment(ctx,actor,intent,now);
 if(intent.operation==='finish-gc-review')return stageGcCompletion(ctx,actor,intent,now);
 intent=normalizeGcThreshold(intent);
 if(gcAnalysisPolicy().operations.includes(String(intent.operation)))return stageGcAnalysis(ctx,actor,intent,now);
 const {recipe,schema}=gcReviewPolicy(),{target:entry,run,method,pkg,contextKey,runList,sourceContext}=await gcReviewContext(ctx,actor,intent);
 if(intent.operation==='integrate-gc'){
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
  const revisionId=`ANREV-GC-${contentHash({recipeHash,engine:engine.recordId,method:methodSnapshot.recordId,entry:targetSnapshot.recordId,pkg:packageSnapshot.recordId}).slice(0,24).toUpperCase()}`;
  const revision={kind:'analysis-revision',id:revisionId,title:recipe.title,sdkVersion:recipe.sdkVersion,entryScript:recipe.entryScript,methodNotes:recipe.methodNotes,
   inputs:recipe.inputs,parameterSchema:schema.$defs.parameters,engineRef:{...recipe.engineRef,revisionRef:revisionRef(engine.recordId)},requiredCapabilities:recipe.requiredCapabilities,
   gcReview:{inputReferencePins,[contextKey]:{kind:'record',type:String(object(entry.payload).kind),id:entry.recordId,revisionRef:revisionRef(targetSnapshot.recordId)},...(Object.keys(sourceContext).length?{sourceContext}:{}),methodRef:{kind:'record',type:'gc-method',id:method.recordId,revisionRef:revisionRef(methodSnapshot.recordId)},acquisitionPackageRef:{kind:'record',type:'acquisition-package',id:pkg.recordId,revisionRef:revisionRef(packageSnapshot.recordId)},recipeHash,...(intent.areaReject?{areaReject:intent.areaReject}:{})}};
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

export async function readGcReview(ctx:AppContext,actor:string,input:{entryId?:string;measurementId?:string}){
 const {target:entry,method,pkg,contextKey,runList}=await gcReviewContext(ctx,actor,input),{recipe,schema}=gcReviewPolicy(),runs=[];
 for(const ref of (object(entry.payload)[runList]??[]) as Array<{id:string}>){const run=await read(ctx,actor,ref.id,'analysis-run'),revision=await read(ctx,actor,object(object(run.payload).revisionRef).id,'analysis-revision');if(object(object(object(revision.payload).gcReview)[contextKey]).id===entry.recordId)runs.push({recordId:run.recordId,status:object(run.payload).status,title:object(run.payload).title})}
 return {entry,method,package:pkg,runs,sourceContext:object(object(entry.payload).gcSourceContext),policy:{areaUnits:gcAnalysisPolicy().areaUnits,areaRejectField:gcAnalysisPolicy().areaRejectField,title:recipe.title,methodNotes:recipe.methodNotes,parameterSchema:schema.$defs.parameters,assignmentSchema:schema.$defs.assignment,identitySearch:recipe.identitySearch,outputs:recipe.outputs,peakFields:recipe.peakFields,peakColumns:recipe.peakColumns}};
}
export function registerGcReviewRoutes(app:FastifyInstance,ctx:AppContext){
 app.get<{Params:{runId:string}}>('/runs/:runId/gc-analysis',async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{return await readGcAnalysisView(ctx,actor.userId,request.params.runId)}catch(error){return reply.code(404).send({error:'GC_ANALYSIS_UNAVAILABLE',message:(error as Error).message})}});
 for(const [path,key] of [['entries','entryId'],['measurements','measurementId']] as const)app.get<{Params:{id:string}}>(`/gc-review/${path}/:id`,async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{return await readGcReview(ctx,actor.userId,{[key]:request.params.id})}catch(error){return reply.code(404).send({error:'GC_REVIEW_UNAVAILABLE',message:(error as Error).message})}});
 app.get<{Params:{runId:string}}>('/runs/:runId/gc-review',async(request,reply)=>{const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});try{return await readGcRunReview(ctx,actor.userId,request.params.runId)}catch(error){return reply.code(404).send({error:'GC_REVIEW_UNAVAILABLE',message:(error as Error).message})}});
}
