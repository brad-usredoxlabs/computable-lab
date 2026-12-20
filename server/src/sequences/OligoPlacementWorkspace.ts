import {hasSequenceProjectScope,resolveSequenceProjects,sequenceProjectIds,sequenceProjectFields} from './SequenceProjectScope.js';
import type {AppContext} from '../server.js';
import type {SequenceService} from './SequenceService.js';
import {RecordRevisionService,object,revisionRef,withRecordLock,contentHash} from '../revisions/RecordRevisionService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {sequenceConfig,oligoPlacementAdapterHash} from './sequenceRuntime.js';
import {readSequenceArtifact} from './sequenceArtifacts.js';
import {validateBackbone,scorePlacement,comparePlacementOrientations,evaluatePlacementConstraints,type AlignmentRow,type Orientation,type PlacementPolicy,type ScoredOrientationRow,type OligoPlacementEvidence} from './oligoPlacement.js';
import {normalizeSequence,reverseComplement} from './sequenceEngine.js';
import {oligoPlacementEngineContract} from './oligoPlacementSemantics.js';
const common='https://computable-lab.com/schema/computable-lab/';
const bio='https://computable-lab.com/schema/bio/';
export class PlacementError extends Error {constructor(message:string,public status=422){super(message);}}
const fail=(message:string,status=422):never=>{throw new PlacementError(message,status);};

