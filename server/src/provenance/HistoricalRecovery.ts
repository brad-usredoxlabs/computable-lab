import {readFileSync,constants} from 'node:fs';
import {open,opendir,realpath} from 'node:fs/promises';
import {join,relative,basename,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {ReadView} from '../security/SourceReadService.js';
import {currentReadActor} from '../security/SourceReadService.js';
import {contentHash,object} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import {APPLIANCE_ENDPOINTS} from '../ai-threads/types.js';
import {transactionReceiptDocumentSchema,transactionRequestSchema,transactionReceiptPath,transactionId} from '../transactions/contract.js';
import {ActionProvenanceService} from './ActionProvenanceService.js';
import {retrievalAdmission} from '../retrieval/SourceRollout.js';
import type {HistoricalHistory,HistoricalItem,HistoricalLink,HistoricalPage,HistoricalProjection,HistoricalRequest,HistoricalSource} from './HistoricalTypes.js';
import type {WorkingHistoryRequest} from './types.js';
import type {Citation,HistoricalLocator} from '../retrieval/types.js';
const SCHEMA='https://computable-lab.com/schema/computable-lab/query/historical-provenance.schema.yaml#/$defs/';
type Query={limit?:number;cursor?:string;restart?:boolean};
interface Adapter {format:'conversation'|'native-record';ownerPath:string;timePath?:string;statusPath?:string;taskOwnerPaths?:string[];recordPaths?:string[];reviewPaths?:string[]}
interface Policy {version:1;limits:{maxCandidates:number;maxMetadataEntries:number;maxBatch:number;maxSourceBytes:number;maxBatchBytes:number;maxEntriesPerSource:number;maxScanMs:number;maxHistory:number;maxHistoryBytes:number;maxPromptChars:number};recordAdapters:Record<string,Adapter>;receipts:{directory:string;journalGroup:string};task:{requestPaths:string[];sourcePaths:string[];actionRecordPaths:string[];reviewPaths:string[]};conversation:{messageIdPaths:string[];recordPaths:string[]};semantics:{meaning:'historical-observation';confirmation:'not-inferred'}}
type Candidate={key:string;format:'task'|'conversation'|'native-record'|'transaction-receipt';path:string;recordId?:string;journalId?:string;adapter?:Adapter};
type Checkpoint={actor:string;policyHash:string;sourceSetHash:string;cursor?:string;complete:boolean};
const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
/** A selector returns observed paths as evidence; adjacency or text similarity is never a link. */
function select(value:unknown,path:string,prefix='$'):Array<{value:unknown;path:string}>{
 const walk=(node:unknown,parts:string[],at:string):Array<{value:unknown;path:string}>=>{
  if(!parts.length)return [{value:node,path:at}];const [head,...tail]=parts;
  if(head==='*')return node&&typeof node==='object'?Object.entries(node).flatMap(([k,v])=>walk(v,tail,at+'.'+k)):[];
  return node&&typeof node==='object'&&Object.hasOwn(node,head!)?walk((node as Record<string,unknown>)[head!],tail,at+'.'+head):[];
 };return walk(value,path.split('.'),prefix);
}
/** Actor-private append-only recovery projection. No native save, revision capture, model or engine is invoked. */
export class HistoricalRecovery {
 readonly policy:Policy;readonly policyHash:string;readonly capture:ActionProvenanceService;
 constructor(readonly ctx:AppContext,readonly root:string){
  const policy=parse(readFileSync(new URL('../../../config/agent/historical-provenance.yaml',import.meta.url),'utf8'));
  this.validate(policy,'policy');this.policy=policy;this.policyHash=contentHash(policy);this.capture=ctx.actionProvenance??new ActionProvenanceService(ctx,root);
  if(ctx.sourceRetrieval)ctx.sourceRetrieval.historical=this;
 }
 private validate(value:unknown,definition:string){if(!this.ctx.validator.validate(value,SCHEMA+definition).valid)throw Object.assign(new Error('Invalid historical recovery '+definition+'.'),{status:400});}
 private actor(){const actor=currentReadActor()?.userId;if(!actor||!/^[A-Za-z0-9_-]+$/.test(actor))throw Object.assign(new Error('An authenticated historical reader is required.'),{status:401});return actor;}
 private enabled(){if(!retrievalAdmission(this.ctx).historicalReaderEnabled)throw Object.assign(new Error('Historical reading is disabled; retained captures are unchanged.'),{status:503});}
 private async files(directory:string,depth=0):Promise<string[]>{
  const result:string[]=[];let dir;try{dir=await opendir(directory);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}
  for await(const entry of dir){if(result.length>=this.policy.limits.maxMetadataEntries)break;const path=join(directory,entry.name);if(entry.isFile()&&entry.name.endsWith('.json'))result.push(path);else if(entry.isDirectory()&&depth>0)result.push(...(await this.files(path,depth-1)).slice(0,this.policy.limits.maxMetadataEntries-result.length));}
  return result.sort();
 }
 private async privateFile(path:string){
  const base=await realpath(this.root),actual=await realpath(path);if(!actual.startsWith(base+sep))throw new Error('Historical source unavailable.');
  const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const info=await handle.stat();if(!info.isFile()||info.size>this.policy.limits.maxSourceBytes)throw new Error('Historical source exceeds its read budget.');const text=await handle.readFile('utf8');if(Buffer.byteLength(text)>this.policy.limits.maxSourceBytes)throw new Error('Historical source exceeds its read budget.');return text;}finally{await handle.close();}
 }
 private async candidates(actor:string,view:ReadView){
  const candidates:Candidate[]=[],seen=new Set<string>(),add=(c:Candidate)=>{if(candidates.length<this.policy.limits.maxMetadataEntries&&!seen.has(c.key)){seen.add(c.key);candidates.push(c);}};
  for(const path of await this.files(join(this.root,'_tasks',actor)))if(/^CNV-[A-Za-z0-9_-]+\.json$/.test(basename(path)))add({key:'0:'+basename(path),format:'task',path});
  for(const path of await this.files(join(this.root,actor),2)){
   const parts=relative(join(this.root,actor),path).split(sep);
   if(parts.length===3&&APPLIANCE_ENDPOINTS.includes(parts[0] as typeof APPLIANCE_ENDPOINTS[number]))add({key:'1:'+relative(this.root,path),format:'conversation',path});
  }
  // A stable conversation is read only when an actor-owned task references that exact identity.
  for(const task of candidates.filter(c=>c.format==='task')){
   const id=basename(task.path,'.json'),path=join(this.root,'_conversations',id+'.json');
   try{const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);await handle.close();add({key:'2:'+id,format:'conversation',path});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  }
  for(const entry of [...view.entries.values()].sort((a,b)=>a.recordId.localeCompare(b.recordId))){const adapter=this.policy.recordAdapters[entry.kind??''];if(adapter&&view.ids.has(entry.recordId))add({key:'3:'+entry.recordId,format:adapter.format,path:entry.path,recordId:entry.recordId,adapter});}
  const snapshot=await this.ctx.repoAdapter.captureSnapshot!();
  // Enumerate only this actor's journal headers; inspect bodies in the bounded page below.
  for(const path of await this.files(this.capture.journal.directory(actor,this.policy.receipts.journalGroup)))if(/^ACT-[A-F0-9]{32}\.json$/.test(basename(path)))add({key:'4:'+basename(path),format:'transaction-receipt',path,journalId:basename(path,'.json')});
  return {candidates,snapshot};
 }
 private timestamp(value:unknown){return this.ctx.validator.validateWithSchema(value,{type:'string',format:'date-time'}).valid?value as string:undefined;}
 private async inspect(c:Candidate,actor:string,view:ReadView,snapshot:{repositoryId:string;commit:string},remaining:number):Promise<{item:HistoricalItem;bytes:number}|null>{
  let payload:Record<string,unknown>,source:HistoricalSource,bytes=0;
  const receiptFacts:Array<{document:ReturnType<typeof transactionReceiptDocumentSchema.parse>;fieldPath:string;source:HistoricalSource}>=[];
  if(c.recordId){
   const entry=view.entries.get(c.recordId)!,version=await this.ctx.sourceRetrieval!.versions.header(entry,snapshot.commit),header=await this.ctx.repoAdapter.getFileHeader!(c.path,snapshot);
   if(!header||header.size>this.policy.limits.maxSourceBytes)throw new Error('Source exceeds historical read budget.');if(header.size>remaining)throw Object.assign(new Error('Page byte budget reached.'),{pageBudget:true});bytes=header.size;
   payload=await this.ctx.sourceRetrieval!.versions.committed(version);
   source={kind:'record-commit',identity:c.recordId,recordId:c.recordId,path:c.path,commit:version.commit,repositoryId:version.repositoryId,contentHash:contentHash(payload)};
  }else if(c.format==='transaction-receipt'){
   const text=await this.privateFile(c.path);bytes=Buffer.byteLength(text);if(bytes>remaining)throw Object.assign(new Error('Page byte budget reached.'),{pageBudget:true});
   const action=await this.capture.journal.read<{actor:string;id:string;transactions:Record<string,{request:unknown}>}>(actor,this.policy.receipts.journalGroup,c.journalId!,'action');
   if(!action||action.actor!==actor)return null;
   if(contentHash(action)!==contentHash(object(JSON.parse(text)).value))throw new Error('Action changed while reading.');
   payload=object(action);source={kind:'private-file',identity:action.id,path:relative(this.root,c.path),contentHash:digest(text)};
   for(const [key,plan]of Object.entries(action.transactions).slice(0,this.policy.limits.maxEntriesPerSource)){
    const request=transactionRequestSchema.safeParse(plan.request);if(!request.success||request.data.actorId!==actor||request.data.repositoryId!==snapshot.repositoryId)continue;
    const path=transactionReceiptPath(request.data),header=await this.ctx.repoAdapter.getFileHeader!(path,snapshot);
    if(!header||header.size>this.policy.limits.maxSourceBytes||bytes+header.size>remaining)continue;
    const file=await this.ctx.repoAdapter.getFile(path,snapshot);if(!file)continue;bytes+=header.size;
    const receipt=transactionReceiptDocumentSchema.safeParse(JSON.parse(file.content));
    if(receipt.success&&receipt.data.transactionId===transactionId(request.data)&&contentHash(receipt.data.identity)===contentHash({repositoryId:request.data.repositoryId,actorId:actor,operationId:request.data.operationId,requestFingerprint:request.data.requestFingerprint}))receiptFacts.push({document:receipt.data,fieldPath:'$.value.transactions.'+key+'.request',source:{kind:'transaction-receipt',identity:receipt.data.transactionId,path,repositoryId:snapshot.repositoryId,commit:snapshot.commit,contentHash:digest(file.content)}});
   }
  }else{
   const text=await this.privateFile(c.path);bytes=Buffer.byteLength(text);if(bytes>remaining)throw Object.assign(new Error('Page byte budget reached.'),{pageBudget:true});payload=object(JSON.parse(text));
   if(c.format==='task'){
    const id=basename(c.path,'.json'),state=await new AgentTaskRuntime(this.ctx,this.root,actor).get(id);
    if(contentHash(state)!==contentHash(payload.state))throw new Error('Task changed while reading.');
   }else if(!this.ctx.validator.validate(payload,SCHEMA+'privateThread').valid||payload.userId!==actor)return null;
   source={kind:'private-file',identity:c.format==='task'?String(object(payload.state).conversationId):String(payload.conversationId??relative(this.root,c.path)),path:relative(this.root,c.path),contentHash:digest(text)};
  }
  const requests:HistoricalRequest[]=[],links:HistoricalLink[]=[],gaps:string[]=[];
  const gap=()=>{if(!gaps.length)gaps.push('Some original identifiers, timestamps or links are unavailable; no missing history was inferred.');};
  const link=(relation:HistoricalLink['relation'],target:HistoricalLink['target'],fieldPath:string,receiptSource?:HistoricalSource,fromReceipt=true)=>{
   if(target.kind==='record'&&!view.ids.has(target.id)){gap();return;}
   if(links.length>=this.policy.limits.maxEntriesPerSource){gap();return;}
   links.push({relation,target,proof:{fieldPath,sourceHash:receiptSource&&fromReceipt?receiptSource.contentHash:source.contentHash,...(receiptSource?{receiptSource}:{})}});
  };
  const recordLinks=(value:unknown,paths:string[],prefix:string)=>{for(const path of paths)for(const match of select(value,path,prefix))if(typeof match.value==='string')link('explicit-reference',{kind:'record',id:match.value},match.path);};
  const reviews=(value:unknown,paths:string[],prefix:string)=>{for(const path of paths)for(const match of select(value,path,prefix)){const r=object(match.value);if(typeof r.draftId==='string'&&typeof r.revision==='number'&&typeof r.reviewHash==='string')link('native-review',{kind:'record',id:r.draftId,revision:r.revision,reviewHash:r.reviewHash},match.path);}};
  const request=(text:unknown,fieldPath:string,authorId:string,messageId?:string,taskId?:string,time?:unknown,status?:unknown)=>{
   if(typeof text!=='string'||!text.trim())return;if(text.length>this.policy.limits.maxPromptChars){gap();return;}const content=this.capture.redactHistoricalText(text),occurredAt=this.timestamp(time);
   if(!messageId||!occurredAt)gap();if(requests.length>=this.policy.limits.maxEntriesPerSource){gap();return;}
   requests.push({text:content.value,fieldPath,authorId,redacted:content.mode==='redacted',...(messageId?{messageId}:{}),...(taskId?{taskId}:{}),...(occurredAt?{occurredAt}:{}),...(typeof status==='string'?{status}:{})});
  };
  let occurredAt:string|undefined,status:string|undefined;
  if(c.format==='task'){
   const state=object(payload.state),tasks=Array.isArray(state.tasks)?state.tasks:[];
   for(const [i,raw]of tasks.entries()){
    const task=object(raw),taskId=String(task.taskId),prefix='$.state.tasks.'+i;
    link('task-owner',{kind:'task',id:String(state.conversationId),taskId},prefix+'.taskId');
    const seen=new Map<string,string>();
    for(const path of this.policy.task.requestPaths)for(const match of select(task,path,prefix)){
     const turn=object(match.value),messageId=typeof turn.messageId==='string'?turn.messageId:undefined;
     if(messageId&&seen.has(messageId)){if(seen.get(messageId)!==turn.prompt)gap();continue;}
     if(messageId)seen.set(messageId,String(turn.prompt));
     request(turn.prompt,match.path+'.prompt',actor,messageId,taskId,undefined,turn.phase);
     recordLinks(turn,this.policy.task.sourcePaths,match.path);
    }
    for(const [j,rawAction]of (Array.isArray(task.actions)?task.actions:[]).entries()){
     const action=object(rawAction),at=prefix+'.actions.'+j;
     recordLinks(action,this.policy.task.actionRecordPaths,at);reviews(action,this.policy.task.reviewPaths,at);
    }
   }
  }else if(c.format==='conversation'){
   for(const [i,raw]of (Array.isArray(payload.messages)?payload.messages:[]).entries()){
    const message=object(raw);if(message.role!=='user')continue;
    const messageId=this.policy.conversation.messageIdPaths.flatMap(p=>select(message,p)).map(m=>m.value).find(v=>typeof v==='string') as string|undefined;
    request(message.content,'$.messages.'+i+'.content',String(payload.userId),messageId,undefined,message.createdAt);
   }
   recordLinks(payload,this.policy.conversation.recordPaths,'$');
  }else if(c.format==='native-record'){
   const adapter=c.adapter!;
   for(const path of adapter.taskOwnerPaths??[])for(const match of select(payload,path)){
    const owner=object(match.value);if(typeof owner.conversationId==='string'&&typeof owner.taskId==='string')link('task-owner',{kind:'task',id:owner.conversationId,taskId:owner.taskId,...(typeof owner.actionId==='string'?{actionId:owner.actionId}:{})},match.path);
   }
   recordLinks(payload,adapter.recordPaths??[],'$');reviews(payload,adapter.reviewPaths??[],'$');
   if(adapter.timePath)occurredAt=this.timestamp(select(payload,adapter.timePath)[0]?.value);
   if(adapter.statusPath){const value=select(payload,adapter.statusPath)[0]?.value;if(typeof value==='string')status=value;}
  }else{
   status=receiptFacts.length?'verified-receipt-links':'receipt-unavailable';
   const byPath=new Map([...view.entries.values()].filter(e=>view.ids.has(e.recordId)).map(e=>[e.path,e.recordId]));
   for(const {document,fieldPath,source:receiptSource}of receiptFacts){
    link('transaction-receipt',{kind:'receipt',id:document.transactionId,occurredAt:document.recordedAt},fieldPath,receiptSource,false);
    for(const [i,write]of document.writes.entries()){const id=byPath.get(write.path);if(id)link('explicit-reference',{kind:'record',id},'$.writes.'+i+'.path',receiptSource);}
   }
  }
  if(!requests.length)gap();
  const item:HistoricalItem={kind:c.format,identity:source.identity,source,requests,links,gaps,coverage:requests.length&&links.length&&!gaps.length?'exact':requests.length||links.length?'partial':'missing',availability:'available',...(occurredAt?{occurredAt}:{}),...(status?{status}:{})};
  this.validate(item,'item');return {item,bytes};
 }
 async inventory(query:Query={}):Promise<HistoricalPage>{
  this.enabled();this.validate(query,'query');const actor=this.actor(),started=Date.now(),view=await this.ctx.sourceReads!.view(),{candidates,snapshot}=await this.candidates(actor,view);
  const sourceSetHash=contentHash({actor,commit:snapshot.commit,permissions:[...view.ids].sort(),candidates:candidates.map(c=>c.key),policy:this.policyHash});
  let offset=0;if(query.cursor){try{const cursor=JSON.parse(Buffer.from(query.cursor,'base64url').toString());if(cursor.sourceSetHash!==sourceSetHash||!Number.isSafeInteger(cursor.offset)||cursor.offset<0)throw new Error();offset=cursor.offset;}catch{throw Object.assign(new Error('Historical inventory changed. Restart the bounded inventory.'),{status:409});}}
  const items:HistoricalItem[]=[],gaps:string[]=[];let bytes=0,consumed=0;
  for(const candidate of candidates.slice(offset)){
   if(consumed>=this.policy.limits.maxCandidates||items.length>=Math.min(query.limit??this.policy.limits.maxBatch,this.policy.limits.maxBatch)||bytes>=this.policy.limits.maxBatchBytes||Date.now()-started>this.policy.limits.maxScanMs)break;
   try{const observed=await this.inspect(candidate,actor,view,snapshot,this.policy.limits.maxBatchBytes-bytes);consumed++;if(observed){items.push(observed.item);bytes+=observed.bytes;}}catch(error){if((error as {pageBudget?:boolean}).pageBudget)break;consumed++;gaps.push('A historical source is unavailable, changed or exceeds its read budget.');}
  }
  if(candidates.length>=this.policy.limits.maxMetadataEntries)gaps.push('The historical metadata budget was reached; inventory is incomplete.');
  if(!consumed&&offset<candidates.length)throw Object.assign(new Error('Historical inventory exceeded its read budget; no progress was recorded.'),{status:422});
  const fresh=await this.ctx.sourceReads!.view();if(fresh.commit!==view.commit||contentHash([...view.ids].sort())!==contentHash([...fresh.ids].sort()))throw Object.assign(new Error('Historical source access changed during inventory.'),{status:409});
  const result:HistoricalPage={items,coverage:!items.length?'missing':gaps.length||items.some(i=>i.coverage!=='exact')?'partial':'exact',gaps:[...new Set(gaps)],sourceSetHash,...(offset+consumed<candidates.length?{nextCursor:Buffer.from(JSON.stringify({sourceSetHash,offset:offset+consumed})).toString('base64url')}:{})};
  this.validate(result,'page');return result;
 }
 projectionPath(actor:string,id:string){return this.capture.journal.path(actor,'history-projections',id);}
 private targets(item:HistoricalItem):WorkingHistoryRequest['target'][] {
  const targets:WorkingHistoryRequest['target'][]=[];if(item.source.recordId)targets.push({kind:'record',id:item.source.recordId});
  for(const link of item.links){if(link.target.kind==='record')targets.push({kind:'record',id:link.target.id});else if(link.target.kind==='task'&&link.target.taskId)targets.push({kind:'task',conversationId:link.target.id,taskId:link.target.taskId});}
  return [...new Map(targets.map(t=>[contentHash(t),t])).values()];
 }
 async migrate(query:Query={}){
  this.enabled();this.validate(query,'query');const actor=this.actor(),journal=this.capture.journal,key=this.policyHash;
  return journal.change<Checkpoint,{imported:number;retained:number;coverage:HistoricalPage['coverage'];nextCursor?:string}>(actor,'history-checkpoints',key,'historicalCheckpoint',async checkpoint=>{
   const cursor=query.cursor??(!query.restart&&!checkpoint?.complete?checkpoint?.cursor:undefined),page=await this.inventory({...query,...(cursor?{cursor}:{})});let imported=0,retained=0;
   for(const item of page.items){
    const id='HPR-'+contentHash({kind:item.source.kind,identity:item.source.identity,repositoryId:item.source.repositoryId??null,contentHash:item.source.contentHash,policy:this.policyHash}).slice(0,32).toUpperCase();
    await journal.change<HistoricalProjection,void>(actor,'history-projections',id,'historicalProjection',async before=>{
     if(before){if(before.actor!==actor||before.source.contentHash!==item.source.contentHash)throw new Error('Historical capture identity changed.');retained++;return {value:before,result:undefined};}
     imported++;return {value:{...item,id,actor,schemaVersion:1,policyHash:this.policyHash,capturedAt:new Date().toISOString(),meaning:this.policy.semantics.meaning,confirmation:this.policy.semantics.confirmation},result:undefined};
    });
    // Rebuild missing bindings even when a crash retained the projection before its checkpoint.
    for(const target of this.targets(item))await journal.change<{actor:string;ids:string[]},void>(actor,'history-bindings',contentHash(target),'historicalBinding',async before=>({value:{actor,ids:[...new Set([...(before?.ids??[]),id])]},result:undefined}));
   }
   return {value:{actor,policyHash:this.policyHash,sourceSetHash:page.sourceSetHash,complete:!page.nextCursor,...(page.nextCursor?{cursor:page.nextCursor}:{})},result:{imported,retained,coverage:page.coverage,...(page.nextCursor?{nextCursor:page.nextCursor}:{})}};
  });
 }
 async history(target:WorkingHistoryRequest['target']):Promise<HistoricalHistory>{
  this.enabled();if(!this.ctx.validator.validate({target},'https://computable-lab.com/schema/computable-lab/query/working-history.schema.yaml#/$defs/request').valid)throw Object.assign(new Error('Invalid historical target.'),{status:400});
  const actor=this.actor(),view=await this.ctx.sourceReads!.view(),result:HistoricalHistory={entries:[],coverage:'missing',gaps:[],citations:[]};let bytes=0;
  if(target.kind==='record'&&!view.ids.has(target.id))return result;
  const binding=await this.capture.journal.read<{actor:string;ids:string[]}>(actor,'history-bindings',contentHash(target),'historicalBinding');
  if(binding&&binding.actor!==actor)throw new Error('Historical binding is unavailable.');
  for(const id of (binding?.ids??[]).slice(-this.policy.limits.maxHistory).reverse()){
   const entry=await this.capture.journal.read<HistoricalProjection>(actor,'history-projections',id,'historicalProjection');if(!entry||entry.actor!==actor)continue;
   if(entry.source.recordId&&!view.ids.has(entry.source.recordId)){result.gaps.push('A historical source is unavailable.');continue;}
   const links=entry.links.filter(l=>l.target.kind!=='record'||view.ids.has(l.target.id));
   for(const [index,request]of entry.requests.entries())if(result.citations!.length<this.policy.limits.maxHistory)result.citations!.push(this.citation(entry,index,request.text));
   const display={...entry,links,availability:'retained-capture' as const,...(links.length!==entry.links.length?{coverage:'partial' as const,gaps:[...entry.gaps,'A linked source is unavailable.']}:{})};
   bytes+=Buffer.byteLength(JSON.stringify(display));if(bytes>this.policy.limits.maxHistoryBytes){result.gaps.push('Some historical entries exceed the display budget. Exact source citations remain available.');break;}
   result.entries.push(display);
  }
  result.coverage=result.entries.length?result.entries.every(e=>e.coverage==='exact')&&!result.gaps.length?'exact':'partial':'missing';
  const fresh=await this.ctx.sourceReads!.view();if(contentHash([...view.ids].sort())!==contentHash([...fresh.ids].sort()))throw new Error('Historical source access changed.');
  this.validate(result,'history');return result;
 }
 private citation(entry:HistoricalProjection,index:number,text:string):Citation{
  const request=entry.requests[index]!,anchor=request.messageId?{kind:'message' as const,quality:'observed' as const,messageId:request.messageId}:{kind:'document' as const,quality:'document-only' as const};
  const locator:HistoricalLocator={kind:'historical-capture',captureId:entry.id,captureHash:contentHash(entry),requestIndex:index,sourceId:entry.source.identity,fieldPath:request.fieldPath,adapter:{id:'historical-provenance',version:'1'},anchor,textHash:digest(text)};
  return {id:contentHash(locator),sourceClass:'request',meaning:'request',sourceState:'historical',locator,excerpt:text.slice(0,this.ctx.sourceRetrieval!.policy.budgets.maxExcerptChars)};
 }
 private async captured(locator:HistoricalLocator,view:ReadView){
  const entry=await this.capture.journal.read<HistoricalProjection>(this.actor(),'history-projections',locator.captureId,'historicalProjection');
  if(!entry||entry.actor!==this.actor()||entry.source.recordId&&!view.ids.has(entry.source.recordId)||contentHash(entry)!==locator.captureHash)throw Object.assign(new Error('Historical source unavailable.'),{status:404});
  const request=entry.requests[locator.requestIndex];
  if(!request||entry.source.identity!==locator.sourceId||request.fieldPath!==locator.fieldPath||digest(request.text)!==locator.textHash||locator.anchor.kind==='message'&&request.messageId!==locator.anchor.messageId||locator.anchor.kind!=='message'&&locator.anchor.kind!=='document')throw Object.assign(new Error('Historical source version unavailable.'),{status:404});
  return {entry,request};
 }
 async canReadLocator(locator:HistoricalLocator,view?:ReadView){try{this.enabled();await this.captured(locator,view??await this.ctx.sourceReads!.view());return true;}catch{return false;}}
 async readCitation(input:{locator:HistoricalLocator;offset?:number;length?:number}):Promise<Citation>{
  this.enabled();const view=await this.ctx.sourceReads!.view(),{entry,request}=await this.captured(input.locator,view),start=input.offset??input.locator.anchor.span?.start??0;
  const length=Math.min(input.length??((input.locator.anchor.span?.end??start+this.ctx.sourceRetrieval!.policy.budgets.maxExcerptChars)-start),this.ctx.sourceRetrieval!.policy.budgets.maxSourceChars);
  if(start>request.text.length||length<0)throw Object.assign(new Error('Historical source range unavailable.'),{status:404});
  const citation=this.citation(entry,input.locator.requestIndex,request.text),end=Math.min(request.text.length,start+length);
  citation.locator.anchor={...citation.locator.anchor,span:{start,end,offsetUnit:'utf16-code-units',representation:'source-text'}};citation.excerpt=request.text.slice(start,end);citation.id=contentHash(citation.locator);
  const fresh=await this.ctx.sourceReads!.view();if(contentHash([...view.ids].sort())!==contentHash([...fresh.ids].sort()))throw new Error('Historical source access changed.');
  if(!this.ctx.validator.validate(citation,'https://computable-lab.com/schema/computable-lab/query/source-retrieval.schema.yaml#/$defs/citation').valid)throw new Error('Historical citation is unavailable.');
  return citation;
 }
}
