import { marked, restricted } from '../security/ProvisionalBoundary.js';
import { retrievalPolicy } from './RetrievalPolicy.js';
import { paperEvidenceSources } from './paperEvidenceSources.js';
import {checkReadBudget} from './ReadBudget.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import type {RecordStore,RecordFilter} from '../store/types.js';
import type {IndexManager} from '../index/IndexManager.js';
import type {IndexEntry} from '../index/types.js';
import type {RecordEnvelope} from '../types/RecordEnvelope.js';
import {AuthorizationService} from './AuthorizationService.js';
import {currentAction} from '../provenance/ActionContext.js';

export interface ReadActor {userId:string; allowedRecordIds?:readonly string[]}
const actors=new AsyncLocalStorage<ReadActor>();
export const withReadActor=<T>(actor:ReadActor,work:()=>T):T=>actors.run(Object.freeze({...actor,...(actor.allowedRecordIds?{allowedRecordIds:Object.freeze([...actor.allowedRecordIds])}:{})}),work);
export const currentReadActor=():ReadActor|undefined=>actors.getStore()??(currentAction()?{userId:currentAction()!.actor}:undefined);
export class ReadAccessError extends Error {constructor(message='An authenticated read actor is required.',readonly status=401){super(message);}}
export interface ReadView {ownedIds?:ReadonlySet<string>;actor:ReadActor;commit?:string; entries:Map<string,IndexEntry>; ids:Set<string>; records(ids:string[]):Promise<RecordEnvelope[]>; canRead(id:string):Promise<boolean>; store:RecordStore}
export { retrievalPolicy, type RetrievalPolicy } from './RetrievalPolicy.js';

/** A new ACL snapshot for each operation. Only metadata and ACL/group records
 * are loaded for authorization; a chromatogram payload is never an ACL input. */
