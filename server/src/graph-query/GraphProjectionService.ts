import { requireOrdinaryBatch } from '../security/ProvisionalBoundary.js';
import { projectPaperBindings } from '../knowledge/paper/PaperSearchTerms.js';
import type { ProjectedFact } from './QualifiedProjection.js';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import type {IndexManager} from '../index/IndexManager.js';
import type {IndexEntry} from '../index/types.js';
import type {RecordStore} from '../store/types.js';
import type {RecordWriteBatch} from '../store/transactionTypes.js';
import type {JsonLdIndex} from '../jsonld-index/JsonLdIndex.js';
import {GraphEdgeIndex} from './GraphEdgeIndex.js';
import {GraphProjector,type ProjectableEventGraph} from './GraphProjector.js';
import type {GraphNode,GraphEdge,GraphFreshness} from './types.js';
export type {GraphFreshness} from './types.js';
import {retrievalPolicy} from '../security/SourceReadService.js';

/** Disposable derived state. Checkpoints are per-source hashes, not timestamps.
 * An interrupted backfill resumes; publication never clears the active graph. */
export class GraphProjectionService {
 private work:Promise<void>|undefined;private updates:Promise<void>=Promise.resolve();private updating=0;private readonly revisions=new Map<string,number>();private closed=false;private failed=false;
 private readonly version=String(retrievalPolicy.projection.version);
 private staging:GraphEdgeIndex;
 constructor(readonly index:GraphEdgeIndex,private readonly path:string,private readonly metadata:Pick<IndexManager,'query'> & Partial<Pick<IndexManager,'readSnapshot'>>,private readonly store:RecordStore,private readonly refs:Pick<JsonLdIndex,'getRefs'>){
  this.staging=GraphEdgeIndex.open(path+'.building');
  if(this.staging.state('version')!==this.version){this.staging.clear();for(const id of this.staging.sourceHashes().keys())this.staging.deleteSource(id);this.staging.setState('version',this.version);}
 }
 freshness(expectedCommit?:string):GraphFreshness {
  const generation=this.index.state('generation'),watermark=this.index.state('watermark');
  const lagging=Boolean(expectedCommit)&&expectedCommit!==watermark;
  return {state:this.failed?'unavailable':(this.work||this.updating||lagging)?'building':generation?'ready':'building',version:Number(this.version),complete:!this.failed&&!this.work&&!this.updating&&!lagging&&Boolean(generation),...(generation?{generation}:{}),...(watermark?{watermark}:{})};
 }
 start():void{if(!this.work&&!this.closed){this.work=this.backfill().catch(()=>{this.failed=true;}).finally(()=>{this.work=undefined;});}}
 async ready():Promise<void>{this.start();await this.work;if(this.failed)throw new Error('Graph projection unavailable.');}
 private async backfill():Promise<void>{
  const entries=(await this.metadata.query({})).sort((a,b)=>a.recordId.localeCompare(b.recordId));
  const live=new Set(entries.map(e=>e.recordId));
  for(const id of this.staging.sourceHashes().keys())if(!live.has(id))this.staging.deleteSource(id);
  for(let offset=0;offset<entries.length&&!this.closed;offset+=retrievalPolicy.projection.batchRows){
   const batch=entries.slice(offset,offset+retrievalPolicy.projection.batchRows),currentEntries=new Map((await this.metadata.query({})).map(e=>[e.recordId,e])),refs=this.refs.getRefs(batch.map(e=>e.recordId));
   for(const entry of batch){
    // Use current metadata after yielding or concurrent writes may supersede this row.
    const current=currentEntries.get(entry.recordId);
    if(!current){this.staging.deleteSource(entry.recordId);continue;}
    const hash=current.hash??JSON.stringify(current);if(this.staging.sourceHash(current.recordId)===hash)continue;
    const revision=this.revisions.get(current.recordId)??0;
    const prepared=await this.project(current,hash,refs.get(current.recordId)??[]);
    if(prepared&&revision===(this.revisions.get(current.recordId)??0))this.staging.applySources([prepared],[]);
   }
   this.staging.setState('cursor',batch.at(-1)?.recordId??'');await yieldTurn();
  }
  await this.updates;
  if(this.closed)return;
  const headers=await this.metadata.readSnapshot?.();
  if(headers?.commit&&headers.entries.every(entry=>this.staging.sourceHash(entry.recordId)===(entry.hash??JSON.stringify(entry))))this.staging.setState('watermark',headers.commit);
  this.staging.setState('generation',new Date().toISOString());
  this.index.publish(this.path+'.building');this.failed=false;
 }
 private async project(entry:IndexEntry,hash:string,refs:Array<{recordId:string;kind?:string}>,record?:unknown):Promise<{recordId:string;hash:string;nodes:GraphNode[];edges:GraphEdge[]}|undefined>{
  const id=entry.recordId;
  const nodes:GraphNode[]=[{id,type:entry.kind??'record',label:entry.title??id,source:{recordId:id}}];
  const edges:GraphEdge[]=refs.map(ref=>({source:id,verb:retrievalPolicy.projection.referenceVerb,target:ref.recordId}));
  if(entry.sourceId&&entry.targetId&&entry.verb)edges.push({source:entry.sourceId,verb:entry.verb,target:entry.targetId});
  if(retrievalPolicy.projection.adapterKinds.includes(entry.kind??'')){
   const env=(record??await this.store.get(id)) as {payload?:Record<string,unknown>}|null;
   const latest=(await this.metadata.query({})).find(e=>e.recordId===id);
   if(!latest|| (latest.hash??JSON.stringify(latest))!==hash)return;
   const payload=env?.payload;
   if(!payload)throw new Error('A graph adapter source is unavailable.');
   if(entry.kind===retrievalPolicy.projection.eventGraphKind){
    const projected=new GraphProjector().project({recordId:id,events:payload.events??[],labwares:payload.labwares??[]} as ProjectableEventGraph);
    nodes.push(...projected.nodes);edges.push(...projected.edges);
   }
   if(entry.kind==='semantic-object'){
    const facts:ProjectedFact[]=[];
    projectPaperBindings(id,payload,facts,[]);
    for(const fact of facts){
     const properties=Object.fromEntries(Object.entries(fact.fields).flatMap(([k,v])=>v.type==='text'?[[k,v.value]]:[]));
     nodes.push({id:fact.id,type:fact.kind,label:String(properties.label),properties,source:{recordId:id,path:fact.path}});
     edges.push({source:id,verb:'quantity_binding',target:fact.id,provenance:{recordId:id}});
    }
   }
   for(const relation of retrievalPolicy.relations){
    if(relation.ownerKind&&relation.ownerKind!==entry.kind)continue;
    if(relation.when&&!atPath(payload,relation.when.path.split('.')).includes(relation.when.value))continue;
    for(const target of atPath(payload,relation.path.split('.')))if(typeof target==='string')edges.push({source:id,verb:relation.verb,target});
   }
   const provenance=retrievalPolicy.provenance;
   const subjectType=atPath(payload,provenance.subjectTypePath.split('.'))[0];
   const subjectId=atPath(payload,provenance.subjectIdPath.split('.'))[0];
   if(entry.kind===provenance.auditKind&&subjectType===provenance.actionSubjectType&&typeof subjectId==='string'){
    nodes[0]!.properties={actionId:subjectId};
    for(const relation of provenance.actionEdges)for(const target of atPath(payload,relation.path.split('.')))if(typeof target==='string')edges.push({source:id,verb:relation.verb,target});
    for(const receipt of atPath(payload,provenance.receiptPath.split('.'))){
     if(receipt&&typeof receipt==='object'){
      const locator=receipt as Record<string,unknown>;
      if(typeof locator.repositoryId==='string'&&typeof locator.operationId==='string'&&typeof locator.requestFingerprint==='string'){
       const receiptId=provenance.receiptPrefix+id;
       nodes.push({id:receiptId,type:provenance.receiptType,label:locator.operationId,properties:locator,source:{recordId:id,path:provenance.receiptPath}});
       edges.push({source:id,verb:provenance.receiptVerb,target:receiptId});
      }
     }
    }
   }
   for(const relation of atPath(payload,provenance.requestRelationsPath.split('.')).flatMap(value=>Array.isArray(value)?value:[])){
    const verb=atPath(relation,provenance.requestRelationNamePath.split('.'))[0],target=atPath(relation,provenance.requestRelationTargetPath.split('.'))[0];
    if(typeof verb==='string'&&typeof target==='string')edges.push({source:id,verb,target});
   }

  }
  if(Buffer.byteLength(JSON.stringify({nodes,edges}))>retrievalPolicy.projection.batchBytes)throw new Error('Graph adapter output exceeds the configured bounded batch.');
  return {recordId:id,hash,nodes,edges};
 }
 async applyBatch(batch:RecordWriteBatch):Promise<void>{return this.applyChanges(batch.upserts,batch.deletes,batch.projectionCommit,batch.receipt?{commit:batch.receipt.commit,baseCommit:batch.receipt.document.baseCommit}:undefined);}
 async applyChanges(upserts:RecordWriteBatch['upserts'],deletes:string[],watermark?:string,ack?:import('../index/ProjectionWatermark.js').ProjectionAck):Promise<void>{
  requireOrdinaryBatch(upserts);
  for(const id of [...upserts.map(record=>record.recordId),...deletes])this.revisions.set(id,(this.revisions.get(id)??0)+1);
  this.updating++;
  const work=async()=>{
   try{
    const entries=new Map((await this.metadata.query({})).map(e=>[e.recordId,e]));
    const refs=this.refs.getRefs(upserts.map(e=>e.recordId));
    const prepared=[];
    for(const record of upserts){const entry=entries.get(record.recordId);if(!entry)throw new Error('Committed metadata is pending.');
     const source=await this.project(entry,entry.hash??JSON.stringify(entry),refs.get(entry.recordId)??[],record);if(source)prepared.push(source);
    }
    for(const index of [this.index,this.staging])index.applySources(prepared,deletes,watermark,ack);
    this.failed=false;
   }catch(error){this.failed=true;throw error;}finally{this.updating--;}
  };
  const pending=this.updates.then(work,work);this.updates=pending.catch(()=>{});return pending;
 }

 async close():Promise<void>{this.closed=true;await this.work;await this.updates;this.staging.close();this.index.close();}
}
function atPath(value:unknown,path:string[]):unknown[]{if(!path.length)return [value];if(!value||typeof value!=='object')return [];const [key,...tail]=path;return key==='*'?Object.values(value).flatMap(v=>atPath(v,tail)):atPath((value as Record<string,unknown>)[key!],tail);}