async function snapshot(service:SequenceService,ctx:AppContext,id:string) {
 const record=await service.read(id);
 if(object(record.payload).kind!=='record-revision')return {record,payload:object(record.payload),sourceId:record.recordId};
 const revision=await new RecordRevisionService(ctx.store).read({id});
 return {record,payload:object(revision.payload.snapshot),sourceId:revision.payload.sourceRecordId};
}
export async function placementBackbone(service:SequenceService,ctx:AppContext,id:string,dataRevision?:{id:string}) {
 service=service.forReading();
 const config=await sequenceConfig('oligo-placement');const run=await snapshot(service,ctx,id);
 if(run.payload.kind!=='analysis-run'||run.payload.status!=='succeeded')fail('Choose a successful saved alignment before comparing oligos.');
 const executed=object(run.payload.frozenExecutionRef).id;
 const sourcePlan=typeof executed==='string'?(await snapshot(service,ctx,executed)).payload:run.payload;
 const method=await snapshot(service,ctx,String(object(sourcePlan.frozenRevisionRef).id));
 if(object(method.payload.sequenceMethod).operation!==config.sourceOperation)fail('This comparison requires a saved MAFFT reference alignment.');
 const collection=await snapshot(service,ctx,String(object(object(sourcePlan.inputs).queries).id));
 const projectIds=sequenceProjectIds(hasSequenceProjectScope(sourcePlan)?sourcePlan:collection.payload),studyId=projectIds[0]??'';
 const artifact=(object(run.payload.outputManifest).artifacts as Array<Record<string,any>>|undefined)?.find(a=>a.dataKind==='alignment');
 if(!artifact)fail('The saved run has no reference alignment artifact.');
 const rows=await readSequenceArtifact(ctx,artifact!,async key=>{
  if(!dataRevision)return service.read(key);
  const frozen=await snapshot(service,ctx,dataRevision.id);if(frozen.sourceId!==key)fail('The frozen alignment artifact reference does not match its source.');
  return {recordId:key,schemaId:String(object(frozen.record.payload).sourceSchemaId),payload:frozen.payload};
 }) as AlignmentRow[];validateBackbone(rows);
 const alphabets=await sequenceConfig('alphabets');
 for(const row of rows){
  const source=await snapshot(service,ctx,row.revisionId);
  if(source.sourceId!==row.sequenceId||source.payload.kind!=='sequence'||alphabets[String(source.payload.alphabet)]?.family!==config.allowedFamily)fail('The fixed alignment must contain nucleotide references from the declared family.');
  if(String(source.payload.residues).toUpperCase()!==row.aligned.replaceAll('-','').toUpperCase())fail('A saved alignment row differs from its pinned sequence.');
 }
 return {...run,projectIds,studyId,rows,artifact:artifact!};
}
export async function placementResidues(sequence:Record<string,unknown>){
 const config=await sequenceConfig('oligo-placement');
 const alphabets=await sequenceConfig('alphabets');
 if(alphabets[String(sequence.alphabet)]?.family!==config.allowedFamily)fail('Select DNA bases for this fixed-backbone comparison.');
 const residues=normalizeSequence(String(sequence.residues),alphabets[config.policy.alphabet]);
 if(residues.length>config.maxOligoResidues)fail('The oligo exceeds the configured comparison length limit.');
 return residues;
}
async function oligoSource(service:SequenceService,ctx:AppContext,id:string) {
 const entry=await snapshot(service,ctx,id);const p=entry.payload;
 const sequence=p.kind==='oligo-spec'?await snapshot(service,ctx,String(object(p.sequenceRef).id)):entry;
 if(sequence.payload.kind!=='sequence')fail('Select a DNA sequence or DNA oligo for this comparison.');
 const residues=await placementResidues(sequence.payload);
 return {entry,sequence,residues,label:String(p.label??entry.sourceId),modifications:p.kind==='oligo-spec'?p.modifications??[]:[]};
}
export async function placementOptions(service:SequenceService,ctx:AppContext,alignmentId:string) {
 service=service.forReading();
 const config=await sequenceConfig('oligo-placement');const backbone=await placementBackbone(service,ctx,alignmentId);
 const limit=(await sequenceConfig('alignment')).catalogLimit;const candidates=[];const warnings:string[]=[];
 const referenceIds=new Set(backbone.rows.map(row=>row.sequenceId));
 for(const kind of ['oligo-spec','sequence']) {
  const records=await ctx.store.list({kind,limit:limit+1});if(records.length>limit)fail('The sequence catalog exceeds its configured review limit.');
  for(const record of records) {
   try{await service.read(record.recordId);}catch{continue;}
   const p=object(record.payload);
   if(kind==='sequence'&&config.excludeBackboneMembers&&referenceIds.has(record.recordId))continue;
   try {
    const source=await oligoSource(service,ctx,record.recordId);
    candidates.push({recordId:record.recordId,kind,label:source.label,residues:source.residues,length:source.residues.length,modifications:source.modifications});
   }catch(error){if((error as {status?:number}).status===403)continue;warnings.push(`Cannot use ${String(p.label??record.recordId)}: ${(error as Error).message}`);}
  }
 }
 const comparisons=[];
 for(const run of await ctx.store.list({kind:'analysis-run',limit})) {
  const p=object(run.payload);const sourceId=object(p.parameters).sourceAlignmentId;
  if(sourceId!==backbone.sourceId)continue;
  try{await service.read(run.recordId);comparisons.push({recordId:run.recordId,title:p.title,status:p.status});}catch{/* Inaccessible runs are absent from this list. */}
 }
 return {alignmentRunId:backbone.sourceId,studyId:backbone.studyId,config,semantics:oligoPlacementEngineContract(),candidates,comparisons,warnings};
}

