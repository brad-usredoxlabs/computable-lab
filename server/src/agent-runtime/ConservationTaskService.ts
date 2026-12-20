import {inspectGenomicsHandoff} from '../sequences/GenomicsHandoff.js';
import {readContinuationSource,ComponentReadinessError} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import {resolveSequenceProjects,sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {regionAlignmentEvidence,analysisLimits,analysisReadTools,inspectAlignmentWindow,mafftSemantics,validateAlignmentSelection} from '../sequences/SequenceAnalysisInspection.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {RetainedSequenceSearch} from './RetainedSequenceSearch.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import type {ToolRegistry} from '../ai/ToolRegistry.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {conservationPolicy} from '../sequences/conservationCompute.js';
import {pinConservationAlignment,readConservationAlignment,makeConservationDeclaration,previewConservation,readConservationSet} from '../sequences/ConservationWorkspace.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import type {RuntimeAction,RuntimeTask,AgentTaskState,RuntimeCommand,ReviewReference,ConversationBinding} from './types.js';
const base='https://computable-lab.com/schema/computable-lab/workflow/',schema=base+'conservation-task.schema.yaml';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const editable=new Set(['label','question','metric','denominator','weighting','gap','ambiguity','coverage','coverageDenominator','membership','regions','notes','searchDecisions','alignmentSelection']);
const scientificFields=(fields:unknown)=>Object.fromEntries(Object.entries(object(fields)).filter(([key])=>key!=='alignmentSelection'));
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
 /** Native entry readiness for a declared alignmentHandoff transition: the
  * generic handoff is verified against its pinned run, artifact and collection
  * revisions; a queued or failed run never qualifies. */
 async inspectEntry(inputs:Record<string,unknown>,inspection?:{acl?:AclSnapshot;action?:RuntimeAction}){
  const handoff=inputs.alignmentHandoff;
  if(!handoff)throw new ComponentReadinessError('missing','Choose a reviewed alignment handoff first.','Complete the alignment step or select a saved alignment.');
  const verified=await inspectGenomicsHandoff(this.ctx,this.actor,handoff);
  const sources:Array<{recordId:string;revision:string}>=[];
  for(const item of verified.sources){const saved=await readContinuationSource(this.ctx,this.actor,item.ref.id,undefined,inspection?.acl);sources.push({recordId:saved.recordId,revision:token(saved)!})}
  return {sources};
 }
 async prepareTransitionEntry({inputs}:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}){
  await this.inspectEntry(inputs);
  const handoff=object(inputs.alignmentHandoff),runRef=object(handoff.runRef);
  const pins=await pinConservationAlignment(this.service(),this.ctx,String(runRef.id));
  return {input:{...pins,alignmentHandoff:inputs.alignmentHandoff},workingValues:{fields:{label:'Selected alignment regions',question:'',regions:[],alignmentSelection:{}}}};
 }
 async verifyReusableOutput(port:string,value:unknown,_receipt:ReviewReference,inspection?:{acl?:AclSnapshot}){
  const opts=inspection?.acl?{acl:inspection.acl}:{};
  if(port==='regionSet'){
   // The declared regionSet handoff: the saved region decision must still be
   // readable with its pinned alignment lineage intact (never a copied value).
   if(!this.ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/sequence-analysis/conservation-region-set.schema.yaml').valid)throw new ComponentReadinessError('incompatible','The saved region decision does not satisfy its declared port.','Save the alignment regions again.');
   const id=String(object(value).id??'');
   const saved=await readConservationSet(this.service(),this.ctx,id);
   const record=await readContinuationSource(this.ctx,this.actor,String(saved.sourceId),undefined,inspection?.acl);
   return {sources:[{recordId:record.recordId,revision:token(record)!}]};
  }
  if(port!=='alignmentHandoff')throw new ComponentReadinessError('incompatible','This output is not owned by Region Analysis.','Choose a declared saved output.');
  await this.inspectEntry({alignmentHandoff:value},opts);
  return {sources:[]};
 }
 async start(raw:unknown){if(object(raw).binding)return this.startAlignment(this.validate<Record<string,any>>(raw,schema));const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,schema),id=input.taskOwner.conversationId;return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=state.tasks.find(t=>t.taskId===state.activeTaskId),draft=object((await this.service().read(input.review.draftId)).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,conservationPolicy().adapter),tab=acceptedActiveTab(object(compiled.result),spec.discovery!.workspaceEntry!,spec.surface);
  if(!task||task.taskId!==input.taskOwner.taskId||draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!=='workstate'||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof tab?.alignmentRunId!=='string')throw new AgentRuntimeError('Accept the original region workspace review first.');
  const actionId='regions-'+contentHash([task.taskId,input.review]).slice(0,32);
  if(task.actions.some(a=>a.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This region decision already finished.');return projectAgentTask(this.ctx,state)}
  if(task.currentActionId)throw new AgentRuntimeError('Finish the current decision first.');
  const pins=await pinConservationAlignment(this.service(),this.ctx,tab!.alignmentRunId as string);
  const filing=await resolveSequenceProjects(this.service(),object(task.context.editorContext),pins);
  state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{...pins,...filing,studyId:filing.studyId??'',entryReview:input.review}});
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId,workingValues:{fields:{label:'Selected alignment regions',question:task.prompt??'',regions:[]},searches:[]}});
  return projectAgentTask(this.ctx,state);
 })}
 private async startAlignment(input:Record<string,any>){
  if(input.alignmentHandoff){await inspectGenomicsHandoff(this.ctx,this.actor,input.alignmentHandoff);if(input.alignmentRef&&input.alignmentRef.id!==input.alignmentHandoff.runRef.id)throw new AgentRuntimeError('The alignment port names a different producing run.');input={...input,alignmentRef:input.alignmentHandoff.runRef};}
  const source=await readConservationAlignment(this.service().forReading(),this.ctx,input.alignmentRef.id),filing=await resolveSequenceProjects(this.service().forReading(),input,source),entry=await this.runtime.attach({binding:input.binding as ConversationBinding});
  return this.locked(entry.conversationId,async()=>{
   let state=await this.runtime.get(entry.conversationId);const prior=state.tasks.find(t=>t.requestId===input.requestId);
   if(prior){if(prior.taskId!==state.activeTaskId||contentHash(prior.context.entry)!==contentHash(input))throw new AgentRuntimeError('Reopen the original region review.');return projectAgentTask(this.ctx,state)}
   if(state.activeTaskId)throw new AgentRuntimeError('Finish the existing task before starting another region review.');
   const collectionId=object(object(source.producing.payload.inputs).queries).id,collection=typeof collectionId==='string'?object((await this.service().forReading().read(collectionId)).payload):{},collectionPayload=object(collection.snapshot??collection);
   const pins=await pinConservationAlignment(this.service(),this.ctx,input.alignmentRef.id),spec=await interactionAdapter(this.ctx,conservationPolicy().adapter);
   state=await this.command(state.conversationId,{type:'start-task',requestId:input.requestId,prompt:'Review source-mapped alignment regions',context:{originRoute:'/sequences/regions/'+pins.alignmentRunId,surface:'sequences',editorContext:{studyId:filing.studyId??'',labwares:[],availableVerbs:[],eventSummary:'Independent Region Analysis'},entry:input}});
   const task=state.tasks.find(t=>t.taskId===state.activeTaskId)!;
   state=await this.command(state.conversationId,{type:'request-action',taskId:task.taskId,actionId:'regions-'+contentHash([task.taskId,input]).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{...pins,...filing,studyId:filing.studyId??''}});
   const {action}=this.current(state);
   return projectAgentTask(this.ctx,await this.command(state.conversationId,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{fields:{label:'Selected alignment regions',question:'',regions:[],searchDecisions:collectionPayload.searchDecisions??{},alignmentSelection:{}},searches:collectionPayload.searchRefs??[]}}));
  });
 }
 private intent(id:string,task:RuntimeTask,action:RuntimeAction,raw?:Record<string,any>){
  const fields=object(action.workingValues.fields),pins=action.input;
  if(raw)raw={...raw,label:raw.label??fields.label,notes:raw.notes??fields.notes??''};
  if(raw&&(raw.operation!=='save_conservation_intervals'||object(raw.alignmentRef).id!==object(pins.artifactRef).id))throw new AgentRuntimeError('Keep the original pinned alignment artifact.');
  return {...(raw??{operation:'save_conservation_intervals',label:fields.label,declaration:makeConservationDeclaration(fields,this.actor,id+':'+task.taskId),regions:fields.regions,notes:fields.notes??''}),projectIds:sequenceProjectIds(pins),alignmentRef:pins.artifactRef,producingRunRef:pins.producingRunRef,...(pins.dataRef?{dataRef:pins.dataRef}:{}),...(pins.supersedes?{supersedes:pins.supersedes}:{}),searchRefs:action.workingValues.searches??[],searchDecisions:fields.searchDecisions??{},declaration:raw?{...object(raw.declaration),objective:{...object(object(raw.declaration).objective),decided_by:this.actor,decision_ref:id+':'+task.taskId}}:makeConservationDeclaration(fields,this.actor,id+':'+task.taskId)};
 }
 async update(id:string,raw:unknown){const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{
  const state=await this.runtime.get(id),{task,action}=this.current(state,input),draft=await this.draft(id,task,action);
  if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision)||draft&&draft.status!=='review')throw new AgentRuntimeError('Another device changed this decision or its save is incomplete. Reload before editing.');
  for(const key of Object.keys(object(input.workingValues.fields)))if(!editable.has(key))throw new AgentRuntimeError('This region field is server-owned: '+key,400);
  const fields=object(input.workingValues.fields),selection=object(fields.alignmentSelection),presentationOnly=contentHash(scientificFields(fields))===contentHash(scientificFields(action.workingValues.fields));
  if(Object.keys(selection).length)validateAlignmentSelection((await readConservationAlignment(this.service(),this.ctx,String(object(action.input.artifactRef).id),action.input)).rows,selection);
  if(action.review&&!presentationOnly)await new FormDraftService(this.ctx,this.actor).reject(action.review);
  return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(presentationOnly&&action.review?{review:action.review}:{}),workingValues:{...action.workingValues,fields,...(presentationOnly?{}:{pendingSave:null,reviewBaseline:null,nativeReview:null})}}));
 })}
 async source(id:string,actionId?:string){const state=await this.runtime.get(id),action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===conservationPolicy().adapter):state.tasks.flatMap(t=>t.actions).filter(a=>a.adapterId===conservationPolicy().adapter).at(-1);if(!action)throw new AgentRuntimeError('The pinned region source is unavailable.');const s=await readConservationAlignment(this.service(),this.ctx,String(object(action.input.artifactRef).id),action.input);return {studyId:s.studyId,rows:s.rows,members:s.members,policy:conservationPolicy(),sourceScope:'Only the pinned alignment; public-search coverage is unknown unless a retained search is attached.'}}
 async preview(id:string,raw:unknown){const scope=this.validate<Scope>(raw,schema+'#/$defs/scope'),state=await this.runtime.get(id),{task,action}=this.current(state,scope);if(state.revision!==scope.expectedRevision)throw new AgentRuntimeError('The region inputs changed.');const intent=this.intent(id,task,action);this.service().validate({...intent,requestId:'preview'});const result=await previewConservation(this.service(),this.ctx,intent);return {inputHash:contentHash(action.workingValues.fields),results:result.results}}
 private fields(intent:Record<string,any>){const d=object(intent.declaration),groups=object(d.groups),membership:Record<string,unknown>={};for(const role of ['target','outgroup'])for(const id of groups[role] as string[]??[])membership[id]={role,...(object(groups.taxa)[id]?{taxonId:object(groups.taxa)[id]}:{})};for(const row of groups.excluded as any[]??[])membership[row.sequenceId]={role:'excluded',reason:row.reason};return {label:intent.label,question:object(d.objective).question,metric:object(d.metric).id,denominator:object(d.metric).denominator,weighting:object(d.metric).weighting,gap:object(d.gap_policy).treatment,ambiguity:object(d.ambiguity_policy).treatment,coverage:object(d.coverage).threshold,coverageDenominator:object(d.coverage).denominator,membership,regions:intent.regions,notes:intent.notes??'',searchDecisions:intent.searchDecisions??{}}}
 private async compileLocked(id:string,scope:Scope,raw?:Record<string,any>,key?:string){
  let state=await this.runtime.get(id);const {task,action}=this.current(state,scope),intent=this.intent(id,task,action,raw),prior=await this.draft(id,task,action),hash=contentHash(intent);
  if(state.revision!==scope.expectedRevision){if(prior?.status==='review'&&action.workingValues.proposalHash===hash)return {view:projectAgentTask(this.ctx,state),compiled:prior.compiled as CompiledDraft};throw new AgentRuntimeError('Another device changed the region review.')}
  if(action.status!=='pending'||prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the original native save first.');
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:conservationPolicy().reviewAdapter,intent,taskOwner:{conversationId:id,taskId:task.taskId},...(!key&&prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},key??id+':'+action.actionId+':'+state.revision+':'+hash);
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:tuple(compiled),workingValues:{...action.workingValues,reviewBaseline:action.workingValues.reviewBaseline??action.workingValues.fields,fields:compiled.canAccept?{...this.fields(intent),...(object(action.workingValues.fields).alignmentSelection?{alignmentSelection:object(action.workingValues.fields).alignmentSelection}:{})}:action.workingValues.fields,proposalHash:hash}});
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
  if(!planned||contentHash(strip(planned.payload))!==contentHash(strip(current))||contentHash(scientificFields(action.workingValues.fields))!==contentHash(this.fields(object(object(draft.input).intent))))throw new AgentRuntimeError('The saved region decision differs from its accepted review.');
  if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});
  const saved=this.current(state);if(!saved.action.boundResult)throw new AgentRuntimeError('The native save returned no verified region set.');await verifyInteractionReferences(this.ctx,this.actor,saved.action.boundResult);
  const url='/sequences/regions/'+String(action.input.alignmentRunId)+'?'+new URLSearchParams({regions:set.sourceId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId}),summary='Saved '+set.intervals.length+' alignment regions with pinned source maps and explicit group/policy evidence.',delivery=action.continuation??{deliveryId:'region-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:set.source.studyId,alignmentRunId:action.input.alignmentRunId,regionSetId:set.sourceId,url}};
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
  await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
 }
 get(id:string){return this.restoreRead(id)}
 private searches(){return new RetainedSequenceSearch(this.ctx,this.root,this.actor,conservationPolicy().adapter)}
 private recoverSearch(id:string,state:AgentTaskState){return this.searches().recoverSearch(id,state)}
 async restoreRead(id:string){return this.locked(id,async()=>{let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);state=await this.recoverSearch(id,state);const {task,action}=this.current(state),draft=await this.draft(id,task,action);if(draft?.status==='accepted')return this.complete(id);if(draft?.status==='rejected'&&action.status==='pending')state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null}});return projectAgentTask(this.ctx,state)})}
 async advance(id:string,raw:unknown){this.validate(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.restoreRead(id)}
 async revise(id:string,raw:unknown){const input=this.validate<Scope>(raw,schema+'#/$defs/scope');return this.locked(id,async()=>{
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),action=task?.actions.find(a=>a.actionId===input.actionId);if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('The region task changed before revision. Reload its current state.');if(!task||!action||action.adapterId!==conservationPolicy().adapter||!action.boundResult)throw new AgentRuntimeError('Choose a completed native region decision.');
  const set=await readConservationSet(this.service(),this.ctx,String(object(action.continuation?.nativeSelection).regionSetId)),spec=await interactionAdapter(this.ctx,conservationPolicy().adapter),supersedes=await this.service().pin({id:set.sourceId},['conservation-region-set']);
  const next=await this.runtime.reviseNativeTask(id,task.taskId,action.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId:'regions-revision-'+contentHash(input).slice(0,32),capabilityId:spec.capability,surfaceId:spec.surface,input:{...action.input,supersedes,revisesActionId:action.actionId}},{fields:structuredClone(action.workingValues.fields),searches:structuredClone(action.workingValues.searches??[])});
  return projectAgentTask(this.ctx,next);
 })}
 async search(id:string,raw:unknown,registry:ToolRegistry){return this.searches().search(id,raw,registry)}
 async searchEvidence(id:string,actionId?:string){return this.searches().searchEvidence(id,actionId)}
 async chatContext(id:string){
  const state=await this.runtime.get(id),{task,action}=this.current(state),fields=object(action.workingValues.fields),evidence=await regionAlignmentEvidence(this.ctx,this.actor,{runRef:String(object(action.input.producingRunRef).id),artifactRef:String(object(action.input.artifactRef).id),...(object(action.input.dataRef).id?{dataRef:String(object(action.input.dataRef).id)}:{})});
  const displayedSources=evidence.displayedSources,refs=[...(action.workingValues.searches as Array<{id:string}>??[])];if(action.input.supersedes)refs.push(action.input.supersedes as {id:string});
  for(const ref of refs){const record=await this.service().forReading().read(ref.id);displayedSources.push({role:'region-evidence',recordId:ref.id,revision:token(record)??contentHash(record.payload),artifacts:[]});}
  const snapshot={contextVersion:1,fields,displayedSources,evidenceLimits:[...analysisLimits,'Region preview uses only the declared groups, metric, gap, ambiguity and coverage policies. Unsupported policies are refused; missing values remain unresolved.','Retained searches describe their returned provider scope, not exhaustive specificity.',...(evidence.producing.replaySupported?[]:['The producing alignment engine contract is unknown; no alignment replay or algorithmic decision explanation is claimed. Saved residues and coordinates are independently verified.'])],proposalBasis:contentHash({task:task.taskId,action:action.actionId,fields,input:action.input,review:action.review,searches:refs}),studyId:action.input.studyId,projectIds:sequenceProjectIds(action.input),alignmentRunId:action.input.alignmentRunId,artifactRef:action.input.artifactRef,producing:evidence.producing,engineContract:{alignment:mafftSemantics,regionAnalysis:conservationPolicy()},alignment:{rows:evidence.rows.length,columns:String(evidence.rows[0]?.aligned??'').length,members:evidence.members,selection:fields.alignmentSelection??{},coordinateConvention:'one-based-inclusive'},searches:action.workingValues.searches??[],savedRegionRef:action.input.supersedes??null,review:action.review??null};
  return {...snapshot,modelContext:{...snapshot,omissions:['alignment residues and full source maps','per-column calculation evidence','retained search response bodies'],detailRead:'inspect_sequence_regions'}};
 }
 async chatReadTools(id:string,snapshot?:Record<string,any>):Promise<NativeReadTools>{
  return analysisReadTools('inspect_sequence_regions',snapshot??await this.chatContext(id),()=>this.chatContext(id),async args=>{
   const state=await this.runtime.get(id),{task,action}=this.current(state),fields=object(action.workingValues.fields);
   if(args.section==='working')return {fields,review:action.review??null};
   if(args.section==='searches')return this.searchEvidence(id);
   if(args.section==='settings'){const current=await this.chatContext(id);return {working:fields,producingAlignment:current.producing,regionContract:conservationPolicy(),saved:action.input.supersedes?await readConservationSet(this.service().forReading(),this.ctx,String(object(action.input.supersedes).id)):null};}
   if(args.section==='sources')return (await this.chatContext(id)).displayedSources;
   const source=await readConservationAlignment(this.service().forReading(),this.ctx,String(object(action.input.artifactRef).id),action.input);
   if(args.section==='alignment')return inspectAlignmentWindow(source.rows,args,fields.alignmentSelection);
   if(args.section==='regions'){const intent:Record<string,any>=this.intent(id,task,action);if(args.start!==undefined||args.end!==undefined){const window=inspectAlignmentWindow(source.rows,args,fields.alignmentSelection);intent.regions=[{start:window.start,end:window.end}];}const result=await previewConservation(this.service().forReading(),this.ctx,intent);return {kind:'computed-working-preview',accepted:false,regions:intent.regions,declaration:intent.declaration,results:result.results};}
   throw new AgentRuntimeError('Choose a region inspection section.',400);
  });
 }
 async select(){throw new AgentRuntimeError('Choose the groups and alignment regions in the native board.',422)}
 async dependency(){throw new AgentRuntimeError('Import and align missing source sequences before revising the saved alignment.',422)}
}
