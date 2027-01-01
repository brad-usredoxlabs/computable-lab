import {alignmentEvidence} from './SequenceAnalysisInspection.js';
import {readConservationAlignment} from './ConservationWorkspace.js';
import {conservationPolicy} from './conservationCompute.js';
import {SequenceLibraryTaskService} from '../agent-runtime/SequenceLibraryTaskService.js';
import {libraryCatalog,inspectLibraryRecord,libraryReuseCandidates,libraryTargetSet} from './SequenceLibrary.js';
import {GenomicsContinuationService} from '../agent-runtime/GenomicsContinuationService.js';
import {SpecificityTaskService} from '../agent-runtime/SpecificityTaskService.js';
import {SpecificityError} from './specificityEvidence.js';
import {readSpecificityDecision} from './SpecificityWorkspace.js';
import {PrimerDesignTaskService} from '../agent-runtime/PrimerDesignTaskService.js';
import {PrimerDesignError} from './primerDesign.js';
import {readPrimerDecision} from './PrimerDesignWorkspace.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppContext } from '../server.js';
import type { ToolRegistry } from '../ai/ToolRegistry.js';
import { SequenceService, SequenceError } from './SequenceService.js';
import { sequenceConfig, SEQUENCE_SCHEMA, binaryHash } from './sequenceRuntime.js';
import { fetchSequenceSource } from './sequenceSources.js';
import { alignmentCatalog, reopenAlignment } from './AlignmentWorkspace.js';
import {placementOptions,reopenPlacement,executePlacement,PlacementError} from './OligoPlacementWorkspace.js';
import { ingestOligoOrder, aiReadOligoOrder } from './oligoOrder.js';
import type { OligoAiReadClient } from './oligoOrderAiRead.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import {DnaAlignmentTaskService} from '../agent-runtime/DnaAlignmentTaskService.js';
import {OligoComparisonTaskService} from '../agent-runtime/OligoComparisonTaskService.js';
import {ConservationTaskService} from '../agent-runtime/ConservationTaskService.js';
import {ConservationError,readConservationSet} from './ConservationWorkspace.js';
import {taskRoot} from '../agent-runtime/WorkspaceTaskEntry.js';
import {AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
export function registerSequenceRoutes(app:FastifyInstance,ctx:AppContext,registry:ToolRegistry,options:{ getAiDeps?:()=>{ llmClient:OligoAiReadClient; model?:string }|undefined }={}) {
 async function actor(request:FastifyRequest) { const user=await ctx.localIdentityService.resolveRequestUser(request);if(!user.userId)throw new SequenceError('Select or sign in as a user.',401);return user.userId; }
 const handle=(fn:(request:FastifyRequest)=>Promise<unknown>)=>async(request:FastifyRequest,reply:import('fastify').FastifyReply)=>{
  try{return await fn(request);}catch(err){reply.status(err instanceof SequenceError||err instanceof PlacementError||err instanceof PrimerDesignError||err instanceof SpecificityError||err instanceof ConservationError||err instanceof AgentRuntimeError?err.status:422);return {error:'SEQUENCE_ACTION_FAILED',message:(err as Error).message,...(err instanceof SequenceError&&err.runId?{runId:err.runId,runStatus:err.runStatus}:{})};}
 };
 app.post('/sequences/library/reuse',handle(async request=>libraryReuseCandidates(ctx,await actor(request),object(request.body).sequences as Array<Record<string,unknown>>,typeof object(request.body).sourceText==='string'?{text:String(object(request.body).sourceText),name:String(object(request.body).sourceName??'')}:undefined)));
 app.get('/sequences/library',handle(async request=>{const q=request.query as {project?:string;scope?:string};return libraryCatalog(ctx,await actor(request),q.scope==='all'?undefined:q.project?[q.project]:[])}));
 app.get('/sequences/library/record/:id',handle(async request=>inspectLibraryRecord(ctx,await actor(request),(request.params as {id:string}).id)));
 app.get('/sequences/library/target-set/:id',handle(async request=>{const q=request.query as {revision?:string};return libraryTargetSet(ctx,await actor(request),(request.params as {id:string}).id,typeof q.revision==='string'&&q.revision?q.revision:undefined)}));
 app.post('/sequences/library/task/:id/fetch',handle(async request=>new SequenceLibraryTaskService(ctx,taskRoot(ctx),await actor(request)).fetch((request.params as {id:string}).id,request.body,registry)));
 app.post('/sequences/library/task/:id/search',handle(async request=>new SequenceLibraryTaskService(ctx,taskRoot(ctx),await actor(request)).searches().search((request.params as {id:string}).id,request.body,registry)));
 app.get('/sequences/library/task/:id/searches',handle(async request=>new SequenceLibraryTaskService(ctx,taskRoot(ctx),await actor(request)).searches().searchEvidence((request.params as {id:string}).id)));
 app.post('/sequences/alignment/task/:id/search',handle(async request=>new DnaAlignmentTaskService(ctx,taskRoot(ctx),await actor(request)).searches().search((request.params as {id:string}).id,request.body,registry)));
 app.get('/sequences/alignment/task/:id/searches',handle(async request=>new DnaAlignmentTaskService(ctx,taskRoot(ctx),await actor(request)).searches().searchEvidence((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/journey/:id',handle(async request=>new GenomicsContinuationService(ctx,taskRoot(ctx),await actor(request)).inspect((request.params as {id:string}).id,(request.query as {task:string}).task)));
 app.post('/sequences/journey/:id/continue',handle(async request=>new GenomicsContinuationService(ctx,taskRoot(ctx),await actor(request)).continue((request.params as {id:string}).id,request.body)));
 app.get('/sequences/specificity/task/:id/source',handle(async request=>new SpecificityTaskService(ctx,taskRoot(ctx),await actor(request)).source((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/specificity/task/:id/result',handle(async request=>new SpecificityTaskService(ctx,taskRoot(ctx),await actor(request)).result((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/specificity/task/:id/collection',handle(async request=>new SpecificityTaskService(ctx,taskRoot(ctx),await actor(request)).collection((request.params as {id:string}).id,(request.query as {record:string}).record)));
 app.get('/sequences/specificity/decision/:id',handle(async request=>readSpecificityDecision(new SequenceService(ctx,await actor(request)),ctx,(request.params as {id:string}).id)));
 app.get('/sequences/design/task/:id/source',handle(async request=>new PrimerDesignTaskService(ctx,taskRoot(ctx),await actor(request)).source((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/design/task/:id/result',handle(async request=>new PrimerDesignTaskService(ctx,taskRoot(ctx),await actor(request)).result((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/design/decision/:id',handle(async request=>readPrimerDecision(new SequenceService(ctx,await actor(request)),ctx,(request.params as {id:string}).id)));
 app.get('/sequences/oligo-placement/options',handle(async request=>{const user=await actor(request);const query=request.query as {alignment?:string};if(!query.alignment)throw new SequenceError('Choose a saved reference alignment.');return placementOptions(new SequenceService(ctx,user),ctx,query.alignment);}));
  app.get('/sequences/regions/task/:id/source',handle(async request=>new ConservationTaskService(ctx,taskRoot(ctx),await actor(request)).source((request.params as {id:string}).id,(request.query as {action?:string}).action)));
  app.get('/sequences/regions/task/:id/searches',handle(async request=>new ConservationTaskService(ctx,taskRoot(ctx),await actor(request)).searchEvidence((request.params as {id:string}).id,(request.query as {action?:string}).action)));
  app.post('/sequences/regions/task/:id/preview',handle(async request=>new ConservationTaskService(ctx,taskRoot(ctx),await actor(request)).preview((request.params as {id:string}).id,request.body)));
  app.post('/sequences/regions/task/:id/search',handle(async request=>new ConservationTaskService(ctx,taskRoot(ctx),await actor(request)).search((request.params as {id:string}).id,request.body,registry)));
  app.get('/sequences/regions/:id',handle(async request=>{const saved=await readConservationSet(new SequenceService(ctx,await actor(request)),ctx,(request.params as {id:string}).id);return {recordId:saved.sourceId,...saved.payload,declaration:saved.declaration,intervals:saved.intervals,dependencyReview:saved.dependencyReview}}));
 app.get('/sequences/oligo-placement/task/:id/backbone',handle(async request=>new OligoComparisonTaskService(ctx,taskRoot(ctx),await actor(request)).backbone((request.params as {id:string}).id,(request.query as {action?:string}).action)));
 app.get('/sequences/oligo-placement/:id',handle(async request=>{const user=await actor(request);return reopenPlacement(new SequenceService(ctx,user),ctx,(request.params as {id:string}).id);}));
 app.post('/sequences/oligo-placement/:id/execute',handle(async request=>{const user=await actor(request);return executePlacement(new SequenceService(ctx,user),ctx,user,(request.params as {id:string}).id);}));
 app.get('/sequences/alignment',handle(async request=>{
  const q=request.query as Record<string,string>;
  return alignmentCatalog(ctx,await actor(request),q.studyId,q.marker);
 }));
 app.get('/sequences/alignment/:id/evidence',handle(async request=>alignmentEvidence(ctx,await actor(request),{runId:(request.params as {id:string}).id})));
 app.get('/sequences/regions/source/:id',handle(async request=>{const source=await readConservationAlignment(new SequenceService(ctx,await actor(request)).forReading(),ctx,(request.params as {id:string}).id);return {studyId:source.studyId,rows:source.rows,members:source.members,policy:conservationPolicy(),sourceScope:'Only the saved alignment and its exact source coordinates; public-database coverage remains unknown.'};}));
 app.get('/sequences/alignment/:id',handle(async request=>reopenAlignment(ctx,await actor(request),(request.params as {id:string}).id)));
 app.get('/sequences/task-source/:id',handle(async request=>new DnaAlignmentTaskService(ctx,taskRoot(ctx),await actor(request)).source((request.params as {id:string}).id)));
 app.get('/sequences/catalog',handle(async request=>{
  const user=await actor(request);const kinds=['sequence','oligo-spec','sequence-collection','sequence-endpoint','assay-definition','readout-definition','sequence_interval','sequence-interpretation-rule','analysis-run','analysis-output-artifact','claim','context','measurement-context','assertion','evidence'];
  const records=(await Promise.all(kinds.map(kind=>ctx.store.list({kind,limit:1000})))).flat();
  const allowed=[];for(const r of records)if(await ctx.authorizationService.canAccess(user,'read',r))allowed.push(r);
  return {records:allowed};
 }));
 app.get('/sequences/contract',handle(async()=>({schema:ctx.schemaRegistry.getById(SEQUENCE_SCHEMA+'sequence-action.schema.yaml')?.schema,capabilities:await sequenceConfig('capabilities'),alphabets:await sequenceConfig('alphabets'),oligoSchema:ctx.schemaRegistry.getById(SEQUENCE_SCHEMA+'oligo-spec.schema.yaml')?.schema,handoffSchema:ctx.schemaRegistry.getById('https://computable-lab.com/schema/computable-lab/sequence-analysis/genomics-handoff.schema.yaml')?.schema,projectFilingSchema:ctx.schemaRegistry.getById('https://computable-lab.com/schema/computable-lab/sequence-analysis/project-filing.schema.yaml')?.schema})));
 app.get('/sequences/authoring/:id',handle(async request=>{
  const service=new SequenceService(ctx,await actor(request));const record=await service.read((request.params as {id:string}).id);const payload=object(record.payload);
  const oligo=payload.kind==='oligo-spec';
  const source=oligo?await service.read(String(object(payload.sequenceRef).id)):record;
  const sequence=object(source.payload).kind==='record-revision'?object(object(source.payload).snapshot):object(source.payload);
  if(sequence.kind!=='sequence')throw new SequenceError('Select a sequence or oligo.');
  const fields=['label','residues','alphabet','topology','source','parentRevisionRef'];
  return {sourceId:source.recordId,sourceHash:contentHash(source.payload),author:payload.createdBy,
   oligoMetadata:oligo?payload:null,form:{sequence:Object.fromEntries(fields.filter(key=>sequence[key]!==undefined).map(key=>[key,sequence[key]])),oligo,modifications:oligo?payload.modifications??[]:[],vendor:oligo?payload.vendor??'':''}};
 }));
 app.post('/sequences/actions/validate',handle(async request=>{const service=new SequenceService(ctx,await actor(request));service.validate(request.body);return {valid:true};}));
 app.post('/sequences/actions',handle(async request=>new SequenceService(ctx,await actor(request)).apply(request.body)));
 app.post('/sequences/executable',handle(async request=>{await actor(request);const body=object(request.body);if(typeof body.path!=='string')throw new SequenceError('Executable path is required.');return {sha256:await binaryHash(body.path)};}));
 app.get('/sequences/source',handle(async request=>{await actor(request);const q=request.query as Record<string,string>;return fetchSequenceSource(registry,q.source??'',q.accession??'',q.db);}));
 app.post('/sequences/order',handle(async request=>{
  const user=await actor(request);const part=await request.file({limits:{fileSize:10*1024*1024,files:1}});
  if(!part)throw new SequenceError('Choose an order confirmation PDF or text file.');
  const bytes=await part.toBuffer();if(part.file.truncated)throw new SequenceError('The file exceeds 10 MB.');
  return ingestOligoOrder(ctx,user,part.filename,bytes);
 }));
 app.post('/sequences/order/:id/ai-read',handle(async request=>{
  const user=await actor(request);const ai=options.getAiDeps?.();
  if(!ai)throw new SequenceError('No AI endpoint is configured. Set an AI model in Settings and try again.',503);
  return aiReadOligoOrder(ctx,user,(request.params as {id:string}).id,ai);
 }));
 app.get('/sequences/order/:id',handle(async request=>{
  const service=new SequenceService(ctx,await actor(request));const id=(request.params as {id:string}).id;const job=await service.read(id);
  if(object(job.payload).kind!=='ingestion-job')throw new SequenceError('Select an ingestion job.');
  const sources=object(job.payload).artifact_refs as Array<{id:string}>;let text='';for(const source of sources??[]){const artifact=await service.read(source.id);text+=String(object(object(artifact.payload).text_extract).excerpt??'');}
  const candidates=await ctx.store.list({kind:'ingestion-candidate',limit:10000});
  return {jobId:id,text,candidates:candidates.filter(x=>object(object(x.payload).job_ref).id===id && object(x.payload).candidate_type==='oligo').map(x=>({recordId:x.recordId,...object(object(x.payload).payload),status:object(x.payload).status}))};
 }));
}
