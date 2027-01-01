import {randomUUID} from 'node:crypto';
import {workstateBindingTargets} from '../ai/workstateComposeRules.js';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {ProtocolWorkbenchAcceptance} from '../ingestion/ProtocolWorkbenchAcceptance.js';
import {workbenchSavePolicy,reviewedWorkbench} from '../ingestion/ProtocolWorkbenchSave.js';
import {readRunProtocolView} from '../protocol/RunProtocolView.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {projectAgentTask} from './TaskProjection.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference} from './types.js';
const schema='https://computable-lab.com/schema/computable-lab/';
/** No parallel protocol writer: both steps use the existing native compilers,
 * reviews and receipts. Only a persisted begin-save authorizes recovery writes. */
export class ProtocolTaskSave {
 private readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private validate<T>(raw:unknown,ref:string):T{const checked=this.ctx.validator.validate(raw,ref);if(!checked.valid)throw new AgentRuntimeError('Invalid protocol review request.',400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId:randomUUID(),command})).state}
 private task(state:AgentTaskState,id:string){const task=state.tasks.find(t=>t.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original protocol task changed.');return task}
 private action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(a=>a.actionId===id);if(!action||task.currentActionId!==id||!['protocol-workbench','protocol-handoff'].includes(action.adapterId??''))throw new AgentRuntimeError('This protocol interaction is no longer pending.');return action}
 private async read(id:string){const record=await this.ctx.store.get(id);if(!record||!await this.ctx.authorizationService.canAccess(this.actor,'read',record))throw new AgentRuntimeError('Protocol review or source is unavailable.');return record}
 private async native(action:RuntimeAction,id:string,taskId:string){if(!action.review)return null;const draft=object((await this.read(action.review.draftId)).payload),compiled=object(draft.compiled),input=object(draft.input),spec=await interactionAdapter(this.ctx,action.adapterId!);
  if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||input.adapter!==spec.nativeReviewAdapter||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId}))throw new AgentRuntimeError('The native protocol review changed.');return draft;
 }
 async review(id:string){const state=await this.runtime.get(id),task=this.task(state,state.activeTaskId!),action=this.action(task),native=await this.native(action,id,task.taskId);if(native?.status==='rejected')return null;
  if(native&&action.adapterId==='protocol-workbench'&&native.status==='review'){const current=await reviewedWorkbench(this.ctx,this.actor,String(action.input.runId));if(current.stale||current.token!==object(object(native.input).intent).workbenchToken)return null}
  return native?.compiled??null;
 }
 async compileReview(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;intent:Record<string,unknown>}>(raw,schema+'workflow/native-creation-task.schema.yaml');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
  if(state.revision!==input.expectedRevision||action.status!=='pending')throw new AgentRuntimeError('Another device changed this protocol review. Reload before reviewing.');
  if(object(action.workingValues.nativeOperation).phase==='running'||object(action.workingValues.pendingDraft).draft)throw new AgentRuntimeError('Finish validating the pending working draft before saving.');
  const runId=String(action.input.runId);await this.read(runId);const spec=await interactionAdapter(this.ctx,action.adapterId!);
  let intent:Record<string,unknown>;
  if(action.adapterId==='protocol-workbench'){
   if(await new ProtocolWorkbenchAcceptance(this.ctx,this.actor,runId).hasIncompleteSave())throw new AgentRuntimeError('Finish the incomplete source save before creating another review.');
   intent={...input.intent,operation:workbenchSavePolicy().operation,runId};
  }
  else {const source=task.actions.find(a=>a.actionId===action.input.sourceActionId);if(!source?.boundResult||source.status!=='consumed'||contentHash(source.review)!==contentHash(action.input.sourceReview))throw new AgentRuntimeError('The accepted source review is unavailable.');await verifyInteractionReferences(this.ctx,this.actor,source.boundResult);
   intent={operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{savedReviewId:source.review!.draftId,attach:true}}],activeTab:{index:0}};
   if(Object.keys(input.intent).length){
    if(!this.ctx.validator.validate(input.intent,schema+'workflow/workstate-intent.schema.yaml').valid)throw new AgentRuntimeError('Invalid attachment review proposal.');
    const handoff=object(input.intent.protocolHandoff),procedure=(source.boundResult.references.localProtocol??source.boundResult.references.procedure)!;
    if((handoff.runId&&handoff.runId!==runId)||(handoff.savedReviewId&&handoff.savedReviewId!==source.review!.draftId)||handoff.attach===false)throw new AgentRuntimeError('The proposal belongs to a different protocol attachment.');
    const run=await this.read(runId),tabs=input.intent.tabs as Array<Record<string,unknown>>;
    if(!tabs.length||tabs.some(tab=>{
     const target=object(tab.target),selection=object(tab.protocol);
     return !workstateBindingTargets('protocolHandoff',String(tab.surface))||(target.recordId?target.recordId!==runId:![runId,object(run.payload).title].includes(target.term as string))||(selection.recordId&&selection.recordId!==procedure.recordId)||(selection.savedReviewId&&selection.savedReviewId!==source.review!.draftId)||selection.attach===false;
    }))throw new AgentRuntimeError('Review the saved procedure on its original run. This proposal changes that scope.');
   }
  }
  const taskOwner={conversationId:id,taskId:task.taskId};
  const prior=await this.native(action,id,task.taskId),reuse=action.review&&prior?.status==='review';
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:spec.nativeReviewAdapter,intent,taskOwner,...(reuse?{draftId:action.review!.draftId,revision:action.review!.revision}:{})});
  const review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};
  // Link the actual compiler receipt rather than accepting a caller's review.
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,nativeReview:review},review});
  return {view:projectAgentTask(this.ctx,state),compiled};
 })}
 async reject(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;workingValues:Record<string,unknown>}>(raw,schema+'workflow/agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);if(state.revision!==input.expectedRevision||action.status!=='pending'||!action.review)throw new AgentRuntimeError('The protocol review changed.');await this.native(action,id,task.taskId);await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:action.workingValues}))})}
 async save(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;expectedRevision?:number;review:ReviewReference}>(raw,schema+'workflow/agent-task-runtime.schema.yaml#/$defs/materialSave');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const prior=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId);
  if(prior?.status==='consumed'&&contentHash(prior.review)===contentHash(input.review))return projectAgentTask(this.ctx,state);
  const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
  if(object(action.workingValues.pendingDraft).draft)throw new AgentRuntimeError('Finish validating the pending working draft before saving.');
  if(state.revision!==input.expectedRevision||contentHash(action.review)!==contentHash(input.review))throw new AgentRuntimeError('The native protocol review changed. Review it again.');await this.native(action,id,task.taskId);
  if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
  return this.advanceLocked(id,task.taskId);
 })}
 async advance(id:string,raw:unknown){const input=this.validate<{taskId:string}>(raw,schema+'workflow/agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.advanceLocked(id,input.taskId))}
 private async advanceLocked(id:string,taskId:string){
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
  let task=this.task(state,taskId),action=this.action(task);
  if(action.review&&['pending','saving'].includes(action.status)){
   let native=await this.native(action,id,task.taskId);
   if(action.status==='saving'){
    try{if(action.adapterId==='protocol-workbench')await new ProtocolWorkbenchAcceptance(this.ctx,this.actor,String(action.input.runId)).accept(action.review);else await new FormDraftService(this.ctx,this.actor).accept(action.review)}
    catch(error){native=await this.native(action,id,task.taskId);if(native?.status==='review')await this.command(id,{type:'abort-save',taskId,actionId:action.actionId});throw error}
    native=await this.native(action,id,task.taskId);
   }
   if(native?.status==='accepted'){state=await this.command(id,{type:'record-result',taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review}});task=this.task(state,taskId);action=this.action(task)}
  }
  if(action.status!=='result-ready')return projectAgentTask(this.ctx,state);
  if(!action.boundResult)throw new AgentRuntimeError('The native protocol save has no typed result.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
  if(action.adapterId==='protocol-workbench'){
   const next=await interactionAdapter(this.ctx,workbenchSavePolicy().handoffAdapter);
   if(next.discovery?.continuationEntry?.adapter!==action.adapterId)throw new AgentRuntimeError('Protocol handoff is not declared.',503);
   state=await this.runtime.continueWithAction(id,taskId,action.actionId,{type:'request-action',taskId,actionId:'handoff-'+contentHash(action.actionId).slice(0,32),capabilityId:next.capability,surfaceId:next.surface,input:{runId:action.input.runId,sourceActionId:action.actionId,sourceReview:action.review,taskOwner:{conversationId:id,taskId}}},{});
   return projectAgentTask(this.ctx,state);
  }
  const source=task.actions.find(a=>a.actionId===action.input.sourceActionId);if(!source?.boundResult)throw new AgentRuntimeError('The saved source receipt is unavailable.');await verifyInteractionReferences(this.ctx,this.actor,source.boundResult);
  const runId=String(action.input.runId),procedure=(source.boundResult.references.localProtocol??source.boundResult.references.procedure)!,revision=(source.boundResult.references.localProtocolRevision??source.boundResult.references.procedureRevision)!,view=await readRunProtocolView(this.ctx,this.actor,runId,procedure.recordId);
  if(view.revisionRef?.id!==revision.recordId)throw new AgentRuntimeError('The run attachment differs from the accepted source revision.');
  const tabs=object(object(action.resolvedResult).sessionDocument).tabs;
  if(!Array.isArray(tabs)||tabs.length!==1||object(tabs[0]).runId!==runId||object(tabs[0]).activeProtocolId!==procedure.recordId)throw new AgentRuntimeError('The accepted workspace does not select the reviewed procedure.');
  const completion=procedure.recordKind==='local-protocol'?'Saved the local method and attached its reviewed revision to the original run.':'Saved the source procedure and attached its reviewed revision to the original run.';
  const delivery=action.continuation??{deliveryId:'delivery-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[completion]},nativeSelection:{runId,protocolId:procedure.recordId,revisionRef:{id:revision.recordId}}};
  if(!action.continuation)await this.runtime.recordContinuation(id,taskId,action.actionId,delivery);
  await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:completion,metadata:{agentTaskDelivery:delivery.deliveryId,clarificationTurnId:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,taskId,action.actionId,completion));
 }
}
