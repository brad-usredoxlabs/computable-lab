import {resolveSequenceProjects,sequenceProjectIds,sequenceProjectLinks} from '../sequences/SequenceProjectScope.js';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,token,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {placementBackbone,placementResidues,executePlacement,verifyPlacementResult,reopenPlacement} from '../sequences/OligoPlacementWorkspace.js';
import {oligoPlacementEngineContract,oligoPlacementEvidenceLimits} from '../sequences/oligoPlacementSemantics.js';
import {evaluatePlacementConstraints,type OligoPlacementEvidence} from '../sequences/oligoPlacement.js';
import {sequenceConfig} from '../sequences/sequenceRuntime.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionAdapter,verifyInteractionReferences} from './InteractionAdapters.js';
import {acceptedActiveTab} from './WorkspaceTaskEntry.js';
import {projectAgentTask} from './TaskProjection.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {readContinuationSource,ComponentReadinessError} from './ComponentContinuation.js';
import type {AclSnapshot} from '../security/AuthorizationService.js';
import type {AgentTaskState,RuntimeTask,RuntimeAction,RuntimeCommand,ReviewReference,BoundResult} from './types.js';

const BASE='https://computable-lab.com/schema/computable-lab/workflow/';
const policy=()=>parse(readFileSync(new URL('../../../config/sequence-analysis/oligo-task.yaml',import.meta.url),'utf8')) as {adapter:string;childAdapter:string;schema:string;editableFields:string[];childEditableFields:string[]};
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(compiled:CompiledDraft):ReviewReference=>({draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash});

/** Native preparation, authoring and execution stay with their existing owners.
 * The controller retains reviewed inputs, save receipts and execution intent. */
