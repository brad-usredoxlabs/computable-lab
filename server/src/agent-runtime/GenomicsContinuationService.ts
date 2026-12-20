import {resolveSequenceProjects} from '../sequences/SequenceProjectScope.js';
import {reopenAlignment} from '../sequences/AlignmentWorkspace.js';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {ReadContext} from '../readContext.js';
import type {RecordEnvelope} from '../store/types.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {conservationSnapshot,pinConservationAlignment,readConservationSet} from '../sequences/ConservationWorkspace.js';
import {placementBackbone} from '../sequences/OligoPlacementWorkspace.js';
import {readPrimerDecision} from '../sequences/PrimerDesignWorkspace.js';
import {readSpecificityDecision} from '../sequences/SpecificityWorkspace.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {projectAgentTask} from './TaskProjection.js';
import type {RuntimeAction} from './types.js';
export const genomicsContinuationPolicy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/journey.yaml',import.meta.url),'utf8')) as {transitions:Record<string,string[]>;labels:Record<string,string>;maxRevisionRecords:number};
const selection=(a:RuntimeAction)=>object(a.continuation?.nativeSelection);
const primary=(a:RuntimeAction)=>String(selection(a)[({'sequence-library':'collectionRevisionId','dna-alignment':'alignmentRunId','oligo-comparison':'comparisonRunId','sequence-regions':'regionSetId','primer-design':'decisionId','sequence-specificity':'decisionId'} as Record<string,string>)[a.adapterId??'']!]??'');
function refs(value:unknown):string[]{if(!value||typeof value!=='object')return [];if(Array.isArray(value))return value.flatMap(refs);const v=object(value);return [...(v.kind==='record'&&typeof v.id==='string'?[v.id]:[]),...Object.entries(v).filter(([key])=>key!=='supersedes').flatMap(([,value])=>refs(value))]}
/** Read-only lineage inspection: the journey projection receives this narrow
 * view, which holds no writer and cannot continue a task. */
export class GenomicsContinuationReader{
 readonly runtime:AgentTaskRuntime;
 constructor(protected readonly ctx:ReadContext,root:string,protected readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 /** Read a revision record through the narrow context: existence plus read
 * access to its source record, mirroring the sequence read scope's check. */
 private async readableRevision(revision:RecordEnvelope){
  const env=await this.ctx.store.get(revision.recordId);
  if(!env)throw new AgentRuntimeError('Revision record not found: '+revision.recordId,404);
  const sourceId=object(env.payload).sourceRecordId;
  const source=object(env.payload).kind==='record-revision'&&typeof sourceId==='string'?await this.ctx.store.get(sourceId):env;
  if(!source||!await this.ctx.authorizationService.canAccess(this.actor,'read',source))throw new AgentRuntimeError('Record not found: '+revision.recordId,403);
  return env;
 }
 async inspect(id:string,taskId:string){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===taskId);if(!task)throw new AgentRuntimeError('The original genomics task is unavailable.',404);
  const policy=genomicsContinuationPolicy(),actions=task.actions.filter(a=>a.adapterId&&Object.hasOwn(policy.transitions,a.adapterId)),revisions=await this.ctx.store.list({kind:'record-revision',limit:policy.maxRevisionRecords+1});
  if(revisions.length>policy.maxRevisionRecords)throw new AgentRuntimeError('The lineage review exceeds its configured limit; no partial review is shown.',422);
  const roots=new Map<string,Set<string>>();
  for(const a of actions){const key=primary(a);if(!key)continue;await verifyInteractionReferences(this.ctx,this.actor,a.boundResult!);const ids=new Set([key]);for(const r of revisions)if(object(r.payload).sourceRecordId===key){try{await this.readableRevision(r);ids.add(r.recordId)}catch{continue}}roots.set(a.actionId,ids)}
  const affected=(source:RuntimeAction)=>{const ids=new Set(roots.get(source.actionId)??[]),found:Array<{actionId:string;adapterId:string;recordId:string;label:string;status:string;paths:string[]}>=[];for(const candidate of actions){if(candidate===source||candidate.status==='cancelled')continue;const hits=refs(candidate.input).filter(ref=>ids.has(ref));if(hits.length){found.push({actionId:candidate.actionId,adapterId:candidate.adapterId!,recordId:primary(candidate),label:String(object(candidate.workingValues.fields).assayName??object(candidate.workingValues.fields).label??policy.labels[candidate.adapterId!]??'Sequence alignment'),status:candidate.status,paths:[...new Set(hits)].sort()});for(const key of roots.get(candidate.actionId)??[])ids.add(key)}}return found};
  const signature=(a:RuntimeAction)=>{if(a.adapterId==='dna-alignment'&&a.status==='consumed'&&a.boundResult)return contentHash(a.boundResult.references);const f={...object(a.workingValues.fields)};for(const key of ['label','assayName','notes'])delete f[key];return contentHash({fields:f,source:Object.fromEntries(Object.entries(a.input).filter(([k])=>k.endsWith('Ref')&&k!=='supersedes'))})};
  const reviews=(a:RuntimeAction)=>{const old=actions.find(old=>old.actionId===a.input.revisesActionId);if(!old||signature(a)===signature(old))return [];const updated=new Set(affected(a).map(row=>row.actionId));return affected(old).map(row=>{const replacement=actions.filter(candidate=>candidate.input.revisesActionId===row.actionId&&updated.has(candidate.actionId)&&candidate.status!=='cancelled').at(-1);return {...row,resolution:replacement?(replacement.status==='consumed'?'updated':'in-progress'):'needs-review',...(replacement?{updatedActionId:replacement.actionId,updatedRecordId:primary(replacement)}:{})}})};
  return {taskId,revision:state.revision,currentActionId:task.currentActionId,steps:actions.map(a=>({actionId:a.actionId,adapterId:a.adapterId,recordId:primary(a),label:String(object(a.workingValues.fields).assayName??object(a.workingValues.fields).label??policy.labels[a.adapterId!]??'Sequence alignment'),revisesActionId:a.input.revisesActionId,scienceChanged:a.input.revisesActionId?signature(a)!==signature(actions.find(old=>old.actionId===a.input.revisesActionId)!):false,fromActionId:a.input.journeyFromActionId,reviews:reviews(a),url:selection(a).url,affected:roots.has(a.actionId)?affected(a):[],next:a.status==='consumed'?policy.transitions[a.adapterId!]!.map(adapterId=>({adapterId,label:policy.labels[adapterId]})):[]}))};
 }
}
/** Same task and native owners throughout. Read-only lineage is a projection of
 * exact immutable references, never a scheduler or a second scientific store. */
