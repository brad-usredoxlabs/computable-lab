import {markProjectReturn} from './JourneyDestination.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import type {EditorContext,JourneyCheckpointRef,AgentClarificationAnswer,AgentResult} from '../ai/types.js';
import type {AiSurface} from '../ai/systemPrompt.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {CreationJourneyCheckpoint} from '../ai-threads/CreationJourneyCheckpoint.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {restoreCheckpoint} from '../compiler/journey/checkpointRestoreCheck.js';
import {loadJourneyDeclaration} from '../compiler/journey/journeyDeclarationDoors.js';
import {factRequestId,type HeldShorthandIntent} from '../ai/shorthandChat.js';
import {FormDraftService} from '../drafts/FormDraftService.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import {verifyInteractionReferences} from './InteractionAdapters.js';
import {labwarePolicy} from './labwarePolicy.js';
import type {AgentTaskState,RuntimeTask,RuntimeCommand,ReviewReference} from './types.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
const schema='https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml';
interface Start {checkpoint:JourneyCheckpointRef;requestId:string;doorId:string}
interface Save {taskId:string;actionId:string;expectedRevision:number;input:{phase:string;payload:Record<string,unknown>}}

/** The installed labware adapter: ordinary native saves, one root objective,
 * and an explicit placement preview after both required records exist. */