/** Called by SequenceService inside the existing staged authoring adapter. Never executes a tool. */
export async function prepareOligoPlacement(service:SequenceService,ctx:AppContext,actor:string,req:Record<string,any>,hash:string,now:()=>string) {
 const config=await sequenceConfig('oligo-placement');const backbone=await placementBackbone(service,ctx,req.alignmentRef.id);
 const filing=await resolveSequenceProjects(service,req,backbone);
 if(req.oligos.length>config.maxOligos||config.uniqueOligos&&new Set(req.oligos.map((row:any)=>row.ref.id)).size!==req.oligos.length)fail('Choose each oligo once, within the configured selection limit.');
 const width=backbone.rows[0]!.aligned.length;
 if(width>config.maxAlignmentColumns||width*backbone.rows.length*req.oligos.length*2>config.maxComparisonCells)fail('This comparison exceeds the configured alignment workload limit. Select fewer oligos.');
 const endpointRef=await service.pin(req.endpointRef,['sequence-endpoint']);
 const endpoint=await snapshot(service,ctx,endpointRef.id);if(endpoint.payload.engine!==config.engine)fail('Select a MAFFT endpoint for fixed alignment comparison.');
 const alignmentRef=await service.pin(req.alignmentRef,['analysis-run']);
 const inputs:Record<string,{kind:'record';type:'record-revision';id:string}>={alignment:alignmentRef};
 const dataId=object(backbone.artifact.dataReferenceRef).id;
 if(typeof dataId==='string')inputs.alignmentData=await service.pin({id:dataId},['data-reference']);
 const selection=[];const oligos=[];
 for(const [index,choice] of req.oligos.entries()) {
  const source=await oligoSource(service,ctx,choice.ref.id);
  if(config.excludeBackboneMembers&&source.entry.payload.kind==='sequence'&&backbone.rows.some(row=>row.sequenceId===source.entry.sourceId))fail('Choose a primer or probe outside the fixed backbone members.');
  const input=`oligo_${index}`;const ref=await service.pin(choice.ref,['sequence','oligo-spec']);inputs[input]=ref;
  selection.push({input,recordId:source.entry.sourceId,label:source.label,role:choice.role});
  oligos.push({recordId:source.entry.sourceId,revisionRef:ref,kind:source.entry.payload.kind,label:source.label,role:choice.role,residues:source.residues,modifications:source.modifications});
 }
 const parameters={sourceAlignmentId:backbone.sourceId,selection,policy:config.policy};
 const validation=ctx.validator.validate(parameters,bio+'oligo-placement-parameters.schema.yaml');if(!validation.valid)fail(validation.errors?.map(e=>e.message).join('; ')??'Invalid comparison policy.');
 const method=await service.save({kind:'analysis-revision',id:`ANREV-${hash.slice(0,24)}`,title:req.label,entryScript:'# Registered fixed alignment comparison adapter.',sdkVersion:'0.1.0',sequenceMethod:{operation:config.operation,endpointRevisionRef:endpointRef,adapterSha256:await oligoPlacementAdapterHash()},parameterSchema:ctx.schemaRegistry.getById(bio+'oligo-placement-parameters.schema.yaml')!.schema},common+'analysis-revision.schema.yaml');
 const frozenRevisionRef=await service.pin({id:method.recordId},['analysis-revision']);
 const runId=`ANR-${hash.slice(0,24)}`;const at=now();
 const payload={kind:'analysis-run',projectIds:filing.projectIds,id:runId,title:req.label,status:'queued',revisionRef:{kind:'record',id:method.recordId,type:'analysis-revision'},frozenRevisionRef,inputs,parameters,initiator:actor,createdAt:at,updatedAt:at,createdBy:actor};
 const frozen=await new RecordRevisionService(ctx.store,now).capture({recordId:runId,schemaId:common+'analysis-run.schema.yaml',payload},actor,'research-use');
 const run=await service.save({...payload,frozenExecutionRef:revisionRef(frozen.recordId)},common+'analysis-run.schema.yaml');
 return {recordId:run.recordId,status:'queued',review:{alignmentRunId:backbone.sourceId,studyId:backbone.studyId,oligos,policy:config.policy,endpoint:{label:endpoint.payload.label,version:endpoint.payload.version,revisionRef:endpointRef}}};
}

