import { marked } from '../security/ProvisionalBoundary.js';
import {paperVocabulary} from '../knowledge/paper/PaperSearchTerms.js';
import type {Validator} from '../validation/types.js';
import type {RepoAdapter} from '../repo/types.js';
import type {ReadView} from '../security/SourceReadService.js';
import {retrievalPolicy} from '../security/SourceReadService.js';
import type {ActionProvenanceService} from '../provenance/ActionProvenanceService.js';
import {SourceVersions} from '../retrieval/SourceVersions.js';
import {loadPassagePolicy} from '../retrieval/policy.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import type {GraphEdgeIndex} from './GraphEdgeIndex.js';
import type {ComposableBudget} from './ComposableBudget.js';
import {COMPOSABLE_BASE,ComposableError,type ComposableCatalog} from './ComposableCatalog.js';
import {projectQualified,type QualifiedProjection,type SourcePolicy} from './QualifiedProjection.js';
import type {QuerySourceVersion,PrivateJournalSource,BindingProof} from './composableTypes.js';
import type {SourcePin} from '../provenance/types.js';
export interface LoadedSource {source:QuerySourceVersion;recordId:string;schemaId:string;projection:QualifiedProjection}
export class VersionedSourceStore {
 readonly versions:SourceVersions;readonly admitted:Set<string>;readonly privateVersions=new Map<string,PrivateJournalSource>();
 readonly policyHash:string;
 constructor(readonly repo:RepoAdapter,readonly validator:Validator,readonly index:GraphEdgeIndex,readonly catalog:ComposableCatalog,readonly policy:SourcePolicy,readonly view:ReadView,readonly budget:ComposableBudget,readonly provenance?:ActionProvenanceService){
  this.versions=new SourceVersions(repo,loadPassagePolicy(validator),validator);
  this.admitted=new Set([...catalog.nodes.flatMap(n=>n.schemaId?[n.schemaId]:[]),policy.action.schemaId]);
  this.policyHash=contentHash({catalog,policy,paperVocabulary,schemas:[...this.admitted].sort().map(id=>[id,(validator.getSchema(id) as {schema?:unknown})?.schema??id])});
 }
 private unavailable():never{throw new ComposableError('source-unavailable','Source unavailable.','none');}
 private eligible(id:string,schemaId?:string){const e=this.view.entries.get(id);if(!e||!this.view.ids.has(id)||schemaId&&e.schemaId!==schemaId||!this.admitted.has(e.schemaId)||retrievalPolicy.query.excludedBodyKinds.includes(e.kind??''))return this.unavailable();return e;}
 private async project(source:QuerySourceVersion,recordId:string,schemaId:string,key:string,load:()=>Promise<Record<string,unknown>>):Promise<LoadedSource>{
  const cacheKey=contentHash({key,recordId,schemaId,policy:this.policyHash,actor:this.view.actor,commit:this.view.commit});
  const cached=source.kind!=='private-journal'?this.index.qualifiedSource(cacheKey):undefined;
  let projection:QualifiedProjection;
  if(cached&&contentHash(cached.value)===cached.integrity)projection=JSON.parse(cached.value) as QualifiedProjection;
  else{
   this.budget.charge('record');const payload=await load();this.budget.check();
   if(marked(payload))return this.unavailable();
   projection=projectQualified(recordId,schemaId,payload,this.catalog,this.policy);this.budget.check();
   if(source.kind!=='private-journal'){const value=JSON.stringify(projection);this.index.cacheQualifiedSource(cacheKey,value,contentHash(value));}
  }
  if(projection.paperSources?.some(id=>!this.view.ids.has(id)))return this.unavailable();
  return {source,recordId,schemaId,projection};
 }
 async current(id:string,commit=this.view.commit):Promise<LoadedSource>{
  const entry=this.eligible(id),source=await this.versions.header(entry,commit);this.budget.check();
  return this.project(source,id,entry.schemaId,source.blobHash,()=>this.versions.committed(source));
 }
 async explicit(source:QuerySourceVersion):Promise<LoadedSource>{
  if(!this.validator.validate(source,COMPOSABLE_BASE+'composable-graph-query.schema.yaml#/$defs/exactSource').valid)return this.unavailable();
  if(source.kind==='private-journal')return this.privateSource(source);
  const id=source.kind==='record'?source.ref.id:source.recordId;this.eligible(id,source.kind==='record-commit'?source.schemaId:undefined);
  if(source.kind==='record-commit'){await this.versions.verifiedHeader(source);return this.project(source,id,source.schemaId,source.blobHash,()=>this.versions.committed(source));}
  return this.pin(source.ref,false);
 }
 async pin(raw:unknown,allowRetained=true):Promise<LoadedSource>{
  const ref=object(raw),id=String(ref.id??''),entry=this.eligible(id),kind=this.catalog.nodes.find(n=>n.schemaId===entry.schemaId)?.id;
  if(kind&&ref.type!==kind)return this.unavailable();
  if(ref.kind!=='record'||typeof object(ref.revisionRef).id!=='string')return this.unavailable();
  try{
   this.budget.charge('record');const exact=await this.versions.recordVersion(ref as unknown as SourcePin,this.view,this.admitted);
   return await this.project(exact.version,id,exact.schemaId,contentHash(exact.version),async()=>exact.payload);
  }catch(error){
   if(error instanceof ComposableError)throw error;
   // A planned revision in a native journal is not a published record pin.
   // Retained snapshots remain explicitly actor-private sources.
   if(!allowRetained||!this.provenance)return this.unavailable();
   const retained=await this.provenance.journal.read<any>(this.view.actor.userId,'sources',String(object(ref.revisionRef).id),'source');
   if(!retained||retained.recordId!==id||retained.schemaId!==this.view.entries.get(id)!.schemaId||contentHash(retained.payload)!==ref.contentHash)return this.unavailable();
   const source:PrivateJournalSource={kind:'private-journal',ownerId:this.view.actor.userId,group:'sources',entryId:String(object(ref.revisionRef).id),integrityHash:contentHash(retained)};
   return this.privateSource(source);
  }
 }
 async privateValue(source:PrivateJournalSource):Promise<any>{
  if(source.ownerId!==this.view.actor.userId||!this.provenance)return this.unavailable();
  this.budget.charge('record');
  const definitions={requests:'request',actions:'action',sources:'source','history-projections':'historicalProjection'};
  const value=source.group==='requests'?await this.provenance.readRequest(source.ownerId,source.entryId):await this.provenance.journal.read<any>(source.ownerId,source.group,source.entryId,definitions[source.group]);
  if(!value||contentHash(value)!==source.integrityHash||source.group==='actions'&&value.actor!==source.ownerId||source.group==='history-projections'&&value.actor!==source.ownerId)return this.unavailable();
  this.privateVersions.set(contentHash(source),source);return value;
 }
 async privateSource(source:PrivateJournalSource):Promise<LoadedSource>{
  const value=await this.privateValue(source);
  if(source.group!=='sources')return this.unavailable();
  this.eligible(value.recordId,value.schemaId);
  if(!this.validator.validate(value.payload,value.schemaId).valid)return this.unavailable();
  return this.project(source,value.recordId,value.schemaId,source.integrityHash,async()=>object(value.payload));
 }
 proof(source:QuerySourceVersion,fieldPath:string,meaning:BindingProof['meaning']='recorded-reference',relation?:string):BindingProof{
  const value={source,fieldPath,meaning,...(relation?{relation}:{})};return {id:contentHash(value),...value};
 }
 async verifyPrivate(){for(const source of [...this.privateVersions.values()])await this.privateValue(source);}
}
