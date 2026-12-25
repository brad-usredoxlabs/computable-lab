import {markProjectReturn} from './JourneyDestination.js';
import {nativeCreationPolicy} from './nativeCreationPolicy.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {restoreCheckpoint} from '../compiler/journey/checkpointRestoreCheck.js';
import {loadJourneyDeclaration} from '../compiler/journey/journeyDeclarationDoors.js';
import {factRequestId,type HeldShorthandIntent} from '../ai/shorthandChat.js';
import type {JourneyCheckpointRef,AgentClarificationAnswer,AgentResult} from '../ai/types.js';
import type {AiSurface} from '../ai/systemPrompt.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {MaterialTaskService,type MaterialTaskCompile} from './MaterialTaskService.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import type {RuntimeTask,RuntimeAction,RuntimeCommand,AgentTaskState,ReviewReference} from './types.js';
import type {CompositionReturn} from './compositionTypes.js';
const schema='https://computable-lab.com/schema/computable-lab/';
/** Shared durable mechanics; domain owners produce intent and verified returns.
 * Compiling never accepts. Only the native Save can begin/finish native writes. */
export abstract class NativeCreationTaskService {
 static readonly compositionInputSchema:string=schema+'workflow/native-component-start.schema.yaml';
 protected readonly runtime:AgentTaskRuntime;
 constructor(protected readonly ctx:AppContext,protected readonly root:string,protected readonly actor:string,protected readonly compiler:MaterialTaskCompile|undefined,protected readonly adapterId:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 protected validate<T>(raw:unknown,definition:string):T{const checked=this.ctx.validator.validate(raw,schema+'workflow/agent-task-runtime.schema.yaml#/$defs/'+definition);if(!checked.valid)throw new AgentRuntimeError('Invalid native creation request: '+checked.errors.map(e=>e.message).join('; '),400);return raw as T}
 protected async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 protected async command(id:string,command:RuntimeCommand,key=randomUUID() as string){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId:key,command})).state}
 protected task(state:AgentTaskState,id=state.activeTaskId){const task=state.tasks.find(t=>t.taskId===id);if(!task||state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This creation no longer belongs to the active task.');return task}
 protected action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(a=>a.actionId===id);if(!action||task.currentActionId!==action.actionId)throw new AgentRuntimeError('This native creation is no longer pending.');return action}
 protected async read(id:string){const record=await this.ctx.store.get(id);if(!record)throw new AgentRuntimeError('A native creation source is unavailable.');if(!await this.ctx.authorizationService.canAccess(this.actor,'read',record))throw new AgentRuntimeError('Creation source access denied.',403);return record}
 protected checkpoint(ref:JourneyCheckpointRef){return new PendingIntentStore({rootDir:this.root,userId:this.actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{}),originCheck:checkpoint=>restoreCheckpoint(checkpoint,this.ctx.store)})}
 protected async origin(action:RuntimeAction){const ref=action.input.checkpoint as unknown as JourneyCheckpointRef,parked=await this.checkpoint(ref).load(ref.checkpointId);if(!parked)throw new AgentRuntimeError('The original creation request is unavailable.');const check=await restoreCheckpoint(parked,this.ctx.store);if(!check.restorable)throw new AgentRuntimeError(check.message);for(const source of parked.origin.record_revisions)await this.read(source.record_id);return parked}
 protected async sourceInput(_context:unknown,_prompt:string,_held:HeldShorthandIntent):Promise<Record<string,unknown>>{return {}}
 protected initialInput(query:string){return {query}}
 protected abstract nativeIntent(action:RuntimeAction,intent:Record<string,unknown>):Promise<Record<string,unknown>>;
 protected abstract returned(action:RuntimeAction):Promise<CompositionReturn>;
 protected async finishOriginal(_id:string,_task:RuntimeTask,_action:RuntimeAction):Promise<ReturnType<typeof projectAgentTask>|undefined>{return undefined}
 async startPorts(ports:Record<string,unknown>){if(!this.ctx.validator.validate(ports,NativeCreationTaskService.compositionInputSchema).valid)throw new AgentRuntimeError('These start inputs are not owned by the native creation handler.',422);return this.start(ports.origin)}
 async start(raw:unknown){
  const input=this.validate<{checkpoint:JourneyCheckpointRef;requestId:string;doorId:string}>(raw,'materialStart'),parked=await this.checkpoint(input.checkpoint).load(input.checkpoint.checkpointId),spec=await interactionAdapter(this.ctx,this.adapterId),policy=nativeCreationPolicy(this.ctx,this.adapterId);
  if(!parked||!(policy.journeys as string[]).includes(parked.journey_ref)||!(parked.restoration_state.request_ids as string[]).includes(input.requestId))throw new AgentRuntimeError('Reopen this creation question in its original conversation.');
  const check=await restoreCheckpoint(parked,this.ctx.store);if(!check.restorable)throw new AgentRuntimeError(check.message);for(const source of parked.origin.record_revisions)await this.read(source.record_id);
  const door=loadJourneyDeclaration(parked.journey_ref)?.doors.find(d=>d.id===input.doorId&&d.surface===spec.surface&&d.capabilityRef===spec.capability);if(!door)throw new AgentRuntimeError('This creation door is not declared.',422);
  const attached=await this.runtime.attach({binding:{endpoint:input.checkpoint.endpoint,threadId:input.checkpoint.threadId,...(input.checkpoint.scope?{scope:input.checkpoint.scope}:{})}});
  return this.locked(attached.conversationId,async()=>{
   let state=await this.runtime.get(attached.conversationId),task=state.tasks.find(t=>t.chatTurn?.messageId===parked.request_anchor.message_id||t.turns?.some(turn=>turn.messageId===parked.request_anchor.message_id))??state.tasks.find(t=>t.requestId==='request-'+contentHash(input.checkpoint.checkpointId).slice(0,32));
   if(task&&state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This creation request is finished. Start a new objective.');
   const held=parked.restoration_state.held_intent as HeldShorthandIntent,fact=held.clarifications.find(f=>factRequestId(f)===input.requestId);if(!fact)throw new AgentRuntimeError('The request is not part of the original instruction.');
   if(!task){if(state.activeTaskId)throw new AgentRuntimeError('Finish the existing objective before opening another creation request.');state=await this.command(state.conversationId,{type:'start-task',requestId:'request-'+contentHash(input.checkpoint.checkpointId).slice(0,32),prompt:parked.request_anchor.verbatim_text,context:{originRoute:parked.origin.route,surface:parked.origin.surface,checkpoint:input.checkpoint},intent:structuredClone(held) as unknown as Record<string,unknown>});task=this.task(state)}
   const source=await this.sourceInput(parked.restoration_state.context,parked.request_anchor.verbatim_text,held);
   return projectAgentTask(this.ctx,await this.runtime.openCreationDoor(state,{type:'request-action',taskId:task.taskId,actionId:'creation-'+randomUUID(),capabilityId:door.capabilityRef,surfaceId:door.surface,input:{...input,...this.initialInput(fact.label),...source,originAction:structuredClone(held.doc.actions[fact.actionLocation?.actionIndex??0])}}));
  });
 }
 get(id:string){return readAgentTask(this.ctx,this.root,this.actor,id)}
 async update(id:string,raw:unknown){return new MaterialTaskService(this.ctx,this.root,this.actor,this.compiler).update(id,raw)}
 async review(id:string){const state=await this.runtime.get(id),action=this.action(this.task(state));return action.review?object((await this.read(action.review.draftId)).payload).compiled:null}
 async compileReview(id:string,raw:unknown){
  if(!this.ctx.validator.validate(raw,schema+'workflow/native-creation-task.schema.yaml').valid)throw new AgentRuntimeError('Invalid native review input.',400);
  const input=raw as {taskId:string;actionId:string;expectedRevision:number;intent:Record<string,unknown>};
  return this.locked(id,async()=>{let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);if(state.revision!==input.expectedRevision||action.status!=='pending')throw new AgentRuntimeError('Another device changed this native review. Reload its current fields.');await this.origin(action);
   const spec=await interactionAdapter(this.ctx,this.adapterId),compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:spec.nativeReviewAdapter,intent:await this.nativeIntent(action,input.intent),...(action.review?{draftId:action.review.draftId,revision:action.review.revision}:{})});
   const review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,nativeReview:review},review});return {view:projectAgentTask(this.ctx,state),compiled};
  });
 }
 async reject(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;workingValues:Record<string,unknown>}>(raw,'materialUpdate');return this.update(id,{...input,workingValues:{...input.workingValues,nativeReview:null}})}
 async save(id:string,raw:unknown){const input=this.validate<{taskId:string;actionId:string;expectedRevision?:number;review:ReviewReference}>(raw,'materialSave');return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=this.task(state,input.taskId),previous=task.actions.find(a=>a.actionId===input.actionId);if(previous?.continuation||previous?.status==='consumed')return projectAgentTask(this.ctx,state);
  const action=this.action(task,input.actionId);if(state.revision!==input.expectedRevision||contentHash(action.review)!==contentHash(input.review))throw new AgentRuntimeError('The native review changed. Review its current fields before saving.');await this.origin(action);
  if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId},'save-'+action.actionId+'-'+input.review.revision+'-'+state.revision);
  return this.advanceLocked(id,task.taskId);
 })}
 async advance(id:string,raw:unknown){const input=this.validate<{taskId:string}>(raw,'materialAdvance');return this.locked(id,()=>this.advanceLocked(id,input.taskId))}
 protected async advanceLocked(id:string,taskId:string){
  let state=await this.runtime.get(id),task=this.task(state,taskId),action=task.actions.find(a=>a.actionId===task.currentActionId);if(!action)return projectAgentTask(this.ctx,state);
  if(action.review&&['pending','saving'].includes(action.status)){
   const native=object((await this.read(action.review.draftId)).payload);if(object(native.input).adapter!==(await interactionAdapter(this.ctx,this.adapterId)).nativeReviewAdapter)throw new AgentRuntimeError('The native review belongs to another creation owner.');
   if(action.status==='saving'){await this.origin(action);try{await new FormDraftService(this.ctx,this.actor).accept(action.review)}catch(error){if(object((await this.read(action.review.draftId)).payload).status==='review')await this.command(id,{type:'abort-save',taskId,actionId:action.actionId});throw error}}
   if(object((await this.read(action.review.draftId)).payload).status==='accepted'){state=await this.command(id,{type:'record-result',taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review}},'saved-'+action.actionId+'-'+action.review.revision);task=this.task(state,taskId);action=this.action(task)}
  }
  if(action.status!=='result-ready')return projectAgentTask(this.ctx,state);if(!action.boundResult)throw new AgentRuntimeError('The native save has no typed result.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
  const finished=await this.finishOriginal(id,task,action);if(finished)return finished;
  if(action.parent)return projectAgentTask(this.ctx,await this.command(id,{type:'consume-result',taskId,actionId:action.actionId},'consume-'+action.actionId));
  if(action.compositionStep){if(!action.compositionReturn)state=await this.runtime.recordCompositionReturn(id,taskId,action.actionId,await this.returned(action));return projectAgentTask(this.ctx,state)}
  if(!action.continuation){
   const returned=await this.returned(action),parked=await this.origin(action),prompt=parked.request_anchor.verbatim_text,surface=parked.origin.surface as AiSurface;
   if(!this.compiler)throw new AgentRuntimeError('The original compiler is temporarily unavailable; the saved creation is preserved.',503);
   const answers=[...task.actions.flatMap(a=>a.continuation?.answer?[a.continuation.answer as unknown as AgentClarificationAnswer]:[]),returned.answer];
   const result=await new CreationJourneyCheckpoint(this.root,this.ctx.store).run(this.actor,prompt,surface,returned.context,async(restored,scoped)=>{
        await markProjectReturn(this.ctx,state,task,restored);
        return this.compiler!(prompt,restored,scoped??answers,surface,this.actor);
      },answers);
   const sources=Object.values(action.boundResult.references).map(r=>({record_id:r.recordId,revision:r.revision}));
   state=await this.runtime.recordContinuation(id,taskId,action.actionId,{deliveryId:'delivery-'+action.actionId,prompt,result,answer:returned.answer,...(returned.delivery??{}),originRecordRevisions:[...parked.origin.record_revisions,...sources]});task=this.task(state,taskId);action=this.action(task);
  }
  const delivery=action.continuation!,result=delivery.result as AgentResult,thread=new AiThreadStore({rootDir:this.root});
  await thread.append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId)+'-answer',message:{role:'assistant',content:'Selected '+String(object(delivery.answer).label)+'. Continuing the original instruction.',metadata:{clarificationAnswers:[delivery.answer],materialSelectionLabel:object(delivery.answer).label}}},state.binding.scope,state.binding.threadId);
  await thread.append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:result.error??result.notes?.join('\n')??'The original instruction is ready for native review.',metadata:{...result,agentTaskDelivery:delivery.deliveryId,clarificationTurnId:delivery.deliveryId}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.command(id,{type:'consume-result',taskId,actionId:action.actionId},'consume-'+action.actionId));
 }
 async dependency(id:string,raw:unknown){return new MaterialTaskService(this.ctx,this.root,this.actor,this.compiler).dependency(id,raw)}
 async select(){throw new AgentRuntimeError('Complete the native creation review before returning.',422)}
}