export async function reopenPlacement(service:SequenceService,ctx:AppContext,id:string) {
 service=service.forReading();
 const run=await service.read(id);const p=object(run.payload);
 if(p.kind!=='analysis-run')fail('Select a saved oligo comparison.');
 const execution=await snapshot(service,ctx,String(object(p.frozenExecutionRef).id));
 if(execution.sourceId!==id||execution.payload.kind!=='analysis-run')fail('The saved comparison execution does not match its record.');
 const plan=execution.payload;
 const method=await snapshot(service,ctx,String(object(plan.frozenRevisionRef).id));const config=await sequenceConfig('oligo-placement');
 if(object(method.payload.sequenceMethod).operation!==config.operation)fail('This analysis is not an oligo comparison.');
 const inputs=object(plan.inputs);const dataRevision=object(inputs.alignmentData);
 const source=await placementBackbone(service,ctx,String(object(inputs.alignment).id),typeof dataRevision.id==='string'?{id:dataRevision.id}:undefined);
 const parameters=object(plan.parameters);const oligos=[];
 for(const row of parameters.selection as Array<Record<string,string>>){const input=object(inputs[row.input!]);const source=await oligoSource(service,ctx,String(input.id));oligos.push({recordId:row.recordId,revisionRef:input,kind:source.entry.payload.kind,label:row.label,role:row.role,residues:source.residues,modifications:source.modifications});}
 const artifact=(object(p.outputManifest).artifacts as Array<Record<string,any>>|undefined)?.find(a=>a.name===config.artifactName);
 const comparison=artifact?await readSequenceArtifact(ctx,artifact,key=>service.read(key)):null;
 const endpoint=await snapshot(service,ctx,String(object(object(method.payload.sequenceMethod).endpointRevisionRef).id));
 const filing=sequenceProjectFields(hasSequenceProjectScope(plan)?plan:source);
 // Hard-constraint status is evaluated from the saved artifact's own base maps
 // and gap evidence; an omitted policy field inherits the declared default.
 const constraints=comparison?evaluatePlacementConstraints(object(parameters.policy),(object(comparison).oligos??[]) as Array<OligoPlacementEvidence>):[];
 return {recordId:id,status:String(p.status),alignmentRunId:source.sourceId,projectIds:filing.projectIds,studyId:filing.studyId??'',review:{alignmentRunId:source.sourceId,studyId:source.studyId,oligos,policy:parameters.policy,endpoint:{label:endpoint.payload.label,version:endpoint.payload.version}},comparison,constraints};
}
export async function executePlacement(service:SequenceService,ctx:AppContext,actor:string,id:string) {
 return withRecordLock(ctx.store,`oligo-execution:${id}`,async()=>{
  await reopenPlacement(service,ctx,id);const record=await service.read(id);
  if(ctx.authorizationService&&!await ctx.authorizationService.canAccess(actor,'write',record))fail('Comparison execution access denied.',403);
  if(!['queued','succeeded'].includes(String(object(record.payload).status)))fail('Inspect the existing comparison attempt. A failed run needs a new reviewed attempt; a running run cannot be restarted.');
  const run=await new AnalysisRunner(ctx,undefined,undefined,ctx.authorizationService?actor:undefined).executeRun(id);
  return {recordId:run.recordId,status:run.status};
 });
}

/** Completion is read back from the authorized native artifact and frozen inputs.
 * Reuse the scorer to check every base, orientation and score; a succeeded flag
 * or browser callback alone is not scientific completion. */