export class SourceReadService {
 constructor(private readonly source:RecordStore,private readonly metadata:Pick<IndexManager,'query'> & Partial<Pick<IndexManager,'isCurrent'|'readSnapshot'>>,private readonly book?:import('../governance/PolicyBook.js').PolicyBook){}
 async view(actor=currentReadActor()??(retrievalPolicy.serviceActor?{userId:retrievalPolicy.serviceActor}:undefined)):Promise<ReadView>{
  checkReadBudget();
  if(!actor?.userId)throw new ReadAccessError();
  const headers=await this.metadata.readSnapshot?.();
  const entries=(headers?.entries??await this.metadata.query({})).filter(entry=>!marked(entry));
  const verify=async()=>{checkReadBudget();if(this.metadata.isCurrent&&!await this.metadata.isCurrent(headers?.commit))throw new ReadAccessError('Source metadata is stale; refresh the projection before establishing a result.',503);};
  await verify();
  const byId=new Map(entries.map(entry=>[entry.recordId,entry]));
  const envelope=(entry:IndexEntry):RecordEnvelope=>({recordId:entry.recordId,schemaId:entry.schemaId,payload:{kind:entry.kind,links:entry.links,...(entry.sourceRecordId?{sourceRecordId:entry.sourceRecordId}:{})},meta:{...(entry.kind?{kind:entry.kind}:{}),...(entry.createdBy?{createdBy:entry.createdBy}:{})}});
  const skinny=new Proxy(this.source,{get(target,key){
    if(key==='get')return async(id:string)=>{const entry=byId.get(id);return entry?envelope(entry):null;};
    // The caller owns the committed metadata snapshot; do not replace these
    // headers with full payloads through AuthorizationService's snapshot helper.
    if(key==='withCommittedSnapshot')return undefined;
    const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
  const authorization=new AuthorizationService(skinny,undefined,this.book);
  const snapshot=await authorization.buildAclSnapshot();
  if(snapshot.policyEnvelopes.length>=retrievalPolicy.query.maxAclRows||snapshot.groups.length>=retrievalPolicy.query.maxAclRows)throw new ReadAccessError('The source authorization snapshot exceeds its bounded read budget.',503);
  const decisions=new Map<string,boolean>();
  const canRead=async(id:string,seen=new Set<string>()):Promise<boolean>=>{
   checkReadBudget();
   if(decisions.has(id))return decisions.get(id)!;
   if(seen.has(id))return false;seen.add(id);
   const entry=byId.get(id);if(!entry)return false;
   if(actor.allowedRecordIds&&!actor.allowedRecordIds.includes(id))return false;
   const inherited=retrievalPolicy.sourceInheritance[entry.kind??''];
   let allowed:boolean;
   if(inherited){
    // Older metadata generations lack this small field. Fail closed until backfilled.
    allowed=Boolean(entry.sourceRecordId)&&await canRead(entry.sourceRecordId!,seen);
   }else if(retrievalPolicy.privateKinds.includes(entry.kind??'')){
    const policy=await authorization.resolveEffectivePolicy(envelope(entry),new Set(),snapshot);
    allowed=policy?await authorization.canAccess(actor.userId,'read',envelope(entry),snapshot):entry.createdBy===actor.userId;
   }else allowed=await authorization.canAccess(actor.userId,'read',envelope(entry),snapshot);
   if(allowed&&(entry.kind==='evidence'||entry.paperSourceIds?.length)){
    const sources=entry.paperSourceIds??paperEvidenceSources((await this.source.get(id))?.payload);
    for(const source of sources)if(!await canRead(source,new Set(seen))){allowed=false;break;}
   }
   if(allowed)for(const dep of entry.knowledgeSources??[])if(!await canRead(dep,new Set(seen))){allowed=false;break;}
   decisions.set(id,allowed);return allowed;
  };
  const ids=new Set<string>();for(const entry of entries)if(await canRead(entry.recordId))ids.add(entry.recordId);
  await verify();
  const source=this.source;
  const readMany=async(ids:string[])=>{
    checkReadBudget();
    const read=async(reader:RecordStore)=>Promise.all(ids.map(id=>reader.get(id)));
    const records=source.withCommittedSnapshot?await source.withCommittedSnapshot(read):await read(source);
    await verify();return records.map(record=>record && !restricted(record)?record:null);
  };
  const store=new Proxy(source,{get(target,key){
   if(key==='getByPath')return async(path:string)=>{
    const record=await source.getByPath(path);
    return record && !restricted(record) && byId.get(record.recordId)?.path===path ? store.get(record.recordId):null;
   };
   if(key==='getWithValidation')return async(options:Parameters<RecordStore['getWithValidation']>[0])=>{
    if(!ids.has(options.recordId))return {success:false,error:'Record unavailable'};
    const result=await source.getWithValidation(options);
    await verify();
    return result.envelope && !restricted(result.envelope) && result.envelope.recordId===options.recordId?result:{success:false,error:'Record unavailable'};
   };
   if(key==='get')return async(id:string)=>ids.has(id)?(await readMany([id]))[0]??null:null;
   if(key==='exists')return async(id:string)=>ids.has(id)&&Boolean((await readMany([id]))[0]);
   if(key==='list')return async(q:RecordFilter={})=>{
    let selected=entries.filter(e=>ids.has(e.recordId)&&(!q.kind||e.kind===q.kind)&&(!q.schemaId||e.schemaId===q.schemaId)&&(!q.idPrefix||e.recordId.startsWith(q.idPrefix)));
    selected=selected.slice(q.offset??0,(q.offset??0)+Math.min(q.limit??retrievalPolicy.query.maxRecordReads,retrievalPolicy.query.maxRecordReads));
    return (await readMany(selected.map(e=>e.recordId))).filter((e):e is RecordEnvelope=>e!==null);
   };
   if(key==='withCommittedSnapshot')return async(work:(s:RecordStore)=>Promise<unknown>)=>work(store);
   const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
  // Ownership is a display filter on already readable records. Shared access alone is insufficient.
  const ownedIds=new Set([...ids].filter(id=>(snapshot.policyByResource.get(id)?.payload as {ownerUserId?:string}|undefined)?.ownerUserId===actor.userId));
  return {actor,ownedIds,...(headers?.commit?{commit:headers.commit}:{}),entries:byId,ids,records:async requested=>(await readMany(requested.filter(id=>ids.has(id)))).filter((record):record is RecordEnvelope=>record!==null),canRead:id=>canRead(id),store};
 }
 /** A facade resolves context at call time, including native tools and MCP resources. */
 contextualStore(serviceActor:string|null=null,fixedActor?:string):RecordStore{
  const self=this;
  return new Proxy(this.source,{get(target,key){
   if(key==='get'||key==='exists'||key==='list'||key==='getByPath'||key==='getWithValidation')return async(...args:unknown[])=>{
    const view=await self.view(fixedActor?{userId:fixedActor}:currentReadActor()??(serviceActor?{userId:serviceActor}:undefined));
    return (view.store[key] as (...args:unknown[])=>unknown)(...args);
   };
   if(key==='withCommittedSnapshot')return async(work:(s:RecordStore)=>Promise<unknown>)=>work(self.contextualStore(serviceActor,fixedActor));
   const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
  }});
 }
}
