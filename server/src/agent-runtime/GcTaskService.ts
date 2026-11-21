import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {AnalysisRunner} from '../analysis/analysisRunner.js';
import {getAnalysisArtifactContent} from '../analysis/analysisArtifactContent.js';
import {gcWorkflowPolicy,gcReviewContext,readGcRecord} from '../analysis/GcWorkflow.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference} from './types.js';
const BASE='https://computable-lab.com/schema/computable-lab/workflow/';

/** Own the conversation and recovery metadata. FormDraftService owns all
 * scientific writes; the ordinary AnalysisRunner owns explicit execution. */
export class GcTaskService {
 static readonly compositionInputSchema=BASE+'gc-task.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{expectedRevision:state.revision,commandId:randomUUID(),command})).state}
 private validate<T>(input:unknown,ref:string):T{const shape=this.ctx.validator.validate(input,ref);if(!shape.valid)throw new AgentRuntimeError('Invalid GC interaction request: '+JSON.stringify(shape.errors),400);return input as T}
 private task(state:AgentTaskState,id=state.activeTaskId){const task=state.tasks.find(task=>task.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original GC task changed.');return task}
 private action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(action=>action.actionId===id);if(!action||task.currentActionId!==id||action.adapterId!=='gc-review')throw new AgentRuntimeError('This GC interaction is no longer pending.');return action}
 private async native(action:RuntimeAction,id:string,taskId:string){
  if(!action.review)return null;const draft=object((await readGcRecord(this.ctx,this.actor,action.review.draftId,'form-draft')).payload),compiled=object(draft.compiled),input=object(draft.input);
  if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||input.adapter!==gcWorkflowPolicy().adapter||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId})||object(input.intent).runId!==action.input.runId)throw new AgentRuntimeError('The native GC review changed.');return draft;
 }
 async start(raw:unknown){
  const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,GcTaskService.compositionInputSchema),id=input.taskOwner.conversationId;
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskOwner.taskId),draft=object((await readGcRecord(this.ctx,this.actor,input.review.draftId,'form-draft')).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,'gc-review'),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),runId=tab?.[entry.scopeField];
   if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof runId!=='string')throw new AgentRuntimeError('Accept the original workspace review before opening GC review.');
   if(runId!==(object(task.context.editorContext).runId??state.binding.scope))throw new AgentRuntimeError('The GC review belongs to a different run.');
   const run=await readGcRecord(this.ctx,this.actor,runId,'run'),pins=(task.turns?.at(-1)??task.chatTurn)?.sources??[];
   if(pins.some(pin=>pin.recordId===runId&&pin.revision!==token(run)))throw new AgentRuntimeError('The original run changed. Review the workspace request again.');
   const actionId='gc-'+contentHash([task.taskId,input.review]).slice(0,32);if(task.actions.some(action=>action.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This GC review has already finished.');return projectAgentTask(this.ctx,state)}
   if(task.currentActionId)throw new AgentRuntimeError('Finish the current interaction before opening GC review.');
   state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{runId,entryReview:input.review}});return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return readAgentTask(this.ctx,this.root,this.actor,id)}
 async chatContext(id:string){
  const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),fields=object(action.workingValues.fields),result:Record<string,unknown>={runId:action.input.runId,fields,review:action.review??null,execution:action.workingValues.execution??null};
  if(fields.measurementId||fields.entryId){const context=await gcReviewContext(this.ctx,this.actor,{runId:action.input.runId,...(fields.entryId?{entryId:fields.entryId}:{measurementId:fields.measurementId})});result.method={id:context.method.recordId,...object(context.method.payload)};result.acquisition={id:context.pkg.recordId,...object(context.pkg.payload)};result.experimentalContext=context.sourceContext;
   const id=fields['gc.selectedRunId'];if(typeof id==='string'&&((object(context.target.payload)[context.runList]??[]) as Array<{id:string}>).some(ref=>ref.id===id)){
    const run=await readGcRecord(this.ctx,this.actor,id,'analysis-run'),payload=object(run.payload);result.integration={id,...payload};
    if(payload.status==='succeeded'){const revision=await readGcRecord(this.ctx,this.actor,object(payload.revisionRef).id,'analysis-revision'),output=object(object(payload.outputManifest).artifactRefs),{gcReviewPolicy}=await import('../analysis/GcReview.js'),policy=gcReviewPolicy().recipe,artifact=await readGcRecord(this.ctx,this.actor,object(output[policy.outputs.peaks]).artifactRecordId,'analysis-output-artifact'),data=object(object(artifact.payload).inlineValue??(await getAnalysisArtifactContent(this.ctx,artifact.recordId)).content),rows=Array.isArray(data.rows)?data.rows:[];result.measuredPeaks={artifactId:artifact.recordId,rows:rows.slice(0,gcWorkflowPolicy().chatPeakLimit),total:rows.length,truncated:rows.length>gcWorkflowPolicy().chatPeakLimit,methodRevision:object(revision.payload).gcReview};}
   }
  }
  return result;
 }
 /** Reconcile only metadata from durable native facts. Never execute or accept on GET. */
 async restoreRead(id:string){return this.locked(id,async()=>{
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);const task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
  if(draft?.status==='accepted')return this.advanceLocked(id,false);
  const execution=object(action.workingValues.execution);if(execution.phase==='running'){
   const run=await readGcRecord(this.ctx,this.actor,execution.analysisRunId,'analysis-run'),status=object(run.payload).status,phase=status==='succeeded'?'complete':status==='failed'?'failed':status==='queued'?'queued':'running';
   if(phase!==execution.phase)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase}}});
  }
  return projectAgentTask(this.ctx,state);
 })}
 async update(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision?:number;expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision))throw new AgentRuntimeError('Another device changed this GC review. Reload before editing.');
   const draft=await this.native(action,id,task.taskId);if(draft&&draft.status!=='review'||object(action.workingValues.execution).phase==='running')throw new AgentRuntimeError('Finish the native save or integration before editing.');
   const policy=gcWorkflowPolicy(),fields=object(input.workingValues.fields);for(const name of Object.keys(fields))if(!policy.editableFields.includes(name))throw new AgentRuntimeError('This GC field is not editable: '+name);
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,nativeReview:null,saveError:null}}));
  });
 }
 async review(id:string){const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);return draft&&['review','incomplete'].includes(String(draft.status))?{...object(draft.compiled),status:draft.status} as unknown as CompiledDraft:null}
 async compileReview(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;intent:Record<string,unknown>}>(raw,BASE+'native-creation-task.schema.yaml');
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId),fields=object(action.workingValues.fields),prior=await this.native(action,id,task.taskId);
   if(input.intent.runId&&input.intent.runId!==action.input.runId)throw new AgentRuntimeError('The proposal belongs to a different run.');
   if(action.status!=='pending'||object(action.workingValues.execution).phase==='running')throw new AgentRuntimeError('Finish the native operation first.');
   const {proposalDeliveryId,...proposed}=input.intent;const intent:Record<string,unknown>={...proposed,runId:action.input.runId};if(!['attach-gc-package','use-gc-package'].includes(String(intent.operation))&&!intent.entryId&&!intent.measurementId)intent.measurementId=fields.measurementId;
   if(proposalDeliveryId){
    const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===proposalDeliveryId&&turn.actionId===action.actionId),proposal=object(turn?.delivery?.result.gcReviewProposal),expected={...proposal,runId:action.input.runId,...(!proposal.entryId&&!proposal.measurementId&&intent.measurementId?{measurementId:intent.measurementId}:{})};
    if(!turn||contentHash(expected)!==contentHash(intent))throw new AgentRuntimeError('The GC proposal is not bound to this action and its original delivery.');
    const linked=object(object(action.workingValues.proposalReviews)[String(proposalDeliveryId)]);if(linked.draftId){const saved=await new FormDraftService(this.ctx,this.actor).get(String(linked.draftId));return {view:projectAgentTask(this.ctx,state),compiled:object(saved.compiled) as unknown as CompiledDraft};}
   }
   const fingerprint=contentHash(intent),pending=object(action.workingValues.pendingCompile);
   if(state.revision!==input.expectedRevision){if(prior?.status==='review'&&pending.fingerprint===fingerprint)return {view:projectAgentTask(this.ctx,state),compiled:object(prior.compiled) as unknown as CompiledDraft};throw new AgentRuntimeError('Another device changed this GC review. Reload before reviewing.');}
   if(prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the incomplete native save before compiling another proposal.');
   const native=new FormDraftService(this.ctx,this.actor),compiled=await native.compile({adapter:'gc-review',intent,taskOwner:{conversationId:id,taskId:task.taskId},...(action.review?{draftId:action.review.draftId,revision:action.review.revision}:{})},id+':'+action.actionId+':'+state.revision+':'+fingerprint),review={draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash};
   const projection=gcWorkflowPolicy().reviewFields[String(intent.operation)]??{},mapped=Object.fromEntries(Object.entries(projection).filter(([key])=>intent[key]!==undefined).map(([key,field])=>[String(field),intent[key]]));
   const projected={...fields,...mapped,...Object.fromEntries(Object.entries(intent).filter(([key])=>gcWorkflowPolicy().editableFields.includes(key))),...(intent.parameters?{'gc.parameters':intent.parameters}:{}),...(intent.compoundRef?{'gc.compound':intent.compoundRef,'gc.picking':false,'gc.selected':String(compiled.result.peakIndex??fields['gc.selected']??'')}:{}),...(intent.rtWindowMin?{'gc.windowMin':intent.rtWindowMin}:{})};
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:projected,reviewBaseline:action.workingValues.reviewBaseline??fields,pendingCompile:{fingerprint,baseRevision:input.expectedRevision},...(proposalDeliveryId?{proposalReviews:{...object(action.workingValues.proposalReviews),[String(proposalDeliveryId)]:review}}:{}),nativeReview:review},review});return {view:projectAgentTask(this.ctx,state),compiled};
  });
 }
 async reject(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);if(state.revision!==input.expectedRevision||action.status!=='pending')throw new AgentRuntimeError('Another device changed this GC review. Reload before rejecting.');const draft=await this.native(action,id,task.taskId);if(draft&&draft.status!=='review')throw new AgentRuntimeError('A save has started; finish the original receipt.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,nativeReview:null,reviewBaseline:null,pendingCompile:null}}))});
 }
 async save(id:string,raw:unknown){
  const input=this.validate<{taskId:string;actionId:string;expectedRevision:number;review?:ReviewReference;input?:Record<string,unknown>}>(raw,gcWorkflowPolicy().schema+'#/$defs/save');
  if(input.input)return this.execute(id,input as typeof input&{input:Record<string,unknown>});
  return this.locked(id,async()=>{let state=await this.runtime.get(id);const task=this.task(state,input.taskId),action=this.action(task,input.actionId);
   const receipts=(action.workingValues.receipts??[]) as Array<{review:ReviewReference}>;if(receipts.some(receipt=>contentHash(receipt.review)===contentHash(input.review)))return projectAgentTask(this.ctx,state);
   if(state.revision!==input.expectedRevision||!input.review||contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The GC native review changed. Review its current fields.');await this.native(action,id,task.taskId);
   if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});return this.advanceLocked(id,true);
  });
 }
 async advance(id:string,raw:unknown){this.validate(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.advanceLocked(id,true))}
 private async advanceLocked(id:string,resumeSave:boolean){
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);let task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
  if(draft&&action.status==='saving'&&resumeSave&&draft.status!=='accepted'){await new FormDraftService(this.ctx,this.actor).accept(action.review!);draft=await this.native(action,id,task.taskId)}
  if(draft?.status==='accepted'){
   if(action.status==='pending'){state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});task=this.task(state);action=this.action(task)}
   const result=object(object(draft.compiled).result),operation=object(object(draft.input).intent).operation;
   if(operation===gcWorkflowPolicy().completionOperation){
    if(action.status!=='result-ready'){state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});task=this.task(state);action=this.action(task)}
    if(!action.boundResult)throw new AgentRuntimeError('The GC review has no verified result references.');await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
    const summary=String(result.summary),delivery=action.continuation??{deliveryId:'gc-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{runId:action.input.runId,gcReview:result}};
    if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
    await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
    return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
   }
   const fields={...object(action.workingValues.fields),...(result.measurementId?{measurementId:result.measurementId}:{}),...(result.packageId?{packageId:result.packageId}:{}),...(result.methodId?{methodId:result.methodId}:{}),...(operation==='integrate-gc'?{'gc.selectedRunId':result.analysisRunId,'gc.selected':null,'gc.compound':null}:{})},lastAccepted={review:action.review,result,operation};
   state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,lastAccepted,receipts:[...(action.workingValues.receipts as unknown[]??[]),lastAccepted],nativeReview:null,reviewBaseline:null,pendingCompile:null,saveError:null}});
  }
  return projectAgentTask(this.ctx,state);
 }
 private async execute(id:string,input:{taskId:string;actionId:string;expectedRevision:number;input:Record<string,unknown>}){
  const request=this.validate<{operation:string;analysisRunId:string}>(input.input,gcWorkflowPolicy().schema+'#/$defs/execution');await this.runtime.get(id);
  return withFileLock(join(this.root,'_tasks',this.actor,id+'.gc-execute.lock'),async()=>{
   await this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),prior=object(action.workingValues.execution);
    if(action.status!=='pending'||action.review)throw new AgentRuntimeError('Finish the pending review before executing integration.');if(state.revision!==input.expectedRevision&&prior.analysisRunId!==request.analysisRunId)throw new AgentRuntimeError('Another device changed the integration selection.');
    const receipt=((action.workingValues.receipts??[]) as Record<string,any>[]).find(receipt=>receipt.operation==='integrate-gc'&&object(receipt.result).analysisRunId===request.analysisRunId);if(!receipt)throw new AgentRuntimeError('Accept this integration and its pinned settings before running it.');
    const native=await readGcRecord(this.ctx,this.actor,object(receipt.review).draftId,'form-draft'),p=object(native.payload);if(p.status!=='accepted'||p.actor!==this.actor||object(object(p.compiled).result).analysisRunId!==request.analysisRunId)throw new AgentRuntimeError('The integration review is not accepted.');
    const intent=object(object(p.input).intent),context=await gcReviewContext(this.ctx,this.actor,intent);if(context.run.recordId!==action.input.runId)throw new AgentRuntimeError('This integration belongs to another run.');
    const run=await readGcRecord(this.ctx,this.actor,request.analysisRunId,'analysis-run'),rp=object(run.payload);if(!['queued','succeeded'].includes(String(rp.status)))throw new AgentRuntimeError('Integration is '+rp.status+'. Inspect the saved attempt; a retry needs a new reviewed integration.');
    await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{phase:rp.status==='succeeded'?'complete':'running',analysisRunId:run.recordId,review:receipt.review}}});
   });
   try{await new AnalysisRunner(this.ctx,undefined,undefined,this.actor).executeRun(request.analysisRunId)}catch(error){await this.executionState(id,input,'failed',String((error as Error).message));throw error}
   return this.executionState(id,input,'complete');
  });
 }
 private async executionState(id:string,input:{taskId:string;actionId:string;input:Record<string,unknown>},phase:string,error?:string){return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...object(action.workingValues.execution),phase,...(error?{error}:{})}}}))})}
 async select(){throw new AgentRuntimeError('Choose GC inputs in the native review.',422)}
 async dependency(){throw new AgentRuntimeError('This GC review has no declared dependency slot.',422)}
}
