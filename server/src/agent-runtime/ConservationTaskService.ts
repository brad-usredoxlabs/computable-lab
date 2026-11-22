import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {conservationPolicy} from '../sequences/conservationCompute.js';
import {pinConservationAlignment,readConservationAlignment,makeConservationDeclaration,previewConservation,readConservationSet} from '../sequences/ConservationWorkspace.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import type {RuntimeAction,RuntimeTask,AgentTaskState,RuntimeCommand,ReviewReference} from './types.js';
const base='https://computable-lab.com/schema/computable-lab/workflow/',schema=base+'conservation-task.schema.yaml';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const editable=new Set(['label','question','metric','denominator','weighting','gap','ambiguity','coverage','coverageDenominator','membership','regions','notes','searchDecisions']);
export class ConservationTaskService{
 static readonly compositionInputSchema=schema;
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private service(){return new SequenceService(this.ctx,this.actor)}
 private validate<T>(raw:unknown,id:string):T{const v=this.ctx.validator.validate(raw,id);if(!v.valid)throw new AgentRuntimeError(v.errors.map(e=>e.path+' '+e.message).join('; '),400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const s=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:s.revision,command})).state}
 private current(state:AgentTaskState,scope?:{taskId:string;actionId:string}){const task=state.tasks.find(t=>t.taskId===(scope?.taskId??state.activeTaskId)),action=task?.actions.find(a=>a.actionId===(scope?.actionId??task.currentActionId));if(!task||task.taskId!==state.activeTaskId||!action||task.currentActionId!==action.actionId||action.adapterId!==conservationPolicy().adapter)throw new AgentRuntimeError('The original region decision changed.');return {task,action}}
 private async draft(id:string,task:RuntimeTask,action:RuntimeAction){
  if(!action.review)return null;
  const draft=object((await this.service().read(action.review.draftId)).payload),input=object(draft.input),compiled=object(draft.compiled);
  if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||input.adapter!==conservationPolicy().reviewAdapter||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId}))throw new AgentRuntimeError('The scoped native region review changed.');
  return draft;
 }
 async start(raw:unknown){const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,schema),id=input.taskOwner.conversationId;return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=state.tasks.find(t=>t.taskId===state.activeTaskId),draft=object((await this.service().read(input.review.draftId)).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,conservationPolicy().adapter),tab=acceptedActiveTab(object(compiled.result),spec.discovery!.workspaceEntry!,spec.surface);
  if(!task||task.taskId!==input.taskOwner.taskId||draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!=='workstate'||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof tab?.alignmentRunId!=='string')throw new AgentRuntimeError('Accept the original region workspace review first.');
  const actionId='regions-'+contentHash([task.taskId,input.review]).slice(0,32);
  if(task.actions.some(a=>a.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This region decision already finished.');return projectAgentTask(this.ctx,state)}
  if(task.currentActionId)throw new AgentRuntimeError('Finish the current decision first.');
  const pins=await pinConservationAlignment(this.service(),this.ctx,tab!.alignmentRunId as string),project=object(task.context.editorContext).studyId;
  if(project&&project!==pins.studyId)throw new AgentRuntimeError('The alignment belongs to another project.');
  state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{...pins,entryReview:input.review}});
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId,workingValues:{fields:{label:'Selected alignment regions',question:task.prompt??'',regions:[]},searches:[]}});
  return projectAgentTask(this.ctx,state);
 })}
 private intent(id:string,task:RuntimeTask,action:RuntimeAction,raw?:Record<string,any>){
  const fields=object(action.workingValues.fields),pins=action.input;
  if(raw)raw={...raw,label:raw.label??fields.label,notes:raw.notes??fields.notes??''};
  if(raw&&(raw.operation!=='save_conservation_intervals'||object(raw.alignmentRef).id!==object(pins.artifactRef).id))throw new AgentRuntimeError('Keep the original pinned alignment artifact.');
  return {...(raw??{operation:'save_conservation_intervals',label:fields.label,declaration:makeConservationDeclaration(fields,this.actor,id+':'+task.taskId),regions:fields.regions,notes:fields.notes??''}),alignmentRef:pins.artifactRef,producingRunRef:pins.producingRunRef,...(pins.dataRef?{dataRef:pins.dataRef}:{}),...(pins.supersedes?{supersedes:pins.supersedes}:{}),searchRefs:action.workingValues.searches??[],searchDecisions:fields.searchDecisions??{},declaration:raw?{...object(raw.declaration),objective:{...object(object(raw.declaration).objective),decided_by:this.actor,decision_ref:id+':'+task.taskId}}:makeConservationDeclaration(fields,this.actor,id+':'+task.taskId)};
 }
 async update(id:string,raw:unknown){const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{
  const state=await this.runtime.get(id),{task,action}=this.current(state,input),draft=await this.draft(id,task,action);
  if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision)||draft&&draft.status!=='review')throw new AgentRuntimeError('Another device changed this decision or its save is incomplete. Reload before editing.');
  for(const key of Object.keys(object(input.workingValues.fields)))if(!editable.has(key))throw new AgentRuntimeError('This region field is server-owned: '+key,400);
  return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:object(input.workingValues.fields),pendingSave:null,reviewBaseline:null}}));
 })}
 async source(id:string,actionId?:string){const state=await this.runtime.get(id),action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===conservationPolicy().adapter):state.tasks.flatMap(t=>t.actions).filter(a=>a.adapterId===conservationPolicy().adapter).at(-1);if(!action)throw new AgentRuntimeError('The pinned region source is unavailable.');const s=await readConservationAlignment(this.service(),this.ctx,String(object(action.input.artifactRef).id),action.input);return {studyId:s.studyId,rows:s.rows,members:s.members,policy:conservationPolicy(),sourceScope:'Only the pinned alignment; public-search coverage is unknown unless a retained search is attached.'}}
 async preview(id:string,raw:unknown){const scope=this.validate<Scope>(raw,schema+'#/$defs/scope'),state=await this.runtime.get(id),{task,action}=this.current(state,scope);if(state.revision!==scope.expectedRevision)throw new AgentRuntimeError('The region inputs changed.');const intent=this.intent(id,task,action);this.service().validate({...intent,requestId:'preview'});const result=await previewConservation(this.service(),this.ctx,intent);return {inputHash:contentHash(action.workingValues.fields),results:result.results}}
 private fields(intent:Record<string,any>){const d=object(intent.declaration),groups=object(d.groups),membership:Record<string,unknown>={};for(const role of ['target','outgroup'])for(const id of groups[role] as string[]??[])membership[id]={role,...(object(groups.taxa)[id]?{taxonId:object(groups.taxa)[id]}:{})};for(const row of groups.excluded as any[]??[])membership[row.sequenceId]={role:'excluded',reason:row.reason};return {label:intent.label,question:object(d.objective).question,metric:object(d.metric).id,denominator:object(d.metric).denominator,weighting:object(d.metric).weighting,gap:object(d.gap_policy).treatment,ambiguity:object(d.ambiguity_policy).treatment,coverage:object(d.coverage).threshold,coverageDenominator:object(d.coverage).denominator,membership,regions:intent.regions,notes:intent.notes??'',searchDecisions:intent.searchDecisions??{}}}
 private async compileLocked(id:string,scope:Scope,raw?:Record<string,any>,key?:string){
  let state=await this.runtime.get(id);const {task,action}=this.current(state,scope),intent=this.intent(id,task,action,raw),prior=await this.draft(id,task,action),hash=contentHash(intent);
  if(state.revision!==scope.expectedRevision){if(prior?.status==='review'&&action.workingValues.proposalHash===hash)return {view:projectAgentTask(this.ctx,state),compiled:prior.compiled as CompiledDraft};throw new AgentRuntimeError('Another device changed the region review.')}
  if(action.status!=='pending'||prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the original native save first.');
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:conservationPolicy().reviewAdapter,intent,taskOwner:{conversationId:id,taskId:task.taskId},...(!key&&prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},key??id+':'+action.actionId+':'+state.revision+':'+hash);
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:tuple(compiled),workingValues:{...action.workingValues,reviewBaseline:action.workingValues.reviewBaseline??action.workingValues.fields,fields:compiled.canAccept?this.fields(intent):action.workingValues.fields,proposalHash:hash}});
  return {view:projectAgentTask(this.ctx,state),compiled};
 }
 async compileReview(id:string,raw:unknown){const input=this.validate<Scope&{intent:Record<string,any>}>(raw,base+'native-creation-task.schema.yaml');return this.locked(id,()=>this.compileLocked(id,input,input.intent))}
 async review(id:string){const state=await this.runtime.get(id),{task,action}=this.current(state),draft=await this.draft(id,task,action);return draft?.status==='review'?draft.compiled:null}
 async reject(id:string,raw:unknown){const input=this.validate<Scope>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{const state=await this.runtime.get(id),{task,action}=this.current(state,input),draft=await this.draft(id,task,action);if(state.revision!==input.expectedRevision||action.status!=='pending'||draft&&draft.status!=='review')throw new AgentRuntimeError('The native review changed.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null}}))})}
 async save(id:string,raw:unknown){const input=this.validate<Scope&{review?:ReviewReference;input?:{operation:string}}>(raw,schema+'#/$defs/save');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const prior=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId);
  if(prior?.status==='consumed'&&prior.adapterId===conservationPolicy().adapter){await verifyInteractionReferences(this.ctx,this.actor,prior.boundResult!);await readConservationSet(this.service(),this.ctx,String(object(prior.continuation?.nativeSelection).regionSetId));return projectAgentTask(this.ctx,state)}
  let {task,action}=this.current(state,input);
  if(state.revision!==input.expectedRevision&&object(action.workingValues.pendingSave).requestRevision!==input.expectedRevision&&action.workingValues.saveRequestRevision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this region decision.');
  if(input.review&&contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The native review tuple changed.');
  if(!action.review){
   const pending=object(action.workingValues.pendingSave),key=typeof pending.key==='string'?pending.key:'regions-save-'+randomUUID(),intent=pending.intent as Record<string,any>|undefined;
   if(!pending.key)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSave:{key,intent:this.intent(id,task,action),requestRevision:input.expectedRevision}}});
   const compiled=await this.compileLocked(id,{...input,expectedRevision:state.revision},intent,key);state=compiled.view.state;({task,action}=this.current(state,input));
  }
  const draft=await this.draft(id,task,action);
  if(draft?.status!=='accepted'&&!object(draft?.compiled).canAccept)throw new AgentRuntimeError((object(draft?.compiled).diagnostics as any[]??[]).map(d=>d.message).join('; ')||'Review the missing region fields.',422);
  if(action.status==='pending'){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:action.review!,workingValues:{...action.workingValues,saveRequestRevision:input.expectedRevision}});state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId})}
  if(draft?.status!=='accepted')await new FormDraftService(this.ctx,this.actor).accept(action.review!);
  return this.complete(id);
 })}
 private async complete(id:string){
  let state=await this.runtime.get(id);const {task,action}=this.current(state),draft=await this.draft(id,task,action);
  if(draft?.status!=='accepted')return projectAgentTask(this.ctx,state);
  const compiled=object(draft.compiled),result=object(compiled.result),set=await readConservationSet(this.service(),this.ctx,String(result.recordId)),planned=(compiled.writes as any[]).find(w=>w.recordId===set.sourceId),current=object((await this.service().read(set.sourceId)).payload);
  const strip=(p:Record<string,unknown>)=>Object.fromEntries(Object.entries(p).filter(([k])=>!['createdBy','createdAt','updatedAt','@context','@id','@type'].includes(k)));
  if(!planned||contentHash(strip(planned.payload))!==contentHash(strip(current))||contentHash(action.workingValues.fields)!==contentHash(this.fields(object(object(draft.input).intent))))throw new AgentRuntimeError('The saved region decision differs from its accepted review.');
  if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});
  const saved=this.current(state);if(!saved.action.boundResult)throw new AgentRuntimeError('The native save returned no verified region set.');await verifyInteractionReferences(this.ctx,this.actor,saved.action.boundResult);
  const url='/sequences/regions/'+String(action.input.alignmentRunId)+'?'+new URLSearchParams({regions:set.sourceId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId}),summary='Saved '+set.intervals.length+' alignment regions with pinned source maps and explicit group/policy evidence.',delivery=action.continuation??{deliveryId:'region-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:set.source.studyId,alignmentRunId:action.input.alignmentRunId,regionSetId:set.sourceId,url}};
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
  await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
 }
 get(id:string){return this.restoreRead(id)}
 private async recoverSearch(id:string,state:AgentTaskState){
  const {task,action}=this.current(state),pending=object(action.workingValues.pendingSearch),review=pending.review as ReviewReference|undefined;if(!review)return state;
  const native=object((await this.service().read(review.draftId)).payload),nativeInput=object(native.input),nativeCompiled=object(native.compiled);
  if(native.actor!==this.actor||nativeInput.adapter!=='sequence-search'||contentHash(nativeInput.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId})||native.revision!==review.revision||nativeCompiled.reviewHash!==review.reviewHash)throw new AgentRuntimeError('The retained search review changed.');
  if(native.status!=='accepted')return state;
  const result=object(nativeCompiled.result),ref=object(result.revisionRef),record=await this.service().read(String(ref.id)),snapshot=object(object(record.payload).snapshot);
  if(snapshot.kind!=='sequence-search-snapshot'||snapshot.studyId!==action.input.studyId||snapshot.contentHash!==object(pending.snapshot).contentHash||snapshot.query!==object(pending.snapshot).query)throw new AgentRuntimeError('The search receipt disagrees with its captured response.');
  return this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:null,lastSearch:{requestRevision:pending.requestRevision,hash:pending.hash},searches:[...(action.workingValues.searches as Array<{id:string}>??[]).filter(r=>r.id!==ref.id),ref]}});
 }
 async restoreRead(id:string){return this.locked(id,async()=>{let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);state=await this.recoverSearch(id,state);const {task,action}=this.current(state),draft=await this.draft(id,task,action);if(draft?.status==='accepted')return this.complete(id);if(draft?.status==='rejected'&&action.status==='pending')state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null}});return projectAgentTask(this.ctx,state)})}
 async advance(id:string,raw:unknown){this.validate(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.restoreRead(id)}
 async revise(id:string,raw:unknown){const input=this.validate<Scope>(raw,schema+'#/$defs/scope');return this.locked(id,async()=>{
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),action=task?.actions.find(a=>a.actionId===input.actionId);if(!task||!action||action.adapterId!==conservationPolicy().adapter||!action.boundResult)throw new AgentRuntimeError('Choose a completed native region decision.');
  const set=await readConservationSet(this.service(),this.ctx,String(object(action.continuation?.nativeSelection).regionSetId)),spec=await interactionAdapter(this.ctx,conservationPolicy().adapter),supersedes=await this.service().pin({id:set.sourceId},['conservation-region-set']);
  const next=await this.runtime.reviseNativeTask(id,task.taskId,action.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId:'regions-revision-'+contentHash(input).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{...action.input,supersedes,revisesActionId:action.actionId}},{fields:structuredClone(action.workingValues.fields),searches:structuredClone(action.workingValues.searches??[])});
  return projectAgentTask(this.ctx,next);
 })}
 async search(id:string,raw:unknown,registry:ToolRegistry){const input=this.validate<Scope&{query:string;filters:{organism?:string;canonicalOnly?:boolean}}>(raw,schema+'#/$defs/search');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);state=await this.recoverSearch(id,state);let {task,action}=this.current(state,input);const hash=contentHash({query:input.query,filters:input.filters}),prior=object(action.workingValues.lastSearch),pending=object(action.workingValues.pendingSearch);
  if(prior.requestRevision===input.expectedRevision&&prior.hash===hash)return projectAgentTask(this.ctx,state);
  if(action.status!=='pending'||state.revision!==input.expectedRevision&&!(pending.requestRevision===input.expectedRevision&&pending.hash===hash))throw new AgentRuntimeError('The search decision changed; finish the pending save or reload.');
  const native=await this.draft(id,task,action);if(native&&native.status!=='review')throw new AgentRuntimeError('Finish the native region save first.');
  if(object(action.workingValues.pendingSave).key)throw new AgentRuntimeError('Finish the original region save before changing search evidence.');
  const reuse=pending.hash===hash,key=reuse&&typeof pending.key==='string'?pending.key:'search-'+randomUUID();
  if(!reuse||!pending.key){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision}}});({task,action}=this.current(state,input))}
  let snapshot=reuse?pending.snapshot as Record<string,any>|undefined:undefined;
  if(!snapshot){
   const tool=registry.get(conservationPolicy().searchTool);if(!tool)throw new AgentRuntimeError('Nucleotide search is unavailable; supplied alignment coverage remains explicit.',503);
   const result=await tool.handler({query:input.query,...input.filters,limit:conservationPolicy().searchLimit}),text=result.content.filter(c=>c.type==='text').map(c=>(c as {text:string}).text).join('\n');if(result.isError)throw new AgentRuntimeError(text,502);if(Buffer.byteLength(text)>conservationPolicy().maxSearchBytes)throw new AgentRuntimeError('The source response exceeds the declared retained-search limit.',422);const data=JSON.parse(text),rows=Array.isArray(data.results)?data.results:[],total=Number.isSafeInteger(data.total)&&data.total>=0?data.total:null;
   const candidates=rows.map((r:any)=>({accession:String(r.accessionVersion??r.accessionversion??r.accession??r.uid??''),label:String(r.title??r.label??r.accession??''),...(r.url?{url:String(r.url)}:{}),...((r.taxId??r.taxid)?{taxonId:'NCBITaxon:'+(r.taxId??r.taxid)}:{})}));if(candidates.some((r:any)=>!r.accession))throw new AgentRuntimeError('The source returned a candidate without an accession.',502);
   snapshot={kind:'sequence-search-snapshot',id:'SSRC-'+contentHash([this.actor,key,data]).slice(0,24),studyId:action.input.studyId,source:conservationPolicy().searchSource,query:input.query,filters:input.filters,retrievedAt:new Date().toISOString(),requestedLimit:conservationPolicy().searchLimit,reportedTotal:total,returnedCount:candidates.length,truncated:total===null?null:total>candidates.length,raw:data,contentHash:contentHash(data),queryTranslation:data.queryTranslation??null,candidates};
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision,snapshot}}});({task,action}=this.current(state,input));
  }
  const draft=await new FormDraftService(this.ctx,this.actor).compile({adapter:'sequence-search',intent:{operation:'retain_sequence_search',snapshot},taskOwner:{conversationId:id,taskId:task.taskId}},key);if(!draft.canAccept)throw new AgentRuntimeError(draft.diagnostics.map(d=>d.message).join('; '),422);
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:{key,hash,requestRevision:input.expectedRevision,snapshot,review:tuple(draft)}}});({task,action}=this.current(state,input));
  const saved=await new FormDraftService(this.ctx,this.actor).accept(tuple(draft)),ref=object(saved).revisionRef;
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSearch:null,lastSearch:{requestRevision:input.expectedRevision,hash},searches:[...(action.workingValues.searches as unknown[]??[]),ref]}});
  return projectAgentTask(this.ctx,state);
 })}
 async searchEvidence(id:string,actionId?:string){const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===(state.activeTaskId??state.tasks.at(-1)?.taskId)),action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===conservationPolicy().adapter):task?.actions.filter(a=>a.adapterId===conservationPolicy().adapter).at(-1);const results=[];for(const ref of action?.workingValues.searches as Array<{id:string}>??[]){const record=await this.service().read(ref.id);results.push({revisionRef:ref,...object(object(record.payload).snapshot)})}return results}
 async chatContext(id:string){const state=await this.runtime.get(id),{action}=this.current(state);return {studyId:action.input.studyId,alignmentRunId:action.input.alignmentRunId,artifactRef:action.input.artifactRef,fields:action.workingValues.fields,searches:action.workingValues.searches??[]}}
 async select(){throw new AgentRuntimeError('Choose the groups and alignment regions in the native board.',422)}
 async dependency(){throw new AgentRuntimeError('Import and align missing source sequences before revising the saved alignment.',422)}
}
