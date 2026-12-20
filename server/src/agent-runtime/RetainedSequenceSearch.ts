import {sequenceProjectFields,sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {buildTargetSetQuery,resolveCurrentTargetSetPin} from '../sequences/SequenceLibrary.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,contentHash,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {conservationPolicy} from '../sequences/conservationCompute.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {projectAgentTask} from './TaskProjection.js';
import type {AgentTaskState,RuntimeCommand,ReviewReference,RuntimeTask,RuntimeAction} from './types.js';
const schema='https://computable-lab.com/schema/computable-lab/workflow/conservation-task.schema.yaml';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
/** Durable, provider-observed searches shared by intake and region review. */
export class RetainedSequenceSearch {
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string,private readonly adapter:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private service(){return new SequenceService(this.ctx,this.actor)}
 private validate<T>(raw:unknown,id:string):T{const v=this.ctx.validator.validate(raw,id);if(!v.valid)throw new AgentRuntimeError('Invalid retained search request.',400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const s=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:s.revision,command})).state}
 private current(state:AgentTaskState,scope?:{taskId:string;actionId:string}){const task=state.tasks.find(t=>t.taskId===(scope?.taskId??state.activeTaskId)),action=task?.actions.find(a=>a.actionId===(scope?.actionId??task.currentActionId));if(!task||task.taskId!==state.activeTaskId||!action||task.currentActionId!==action.actionId||action.adapterId!==this.adapter)throw new AgentRuntimeError('The original search decision changed.');return {task,action}}
 private async draft(id:string,task:RuntimeTask,action:RuntimeAction){if(!action.review)return null;const draft=object((await this.service().read(action.review.draftId)).payload);if(draft.actor!==this.actor||contentHash(object(draft.input).taskOwner)!==contentHash({conversationId:id,taskId:task.taskId})||draft.revision!==action.review.revision||object(draft.compiled).reviewHash!==action.review.reviewHash)throw new AgentRuntimeError('The original native review changed.');return draft}
 /** Resolve the curation's target-set pin: exact revision, actor access, set kind.
  * A stale or unreadable pin is refused (409) with a visible message. */
 private async targetSet(pin:Record<string,unknown>){
  if(typeof pin.id!=='string')return undefined;
  await resolveCurrentTargetSetPin(this.ctx,this.actor,pin);
  const revision=await new RecordRevisionService(this.ctx.store).read(object(pin).revisionRef as {id:string},pin.id);
  return object(revision.payload.snapshot);
 }
 /** The deterministic marker/taxon query declared for a target-set scope;
  * missing/ambiguous member identities are a visible refusal, never a guess. */
 private async declaredQuery(set:Record<string,any>,marker:string){
  const built=await buildTargetSetQuery(set,marker);
  if(built.gaps.length||!built.query)throw new AgentRuntimeError('The target set cannot scope a search: '+built.gaps.join(' '),422);
  return built.query;
 }
 /** Verify a retained snapshot's target-set ref against the curation pin (both directions). */
 private verifyTargetSetRef(snapshot:Record<string,any>,pin:Record<string,unknown>|undefined){
  const retained=object(snapshot.targetSetRef??null);
  if(pin&&typeof pin.id==='string'){
   if(contentHash(retained)!==contentHash(object(pin).revisionRef))throw new AgentRuntimeError('The retained search belongs to a different target-set revision.',409);
  }else if(retained.id){
   throw new AgentRuntimeError('The retained search names a target-set revision this curation does not carry.',409);
  }
 }
 async recoverSearch(id:string,state:AgentTaskState){
  const {task,action}=this.current(state),pending=object(action.workingValues.pendingSearch),review=pending.review as ReviewReference|undefined;if(!review)return state;
  const native=object((await this.service().read(review.draftId)).payload),nativeInput=object(native.input),nativeCompiled=object(native.compiled);
  if(native.actor!==this.actor||nativeInput.adapter!=='sequence-search'||contentHash(nativeInput.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId})||native.revision!==review.revision||nativeCompiled.reviewHash!==review.reviewHash)throw new AgentRuntimeError('The retained search review changed.');
  if(native.status!=='accepted')return state;
  const result=object(nativeCompiled.result),ref=object(result.revisionRef),record=await this.service().read(String(ref.id)),snapshot=object(object(record.payload).snapshot);
  if(snapshot.kind!=='sequence-search-snapshot'||contentHash(sequenceProjectIds(snapshot))!==contentHash(sequenceProjectIds(action.input))||snapshot.contentHash!==object(pending.snapshot).contentHash||snapshot.query!==object(pending.snapshot).query)throw new AgentRuntimeError('The search receipt disagrees with its captured response.');
  // A target-set-scoped restore refuses a stale pin or a ref mismatch instead
  // of silently re-searching.
  const pin=object(object(action.input).targetSet);
  await this.targetSet(pin);
  this.verifyTargetSetRef(snapshot,pin);
  return this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:null,lastSearch:{requestRevision:pending.requestRevision,hash:pending.hash},searches:[...(action.workingValues.searches as Array<{id:string}>??[]).filter(r=>r.id!==ref.id),ref]}});
 }
 async search(id:string,raw:unknown,registry:ToolRegistry){const input=this.validate<Scope&{query:string;filters:{organism?:string;canonicalOnly?:boolean}}>(raw,schema+'#/$defs/search');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);state=await this.recoverSearch(id,state);let {task,action}=this.current(state,input);const hash=contentHash({query:input.query,filters:input.filters}),prior=object(action.workingValues.lastSearch),pending=object(action.workingValues.pendingSearch);
  if(prior.requestRevision===input.expectedRevision&&prior.hash===hash)return projectAgentTask(this.ctx,state);
  if(action.status!=='pending'||state.revision!==input.expectedRevision&&!(pending.requestRevision===input.expectedRevision&&pending.hash===hash))throw new AgentRuntimeError('The search decision changed; finish the pending save or reload.');
  const native=await this.draft(id,task,action);if(native&&native.status!=='review')throw new AgentRuntimeError('Finish the current native save first.');
  if(object(action.workingValues.pendingSave).key)throw new AgentRuntimeError('Finish the original native save before changing search evidence.');
  const reuse=pending.hash===hash,key=reuse&&typeof pending.key==='string'?pending.key:'search-'+randomUUID();
  if(!reuse||!pending.key){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision}}});({task,action}=this.current(state,input))}
  let snapshot=reuse?pending.snapshot as Record<string,any>|undefined:undefined;
  if(!snapshot){
   // A target-set pin scopes the search: the provider query is the deterministic
   // marker/taxon construction over the accepted member identities, never a
   // free guess. Missing/ambiguous identities are a visible refusal.
   const pin=object(object(action.input).targetSet),targetSet=await this.targetSet(pin);
   const query=targetSet?await this.declaredQuery(targetSet,String(input.query)):input.query;
   const tool=registry.get(conservationPolicy().searchTool);if(!tool)throw new AgentRuntimeError('Nucleotide search is unavailable; supplied sequence scope remains explicit.',503);
   const result=await tool.handler({query,...input.filters,limit:conservationPolicy().searchLimit}),text=result.content.filter(c=>c.type==='text').map(c=>(c as {text:string}).text).join('\n');if(result.isError)throw new AgentRuntimeError(text,502);if(Buffer.byteLength(text)>conservationPolicy().maxSearchBytes)throw new AgentRuntimeError('The source response exceeds the declared retained-search limit.',422);const data=JSON.parse(text),rows=Array.isArray(data.results)?data.results:[],total=Number.isSafeInteger(data.total)&&data.total>=0?data.total:null;
   const candidates=rows.map((r:any)=>({accession:String(r.accessionVersion??r.accessionversion??r.accession??r.uid??''),label:String(r.title??r.label??r.accession??''),...(r.url?{url:String(r.url)}:{}),...((r.taxId??r.taxid)?{taxonId:'NCBITaxon:'+(r.taxId??r.taxid)}:{})}));if(candidates.some((r:any)=>!r.accession))throw new AgentRuntimeError('The source returned a candidate without an accession.',502);
   snapshot={kind:'sequence-search-snapshot',id:'SSRC-'+contentHash([this.actor,key,data]).slice(0,24),...sequenceProjectFields(action.input),source:conservationPolicy().searchSource,query,filters:input.filters,retrievedAt:new Date().toISOString(),requestedLimit:conservationPolicy().searchLimit,reportedTotal:total,returnedCount:candidates.length,truncated:total===null?null:total>candidates.length,raw:data,contentHash:contentHash(data),queryTranslation:data.queryTranslation??null,candidates,...(targetSet?{targetSetRef:object(pin).revisionRef}:{})};
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision,snapshot}}});({task,action}=this.current(state,input));
  }
  const draft=await new FormDraftService(this.ctx,this.actor).compile({adapter:'sequence-search',intent:{operation:'retain_sequence_search',snapshot},taskOwner:{conversationId:id,taskId:task.taskId}},key);if(!draft.canAccept)throw new AgentRuntimeError(draft.diagnostics.map(d=>d.message).join('; '),422);
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision,snapshot,review:tuple(draft)}}});({task,action}=this.current(state,input));
  const saved=await new FormDraftService(this.ctx,this.actor).accept(tuple(draft)),ref=object(saved).revisionRef;
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:null,lastSearch:{requestRevision:input.expectedRevision,hash},searches:[...(action.workingValues.searches as unknown[]??[]),ref]}});
  return projectAgentTask(this.ctx,state);
 })}
 async searchEvidence(id:string,actionId?:string){const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===(state.activeTaskId??state.tasks.at(-1)?.taskId)),action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===this.adapter):task?.actions.filter(a=>a.adapterId===this.adapter).at(-1);const results=[];for(const ref of action?.workingValues.searches as Array<{id:string}>??[]){const record=await this.service().read(ref.id);results.push({revisionRef:ref,...object(object(record.payload).snapshot)})}return results}
}