export class LabwareTaskService {
 static readonly compositionInputSchema='https://computable-lab.com/schema/computable-lab/workflow/native-component-start.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string,private readonly compile?:MaterialTaskCompile){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private validate<T>(raw:unknown,definition:string):T{const checked=this.ctx.validator.validate(raw,schema+'#/$defs/'+definition);if(!checked.valid)throw new AgentRuntimeError(checked.errors.map(error=>`${error.path}: ${error.message}`).join('; '),400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand,commandId=randomUUID() as string){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId,command})).state}
 private task(state:AgentTaskState,id:string){const task=state.tasks.find(task=>task.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('This labware interaction does not belong to the active task.');return task}
 private action(task:RuntimeTask,id:string){const action=task.actions.find(action=>action.actionId===id);if(!action||task.currentActionId!==id)throw new AgentRuntimeError('This labware interaction is no longer pending.');return action}
 private async read(id:string){const record=await this.ctx.store.get(id);if(!record)throw new AgentRuntimeError('A labware source is unavailable.');if(!await this.ctx.authorizationService.canAccess(this.actor,'read',record))throw new AgentRuntimeError('Labware source access denied.',403);return record}
 private checkpoint(ref:JourneyCheckpointRef){return new PendingIntentStore({rootDir:this.root,userId:this.actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{}),originCheck:checkpoint=>restoreCheckpoint(checkpoint,this.ctx.store)})}
 private async open(state:AgentTaskState,task:RuntimeTask,input:Record<string,unknown>,workingValues:Record<string,unknown>={}){
  const policy=labwarePolicy(this.ctx),declaration=loadJourneyDeclaration(policy.journey),door=declaration?.doors.find(door=>door.id===input.doorId&&door.surface===policy.surface);
  if(!door)throw new AgentRuntimeError('This labware interaction is not declared.',422);
  const actionId='labware-'+contentHash({task:task.taskId,request:input.requestId,phase:input.phase,step:task.actions.length}).slice(0,32);
  state=await this.command(state.conversationId,{type:'request-action',taskId:task.taskId,actionId,capabilityId:door.capabilityRef,surfaceId:door.surface,input});
  return this.command(state.conversationId,{type:'update-action',taskId:task.taskId,actionId,workingValues});
 }
 async startPorts(ports:Record<string,unknown>){if(!this.ctx.validator.validate(ports,LabwareTaskService.compositionInputSchema).valid)throw new AgentRuntimeError('The native adapter does not own these start inputs.',422);return this.start(ports.origin);}
 async start(raw:unknown){
  const input=this.validate<Start>(raw,'materialStart'),policy=labwarePolicy(this.ctx),parked=await this.checkpoint(input.checkpoint).load(input.checkpoint.checkpointId);
  if(!parked||parked.journey_ref!==policy.journey||parked.expected_return_type!==policy.returnType||!(parked.restoration_state.request_ids as string[]).includes(input.requestId))throw new AgentRuntimeError('Reopen this labware question in its original conversation to recover the request.');
  const check=await restoreCheckpoint(parked,this.ctx.store);if(!check.restorable)throw new AgentRuntimeError(check.message);
  for(const source of parked.origin.record_revisions)await this.read(source.record_id);
  const attached=await this.runtime.attach({binding:{endpoint:input.checkpoint.endpoint,threadId:input.checkpoint.threadId,...(input.checkpoint.scope?{scope:input.checkpoint.scope}:{})}});
  return this.locked(attached.conversationId,async()=>{
   let state=await this.runtime.get(attached.conversationId);
   let task=state.tasks.find(task=>task.chatTurn?.messageId===parked.request_anchor.message_id||task.turns?.some(turn=>turn.messageId===parked.request_anchor.message_id))??state.tasks.find(task=>task.requestId==='request-'+contentHash(input.checkpoint.checkpointId).slice(0,32));
   if(task&&state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This labware request is finished. Start a new objective in the conversation.');
   const held=parked.restoration_state.held_intent as HeldShorthandIntent,fact=held.clarifications.find(fact=>factRequestId(fact)===input.requestId);
   if(!fact)throw new AgentRuntimeError('This question is not part of the parked instruction.');
   if(!task){
    if(state.activeTaskId)state=await this.command(state.conversationId,{type:'cancel-task',taskId:state.activeTaskId,reason:'The scientist opened a later labware request.'});
    state=await this.command(state.conversationId,{type:'start-task',requestId:'request-'+contentHash(input.checkpoint.checkpointId).slice(0,32),prompt:parked.request_anchor.verbatim_text,context:{originRoute:parked.origin.route,surface:parked.origin.surface,checkpoint:input.checkpoint},intent:structuredClone(held) as unknown as Record<string,unknown>});task=this.task(state,state.activeTaskId!);
   }
   if(task.currentActionId){const current=this.action(task,task.currentActionId);if(current.input.requestId!==input.requestId)throw new AgentRuntimeError('Finish the current interaction before opening this labware question.');return projectAgentTask(this.ctx,state)}
   const creationRequest=randomUUID(),suffix=creationRequest.replaceAll('-','').toUpperCase(),ids=Object.fromEntries(Object.entries(policy.phases).map(([name,phase])=>[name,phase.idPrefix+suffix]));
   state=await this.open(state,task,{...input,query:fact.label,phase:policy.initialPhase,creationRequest,ids});return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return readAgentTask(this.ctx,this.root,this.actor,id)}
 async update(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision?:number;expectedActionRevision?:number;workingValues:Record<string,unknown>;review?:ReviewReference}>(raw,'materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   if(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==undefined&&input.expectedRevision!==state.revision)throw new AgentRuntimeError('Another device changed this labware review. Reload it before editing.');
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:input.workingValues,...(input.review?{review:input.review}:{})}));
  });
 }
 async review(id:string){const state=await this.runtime.get(id),task=this.task(state,state.activeTaskId!),action=this.action(task,task.currentActionId!);return action.review?object((await this.read(action.review.draftId)).payload).compiled:null}
 async save(id:string,raw:unknown){
  const input=this.validate<Save>(raw,'labwareSave');return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskId),previous=task.actions.find(action=>action.actionId===input.actionId),hash=contentHash(input.input);
   if(previous?.status==='consumed'&&previous.workingValues.acceptedInputHash===hash)return projectAgentTask(this.ctx,state);
   if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this labware review. Reload it before saving.');
   const action=this.action(task,input.actionId);if(action.input.phase!==input.input.phase)throw new AgentRuntimeError('The labware save belongs to another review step.');
   if(action.status==='saving')return this.advanceLocked(id,task.taskId);
   const policy=labwarePolicy(this.ctx),phase=policy.phases[input.input.phase]!;
   const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:policy.reviewAdapter,intent:{operation:'create-labware-record',phase:input.input.phase,recordId:object(action.input.ids)[input.input.phase],payload:input.input.payload,...(action.input.definitionId?{definitionId:action.input.definitionId,definitionRevision:action.input.definitionRevision}:{})}});
   if(!compiled.canAccept)throw new AgentRuntimeError(compiled.diagnostics.map(error=>error.message).join('; '),422);
   if(!phase)throw new AgentRuntimeError('This labware phase is unavailable.',422);
   const review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,acceptedInputHash:hash,nativeReview:review},review});
   await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId},'save-'+action.actionId+'-'+compiled.revision+'-'+state.revision);
   return this.advanceLocked(id,task.taskId);
  });
 }
 async advance(id:string,raw:unknown){const input=this.validate<{taskId:string}>(raw,'materialAdvance');return this.locked(id,()=>this.advanceLocked(id,input.taskId))}
 private async advanceLocked(id:string,taskId:string){
  let state=await this.runtime.get(id),task=this.task(state,taskId),action=task.actions.find(action=>action.actionId===task.currentActionId);if(!action)return projectAgentTask(this.ctx,state);
  const policy=labwarePolicy(this.ctx);
  if(action.review&&['pending','saving'].includes(action.status)){
   let native=object((await this.read(action.review.draftId)).payload);if(object(native.input).adapter!==policy.reviewAdapter)throw new AgentRuntimeError('This review is not a labware save.',422);
   if(action.status==='saving'){
    try{await new FormDraftService(this.ctx,this.actor).accept(action.review)}catch(error){
     if(object((await this.read(action.review.draftId)).payload).status==='review')await this.command(id,{type:'abort-save',taskId,actionId:action.actionId});throw error;
    }
    native=object((await this.read(action.review.draftId)).payload);
   }
   if(native.status==='accepted'){
    state=await this.command(id,{type:'record-result',taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review}},'saved-'+action.actionId+'-'+action.review.revision);task=this.task(state,taskId);action=this.action(task,action.actionId);
   }
  }
  if(action.status!=='result-ready')return projectAgentTask(this.ctx,state);
  if(!action.boundResult)throw new AgentRuntimeError('The native labware save has no verified result.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
  const phase=policy.phases[String(action.input.phase)];
  if(phase?.next){
   const source=action.boundResult.references.definition!;
   const door=loadJourneyDeclaration(policy.journey)?.doors.find(door=>door.id===action!.input.doorId&&door.surface===policy.surface);
   if(!door)throw new AgentRuntimeError('The next labware review is unavailable.',422);
   const input:Record<string,unknown>={...action.input,phase:phase.next,definitionId:source.recordId,definitionRevision:source.revision};
   const nextActionId='labware-'+contentHash({task:task.taskId,request:input.requestId,phase:input.phase,step:task.actions.length}).slice(0,32);
   state=await this.runtime.continueWithAction(id,taskId,action.actionId,{type:'request-action',taskId,actionId:nextActionId,capabilityId:door.capabilityRef,surfaceId:door.surface,input},action.workingValues);
   return projectAgentTask(this.ctx,state);
  }
  if(action.compositionStep&&action.compositionReturn)return projectAgentTask(this.ctx,state);
  if(!action.continuation){
   const definition=action.boundResult.references.definition!,product=action.boundResult.references.product;
   if(!product)throw new AgentRuntimeError('A named-product placement needs its saved vendor product.');
   const checkpoint=action.input.checkpoint as unknown as JourneyCheckpointRef,parked=await this.checkpoint(checkpoint).load(checkpoint.checkpointId);
   if(!parked)throw new AgentRuntimeError('The original placement instruction is unavailable.');
   const binding={definitionId:definition.recordId,definitionRevision:definition.revision,productId:product.recordId,productRevision:product.revision,creationRequest:String(action.input.creationRequest),checkpoint};
   const savedProduct=await this.read(product.recordId),answer:AgentClarificationAnswer={requestId:String(action.input.requestId),label:String(object(savedProduct.payload).name),ref:{kind:'record',id:product.recordId,type:product.recordKind}};
   const answers=[...task.actions.flatMap(previous=>previous.continuation?.answer?[previous.continuation.answer as unknown as AgentClarificationAnswer]:[]),answer];
   const prompt=parked.request_anchor.verbatim_text,surface=parked.origin.surface as AiSurface;
   if(action.compositionStep)return projectAgentTask(this.ctx,await this.runtime.recordCompositionReturn(id,taskId,action.actionId,{answer,context:{...parked.restoration_state.context as EditorContext,journeyReturn:binding},delivery:{labwareBinding:binding}}));
   if(!this.compile)throw new AgentRuntimeError('The placement compiler is temporarily unavailable; saved records are preserved.',503);
   const result=await new CreationJourneyCheckpoint(this.root,this.ctx.store).run(this.actor,prompt,surface,{...parked.restoration_state.context as EditorContext,journeyReturn:binding},async(restored,scoped)=>{
        await markProjectReturn(this.ctx,state,task,restored);
        return this.compile!(prompt,restored,scoped??answers,surface,this.actor);
      },answers);
   const originRecordRevisions=await Promise.all(parked.origin.record_revisions.map(async source=>{const record=await this.read(source.record_id);if(record.meta?.contentSha!==source.revision&&record.meta?.commitSha!==source.revision)throw new AgentRuntimeError('The original working records changed before placement review.');return {...source,...(object(record.payload).kind==='run'?{placementSnapshot:object(record.payload)}:{})}}));
   state=await this.runtime.recordContinuation(id,taskId,action.actionId,{originRecordRevisions,deliveryId:'delivery-'+action.actionId,result,answer,prompt,labwareBinding:binding});task=this.task(state,taskId);action=this.action(task,action.actionId);
  }
  const delivery=action.continuation!,result=delivery.result as AgentResult,thread=new AiThreadStore({rootDir:this.root});
  await thread.append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId)+'-answer',message:{role:'user',content:'Use '+String(object(delivery.answer).label)+'.',metadata:{clarificationTurnId:String(delivery.deliveryId)+'-answer',clarificationAnswers:[delivery.answer]}}},state.binding.scope,state.binding.threadId);
  await thread.append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:result.error??result.notes?.join('\n')??'The original placement is ready for Apply.',metadata:{...result,agentTaskDelivery:delivery.deliveryId,clarificationTurnId:delivery.deliveryId,labwareBinding:delivery.labwareBinding}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.command(id,{type:'consume-result',taskId,actionId:action.actionId},'consume-'+action.actionId));
 }
 async select(){throw new AgentRuntimeError('Use the existing labware clarification selection or complete this native review.',422)}
 async dependency(){throw new AgentRuntimeError('This labware review has no declared dependency slot.',422)}
}
