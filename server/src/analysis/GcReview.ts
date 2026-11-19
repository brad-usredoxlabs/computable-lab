import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {FastifyInstance} from 'fastify';
import type {AppContext} from '../server.js';
import type {RecordEnvelope} from '../store/types.js';
import {object,contentHash,RecordRevisionService,revisionRef} from '../revisions/RecordRevisionService.js';
import {packageAnalysisInputs} from '../storage/acquisitionPackage.js';
import {getAnalysisArtifactContent} from './analysisArtifactContent.js';
import {AnalysisService} from './analysisService.js';

const BASE='https://computable-lab.com/schema/computable-lab/';
const SCHEMA=BASE+'workflow/gc-review.schema.yaml';
export function gcReviewPolicy(){
 const recipe=parse(readFileSync(new URL('../../../config/analysis/gc-integration.yaml',import.meta.url),'utf8'));
 const schema=parse(readFileSync(new URL('../../../schema/workflow/gc-review.schema.yaml',import.meta.url),'utf8'));
 return {recipe,schema};
}
async function read(ctx:AppContext,actor:string,id:unknown,kind?:string){
 if(typeof id!=='string')throw new Error('A required GC reference is missing.');
 const record=await ctx.store.get(id);
 if(!record||kind&&object(record.payload).kind!==kind||ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'read',record))throw new Error(`GC source ${id} is unavailable.`);
 return record;
}
async function entryContext(ctx:AppContext,actor:string,entryId:unknown){
 const entry=await read(ctx,actor,entryId,'instrument-sequence-entry'),p=object(entry.payload);
 const run=await read(ctx,actor,object(p.runRef).id,'run');
 const method=await read(ctx,actor,object(p.gcMethodRef).id,'gc-method');
 const pkg=await read(ctx,actor,object(p.acquisitionPackageRef).id,'acquisition-package');
 if(object(object(pkg.payload).sourceRunRef).id!==run.recordId)throw new Error('The attached data belongs to another run.');
 return {entry,run,method,pkg};
}
async function save(ctx:AppContext,envelope:RecordEnvelope,before?:RecordEnvelope){
 const result=before?await ctx.store.update({envelope:{...before,...envelope}}):await ctx.store.create({envelope});
 if(!result.success)throw new Error(`GC review staging failed: ${JSON.stringify(result)}`);
}
export async function stageGcReview(ctx:AppContext,actor:string,intent:Record<string,unknown>,now:()=>string){
 const valid=ctx.validator.validate(intent,SCHEMA);if(!valid.valid)throw new Error(`GC review: ${JSON.stringify(valid.errors)}`);
 const {recipe,schema}=gcReviewPolicy(),{entry,run,method,pkg}=await entryContext(ctx,actor,intent.entryId);
 if(intent.operation==='integrate-gc'){
  for(const file of (object(pkg.payload).files??[]) as Array<{dataReferenceRef:{id:string}}>)await read(ctx,actor,file.dataReferenceRef.id,'data-reference');
  const inputs=await packageAnalysisInputs(ctx,pkg.recordId);
  await read(ctx,actor,inputs.signal.id,'data-reference');
  await read(ctx,actor,recipe.engineRef.id,'analysis-engine');
  await new AnalysisService(ctx).resolveEngineRecord(recipe.engineRef);
  const snapshots=new RecordRevisionService(ctx.store,now);
  const engine=await snapshots.capture(await read(ctx,actor,recipe.engineRef.id,'analysis-engine'),actor,'research-use');
  const methodSnapshot=await snapshots.capture(method,actor,'research-use');
  const recipeHash=contentHash({recipe,parametersSchema:schema.$defs.parameters});
  const revisionId=`ANREV-GC-${contentHash({recipeHash,engine:engine.recordId,method:methodSnapshot.recordId,entry:entry.recordId,pkg:pkg.recordId}).slice(0,24).toUpperCase()}`;
  const revision={kind:'analysis-revision',id:revisionId,title:recipe.title,sdkVersion:recipe.sdkVersion,entryScript:recipe.entryScript,methodNotes:recipe.methodNotes,
   inputs:recipe.inputs,parameterSchema:schema.$defs.parameters,engineRef:{...recipe.engineRef,revisionRef:revisionRef(engine.recordId)},requiredCapabilities:recipe.requiredCapabilities,
   gcReview:{entryRef:{kind:'record',type:'instrument-sequence-entry',id:entry.recordId},methodRef:{kind:'record',type:'gc-method',id:method.recordId,revisionRef:revisionRef(methodSnapshot.recordId)},acquisitionPackageRef:{kind:'record',type:'acquisition-package',id:pkg.recordId},recipeHash}};
  if(!await ctx.store.get(revisionId))await save(ctx,{recordId:revisionId,schemaId:BASE+'analysis-revision.schema.yaml',payload:revision});
  const analysisRunId=`ANR-GC-${contentHash(intent.requestId).slice(0,24).toUpperCase()}`;
  await save(ctx,{recordId:analysisRunId,schemaId:BASE+'analysis-run.schema.yaml',payload:{kind:'analysis-run',id:analysisRunId,title:`GC review · ${object(entry.payload).sampleName??object(pkg.payload).title}`,revisionRef:{kind:'record',type:'analysis-revision',id:revisionId},status:'queued',inputs:{[recipe.inputs[0].name]:inputs.signal},parameters:intent.parameters,initiator:actor}});
  const prior=object(entry.payload),refs=Array.isArray(prior.analysisRunRefs)?prior.analysisRunRefs:[];
  await save(ctx,{...entry,payload:{...prior,analysisRunRefs:[...refs,{kind:'record',type:'analysis-run',id:analysisRunId}]}},entry);
  return {entryId:entry.recordId,analysisRunId,revisionId,parameters:intent.parameters,engineRef:recipe.engineRef,sourceRunId:run.recordId};
 }
 const analysisRun=await read(ctx,actor,intent.analysisRunId,'analysis-run'),rp=object(analysisRun.payload);
 if(rp.status!=='succeeded'||!((object(entry.payload).analysisRunRefs??[]) as Array<{id:string}>).some(ref=>ref.id===analysisRun.recordId))throw new Error('Choose a successful analysis belonging to this entry.');
 const revision=await read(ctx,actor,object(rp.revisionRef).id,'analysis-revision'),binding=object(object(revision.payload).gcReview);
 if(object(binding.entryRef).id!==entry.recordId||object(binding.methodRef).id!==method.recordId||object(binding.acquisitionPackageRef).id!==pkg.recordId)throw new Error('This analysis does not bind the current entry, method and acquisition package.');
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
 return {entryId:entry.recordId,methodId:method.recordId,analysisRunId:analysisRun.recordId,assignment};
}