export class OligoComparisonTaskService {
 static readonly compositionInputSchema=BASE+'oligo-comparison-task.schema.yaml';
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private sequences(){return new SequenceService(this.ctx,this.actor)}
 private validate<T>(raw:unknown,schema:string):T{const result=this.ctx.validator.validate(raw,schema);if(!result.valid)throw new AgentRuntimeError('Invalid oligo interaction: '+result.errors.map(e=>e.path+' '+e.message).join('; '),400);return raw as T}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),work)}
 private async command(id:string,command:RuntimeCommand){const state=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:state.revision,command})).state}
 private task(state:AgentTaskState,id=state.activeTaskId){const task=state.tasks.find(t=>t.taskId===id);if(!task||state.activeTaskId!==id)throw new AgentRuntimeError('The original oligo task changed.');return task}
 private action(task:RuntimeTask,id=task.currentActionId){const action=task.actions.find(a=>a.actionId===id);if(!action||task.currentActionId!==id||![policy().adapter,policy().childAdapter].includes(action.adapterId??''))throw new AgentRuntimeError('The oligo interaction changed.');return action}
 private child(action:RuntimeAction){return action.adapterId===policy().childAdapter}
 private async native(action:RuntimeAction,id:string,taskId:string){
  if(!action.review)return null;
  const draft=object((await this.sequences().read(action.review.draftId)).payload),input=object(draft.input),compiled=object(draft.compiled);
  if(draft.actor!==this.actor||draft.revision!==action.review.revision||compiled.reviewHash!==action.review.reviewHash||contentHash(input.taskOwner)!==contentHash({conversationId:id,taskId})||input.adapter!==(this.child(action)?'sequence-authoring':'oligo-placement'))throw new AgentRuntimeError('The native oligo review changed.');
  return draft;
 }
 async start(raw:unknown){
  const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,policy().schema),id=input.taskOwner.conversationId;
  return this.locked(id,async()=>{
   let state=await this.runtime.get(id);const task=this.task(state,input.taskOwner.taskId),draft=object((await this.sequences().read(input.review.draftId)).payload),compiled=object(draft.compiled),origin=object(draft.input),spec=await interactionAdapter(this.ctx,policy().adapter),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),alignmentRunId=tab?.[entry.scopeField];
   if(draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof alignmentRunId!=='string')throw new AgentRuntimeError('Accept the original oligo workspace review first.');
   const actionId='oligo-'+contentHash([task.taskId,input.review]).slice(0,32);
   if(task.actions.some(a=>a.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('This comparison already started or finished.');return projectAgentTask(this.ctx,state)}
   if(task.currentActionId)throw new AgentRuntimeError('Finish the current interaction before opening a comparison.');
   const source=await placementBackbone(this.sequences(),this.ctx,alignmentRunId);
   const filing=await resolveSequenceProjects(this.sequences(),object(task.context.editorContext),source);
   const pins=(task.turns?.at(-1)??task.chatTurn)?.sources??[];
   if(pins.some(pin=>pin.recordId===alignmentRunId&&pin.revision!==token(source.record)))throw new AgentRuntimeError('The original alignment changed. Review the workspace request again.');
   const alignmentRef=await this.sequences().pin({id:alignmentRunId},['analysis-run']);
   state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{...filing,studyId:filing.studyId??'',alignmentRunId,alignmentRef,entryReview:input.review}});
   return projectAgentTask(this.ctx,state);
  });
 }
 get(id:string){return this.restoreRead(id)}
 /** Native entry readiness for this terminal component: the retained comparison
  * backbone must be a readable successful saved alignment at its observed
  * revision. No destination exists, so no handoff source is ever demanded. */
 async inspectEntry(_inputs:Record<string,unknown>,inspection?:{acl?:AclSnapshot;action?:RuntimeAction}){
  const action=inspection?.action;if(!action)return {sources:[]};
  const alignmentRef=object(object(action.input).alignmentRef).id;if(typeof alignmentRef!=='string'||!alignmentRef)throw new ComponentReadinessError('missing','This comparison has no retained reference alignment.','Reopen the comparison from its saved alignment.');
  const alignment=await readContinuationSource(this.ctx,this.actor,alignmentRef,undefined,inspection?.acl);
  if(object(alignment.payload).kind!=='analysis-run'||object(alignment.payload).status!=='succeeded')throw new ComponentReadinessError('incompatible','The retained reference alignment is no longer a successful saved alignment.','Reopen the comparison from a successful saved alignment.');
  return {sources:[{recordId:alignment.recordId,revision:token(alignment)!}]};
 }
 async revise(id:string,raw:unknown){
  const input=this.validate<Scope>(raw,policy().schema+'#/$defs/revision');
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),source=task?.actions.find(a=>a.actionId===input.actionId);
   if(!task||!source||source.adapterId!==policy().adapter||!source.boundResult)throw new AgentRuntimeError('Choose a saved comparison decision from this conversation.');
   const saved=await verifyPlacementResult(this.sequences(),this.ctx,String(object(source.workingValues.execution).runId),String(object(source.input.alignmentRef).id));
   const spec=await interactionAdapter(this.ctx,policy().adapter),actionId='oligo-revision-'+contentHash(input).slice(0,32);
   const next=await this.runtime.reviseNativeTask(id,task.taskId,source.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{...source.input,revisesActionId:source.actionId,revisesRunId:saved.recordId}},{fields:structuredClone(object(source.workingValues.fields)),revisionReason:'Revise this comparison selection; previous saved results remain attached to their original inputs.'});
   return projectAgentTask(this.ctx,next);
  });
 }
 async backbone(id:string,actionId?:string){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId)??state.tasks.at(-1),action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId===policy().adapter):task?.actions.find(a=>a.adapterId===policy().adapter);
  if(!action)throw new AgentRuntimeError('The retained comparison backbone is unavailable.');
  const saved=await placementBackbone(this.sequences(),this.ctx,String(object(action.input.alignmentRef).id)),labels:Record<string,string>={};
  for(const row of saved.rows){const record=await this.sequences().read(row.revisionId);labels[row.sequenceId]=String(object(object(record.payload).snapshot).label??row.sequenceId)}
  return {studyId:action.input.studyId,projectIds:sequenceProjectIds(action.input),alignmentRunId:action.input.alignmentRunId,rows:saved.rows,labels};
 }
 async update(id:string,raw:unknown){
  const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),draft=await this.native(action,id,task.taskId),execution=object(action.workingValues.execution);
   if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==state.revision))throw new AgentRuntimeError('Another device changed this oligo review. Reload before editing.');
   if(draft&&draft.status!=='review'||['queued','running','uncertain'].includes(String(execution.phase)))throw new AgentRuntimeError('Inspect the pending native save or comparison attempt before editing.');
   const fields=object(input.workingValues.fields),allowed=this.child(action)?policy().childEditableFields:policy().editableFields;
   for(const key of Object.keys(fields))if(!allowed.includes(key))throw new AgentRuntimeError('This oligo field is not editable: '+key,400);
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,pendingSave:null,saveError:null}}));
  });
 }
 private async intent(action:RuntimeAction,raw?:Record<string,unknown>){
  const fields=object(action.workingValues.fields);
  if(this.child(action)){
   const supplied=raw??{operation:'create_oligo',sequence:fields.sequence,modifications:fields.modifications??[],...(fields.vendor?{vendor:fields.vendor}:{})};
   if(supplied.operation!=='create_oligo')throw new AgentRuntimeError('Add supplied bases and modifications as an oligo here.',422);
   const sequence=object(supplied.sequence);
   await placementResidues(sequence);
   return {...supplied,sequence:{...sequence,...sequenceProjectLinks(action.input)}};
  }
  if(raw){if(raw.operation!=='prepare_oligo_placement'||![action.input.alignmentRunId,object(action.input.alignmentRef).id].includes(object(raw.alignmentRef).id))throw new AgentRuntimeError('Keep the original reference alignment fixed.');return {...raw,alignmentRef:action.input.alignmentRef,projectIds:sequenceProjectIds(action.input)}}
  return {operation:'prepare_oligo_placement',projectIds:sequenceProjectIds(action.input),label:fields.label,alignmentRef:action.input.alignmentRef,endpointRef:{kind:'record',type:'sequence-endpoint',id:fields.endpoint},oligos:await Promise.all((Array.isArray(fields.selection)?fields.selection:[]).map(async(choice:Record<string,unknown>)=>{const pin=object(choice.revisionRef).id,source=await this.sequences().read(String(pin??choice.recordId));return {ref:{kind:'record',type:object(source.payload).kind,id:source.recordId},role:choice.role}}))};
 }
 private async compileLocked(id:string,scope:Scope,raw:Record<string,unknown>,key?:string){
  let state=await this.runtime.get(id);const task=this.task(state,scope.taskId),action=this.action(task,scope.actionId),intent=await this.intent(action,raw),prior=await this.native(action,id,task.taskId),fingerprint=contentHash(intent);
  if(state.revision!==scope.expectedRevision){if(prior?.status==='review'&&action.workingValues.proposalHash===fingerprint)return {view:projectAgentTask(this.ctx,state),compiled:prior.compiled as CompiledDraft};throw new AgentRuntimeError('Another device changed this oligo review. Reload before reviewing.');}
  if(action.status!=='pending'||prior&&prior.status!=='review'||['queued','running','uncertain'].includes(String(object(action.workingValues.execution).phase)))throw new AgentRuntimeError('Finish the native save or existing run before reviewing another proposal.');
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:this.child(action)?'sequence-authoring':'oligo-placement',intent,taskOwner:{conversationId:id,taskId:task.taskId},...(!key&&prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},key??id+':'+action.actionId+':'+state.revision+':'+fingerprint);
  const projection=object(compiled.projection),review=object(object(compiled.result).review);
  const fields=!compiled.canAccept?action.workingValues.fields:this.child(action)?{sequence:projection.sequence,modifications:projection.modifications??[],vendor:projection.vendor??''}:{selection:(review.oligos as Array<Record<string,unknown>>).map(row=>({recordId:row.recordId,role:row.role,revisionRef:row.revisionRef})),label:projection.label,endpoint:object(projection.endpointRef).id};
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:tuple(compiled),workingValues:{...action.workingValues,reviewBaseline:action.workingValues.reviewBaseline??action.workingValues.fields??{},fields,proposalHash:fingerprint,saveError:null}});
  return {view:projectAgentTask(this.ctx,state),compiled};
 }
 async compileReview(id:string,raw:unknown){const input=this.validate<Scope&{intent:Record<string,unknown>}>(raw,BASE+'native-creation-task.schema.yaml');return this.locked(id,()=>this.compileLocked(id,input,input.intent))}
 async review(id:string){const state=await this.runtime.get(id);if(!state.activeTaskId)return null;const task=this.task(state),draft=await this.native(this.action(task),id,task.taskId);return draft&&['review','incomplete'].includes(String(draft.status))?draft.compiled:null}
 async reject(id:string,raw:unknown){
  const input=this.validate<Scope>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');
  return this.locked(id,async()=>{const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),draft=await this.native(action,id,task.taskId);
   if(state.revision!==input.expectedRevision||action.status!=='pending'||draft&&draft.status!=='review')throw new AgentRuntimeError('The native oligo review changed or its save is incomplete.');
   if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);
   return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null,proposalHash:null}}));
  });
 }
 async save(id:string,raw:unknown){
  const input=this.validate<Scope&{review?:ReviewReference;input?:{operation:string;newAttempt?:boolean;intent?:Record<string,unknown>}}>(raw,policy().schema+'#/$defs/save');
  await this.runtime.get(id);
  return withFileLock(join(this.root,'_tasks',this.actor,id+'.oligo-execution.lock'),async()=>{
   let runId:string|undefined;
   const view=await this.locked(id,async()=>{
    let state=await this.runtime.get(id);const priorTask=state.tasks.find(t=>t.taskId===input.taskId),priorAction=priorTask?.actions.find(a=>a.actionId===input.actionId);
    if(priorAction?.status==='consumed'&&priorAction.adapterId&&[policy().adapter,policy().childAdapter].includes(priorAction.adapterId)){if(input.input&&priorAction.workingValues.saveInputHash&&priorAction.workingValues.saveInputHash!==contentHash(input.input))throw new AgentRuntimeError('This retry differs from the saved native action.');if(priorAction.boundResult)await verifyInteractionReferences(this.ctx,this.actor,priorAction.boundResult);return projectAgentTask(this.ctx,state)}
    const task=this.task(state,input.taskId);let action=this.action(task,input.actionId);
    if(input.input?.operation==='cancel-intake')return this.cancelLocked(id,input);
    const isChild=this.child(action);
    if(input.input&&input.input.operation!==(isChild?'save-oligo':'run-comparison'))throw new AgentRuntimeError('This action belongs to another native operation.',422);
    const execution=object(action.workingValues.execution);
    const reviewedAttempt=Boolean(!isChild&&input.review&&action.review&&contentHash(input.review)===contentHash(action.review));
    if(!isChild&&execution.runId&&!input.input?.newAttempt&&!reviewedAttempt){
     if(state.revision!==input.expectedRevision&&execution.requestRevision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this comparison attempt. Reload before resuming it.');
     const run=await this.sequences().read(String(execution.runId)),status=object(run.payload).status;
     if(status==='succeeded')return this.completeLocked(id,run.recordId);
     if(status!=='queued')throw new AgentRuntimeError('Inspect this '+status+' attempt. Only a confirmed failure permits an explicit new attempt.');
     runId=run.recordId;return projectAgentTask(this.ctx,state);
    }
    if(state.revision!==input.expectedRevision&&object(action.workingValues.pendingSave).requestRevision!==input.expectedRevision&&!(action.status==='saving'&&action.workingValues.executionRequestRevision===input.expectedRevision))throw new AgentRuntimeError('Another device changed this oligo review.');
    if((input.input?.newAttempt||reviewedAttempt)&&execution.runId){const run=await this.sequences().read(String(execution.runId));if(object(run.payload).status!=='failed')throw new AgentRuntimeError('A new comparison requires a confirmed failed prior attempt.');
     state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,...(action.review?{review:action.review}:{}),workingValues:{...action.workingValues,execution:null,attemptHistory:[...(action.workingValues.attemptHistory as unknown[]??[]),execution]}});action=this.action(this.task(state));
    }
    if(input.review&&contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The native oligo review changed.');
    if(!action.review){
     const pending=object(action.workingValues.pendingSave);
     const intent=pending.intent?object(pending.intent):await this.intent(action,input.input?.intent),key=typeof pending.key==='string'?pending.key:'oligo-save-'+randomUUID();
     if(!pending.key){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSave:{intent,key,requestRevision:input.expectedRevision},saveInputHash:input.input?contentHash(input.input):null}})}
     const compiled=await this.compileLocked(id,{taskId:task.taskId,actionId:action.actionId,expectedRevision:state.revision},intent,key);
     state=compiled.view.state;action=this.action(this.task(state));
    }
    const draft=await this.native(action,id,task.taskId);
    if(draft?.status!=='accepted'&&!object(draft?.compiled).canAccept)throw new AgentRuntimeError((object(draft?.compiled).diagnostics as Array<{message:string}>??[]).map(d=>d.message).join('; ')||'Review the missing oligo fields.',422);
    if(action.status==='pending'){
     if(!action.review)throw new AgentRuntimeError('The native oligo review is missing. Review the proposal again.',409);
     state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:action.review,workingValues:{...action.workingValues,executionRequestRevision:input.expectedRevision,...(input.input?{saveInputHash:contentHash(input.input)}:{})}});
     state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
    }
    const accepted=await this.acceptLocked(id);
    const updated=await this.runtime.get(id);
    if(!isChild&&updated.activeTaskId){runId=String(object(this.action(this.task(updated)).workingValues.execution).runId)}
    return accepted;
   });
   if(!runId)return view;
   try{await executePlacement(this.sequences(),this.ctx,this.actor,runId)}catch(error){
    await this.locked(id,async()=>{const state=await this.runtime.get(id);if(!state.activeTaskId)return;const task=this.task(state),action=this.action(task),run=await this.sequences().read(runId!);
     if(object(run.payload).status==='succeeded'){await this.completeLocked(id,runId!);return}
     await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...object(action.workingValues.execution),phase:object(run.payload).status==='failed'?'failed':'uncertain',error:(error as Error).message}}});
    });throw error;
   }
   return this.locked(id,()=>this.completeLocked(id,runId!));
  });
 }
 private async acceptLocked(id:string,accept=true){
  let state=await this.runtime.get(id);let task=this.task(state),action=this.action(task),draft=await this.native(action,id,task.taskId);
  if(action.status==='saving'&&accept&&draft?.status!=='accepted'){
   try{await new FormDraftService(this.ctx,this.actor).accept(action.review!)}catch(error){
    if(object((await this.sequences().read(action.review!.draftId)).payload).status==='review')await this.command(id,{type:'abort-save',taskId:task.taskId,actionId:action.actionId});throw error;
   }
   draft=await this.native(action,id,task.taskId);
  }
  if(draft?.status!=='accepted')return projectAgentTask(this.ctx,state);
  if(this.child(action)){
   if(action.status!=='result-ready'){state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});task=this.task(state);action=this.action(task)}
   if(!action.boundResult)throw new AgentRuntimeError('The oligo save has no verified result.');
   await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
   return projectAgentTask(this.ctx,await this.command(id,{type:'consume-result',taskId:task.taskId,actionId:action.actionId}));
  }
  const result=object(object(draft.compiled).result),run=await this.sequences().read(String(result.recordId));
  if(object(run.payload).kind!=='analysis-run')throw new AgentRuntimeError('The accepted comparison has no saved run.');
  if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
  state=await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result}],pendingSave:null,reviewBaseline:null,proposalHash:null,execution:{runId:run.recordId,review:action.review,requestRevision:action.workingValues.executionRequestRevision,phase:String(object(run.payload).status)}}});
  return projectAgentTask(this.ctx,state);
 }
 async restoreRead(id:string){return this.locked(id,async()=>{
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
  let task=this.task(state),action=this.action(task);const draft=await this.native(action,id,task.taskId);
  if(draft?.status==='rejected'&&action.status==='pending'){
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null,proposalHash:null}});
   task=this.task(state);action=this.action(task);
  }
  if(draft?.status==='accepted'){const reconciled=await this.acceptLocked(id,false);state=reconciled.state;if(!state.activeTaskId)return reconciled;task=this.task(state);action=this.action(task);}
  const execution=object(action.workingValues.execution);
  if(!this.child(action)&&execution.runId){
   const run=await this.sequences().read(String(execution.runId)),status=String(object(run.payload).status);
   if(status==='succeeded')return this.completeLocked(id,run.recordId);
   const phase=status==='running'?'uncertain':status;
   if(execution.phase!==phase)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase}}});
  }
  return projectAgentTask(this.ctx,state);
 })}
 async advance(id:string,raw:unknown){this.validate(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.locked(id,()=>this.acceptLocked(id,false))}
 /** Observed source identities for the displayed evidence. Every entry names
  * the record and the revision observed now; a later change invalidates reads. */
 private async displayedSources(action:RuntimeAction){
  const sources:Array<{role:string;recordId:string;revision:string;artifacts:Array<{role:string;recordId:string;revision:string}>}> =[];
  const alignment=await this.sequences().read(String(object(action.input.alignmentRef).id)),alignmentRevision=token(alignment);
  if(!alignmentRevision)throw new AgentRuntimeError('The source alignment has no observed revision.',409);
  const artifacts:Array<{role:string;recordId:string;revision:string}> =[];
  for(const [name,ref] of Object.entries(object(object(alignment.payload).outputManifest).artifactRefs??{})){
   const id=object(ref).artifactRecordId;if(typeof id!=='string')continue;
   try{const record=await this.sequences().read(id),revision=token(record);if(revision)artifacts.push({role:String(name),recordId:id,revision})}catch{/* Unavailable artifacts are explicit diagnostics, never usable evidence. */}
  }
  sources.push({role:'source-alignment',recordId:alignment.recordId,revision:alignmentRevision,artifacts});
  const rawSelection=object(action.workingValues.fields).selection;
  const selection=Array.isArray(rawSelection)?rawSelection as Array<Record<string,unknown>>:[];
  for(const row of selection){
   const recordId=String(object(row).recordId??'');if(!recordId)continue;
   try{const record=await this.sequences().read(recordId),revision=token(record);if(revision)sources.push({role:'oligo:'+recordId,recordId,revision,artifacts:[]})}catch{/* Unreadable selections are reported by native save/compile, not silently displayed. */}
  }
  return {sources,alignmentRevision};
 }
 async chatContext(id:string){
  const state=await this.runtime.get(id),task=this.task(state),action=this.action(task),fields=object(action.workingValues.fields);
  const {sources,alignmentRevision}=await this.displayedSources(action);
  const producing:Record<string,unknown>={engine:oligoPlacementEngineContract().engine.id,operation:'oligo-placement',sourceAlignmentId:action.input.alignmentRunId,sourceAlignmentRevision:alignmentRevision};
  const endpointId=typeof fields.endpoint==='string'?fields.endpoint:undefined;
  if(endpointId)try{const endpoint=await this.sequences().read(endpointId),revision=token(endpoint);producing.endpoint={recordId:endpoint.recordId,revision,label:object(endpoint.payload).label??null,version:object(endpoint.payload).version??null}}catch{producing.endpoint={recordId:endpointId,unavailable:true}}
  return {contextVersion:1,studyId:action.input.studyId,alignmentRunId:action.input.alignmentRunId,fields,review:action.review??null,execution:action.workingValues.execution??null,proposalBasis:contentHash({fields,review:action.review??null,execution:action.workingValues.execution??null}),displayedSources:sources,producing,engineContract:oligoPlacementEngineContract(),evidenceLimits:oligoPlacementEvidenceLimits()};
 }
 /** Read-only inspection of the displayed evidence. Zero writes, zero runs:
  * every section reads current records; a stale or forbidden source refuses
  * the read with 409 instead of serving superseded evidence. */
 async chatReadTools(id:string,snapshot?:Record<string,unknown>):Promise<NativeReadTools|null>{
  const initial=await this.runtime.get(id),initialTask=this.task(initial),initialAction=this.action(initialTask);
  const context=snapshot??await this.chatContext(id),basis=object(context).proposalBasis,displayed=object(context).displayedSources;
  const definition={type:'function' as const,function:{name:'inspect_oligo_placement',description:'Read the current fixed-backbone comparison settings, displayed source revisions and saved placement evidence with post-run constraint status. No compilation, acceptance or execution occurs.',parameters:{type:'object',additionalProperties:false,required:['section'],properties:{section:{enum:['settings','sources','placements']}}}}};
  const verifyCurrent=async()=>{
   const fresh=await this.runtime.get(id),task=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);
   const stale=()=>new AgentRuntimeError('The displayed oligo evidence changed. Read its current state before answering.',409);
   // Staleness is the only converted failure; a genuine read/context failure
   // propagates as itself instead of being masked as a 409.
   if(task?.taskId!==initialTask.taskId||action?.actionId!==initialAction.actionId)throw stale();
   const next=await this.chatContext(id);
   if(object(next).proposalBasis!==basis||contentHash(object(next).displayedSources)!==contentHash(displayed))throw stale();
  };
  return {definitions:[definition],verifyCurrent,execute:async(name,args)=>{
   if(name!==definition.function.name||!this.ctx.validator.validateWithSchema(args,definition.function.parameters).valid)throw new AgentRuntimeError('Invalid native oligo inspection query.',400);
   await verifyCurrent();
   const section=String(object(args).section),state=await this.runtime.get(id),task=this.task(state),action=this.action(task),fields=object(action.workingValues.fields),execution=object(action.workingValues.execution);
   if(section==='settings'){
    let endpoint:Record<string,unknown>|null=null;
    if(typeof fields.endpoint==='string')try{const record=await this.sequences().read(fields.endpoint);endpoint={recordId:record.recordId,revision:token(record),label:object(record.payload).label??null,version:object(record.payload).version??null}}catch{endpoint={recordId:fields.endpoint,unavailable:true}}
    return {section,settings:{label:fields.label??null,endpoint,selection:Array.isArray(fields.selection)?fields.selection:[],policy:(await sequenceConfig('oligo-placement')).policy,hardConstraints:oligoPlacementEngineContract().hardConstraints},displayedSources:displayed};
   }
   if(section==='sources')return {section,sources:displayed,producing:object(context).producing};
   if(!execution.runId)return {section,placements:[],diagnostic:'No comparison has run for this selection yet. Placement evidence exists only after the explicit native run succeeds.'};
   const saved=await reopenPlacement(this.sequences(),this.ctx,String(execution.runId));
   if(saved.status!=='succeeded')return {section,placements:[],diagnostic:'The saved comparison has status '+saved.status+'; constraint evidence exists only for a succeeded comparison.'};
   const oligos=(object(saved.comparison).oligos??[]) as Array<OligoPlacementEvidence&{preferredOrientation?:string}>;
   const constraints=evaluatePlacementConstraints(object(saved.comparison).policy??{},oligos);
   return {section,placements:oligos.map((oligo,index)=>({recordId:oligo.recordId,label:oligo.label??null,role:oligo.role??null,preferredOrientation:oligo.preferredOrientation??null,constraints:constraints[index]})),constraints,displayedSources:displayed};
  }};
 }
 async dependency(id:string,raw:unknown){
  const input=this.validate<Scope&{slotId:string;bindingId:string;query:string}>(raw,BASE+'agent-task-runtime.schema.yaml#/$defs/dependency');
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),task=this.task(state,input.taskId),previous=task.actions.find(a=>a.parent?.actionId===input.actionId&&a.input.requestRevision===input.expectedRevision&&a.input.query===input.query);
   if(previous)return projectAgentTask(this.ctx,state);
   const action=this.action(task,input.actionId);
   if(this.child(action)||input.slotId!=='oligo'||!['primer','probe'].includes(input.bindingId)||state.revision!==input.expectedRevision||action.status!=='pending'||['queued','running','uncertain'].includes(String(object(action.workingValues.execution).phase)))throw new AgentRuntimeError('This comparison cannot open that oligo intake.');
   const draft=await this.native(action,id,task.taskId);if(draft&&draft.status!=='review')throw new AgentRuntimeError('Finish the existing native save first.');
   const child=await interactionAdapter(this.ctx,policy().childAdapter);
   return projectAgentTask(this.ctx,await this.command(id,{type:'request-action',taskId:task.taskId,actionId:'oligo-child-'+randomUUID(),capabilityId:child.capability,surfaceId:child.surface,input:{query:input.query,requestRevision:input.expectedRevision,studyId:action.input.studyId,alignmentRunId:action.input.alignmentRunId},parent:{actionId:action.actionId,slotId:input.slotId,bindingId:input.bindingId}}));
  });
 }
 private async cancelLocked(id:string,input:Scope){
  const state=await this.runtime.get(id),task=this.task(state,input.taskId),action=this.action(task,input.actionId),draft=await this.native(action,id,task.taskId);
  if(!this.child(action)||action.status!=='pending'||state.revision!==input.expectedRevision||draft&&!['review','rejected'].includes(String(draft.status)))throw new AgentRuntimeError('Finish the pending save before leaving this intake.');
  if(action.review&&draft?.status==='review')await new FormDraftService(this.ctx,this.actor).reject(action.review);
  await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,cancelledReview:action.review??null,saveInputHash:contentHash({operation:'cancel-intake'})}});
  await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'cancelled',reason:'Return to the retained comparison.'}});
  return projectAgentTask(this.ctx,await this.command(id,{type:'consume-result',taskId:task.taskId,actionId:action.actionId}));
 }
 static async bindDependency(ctx:AppContext,actor:string,parent:RuntimeAction,bindingId:string,result:BoundResult){
  if(!['primer','probe'].includes(bindingId)||result.type!=='OligoReference'||!result.references.oligo||!result.references.oligoRevision)throw new AgentRuntimeError('The child intake did not return a saved oligo.');
  await verifyInteractionReferences(ctx,actor,result);
  const fields=object(parent.workingValues.fields),selection=Array.isArray(fields.selection)?fields.selection:[],ref=result.references.oligoRevision,oligo=result.references.oligo;
  const revision=await new RecordRevisionService(ctx.store).read({id:ref.recordId},oligo.recordId);
  if(object(revision.payload.snapshot).kind!=='oligo-spec')throw new AgentRuntimeError('The child oligo revision has the wrong identity.');
  return {...parent.workingValues,fields:{...fields,selection:[...selection.filter((row:Record<string,unknown>)=>row.recordId!==oligo.recordId),{recordId:oligo.recordId,role:bindingId,revisionRef:{kind:'record',type:'record-revision',id:ref.recordId}}]},pendingSave:null,reviewBaseline:null,proposalHash:null};
 }
 private async completeLocked(id:string,runId:string){
  let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);
  let task=this.task(state),action=this.action(task);const execution=object(action.workingValues.execution);
  if(execution.runId!==runId||this.child(action))throw new AgentRuntimeError('This is not the original comparison execution.');
  const receipt=execution.review as ReviewReference|undefined;
  if(!receipt)throw new AgentRuntimeError('The comparison is missing its accepted native review.');
  const draft=await this.native({...action,review:receipt},id,task.taskId),compiled=object(draft?.compiled),review=object(object(compiled.result).review),fields=object(action.workingValues.fields);
  const planned=(compiled.writes as Array<{recordId:string;payload:Record<string,unknown>}>|undefined)?.find(write=>write.recordId===runId),current=object((await this.sequences().read(runId)).payload);
  if(draft?.status!=='accepted'||object(compiled.result).recordId!==runId||!planned||['inputs','parameters','frozenRevisionRef','frozenExecutionRef'].some(key=>contentHash(planned.payload[key])!==contentHash(current[key])))throw new AgentRuntimeError('The saved run does not match this accepted native comparison review.');
  const selection=(Array.isArray(fields.selection)?fields.selection:[]).map((row:Record<string,unknown>)=>({recordId:row.recordId,role:row.role,revision:object(row.revisionRef).id})),reviewed=(review.oligos as Array<Record<string,unknown>>).map(row=>({recordId:row.recordId,role:row.role,revision:object(row.revisionRef).id}));
  const intent=object(object(draft.input).intent);
  if(contentHash(selection)!==contentHash(reviewed)||fields.label!==intent.label||fields.endpoint!==object(intent.endpointRef).id)throw new AgentRuntimeError('The comparison result differs from the reviewed selections or settings.');
  const saved=await verifyPlacementResult(this.sequences(),this.ctx,runId,String(object(action.input.alignmentRef).id)),run=await this.sequences().read(runId);
  if(saved.studyId!==action.input.studyId||saved.alignmentRunId!==action.input.alignmentRunId)throw new AgentRuntimeError('The comparison belongs to another project or backbone.');
  if(action.status!=='result-ready'){
   state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...execution,phase:'succeeded'}}});
   state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'selection',records:[{recordId:runId,revision:token(run)!}]}});
  }
  task=this.task(state);action=this.action(task);if(!action.boundResult)throw new AgentRuntimeError('The comparison has no verified typed result.');
  await verifyInteractionReferences(this.ctx,this.actor,action.boundResult);
  const inadmissible=((saved.constraints??[]) as Array<{status:string;recordId:string}>).filter(row=>row.status==='fail');
  const url=`/sequences/oligo-comparison/${encodeURIComponent(String(action.input.alignmentRunId))}?${new URLSearchParams({comparison:runId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId})}`,summary=`Compared ${saved.review.oligos.length} pinned oligos in both orientations against the fixed alignment.${inadmissible.length?` ${inadmissible.length} placement(s) violate the active hard constraints and are inadmissible; inspect the concrete evidence before relying on them.`:''} [Inspect the saved comparison](${url}).`;
  const delivery=action.continuation??{deliveryId:'oligo-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:action.input.studyId,alignmentRunId:action.input.alignmentRunId,comparisonRunId:runId,comparisonArtifactId:saved.artifactId,url}};
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);
  await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
 }
 async select(){throw new AgentRuntimeError('Choose oligos in the native comparison and explicitly run it.',422)}
}