export async function verifyPlacementResult(service:SequenceService,ctx:AppContext,id:string,alignmentRevisionId:string) {
 const saved=await reopenPlacement(service,ctx,id),run=await service.read(id),p=object(run.payload);
 const plan=(await snapshot(service,ctx,String(object(p.frozenExecutionRef).id))).payload;
 if(saved.status!=='succeeded'||object(object(plan.inputs).alignment).id!==alignmentRevisionId)fail('The comparison has not succeeded against the exact reviewed backbone.');
 if(contentHash(p.inputs)!==contentHash(plan.inputs)||contentHash(p.parameters)!==contentHash(plan.parameters)||contentHash(p.frozenRevisionRef)!==contentHash(plan.frozenRevisionRef))fail('The comparison execution changed after preparation.');
 const config=await sequenceConfig('oligo-placement'),refs=object(object(p.outputManifest).artifactRefs),artifact=await service.read(String(object(refs[config.artifactName]).artifactRecordId)),a=object(artifact.payload);
 if(a.kind!=='analysis-output-artifact'||a.name!==config.artifactName||object(a.runRef).id!==id)fail('The saved comparison artifact belongs to another run.');
 const comparison=await readSequenceArtifact(ctx,{...a,...(a.inlineValue!==undefined?{value:a.inlineValue}:{})},key=>service.read(key));
 if(contentHash(comparison)!==contentHash(saved.comparison))fail('The comparison manifest disagrees with its saved artifact.');
 const inputs=object(plan.inputs),data=object(inputs.alignmentData),backbone=await placementBackbone(service,ctx,alignmentRevisionId,typeof data.id==='string'?{id:data.id}:undefined);
 if(contentHash(comparison.backbone)!==contentHash(backbone.rows)||comparison.sourceAlignmentId!==backbone.sourceId||contentHash(comparison.policy)!==contentHash(object(plan.parameters).policy))fail('The saved comparison changed its fixed backbone or scoring policy.');
 const method=(await snapshot(service,ctx,String(object(plan.frozenRevisionRef).id))).payload,endpoint=(await snapshot(service,ctx,String(object(object(method.sequenceMethod).endpointRevisionRef).id))).payload;
 if(object(method.sequenceMethod).operation!==config.operation||!object(method.sequenceMethod).adapterSha256||endpoint.engine!==config.engine||!endpoint.version||!endpoint.executableSha256)fail('The comparison has no frozen MAFFT adapter and endpoint identity.');
 const alphabet=(await sequenceConfig('alphabets'))[comparison.policy.alphabet],width=backbone.rows[0]!.aligned.length,constraints:Array<ReturnType<typeof evaluatePlacementConstraints>[number]> =[];
 if(!Array.isArray(comparison.oligos)||comparison.oligos.length!==saved.review.oligos.length)fail('The comparison is missing reviewed oligos.');
 for(const [index,reviewed] of saved.review.oligos.entries()){
  const oligo=comparison.oligos[index];
  if(!oligo||oligo.recordId!==reviewed.recordId||oligo.revisionId!==reviewed.revisionRef.id||oligo.role!==reviewed.role||oligo.label!==reviewed.label||oligo.residues!==reviewed.residues||oligo.orientations?.length!==2)fail('The comparison disagrees with the pinned oligos or contextual roles.');
  // Constraint evidence is per oligo: rows from one oligo's orientations must
  // never leak into another oligo's evaluation (each oligo gets a fresh set).
  const constraintRows:ScoredOrientationRow[] =[];
  for(const [i,orientation] of (['as-supplied','reverse-complement'] as Orientation[]).entries()){
   const row=oligo.orientations[i],query=orientation==='as-supplied'?reviewed.residues:reverseComplement(reviewed.residues,alphabet);
   if(row.orientation!==orientation||row.residues!==query||row.aligned?.length!==width||row.coordinateMap?.length!==query.length)fail('An orientation lost original query bases or fixed alignment columns.');
   let last=0;
   const map=row.coordinateMap.map((entry:{oligoPosition:number;alignmentColumn:number|null},j:number)=>{
    const column=entry.alignmentColumn;
    if(entry.oligoPosition!==(i===0?j+1:query.length-j)||column!==null&&(!Number.isInteger(column)||column<=last||column>width||row.aligned[column-1]?.toUpperCase()!==query[j]))fail('An original oligo base mapping is inconsistent.');
    if(column!==null)last=column;return column;
   });
   const columns=new Set(map.filter((value:number|null)=>value!==null));
   for(let col=1;col<=width;col++)if(row.aligned[col-1]!=='-'&&!columns.has(col))fail('An orientation contains an unaccounted base.');
   const scores=backbone.rows.map(reference=>scorePlacement(reference,query,map,orientation,alphabet,comparison.policy as PlacementPolicy));
   if(contentHash(scores)!==contentHash(row.perReference)||row.score!==scores.reduce((n,score)=>n+score.score,0)||row.mappedBases!==columns.size||row.unmappedBases!==map.filter((column:number|null)=>column===null).length)fail('Saved comparison scores or base maps disagree with the frozen policy.');
   constraintRows.push({orientation,residues:query,perReference:scores});
  }
  // Post-run verification reads the recomputed base maps, never engine flags:
  // an active-constraint violation is concrete evidence, not a silent relaxation.
  // The oligo's as-given residues carry the violation base letters: the display
  // convention reports the original oligo base at the reported position.
  const evaluated=evaluatePlacementConstraints(comparison.policy as PlacementPolicy,[{recordId:oligo.recordId,label:oligo.label,role:oligo.role,residues:reviewed.residues,orientations:constraintRows}])[0]!;
  constraints.push(evaluated);
  if(oligo.preferredOrientation!==comparePlacementOrientations(oligo.orientations[0],oligo.orientations[1])||contentHash(oligo.perReference)!==contentHash(backbone.rows.map((reference,i)=>({referenceId:reference.sequenceId,preferredOrientation:comparePlacementOrientations(oligo.orientations[0].perReference[i],oligo.orientations[1].perReference[i])}))))fail('Saved orientation preference is inconsistent.');
 }
 return {...saved,artifactId:artifact.recordId,constraints};
}