export function registerGcReviewRoutes(app:FastifyInstance,ctx:AppContext){
 app.get<{Params:{entryId:string}}>('/gc-review/entries/:entryId',async(request,reply)=>{
  const actor=await ctx.localIdentityService.resolveRequestUser(request);if(!actor.userId)return reply.code(401).send({error:'UNAUTHENTICATED'});
  try{
   const {entry,method,pkg}=await entryContext(ctx,actor.userId,request.params.entryId),{recipe,schema}=gcReviewPolicy();
   const runs=[];
   for(const ref of (object(entry.payload).analysisRunRefs??[]) as Array<{id:string}>){
    const run=await read(ctx,actor.userId,ref.id,'analysis-run'),revision=await read(ctx,actor.userId,object(object(run.payload).revisionRef).id,'analysis-revision');
    if(object(object(object(revision.payload).gcReview).entryRef).id===entry.recordId)runs.push({recordId:run.recordId,status:object(run.payload).status,title:object(run.payload).title});
   }
   return {entry,method,package:pkg,runs,policy:{title:recipe.title,methodNotes:recipe.methodNotes,parameterSchema:schema.$defs.parameters,assignmentSchema:schema.$defs.assignment,identitySearch:recipe.identitySearch,outputs:recipe.outputs,peakFields:recipe.peakFields,peakColumns:recipe.peakColumns}};
  }catch(error){return reply.code(404).send({error:'GC_REVIEW_UNAVAILABLE',message:(error as Error).message});}
 });
}
