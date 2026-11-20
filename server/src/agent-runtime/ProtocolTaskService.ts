import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter} from './InteractionAdapters.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import type {AgentTaskState,RuntimeTask,RuntimeCommand,ReviewReference} from './types.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {ProtocolTaskSave} from './ProtocolTaskSave.js';
export interface ProtocolTaskRequest {conversationId:string;taskId:string;actionId:string;expectedActionRevision:number;proposalDeliveryId?:string}
/** Controller ownership around the existing source/draft and reviewed save services. */
export class ProtocolTaskService {
 static readonly compositionInputSchema='https://computable-lab.com/schema/computable-lab/workflow/protocol-task.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId:randomUUID(),command})).state}
 private task(state:AgentTaskState,id:string){const task=state.tasks.find(t=>t.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original protocol task changed.');return task}
 private action(task:RuntimeTask,id:string){const action=task.actions.find(a=>a.actionId===id);if(!action||task.currentActionId!==id||action.adapterId!=='protocol-workbench'||action.status!=='pending')throw new AgentRuntimeError('This protocol interaction is no longer pending.');return action}
 private async read(id:string){const record=await this.ctx.store.get(id);if(!record)throw new AgentRuntimeError('A protocol source is unavailable.');if(!await this.ctx.authorizationService.canAccess(this.actor,'read',record))throw new AgentRuntimeError('Protocol source access denied.',403);return record}
 async start(raw:unknown){
  if(!this.ctx.validator.validate(raw,ProtocolTaskService.compositionInputSchema).valid)throw new AgentRuntimeError('Invalid protocol interaction request.',400);
  const input=raw as {taskOwner:{conversationId:string;taskId:string};review:ReviewReference},id=input.taskOwner.conversationId;
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskOwner.taskId),record=await this.read(input.review.draftId),draft=object(record.payload),compiled=object(draft.compiled),origin=object(draft.input);
   if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||contentHash(origin.taskOwner)!==contentHash(input.taskOwner))throw new AgentRuntimeError('Accept the original native workspace review before opening this interaction.');
   const spec=await interactionAdapter(this.ctx,'protocol-workbench'),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),runId=tab?.[entry.scopeField];
   if(origin.adapter!==entry.reviewAdapter||tab?.kind!==entry.tabKind||typeof runId!=='string')throw new AgentRuntimeError('The accepted review does not open a protocol source workbench.');
   if(runId!==(object(task.context.editorContext).runId??state.binding.scope))throw new AgentRuntimeError('The protocol source review belongs to a different run.');
   const run=await this.read(runId),revision=token(run);if(!revision)throw new AgentRuntimeError('The original run has no saved version.');
   const pins=(task.turns?.at(-1)??task.chatTurn)?.sources??[];if(pins.some(pin=>pin.recordId===runId&&pin.revision!==revision))throw new AgentRuntimeError('The original run changed. Review the workspace request again.');
   const actionId='protocol-'+contentHash({task:task.taskId,review:input.review}).slice(0,32),previous=task.actions.find(a=>a.actionId===actionId);
   if(previous){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This source review has already finished.');return projectAgentTask(this.ctx,state)}
   if(task.currentActionId)throw new AgentRuntimeError('Finish or defer the current interaction before opening a protocol source.');
   state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{runId,runRevision:revision,entryReview:input.review}});
   return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return readAgentTask(this.ctx,this.root,this.actor,id)}
 async update(id:string,raw:unknown){
  const schema='https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/materialUpdate';
  if(!this.ctx.validator.validate(raw,schema).valid)throw new AgentRuntimeError('Invalid protocol interaction edit.',400);
  const input=raw as {taskId:string;actionId:string;expectedRevision?:number;expectedActionRevision?:number;workingValues:Record<string,unknown>};
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   if(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision)throw new AgentRuntimeError('Another device changed this protocol review. Reload it before editing.');
   if(object(action.workingValues.nativeOperation).phase==='running')throw new AgentRuntimeError('A source operation is still running. Wait for it or retry that operation.');
   // Native receipts are server owned; editable fields cannot forge completion.
   const values={...input.workingValues,nativeOperation:action.workingValues.nativeOperation??null,nativeState:action.workingValues.nativeState??null};
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:values}));
  });
 }
 /** Cross-device/source IO is serialized separately from chat. Lost acknowledgements
  * retry the same native idempotent operation; different stale operations are refused. */
 async native<T>(runId:string,scope:ProtocolTaskRequest,operation:string,request:Record<string,unknown>,work:()=>Promise<T>):Promise<T>{
  await this.runtime.get(scope.conversationId);
  if(operation==='preview-edit')return this.locked(scope.conversationId,async()=>{const state=await this.runtime.get(scope.conversationId),action=this.action(this.task(state,scope.taskId),scope.actionId);if(action.input.runId!==runId||(action.revision??0)!==scope.expectedActionRevision)throw new AgentRuntimeError('Another device changed this protocol review. Reload before reviewing the proposal.');await this.read(runId);return work()});
  const fingerprint=contentHash({operation,proposalDeliveryId:scope.proposalDeliveryId,request:{...request,...(request.contentBase64?{contentBase64:contentHash(request.contentBase64)}:{})}});
  return withFileLock(join(this.root,'_tasks',this.actor,scope.conversationId+'.protocol.lock'),async()=>{
   await this.locked(scope.conversationId,async()=>{const state=await this.runtime.get(scope.conversationId),task=this.task(state,scope.taskId),action=this.action(task,scope.actionId),prior=object(action.workingValues.nativeOperation);
    if(action.input.runId!==runId)throw new AgentRuntimeError('This protocol operation belongs to a different run.');await this.read(runId);
    if(scope.proposalDeliveryId){const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===scope.proposalDeliveryId&&turn.actionId===action.actionId),checkpoint=object(action.workingValues.nativeState);if(operation!=='edit'||!turn?.delivery?.result.protocolEdit||!turn.sources.some(source=>source.recordId===checkpoint.recordId&&source.revision===request.expectedToken))throw new AgentRuntimeError('This draft revision is not bound to the original proposal and source.');}
    if((action.revision??0)!==scope.expectedActionRevision&&prior.fingerprint!==fingerprint)throw new AgentRuntimeError('Another device changed this protocol review. Reload it before continuing.');
    await this.command(scope.conversationId,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,nativeOperation:{fingerprint,operation,phase:'running'}}});
   });
   try{const result=await work();await this.finish(scope,fingerprint,'complete');return result}catch(error){await this.finish(scope,fingerprint,'failed',error instanceof Error?error.message:'Protocol operation failed').catch(()=>{});throw error}
  });
 }
 private async finish(scope:ProtocolTaskRequest,fingerprint:string,phase:string,error?:string){
  return this.locked(scope.conversationId,async()=>{const state=await this.runtime.get(scope.conversationId),task=this.task(state,scope.taskId),action=this.action(task,scope.actionId);
   if(object(action.workingValues.nativeOperation).fingerprint!==fingerprint)throw new AgentRuntimeError('A newer source operation replaced this request.');
   const {ProtocolSourceWorkbench}=await import('../ingestion/ProtocolSourceWorkbench.js'),checkpoint=await new ProtocolSourceWorkbench(this.ctx.store,(actor,record)=>this.ctx.authorizationService.canAccess(actor,'read',record)).get(this.actor,String(action.input.runId));
   const envelope=checkpoint&&await this.ctx.store.get(checkpoint.recordId);
   const failed=checkpoint&&['failed','needs-upload'].includes(checkpoint.status),operation=object(action.workingValues.nativeOperation).operation;
   return this.command(scope.conversationId,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,...(scope.proposalDeliveryId&&phase==='complete'&&!failed?{proposalDisposition:{deliveryId:scope.proposalDeliveryId,status:'applied'}}:{}),nativeOperation:{fingerprint,operation,phase:failed?'failed':phase, ...((error||checkpoint?.error)?{error:error??checkpoint?.error}:{})},nativeState:checkpoint?{recordId:checkpoint.recordId,revision:token(envelope!),sourceId:checkpoint.sourceId??null,status:checkpoint.status,authoring:checkpoint.authoring?{sourceToken:checkpoint.authoring.sourceToken,candidateId:checkpoint.authoring.candidateId??null,candidateToken:checkpoint.authoring.candidateToken??null,familyDraftId:checkpoint.authoring.familyDraftId??null,familyDraftToken:checkpoint.authoring.familyDraftToken??null,extractionVersion:checkpoint.authoring.extractionVersion??null,choices:checkpoint.authoring.choices,phase:checkpoint.authoring.phase}:null}:null}});
  });
 }
 private saves(){return new ProtocolTaskSave(this.ctx,this.root,this.actor)}
 review(id:string){return this.saves().review(id)}
 compileReview(id:string,input:unknown){return this.saves().compileReview(id,input)}
 reject(id:string,input:unknown){return this.saves().reject(id,input)}
 advance(id:string,input:unknown){return this.saves().advance(id,input)}
 save(id:string,input:unknown){return this.saves().save(id,input)}
 async select():Promise<never>{throw new AgentRuntimeError('Use the native save or attachment review.',422)}
 async dependency():Promise<never>{throw new AgentRuntimeError('This source review has no declared dependency slots.',422)}
}
export class ProtocolHandoffTaskService extends ProtocolTaskService {
 override async start(_raw:unknown):Promise<never>{throw new AgentRuntimeError('Continue from the saved source procedure in its original conversation.',422)}
}
