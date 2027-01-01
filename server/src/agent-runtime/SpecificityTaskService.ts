import {resolveSequenceProjects,sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {readConservationSet,conservationSnapshot} from '../sequences/ConservationWorkspace.js';
import {readPrimerDecision} from '../sequences/PrimerDesignWorkspace.js';
import {executeSpecificityRun,reopenSpecificityRun,readSpecificityScope,readSpecificityDecision,specificityPolicy,comparatorCollection} from '../sequences/SpecificityWorkspace.js';
import {specificityEngineContract,specificityEngineLimits} from '../sequences/SpecificityEngineContract.js';
import {analysisReadTools} from '../sequences/SequenceAnalysisInspection.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {ComponentReadinessError,readContinuationSource} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference} from './types.js';
const base='https://computable-lab.com/schema/computable-lab/workflow/',schema=base+'specificity-task.schema.yaml';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const science=(f:Record<string,any>)=>({collectionId:f.collectionId,scopeDescription:f.scopeDescription,exclusions:f.exclusions??{},checks:f.checks});
export class SpecificityTaskService{
 static readonly compositionInputSchema=schema;
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private service(){return new SequenceService(this.ctx,this.actor)}
 private validate<T>(raw:unknown,id:string):T{const v=this.ctx.validator.validate(raw,id);if(!v.valid)throw new AgentRuntimeError(v.errors.map(e=>e.path+' '+e.message).join('; '),400);return raw as T}
 private async locked<T>(id:string,fn:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),fn)}
 private async command(id:string,command:RuntimeCommand){const s=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:s.revision,command})).state}
 private current(state:AgentTaskState,scope?:{taskId:string;actionId:string}){const task=state.tasks.find(t=>t.taskId===(scope?.taskId??state.activeTaskId)),action=task?.actions.find(a=>a.actionId===(scope?.actionId??task.currentActionId));if(!task||state.activeTaskId!==task.taskId||!action||task.currentActionId!==action.actionId||action.adapterId!=='sequence-specificity')throw new AgentRuntimeError('The original specificity decision changed.');return {task,action}}
 /** Native entry readiness for the declared decision handoff: the saved assay
  * decision must still be readable through its native owner. */
 async inspectEntry(inputs:Record<string,unknown>,inspection?:{acl?:AclSnapshot;action?:RuntimeAction}){
  const value=object(inputs.design);
  if(!this.ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/sequence-analysis/primer-design-decision.schema.yaml').valid)throw new ComponentReadinessError('incompatible','Choose a reviewed saved design decision.','Save the primer/probe assay first.');
  const saved=await readPrimerDecision(this.service(),this.ctx,String(value.id??''));
  const record=await readContinuationSource(this.ctx,this.actor,String(saved.recordId),undefined,inspection?.acl);
  return {sources:[{recordId:record.recordId,revision:token(record)!}]};
 }
 /** Declared check-specificity transition entry: pins the exact saved design
  * decision and starts from an empty reviewed scope. This never runs BLAST;
  * execution stays a separate explicit native action. */
 async prepareTransitionEntry({inputs,task}:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}){
  await this.inspectEntry(inputs);
  const designId=String(object(inputs.design).id??'');
  const design=await readPrimerDecision(this.service(),this.ctx,designId);
  const pins={projectIds:design.source.projectIds,studyId:design.source.studyId,designId,designRef:await this.service().pin({id:designId},['primer-design-decision'])};
  const filing=await resolveSequenceProjects(this.service(),object(task.context.editorContext),design.source);
  return {input:{...pins,...filing,studyId:filing.studyId??''},workingValues:{fields:{label:'Bounded specificity findings',notes:'',exclusions:{},checks:{},scopeDescription:''},execution:null,attemptHistory:[]}};
 }
 private async draft(id:string,task:RuntimeTask,action:RuntimeAction){if(!action.review)return null;const d=object((await this.service().read(action.review.draftId)).payload),i=object(d.input),c=object(d.compiled);if(d.actor!==this.actor||d.revision!==action.review.revision||c.reviewHash!==action.review.reviewHash||i.adapter!=='sequence-specificity'||contentHash(i.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId}))throw new AgentRuntimeError('The scoped native design review changed.');return d}
 async start(raw:unknown){const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,schema),id=input.taskOwner.conversationId;return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=state.tasks.find(t=>t.taskId===input.taskOwner.taskId),draft=object((await this.service().read(input.review.draftId)).payload),origin=object(draft.input),compiled=object(draft.compiled),spec=await interactionAdapter(this.ctx,'sequence-specificity'),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),designId=tab?.[entry.scopeField];
  if(!task||state.activeTaskId!==task.taskId||draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof designId!=='string')throw new AgentRuntimeError('Accept the original design workspace proposal first.');
  const actionId='specificity-'+contentHash([task.taskId,input.review]).slice(0,32);if(task.actions.some(a=>a.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('The original design already finished.');return projectAgentTask(this.ctx,state)}if(task.currentActionId)throw new AgentRuntimeError('Finish the current native decision first.');
  const source=await readPrimerDecision(this.service(),this.ctx,designId);const filing=await resolveSequenceProjects(this.service(),object(task.context.editorContext),source.source);
  const observed=await this.service().read(designId),refs=(task.turns?.at(-1)??task.chatTurn)?.sources??[];if(refs.some(ref=>ref.recordId===designId&&ref.revision!==token(observed)))throw new AgentRuntimeError('The source assay decision changed; review the workspace proposal again.');
  const designRef=await this.service().pin({id:designId},['primer-design-decision']);state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{designId,designRef,...filing,studyId:filing.studyId??''}});state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId,workingValues:{fields:{label:'Bounded specificity findings',notes:'',exclusions:{},checks:{},scopeDescription:''},execution:null,attemptHistory:[]}});return projectAgentTask(this.ctx,state);
 })}
 private intent(action:RuntimeAction,raw?:Record<string,any>,operation='prepare_specificity'):Record<string,any>{
  const fields=object(action.workingValues.fields);
  if(raw&&raw.operation!==operation)throw new AgentRuntimeError('Use the native '+operation+' operation for this step.');
  if(operation==='prepare_specificity'){
   if(raw&&![action.input.designId,object(action.input.designRef).id].includes(object(raw.designRef).id))throw new AgentRuntimeError('Keep the original assay/design decision pinned.');
   return {...(raw??{operation,label:fields.label,comparatorRef:{kind:'record',type:'sequence-collection',id:fields.collectionId},scopeDescription:fields.scopeDescription,exclusions:fields.exclusions??{},checks:fields.checks}),designRef:action.input.designRef,projectIds:sequenceProjectIds(action.input)};
  }
  const execution=object(action.workingValues.execution);
  if(!execution.scopeId||execution.phase!=='succeeded'||execution.scientificInputHash!==contentHash(science(fields)))throw new AgentRuntimeError('Run every selected check for the current comparator scope and settings before saving findings.');
  const runRefs=Object.fromEntries(Object.entries(object(execution.runIds)).map(([k,id])=>[k,{kind:'record',type:'analysis-run',id}]));
  if(raw&&(!Object.keys(runRefs).every(k=>object(object(raw.runRefs)[k]).id===object(runRefs[k]).id)||object(raw.scopeRef).id!==execution.scopeId))throw new AgentRuntimeError('Save only the runs from this original scoped native preparation.');
  if(raw?.supersedes&&contentHash(raw.supersedes)!==contentHash(action.input.supersedes??null))throw new AgentRuntimeError('Use Revise saved findings to supersede its exact previous checkpoint.');
  return {...(raw??{operation,label:fields.label,scopeRef:{kind:'record',type:'specificity-scope',id:execution.scopeId},runRefs,notes:fields.notes??''}),...(action.input.supersedes?{supersedes:action.input.supersedes}:{})};
 }
 async update(id:string,raw:unknown){const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{
  const s=await this.runtime.get(id),{task,action}=this.current(s,input),draft=await this.draft(id,task,action),execution=object(action.workingValues.execution);
  if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==s.revision)||draft&&draft.status!=='review'||['queued','running','uncertain'].includes(String(execution.phase)))throw new AgentRuntimeError('Another device changed this decision, or its native action is unfinished. Reload before editing.');
  const fields=object(input.workingValues.fields);if(Object.keys(input.workingValues).some(k=>k!=='fields'&&(!Object.hasOwn(action.workingValues,k)||contentHash(input.workingValues[k])!==contentHash(action.workingValues[k])))||Object.keys(fields).some(k=>!specificityPolicy().editableFields.includes(k)))throw new AgentRuntimeError('Only editable specificity fields may change; execution and source receipts are server-owned.');
  return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,pendingSave:null,reviewBaseline:null}}));
 })}
 private async compile(id:string,input:Scope,raw?:Record<string,any>,key?:string,operation='prepare_specificity'){
  let state=await this.runtime.get(id);const {task,action}=this.current(state,input),intent=this.intent(action,raw,operation),prior=await this.draft(id,task,action);
  if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this review. Reload before compiling.');if(action.status!=='pending'||prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the pending native save first.');
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:'sequence-specificity',intent,taskOwner:{conversationId:id,taskId:task.taskId},...(!key&&prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},key??'specificity-review-'+randomUUID()),fields=object(action.workingValues.fields);
  let next={...fields};
  if(compiled.canAccept){
   if(operation==='prepare_specificity'){
    const collection=await comparatorCollection(this.service(),this.ctx,String(object(intent.comparatorRef).id)),checks:Record<string,any>={};
    for(const [kind,value] of Object.entries(object(intent.checks))){const check=object(value),endpoint=await conservationSnapshot(this.service(),this.ctx,String(object(check.endpointRef).id));checks[kind]={...check,endpointRef:{kind:'record',type:'sequence-endpoint',id:endpoint.sourceId}};}
    next={...fields,label:intent.label,collectionId:collection.recordId,scopeDescription:intent.scopeDescription,exclusions:intent.exclusions,checks};
   }else next={...fields,label:intent.label,notes:intent.notes??''};
  }
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:tuple(compiled),workingValues:{...action.workingValues,fields:next,reviewBaseline:action.workingValues.reviewBaseline??fields,proposalHash:contentHash(intent)}});return {view:projectAgentTask(this.ctx,state),compiled};
 }
 async compileReview(id:string,raw:unknown){const input=this.validate<Scope&{intent:Record<string,any>}>(raw,base+'native-creation-task.schema.yaml');return this.locked(id,()=>this.compile(id,input,input.intent,undefined,String(input.intent.operation)))}
 async review(id:string){const s=await this.runtime.get(id);if(!s.activeTaskId)return null;const {task,action}=this.current(s),draft=await this.draft(id,task,action);return draft&&['review','incomplete'].includes(String(draft.status))?draft.compiled:null}
 async reject(id:string,raw:unknown){const input=this.validate<Scope>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{const s=await this.runtime.get(id),{task,action}=this.current(s,input),d=await this.draft(id,task,action);if(s.revision!==input.expectedRevision||action.status!=='pending'||d&&d.status!=='review')throw new AgentRuntimeError('The native review changed or has begun writing.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,reviewBaseline:null,pendingSave:null}}))})}
 private async phases(execution:Record<string,any>){
  const authority=await this.ctx.authorizationService?.buildAclSnapshot?.(),statuses=[];for(const id of Object.values(object(execution.runIds))){const record=await this.service().read(String(id),authority),p=object(record.payload);if(p.kind!=='analysis-run'||object(object(p.inputs).scope).id!==object(execution.scopeRef).id)throw new AgentRuntimeError('A specificity execution receipt changed.');statuses.push(String(p.status));}
  if(!statuses.length)throw new AgentRuntimeError('The selected check receipts are missing.');
  return statuses.includes('running')?'uncertain':statuses.includes('failed')?'failed':statuses.every(s=>s==='succeeded')?'succeeded':'queued';
 }
 async save(id:string,raw:unknown){const input=this.validate<Scope&{review?:ReviewReference;input?:{operation:string;newAttempt?:boolean}}>(raw,schema+'#/$defs/save');await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.specificity-execution.lock'),async()=>{
  let runs:Record<string,unknown>|undefined;
  const view=await this.locked(id,async()=>{
   let state=await this.runtime.get(id);const old=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId);if(old?.status==='consumed'&&old.adapterId==='sequence-specificity'){await verifyInteractionReferences(this.ctx,this.actor,old.boundResult!);return projectAgentTask(this.ctx,state)}let {task,action}=this.current(state,input);
   const pending=object(action.workingValues.pendingSave),execution=object(action.workingValues.execution),requestOperation=input.input?.operation??(object(object((await this.draft(id,task,action))?.input).intent).operation==='save_specificity_findings'?'save-findings':'run-checks');
   if(requestOperation==='run-checks'&&execution.scopeId){
    const phase=await this.phases(execution);if(input.input?.newAttempt&&['queued','uncertain'].includes(phase))throw new AgentRuntimeError('The previous checks are unfinished; do not create duplicate runs.');
    if(!input.input?.newAttempt&&execution.scientificInputHash===contentHash(science(object(action.workingValues.fields)))){if(phase==='queued'){runs=object(execution.runIds);return projectAgentTask(this.ctx,state)}if(phase==='succeeded')return projectAgentTask(this.ctx,state);throw new AgentRuntimeError('Inspect the '+phase+' checks. A new attempt needs an explicit Run new attempt.');}
   }
   if(state.revision!==input.expectedRevision&&pending.requestRevision!==input.expectedRevision&&action.workingValues.saveRequestRevision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this specificity decision.');
   if(input.review&&contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The native review changed.');
   const operation=requestOperation==='run-checks'?'prepare_specificity':'save_specificity_findings';
   if(!action.review){const intent=pending.intent as Record<string,any>|undefined,key=String(pending.key??'specificity-save-'+randomUUID());if(!pending.key)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSave:{key,intent:this.intent(action,undefined,operation),requestRevision:input.expectedRevision}}});const compiled=await this.compile(id,{...input,expectedRevision:state.revision},intent,key,operation);state=compiled.view.state;({task,action}=this.current(state,input));}
   const draft=await this.draft(id,task,action);if(object(object(draft?.input).intent).operation!==operation)throw new AgentRuntimeError('The reviewed native operation differs; inspect or reject the proposal.');if(draft?.status!=='accepted'&&!object(draft?.compiled).canAccept)throw new AgentRuntimeError((object(draft?.compiled).diagnostics as any[]??[]).map(d=>d.message).join('; ')||'Review the missing specificity fields.',422);
   if(action.status==='pending'){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:action.review!,workingValues:{...action.workingValues,saveRequestRevision:input.expectedRevision}});state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId})}
   if(draft?.status!=='accepted')try{await new FormDraftService(this.ctx,this.actor).accept(action.review!)}catch(e){const d=await this.draft(id,task,action);if(d?.status==='review')await this.command(id,{type:'abort-save',taskId:task.taskId,actionId:action.actionId});throw e}
   const reconciled=await this.reconcile(id);if(reconciled.state.activeTaskId&&operation==='prepare_specificity')runs=object(object(this.current(reconciled.state).action.workingValues.execution).runIds);return reconciled;
  });
  if(!runs)return view;
  try{for(const runId of Object.values(runs))await executeSpecificityRun(this.service(),this.ctx,this.actor,String(runId));}
  catch(e){await this.locked(id,async()=>{const s=await this.runtime.get(id),{task,action}=this.current(s);await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...object(action.workingValues.execution),phase:await this.phases(object(action.workingValues.execution)),error:(e as Error).message}}})});throw e}
  return this.restoreRead(id);
 })}
 private async reconcile(id:string){let state=await this.runtime.get(id);const {task,action}=this.current(state),d=await this.draft(id,task,action);if(d?.status!=='accepted')return projectAgentTask(this.ctx,state);const compiled=object(d.compiled),intent=object(object(d.input).intent),result=object(compiled.result);
  if(intent.operation==='prepare_specificity'){
   const scope=await readSpecificityScope(this.service(),this.ctx,String(object(result.scopeRef).id)),planned=(compiled.writes as any[]).find(w=>w.recordId===scope.sourceId),strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>!['createdBy','createdAt','updatedAt','@context','@id','@type'].includes(k)));
   if(!planned||contentHash(strip(planned.payload))!==contentHash(strip(scope.payload))||object(scope.payload.designRef).id!==object(action.input.designRef).id)throw new AgentRuntimeError('The accepted native specificity scope differs from its original preparation.');
   const runIds=Object.fromEntries(Object.entries(object(result.runs)).map(([kind,r])=>[kind,object(r).recordId]));
   if(contentHash(Object.keys(runIds).sort())!==contentHash(Object.keys(scope.payload.checks).sort()))throw new AgentRuntimeError('A selected native check is missing.');
   for(const [kind,runId] of Object.entries(runIds)){const run=await reopenSpecificityRun(this.service(),this.ctx,String(runId),{},scope);if(run.kind!==kind||object(object(run.plan.inputs).scope).id!==object(result.scopeRef).id)throw new AgentRuntimeError('A native check belongs to another comparator scope.');}
   if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
   const previous=object(action.workingValues.execution),execution={scopeId:scope.sourceId,scopeRef:result.scopeRef,runIds,phase:'queued',scientificInputHash:contentHash(science(object(action.workingValues.fields)))};
   return projectAgentTask(this.ctx,await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution,attemptHistory:[...(action.workingValues.attemptHistory as unknown[]??[]),...(previous.scopeId?[{execution:previous,fields:action.workingValues.fields}]:[])],receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result}],pendingSave:null,reviewBaseline:null}}));
  }
  if(intent.operation!=='save_specificity_findings')throw new AgentRuntimeError('Unknown accepted specificity operation.');
  const saved=await readSpecificityDecision(this.service(),this.ctx,String(result.recordId)),planned=(compiled.writes as any[]).find(w=>w.recordId===saved.recordId),strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>!['createdBy','createdAt','updatedAt','@context','@id','@type'].includes(k)));
  if(!planned||contentHash(strip(planned.payload))!==contentHash(strip(saved.payload))||object(saved.payload.designRef).id!==object(action.input.designRef).id)throw new AgentRuntimeError('The saved findings differ from the reviewed native decision.');
  if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});const final=this.current(state);await verifyInteractionReferences(this.ctx,this.actor,final.action.boundResult!);
  const url='/sequences/specificity/'+String(action.input.designId)+'?'+new URLSearchParams({decision:saved.recordId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId}),summary='Saved bounded specificity findings from the selected native BLAST/PCR checks, exact comparator revisions and original assay lineage.',delivery=action.continuation??{deliveryId:'specificity-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:action.input.studyId,designId:action.input.designId,decisionId:saved.recordId,url}};
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
 }
 async restoreRead(id:string){return this.locked(id,async()=>{let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);let {task,action}=this.current(state),draft=await this.draft(id,task,action);if(draft?.status==='accepted'){const next=await this.reconcile(id);state=next.state;if(!state.activeTaskId)return next;({task,action}=this.current(state));}if(draft?.status==='rejected'&&action.status==='pending'){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null}});({task,action}=this.current(state));}const ex=object(action.workingValues.execution);if(ex.scopeId){const phase=await this.phases(ex);if(ex.phase!==phase)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...ex,phase}}})}return projectAgentTask(this.ctx,state)})}
 get(id:string){return this.restoreRead(id)}
 async advance(id:string,raw:unknown){this.validate(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.restoreRead(id)}
 private historical(state:AgentTaskState,actionId?:string){const action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId==='sequence-specificity'):state.tasks.find(t=>t.taskId===state.activeTaskId)?.actions.find(a=>a.actionId===state.tasks.find(t=>t.taskId===state.activeTaskId)?.currentActionId)??state.tasks.flatMap(t=>t.actions).filter(a=>a.adapterId==='sequence-specificity').at(-1);if(!action||action.adapterId!=='sequence-specificity')throw new AgentRuntimeError('The native specificity action is unavailable.');return action}
 async source(id:string,actionId?:string){const reader=this.service().forReading();
  const state=await this.runtime.get(id),action=this.historical(state,actionId),design=await readPrimerDecision(reader,this.ctx,String(object(action.input.designRef).id)),catalog:{collections:Record<string,any>[];endpoints:Record<string,any>[]}={collections:[],endpoints:[]};
  for(const [key,kind] of [['collections','sequence-collection'],['endpoints','sequence-endpoint']] as const){const records=await this.ctx.store.list({kind,limit:specificityPolicy().catalogLimit+1});if(records.length>specificityPolicy().catalogLimit)throw new AgentRuntimeError('The readable specificity catalog exceeds its configured review limit.');for(const record of records){try{await reader.read(record.recordId)}catch{continue}const p=object(record.payload);if(key==='endpoints'&&!['blastn','virtual-pcr'].includes(String(p.engine)))continue;catalog[key].push({recordId:record.recordId,label:p.label??record.recordId,...(key==='endpoints'?{engine:p.engine,version:p.version}:{})});}}
  const regions=await readConservationSet(reader,this.ctx,String(object(design.payload.regionSetRef).id)),original=await conservationSnapshot(reader,this.ctx,String(object(design.payload.collectionRef).id));
  return {designId:action.input.designId,studyId:action.input.studyId,question:object(regions.declaration.objective).question,objective:design.source.groups,scope:design.source.scope,assay:design.assay,oligos:design.oligos,originalComparators:original.sourceId,policy:specificityPolicy(),engineContract:specificityEngineContract(),...catalog};
 }
 async collection(id:string,recordId:string){await this.runtime.get(id);return comparatorCollection(this.service(),this.ctx,recordId)}
 async result(id:string,actionId?:string){const state=await this.runtime.get(id),action=this.historical(state,actionId),execution=object(action.workingValues.execution);if(!execution.scopeId)return null;const scope=await readSpecificityScope(this.service(),this.ctx,String(object(execution.scopeRef).id)),runs:Record<string,any>={};for(const [kind,runId] of Object.entries(object(execution.runIds)))runs[kind]=await reopenSpecificityRun(this.service(),this.ctx,String(runId),{},scope);return {scope:scope.payload,collectionId:scope.comparatorSourceId,runs};}
 async revise(id:string,raw:unknown){const input=this.validate<Scope>(raw,schema+'#/$defs/scope');return this.locked(id,async()=>{const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),action=task?.actions.find(a=>a.actionId===input.actionId);if(!task||action?.adapterId!=='sequence-specificity'||!action.boundResult)throw new AgentRuntimeError('Choose a completed native specificity decision.');const previous=await readSpecificityDecision(this.service(),this.ctx,String(object(action.continuation?.nativeSelection).decisionId)),supersedes=await this.service().pin({id:previous.recordId},['specificity-decision']),spec=await interactionAdapter(this.ctx,'sequence-specificity'),next=await this.runtime.reviseNativeTask(id,task.taskId,action.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId:'specificity-revision-'+contentHash([action.actionId,input.expectedRevision]).slice(0,24),capabilityId:spec.capability,surfaceId:spec.surface,input:{...action.input,supersedes,revisesActionId:action.actionId}},{fields:action.workingValues.fields,execution:action.workingValues.execution,attemptHistory:action.workingValues.attemptHistory??[]});return projectAgentTask(this.ctx,next)})}
 /** Native evidence snapshot per native-ai-context.schema.yaml: synchronized
   * working fields, displayed sources at observed revisions, producing settings
   * distinct from unsaved edits, the versioned engine-semantics contract and
   * explicit evidence limits. Reads only — never pins, writes or executes. */
 async chatContext(id:string){
  const state=await this.runtime.get(id),{task,action}=this.current(state),fields=object(action.workingValues.fields),execution=object(action.workingValues.execution);
  const displayedSources:Array<Record<string,unknown>>=[];
  const observe=async(role:string,recordId:string)=>{const record=await this.ctx.store.get(recordId);if(!record)throw new AgentRuntimeError('A displayed specificity source is unavailable.',422);displayedSources.push({role,recordId,revision:token(record)??contentHash(record.payload),artifacts:[]});return record};
  await observe('design-decision',String(object(action.input.designRef).id));
  if(typeof fields.collectionId==='string'&&fields.collectionId)await observe('comparator-collection',fields.collectionId);
  let producing:Record<string,unknown>|null=null;
  if(execution.scopeId){
   const scope=await readSpecificityScope(this.service(),this.ctx,String(object(execution.scopeRef).id));
   await observe('specificity-scope',scope.sourceId);
   const frozen:Record<string,unknown>={};
   for(const [kind,check] of Object.entries(object(scope.payload.checks))){
    const endpoint=await conservationSnapshot(this.service(),this.ctx,String(object(object(check).endpointRef).id));
    frozen[kind]={parameters:object(check).parameters,endpoint:{recordId:endpoint.sourceId,engine:object(endpoint.payload).engine,version:object(endpoint.payload).version}};
   }
   for(const runId of Object.values(object(execution.runIds))){
    const run=await this.ctx.store.get(String(runId));if(!run)throw new AgentRuntimeError('A specificity run receipt is unavailable.',422);
    const artifacts:Array<Record<string,string>>=[];
    if(object(run.payload).status==='succeeded'){const ref=object(object(object(run.payload).outputManifest).artifactRefs)['specificity-report'],artifactId=object(ref).artifactRecordId;if(typeof artifactId==='string'){const artifact=await this.ctx.store.get(artifactId);if(artifact)artifacts.push({role:'specificity-report',recordId:artifactId,revision:token(artifact)??contentHash(artifact.payload)});}}
    displayedSources.push({role:'specificity-run',recordId:String(runId),revision:token(run)??contentHash(run.payload),artifacts});
   }
   producing={scopeId:scope.sourceId,scopeRef:execution.scopeRef,runs:execution.runIds,checks:frozen};
  }
  const evidenceLimits=[...new Set([...(specificityPolicy().limitations as string[]??[]),...specificityEngineLimits()])];
  const snapshot={contextVersion:1,studyId:action.input.studyId,designId:action.input.designId,fields,review:action.review??null,execution:execution??null,displayedSources,evidenceLimits,producing,engineContract:specificityEngineContract(),readTool:'inspect_specificity',proposalBasis:contentHash({taskId:task.taskId,actionId:action.actionId,fields,review:action.review??null,execution:execution??null})};
  return {...snapshot,modelContext:{...snapshot,omissions:['comparator residues and per-hit/per-product rows beyond the saved report summary'],detailRead:'inspect_specificity'}};
 }
 /** Source-pinned read-only inspection for one captured snapshot: zero writes,
   * zero engine submission; every read re-verifies the captured task, fields
   * and displayed-source identities. */
 async chatReadTools(id:string,snapshot?:Record<string,any>):Promise<NativeReadTools>{
  return analysisReadTools('inspect_specificity',snapshot??await this.chatContext(id),()=>this.chatContext(id),async args=>{
   const state=await this.runtime.get(id),{action}=this.current(state),fields=object(action.workingValues.fields),section=String(args.section);
   if(section==='settings'){const current=await this.chatContext(id);return {working:fields,producing:current.producing,engineContract:specificityEngineContract()};}
   if(section==='sources')return (await this.chatContext(id)).displayedSources;
   if(section==='scope'){
    const execution=object(action.workingValues.execution);
    if(execution.scopeId){const scope=await readSpecificityScope(this.service(),this.ctx,String(object(execution.scopeRef).id));return {status:'prepared',scope:scope.payload,comparatorSourceId:scope.comparatorSourceId};}
    if(typeof fields.collectionId==='string'&&fields.collectionId)return {status:'not-prepared',collection:await comparatorCollection(this.service(),this.ctx,fields.collectionId)};
    return {status:'no-comparator-selected'};
   }
   if(section==='findings')return await this.result(id)??{status:'no-checks-run'};
   throw new AgentRuntimeError('Choose a specificity inspection section.',400);
  },['settings','scope','findings','sources']);
 }
 async select(){throw new AgentRuntimeError('Choose scope, checks and settings in the native specificity review.',422)}
 async dependency(){throw new AgentRuntimeError('Save the source assay and comparator sequences before starting specificity checks.',422)}
}