/** Same task and native owners throughout. Read-only lineage is a projection of
 * exact immutable references, never a scheduler or a second scientific store. */
export class GenomicsContinuationService extends GenomicsContinuationReader{
 /** The writer context, held separately so the inherited read scope stays narrow. */
 private readonly writer:AppContext;
 constructor(ctx:AppContext,root:string,actor:string){super(ctx,root,actor);this.writer=ctx}
 private service(){return new SequenceService(this.writer,this.actor)}
 async continue(id:string,raw:unknown){
  const valid=this.writer.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/genomics-continuation.schema.yaml');if(!valid.valid)throw new AgentRuntimeError('Invalid genomics continuation request.',400);
  const input=raw as {taskId:string;actionId:string;expectedRevision:number;adapterId:string;reuseActionId?:string},state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),source=task?.actions.find(a=>a.actionId===input.actionId),policy=genomicsContinuationPolicy();
  if(!task||!source?.boundResult||source.status!=='consumed'||!policy.transitions[source.adapterId??'']?.includes(input.adapterId))throw new AgentRuntimeError('Choose a saved source and one of its native next decisions.',422);
  const actionId='genomics-'+contentHash(input).slice(0,32);if(task.actions.some(a=>a.actionId===actionId))return projectAgentTask(this.writer,state);
  if(state.revision!==input.expectedRevision||(state.activeTaskId&&!(state.activeTaskId===task.taskId&&input.reuseActionId===task.currentActionId))||(!state.activeTaskId&&task.status!=='completed'))throw new AgentRuntimeError('The original task changed or a decision is still pending. Reload before continuing.');
  await verifyInteractionReferences(this.writer,this.actor,source.boundResult);
  const service=this.service(),s=selection(source),spec=await interactionAdapter(this.writer,input.adapterId);let pins:Record<string,unknown>,workingValues:Record<string,unknown>;
  if(input.adapterId==='dna-alignment'){
   const collectionRef={kind:'record',type:'record-revision',id:String(s.collectionRevisionId)},collection=await conservationSnapshot(service,this.writer,collectionRef.id),{alignmentEvidence}=await import('../sequences/SequenceAnalysisInspection.js');await alignmentEvidence(this.writer,this.actor,{collectionRef:collectionRef.id});
   pins={collectionRef,projectIds:collection.payload.projectIds,studyId:object(collection.payload.links).studyId??'',componentEntry:true};workingValues={collection:{recordId:collection.sourceId,revisionRef:collectionRef},fields:{stage:'result',label:collection.payload.label,selection:(collection.payload.members as Array<{id:string}>).map(ref=>ref.id),parameters:{strategy:'auto',maxIterations:0},alignmentSelection:{}}};
  }else if(input.adapterId==='sequence-regions'){
   const alignmentRunId=String(s.alignmentRunId),alignment=await pinConservationAlignment(service,this.writer,alignmentRunId),backbone=await reopenAlignment(this.writer,this.actor,alignmentRunId),collection=(await conservationSnapshot(service,this.writer,backbone.collection.revisionRef!.id)).payload;pins={...alignment,alignmentRunId};workingValues={fields:{label:'Selected alignment regions',question:task.prompt??'',regions:[],searchDecisions:collection.searchDecisions??{}},searches:collection.searchRefs??[]};
  }else if(input.adapterId==='oligo-comparison'){
   const alignmentRunId=String(s.alignmentRunId),backbone=await placementBackbone(service,this.writer,alignmentRunId);pins={projectIds:backbone.projectIds,studyId:backbone.studyId,alignmentRunId,alignmentRef:await service.pin({id:alignmentRunId},['analysis-run'])};workingValues={};
  }else if(input.adapterId==='primer-design'){
   const regionSetId=String(s.regionSetId),regions=await readConservationSet(service,this.writer,regionSetId);pins={projectIds:regions.source.projectIds,studyId:regions.source.studyId,regionSetId,regionSetRef:await service.pin({id:regionSetId},['conservation-region-set'])};workingValues={fields:{label:'Primer/probe design',assayName:'Primer/probe assay',notes:'',modifications:{}},execution:null,attemptHistory:[]};
  }else{
   const designId=String(s.decisionId),design=await readPrimerDecision(service,this.writer,designId);pins={projectIds:design.source.projectIds,studyId:design.source.studyId,designId,designRef:await service.pin({id:designId},['primer-design-decision'])};workingValues={fields:{label:'Bounded specificity findings',notes:'',exclusions:{},checks:{},scopeDescription:''},execution:null,attemptHistory:[]};
  }
  const filing=await resolveSequenceProjects(service,object(task.context.editorContext),pins);pins={...pins,...filing,studyId:filing.studyId??''};
  if(input.reuseActionId){
   const reuse=task.actions.find(a=>a.actionId===input.reuseActionId),original=task.actions.find(a=>a.actionId===source.input.revisesActionId);
   if(!reuse||!['consumed','pending'].includes(reuse.status)||reuse.status==='consumed'&&!reuse.boundResult||reuse.adapterId!==input.adapterId||!original)throw new AgentRuntimeError('Choose an accepted descendant of the replaced decision.');
   const graph=await this.inspect(id,task.taskId);if(!graph.steps.find(a=>a.actionId===original.actionId)?.affected.some(a=>a.actionId===reuse.actionId))throw new AgentRuntimeError('The selected result did not consume that upstream decision.');
   if(reuse.boundResult)await verifyInteractionReferences(this.writer,this.actor,reuse.boundResult);
   const oldId=primary(reuse);if(oldId&&reuse.adapterId==='sequence-regions')await readConservationSet(service,this.writer,oldId);else if(oldId&&reuse.adapterId==='primer-design')await readPrimerDecision(service,this.writer,oldId);else if(oldId&&reuse.adapterId==='sequence-specificity')await readSpecificityDecision(service,this.writer,oldId);else if(!['sequence-regions','primer-design','sequence-specificity'].includes(reuse.adapterId!))throw new AgentRuntimeError('This descendant has no native revision owner.');
   pins={...pins,...(oldId?{supersedes:await service.pin({id:oldId}),revisesActionId:reuse.actionId}:reuse.input.supersedes?{supersedes:reuse.input.supersedes,revisesActionId:reuse.input.revisesActionId}:{}),...(reuse.status==='pending'?{replacesPendingActionId:reuse.actionId}:{})};
   // Preserve all manual decisions and chemistry. Old execution remains in
   // accepted history; changed inputs need an explicit new native Run.
   workingValues={...workingValues,fields:structuredClone(reuse.workingValues.fields),attemptHistory:[...(reuse.workingValues.attemptHistory as unknown[]??[]),...(object(reuse.workingValues.execution).runId?[{execution:reuse.workingValues.execution,fields:reuse.workingValues.fields}]:[])],execution:null};
   if(input.adapterId==='primer-design'){const fields=object(workingValues.fields),regions=await readConservationSet(service,this.writer,String(pins.regionSetId)),oldRegions=await readConservationSet(service,this.writer,String(reuse.input.regionSetId)),old=oldRegions.intervals.find(r=>r.recordId===fields.regionId),match=regions.intervals.find(r=>old&&object(r).regionStart===object(old).regionStart&&object(r).regionEnd===object(old).regionEnd);fields.regionId=match?.recordId??null;fields.candidateIndex=null;}
  }
  const request={type:'request-action' as const,taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{...pins,journeyFromActionId:source.actionId}},next=state.activeTaskId?await this.runtime.replacePendingNativeAction(id,task.taskId,source.actionId,input.expectedRevision,input.reuseActionId!,request,workingValues):await this.runtime.reviseNativeTask(id,task.taskId,source.actionId,input.expectedRevision,request,workingValues);
  return projectAgentTask(this.writer,next);
 }
}
