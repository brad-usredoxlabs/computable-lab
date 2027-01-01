import {resolveSequenceProjects,sequenceProjectIds} from '../sequences/SequenceProjectScope.js';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {object,contentHash,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {FormDraftService,type CompiledDraft} from '../drafts/FormDraftService.js';
import {SequenceService} from '../sequences/SequenceService.js';
import {readConservationSet} from '../sequences/ConservationWorkspace.js';
import {executePrimerDesign,reopenPrimerDesign,readPrimerDecision} from '../sequences/PrimerDesignWorkspace.js';
import {primerPolicy} from '../sequences/primerDesign.js';
import {primer3EngineContract,primer3EngineLimits} from '../sequences/PrimerDesignEngineContract.js';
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
const base='https://computable-lab.com/schema/computable-lab/workflow/',schema=base+'primer-design-task.schema.yaml';
type Scope={taskId:string;actionId:string;expectedRevision:number};
const tuple=(c:CompiledDraft):ReviewReference=>({draftId:c.draftId,revision:c.revision,reviewHash:c.reviewHash});
const science=(f:Record<string,any>)=>({referenceId:f.referenceId,regionId:f.regionId,endpoint:f.endpoint,settings:f.settings});
export class PrimerDesignTaskService{
 static readonly compositionInputSchema=schema;
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 private service(){return new SequenceService(this.ctx,this.actor)}
 private validate<T>(raw:unknown,id:string):T{const v=this.ctx.validator.validate(raw,id);if(!v.valid)throw new AgentRuntimeError(v.errors.map(e=>e.path+' '+e.message).join('; '),400);return raw as T}
 private async locked<T>(id:string,fn:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.flow.lock'),fn)}
 private async command(id:string,command:RuntimeCommand){const s=await this.runtime.get(id);return(await this.runtime.command(id,{commandId:randomUUID(),expectedRevision:s.revision,command})).state}
 private current(state:AgentTaskState,scope?:{taskId:string;actionId:string}){const task=state.tasks.find(t=>t.taskId===(scope?.taskId??state.activeTaskId)),action=task?.actions.find(a=>a.actionId===(scope?.actionId??task.currentActionId));if(!task||state.activeTaskId!==task.taskId||!action||task.currentActionId!==action.actionId||action.adapterId!=='primer-design')throw new AgentRuntimeError('The original design decision changed.');return {task,action}}
 private async draft(id:string,task:RuntimeTask,action:RuntimeAction){if(!action.review)return null;const d=object((await this.service().read(action.review.draftId)).payload),i=object(d.input),c=object(d.compiled);if(d.actor!==this.actor||d.revision!==action.review.revision||c.reviewHash!==action.review.reviewHash||i.adapter!=='primer-design'||contentHash(i.taskOwner)!==contentHash({conversationId:id,taskId:task.taskId}))throw new AgentRuntimeError('The scoped native design review changed.');return d}
 async start(raw:unknown){const input=this.validate<{taskOwner:{conversationId:string;taskId:string};review:ReviewReference}>(raw,schema),id=input.taskOwner.conversationId;return this.locked(id,async()=>{
  let state=await this.runtime.get(id);const task=state.tasks.find(t=>t.taskId===input.taskOwner.taskId),draft=object((await this.service().read(input.review.draftId)).payload),origin=object(draft.input),compiled=object(draft.compiled),spec=await interactionAdapter(this.ctx,'primer-design'),entry=spec.discovery!.workspaceEntry!,tab=acceptedActiveTab(object(compiled.result),entry,spec.surface),regionSetId=tab?.[entry.scopeField];
  if(!task||state.activeTaskId!==task.taskId||draft.actor!==this.actor||draft.status!=='accepted'||draft.revision!==input.review.revision||compiled.reviewHash!==input.review.reviewHash||origin.adapter!==entry.reviewAdapter||contentHash(origin.taskOwner)!==contentHash(input.taskOwner)||typeof regionSetId!=='string')throw new AgentRuntimeError('Accept the original design workspace proposal first.');
  const actionId='primer-'+contentHash([task.taskId,input.review]).slice(0,32);if(task.actions.some(a=>a.actionId===actionId)){if(task.currentActionId!==actionId)throw new AgentRuntimeError('The original design already finished.');return projectAgentTask(this.ctx,state)}if(task.currentActionId)throw new AgentRuntimeError('Finish the current native decision first.');
  const source=await readConservationSet(this.service(),this.ctx,regionSetId);const filing=await resolveSequenceProjects(this.service(),object(task.context.editorContext),source.source);
  const refs=(task.turns?.at(-1)??task.chatTurn)?.sources??[];if(refs.some(ref=>ref.recordId===regionSetId&&ref.revision!==token(source.record)))throw new AgentRuntimeError('The saved region decision changed; review the workspace proposal again.');
  const regionSetRef=await this.service().pin({id:regionSetId},['conservation-region-set']);state=await this.command(id,{type:'request-action',taskId:task.taskId,actionId,capabilityId:spec.capability,surfaceId:spec.surface,input:{regionSetId,regionSetRef,...filing,studyId:filing.studyId??''}});state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId,workingValues:{fields:{label:'Primer/probe design',assayName:'Primer/probe assay',notes:'',modifications:{}},execution:null,attemptHistory:[]}});return projectAgentTask(this.ctx,state);
 })}
 /** Native entry readiness for the declared regionSet handoff: the saved
  * region decision must still be readable with its pinned alignment lineage
  * intact. A copied or stale value never qualifies. */
 async inspectEntry(inputs:Record<string,unknown>,inspection?:{acl?:AclSnapshot;action?:RuntimeAction}){
  const value=object(inputs.regions);
  if(!this.ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/sequence-analysis/conservation-region-set.schema.yaml').valid)throw new ComponentReadinessError('incompatible','Choose a reviewed saved region decision.','Save the alignment regions first.');
  const saved=await readConservationSet(this.service(),this.ctx,String(value.id??''));
  const record=await readContinuationSource(this.ctx,this.actor,String(saved.sourceId),undefined,inspection?.acl);
  return {sources:[{recordId:record.recordId,revision:token(record)!}]};
 }
 /** Reuse authority for the declared decision handoff: the saved assay
  * decision is re-read through its native owner, never trusted from a copy. */
 async verifyReusableOutput(port:string,value:unknown,_receipt:ReviewReference,inspection?:{acl?:AclSnapshot}){
  if(port!=='decision')throw new ComponentReadinessError('incompatible','This output is not owned by Primer3 primer and probe design.','Choose a declared saved output.');
  if(!this.ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/sequence-analysis/primer-design-decision.schema.yaml').valid)throw new ComponentReadinessError('incompatible','The saved design decision does not satisfy its declared port.','Save the reviewed assay first.');
  const saved=await readPrimerDecision(this.service(),this.ctx,String(object(value).id??''));
  const record=await readContinuationSource(this.ctx,this.actor,String(saved.recordId),undefined,inspection?.acl);
  return {sources:[{recordId:record.recordId,revision:token(record)!}]};
 }
 /** Declared design-assay transition entry: pins the exact saved region
  * decision and starts from reviewed-but-empty design fields. This never
  * runs Primer3; execution stays a separate explicit native action. */
 async prepareTransitionEntry({inputs,task}:{inputs:Record<string,unknown>;source:RuntimeAction;task:RuntimeTask;conversationId:string}){
  await this.inspectEntry(inputs);
  const regionSetId=String(object(inputs.regions).id??'');
  const regions=await readConservationSet(this.service(),this.ctx,regionSetId);
  const pins={projectIds:regions.source.projectIds,studyId:regions.source.studyId,regionSetId,regionSetRef:await this.service().pin({id:regionSetId},['conservation-region-set'])};
  const filing=await resolveSequenceProjects(this.service(),object(task.context.editorContext),regions.source);
  return {input:{...pins,...filing,studyId:filing.studyId??''},workingValues:{fields:{label:'Primer/probe design',assayName:'Primer/probe assay',notes:'',modifications:{}},execution:null,attemptHistory:[]}};
 }
 private intent(action:RuntimeAction,raw?:Record<string,any>,operation='prepare_primer_design'):Record<string,any>{
  const fields=object(action.workingValues.fields);
  if(raw&&raw.operation!==operation)throw new AgentRuntimeError('Use the native '+operation+' operation for this step.');
  if(operation==='prepare_primer_design'){
   if(raw&&![action.input.regionSetId,object(action.input.regionSetRef).id].includes(object(raw.regionSetRef).id))throw new AgentRuntimeError('Keep the original region decision pinned.');
   return {...(raw??{operation,label:fields.label,referenceId:fields.referenceId,regionId:fields.regionId,endpointRef:{kind:'record',type:'sequence-endpoint',id:fields.endpoint},settings:fields.settings}),regionSetRef:action.input.regionSetRef,projectIds:sequenceProjectIds(action.input)};
  }
  const execution=object(action.workingValues.execution);if(!execution.runId||execution.phase!=='succeeded'||execution.scientificInputHash!==contentHash(science(fields)))throw new AgentRuntimeError('Run the reviewed current design settings before saving a chosen candidate.');
  if(raw&&object(raw.designRunRef).id!==execution.runId)throw new AgentRuntimeError('Select a candidate from this original native run.');
  return {...(raw??{operation,label:fields.assayName,designRunRef:{kind:'record',type:'analysis-run',id:execution.runId},candidateIndex:fields.candidateIndex,readoutRef:{kind:'record',type:'readout-definition',id:fields.readoutId},modifications:fields.modifications??{},notes:fields.notes??''}),...(action.input.supersedes?{supersedes:action.input.supersedes}:{})};
 }
 async update(id:string,raw:unknown){const input=this.validate<Scope&{expectedActionRevision?:number;workingValues:Record<string,unknown>}>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{
  const s=await this.runtime.get(id),{task,action}=this.current(s,input),draft=await this.draft(id,task,action),execution=object(action.workingValues.execution);
  if(action.status!=='pending'||(input.expectedActionRevision!==undefined?input.expectedActionRevision!==(action.revision??0):input.expectedRevision!==s.revision)||draft&&draft.status!=='review'||['queued','running','uncertain'].includes(String(execution.phase)))throw new AgentRuntimeError('Another device changed this decision, or its native action is unfinished. Reload before editing.');
  const fields=object(input.workingValues.fields);if(Object.keys(input.workingValues).some(k=>k!=='fields'&&(!Object.hasOwn(action.workingValues,k)||contentHash(input.workingValues[k])!==contentHash(action.workingValues[k])))||Object.keys(fields).some(k=>!primerPolicy().editableFields.includes(k)))throw new AgentRuntimeError('Only editable design fields may change; execution and source receipts are server-owned.');
  return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields,pendingSave:null,reviewBaseline:null}}));
 })}
 private async compile(id:string,input:Scope,raw?:Record<string,any>,key?:string,operation='prepare_primer_design'){
  let state=await this.runtime.get(id);const {task,action}=this.current(state,input),intent=this.intent(action,raw,operation),prior=await this.draft(id,task,action);
  if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this review. Reload before compiling.');if(action.status!=='pending'||prior&&prior.status!=='review')throw new AgentRuntimeError('Finish the pending native save first.');
  const compiled=await new FormDraftService(this.ctx,this.actor).compile({adapter:'primer-design',intent,taskOwner:{conversationId:id,taskId:task.taskId},...(!key&&prior?{draftId:action.review!.draftId,revision:action.review!.revision}:{})},key??'primer-review-'+randomUUID()),fields=object(action.workingValues.fields);
  let next={...fields};if(compiled.canAccept)next=operation==='prepare_primer_design'?{...fields,label:intent.label,referenceId:intent.referenceId,regionId:intent.regionId,endpoint:object(intent.endpointRef).id,settings:intent.settings}:{...fields,assayName:intent.label,candidateIndex:intent.candidateIndex,readoutId:object(intent.readoutRef).id,modifications:intent.modifications,notes:intent.notes??''};
  state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:tuple(compiled),workingValues:{...action.workingValues,fields:next,reviewBaseline:action.workingValues.reviewBaseline??fields,proposalHash:contentHash(intent)}});return {view:projectAgentTask(this.ctx,state),compiled};
 }
 async compileReview(id:string,raw:unknown){const input=this.validate<Scope&{intent:Record<string,any>}>(raw,base+'native-creation-task.schema.yaml');return this.locked(id,()=>this.compile(id,input,input.intent,undefined,String(input.intent.operation)))}
 async review(id:string){const s=await this.runtime.get(id);if(!s.activeTaskId)return null;const {task,action}=this.current(s),draft=await this.draft(id,task,action);return draft&&['review','incomplete'].includes(String(draft.status))?draft.compiled:null}
 async reject(id:string,raw:unknown){const input=this.validate<Scope>(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialUpdate');return this.locked(id,async()=>{const s=await this.runtime.get(id),{task,action}=this.current(s,input),d=await this.draft(id,task,action);if(s.revision!==input.expectedRevision||action.status!=='pending'||d&&d.status!=='review')throw new AgentRuntimeError('The native review changed or has begun writing.');if(action.review)await new FormDraftService(this.ctx,this.actor).reject(action.review);return projectAgentTask(this.ctx,await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,reviewBaseline:null,pendingSave:null}}))})}
 async save(id:string,raw:unknown){const input=this.validate<Scope&{review?:ReviewReference;input?:{operation:string;newAttempt?:boolean}}>(raw,schema+'#/$defs/save');await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.primer-execution.lock'),async()=>{
  let runId:string|undefined;
  const view=await this.locked(id,async()=>{
   let state=await this.runtime.get(id);const old=state.tasks.find(t=>t.taskId===input.taskId)?.actions.find(a=>a.actionId===input.actionId);if(old?.status==='consumed'&&old.adapterId==='primer-design'){await verifyInteractionReferences(this.ctx,this.actor,old.boundResult!);return projectAgentTask(this.ctx,state)}let {task,action}=this.current(state,input);
   const pending=object(action.workingValues.pendingSave),execution=object(action.workingValues.execution),requestOperation=input.input?.operation??(object(object((await this.draft(id,task,action))?.input).intent).operation==='save_primer_design_assay'?'save-assay':'run-design');
   if(requestOperation==='run-design'&&execution.runId&&input.input?.newAttempt){const previous=await this.service().read(String(execution.runId));if(!['failed','succeeded'].includes(String(object(previous.payload).status)))throw new AgentRuntimeError('The existing run has not finished; do not start a duplicate attempt.');}
   if(requestOperation==='run-design'&&execution.runId&&execution.scientificInputHash===contentHash(science(object(action.workingValues.fields)))&&!input.input?.newAttempt){const existing=await reopenPrimerDesign(this.service(),this.ctx,String(execution.runId));if(existing.status==='queued'){runId=existing.recordId;return projectAgentTask(this.ctx,state)}if(existing.status==='succeeded')return projectAgentTask(this.ctx,state);throw new AgentRuntimeError('Inspect the '+existing.status+' run. A new attempt requires an explicit Run new attempt.');}
   if(state.revision!==input.expectedRevision&&pending.requestRevision!==input.expectedRevision&&action.workingValues.saveRequestRevision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this design decision.');
   if(input.review&&contentHash(input.review)!==contentHash(action.review))throw new AgentRuntimeError('The native review changed.');
   const operation=requestOperation==='run-design'?'prepare_primer_design':'save_primer_design_assay';
   if(!action.review){const intent=pending.intent as Record<string,any>|undefined,key=String(pending.key??'primer-save-'+randomUUID());if(!pending.key)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,pendingSave:{key,intent:this.intent(action,undefined,operation),requestRevision:input.expectedRevision}}});const compiled=await this.compile(id,{...input,expectedRevision:state.revision},intent,key,operation);state=compiled.view.state;({task,action}=this.current(state,input));}
   const draft=await this.draft(id,task,action);if(object(object(draft?.input).intent).operation!==operation)throw new AgentRuntimeError('The reviewed native operation differs; inspect or reject the proposal.');if(draft?.status!=='accepted'&&!object(draft?.compiled).canAccept)throw new AgentRuntimeError((object(draft?.compiled).diagnostics as any[]??[]).map(d=>d.message).join('; ')||'Review the missing design fields.',422);
   if(action.status==='pending'){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,review:action.review!,workingValues:{...action.workingValues,saveRequestRevision:input.expectedRevision}});state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId})}
   if(draft?.status!=='accepted')try{await new FormDraftService(this.ctx,this.actor).accept(action.review!)}catch(e){const d=await this.draft(id,task,action);if(d?.status==='review')await this.command(id,{type:'abort-save',taskId:task.taskId,actionId:action.actionId});throw e}
   const reconciled=await this.reconcile(id);if(reconciled.state.activeTaskId&&operation==='prepare_primer_design')runId=String(object(this.current(reconciled.state).action.workingValues.execution).runId);return reconciled;
  });
  if(!runId)return view;
  try{await executePrimerDesign(this.service(),this.ctx,this.actor,runId)}catch(e){await this.locked(id,async()=>{const s=await this.runtime.get(id),{task,action}=this.current(s),run=await this.service().read(runId!);await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...object(action.workingValues.execution),phase:object(run.payload).status==='failed'?'failed':'uncertain',error:(e as Error).message}}})});throw e}
  return this.restoreRead(id);
 })}
 private async reconcile(id:string){let state=await this.runtime.get(id);const {task,action}=this.current(state),d=await this.draft(id,task,action);if(d?.status!=='accepted')return projectAgentTask(this.ctx,state);const compiled=object(d.compiled),intent=object(object(d.input).intent),result=object(compiled.result);
  if(intent.operation==='prepare_primer_design'){
   const saved=await reopenPrimerDesign(this.service(),this.ctx,String(result.recordId)),planned=(compiled.writes as any[]).find(w=>w.recordId===saved.recordId);if(!planned||contentHash(object(planned.payload).inputs)!==contentHash(saved.plan.inputs)||contentHash(object(planned.payload).parameters)!==contentHash(saved.plan.parameters)||object(object(saved.plan.inputs).regions).id!==object(action.input.regionSetRef).id)throw new AgentRuntimeError('The accepted native design differs from its scoped preparation.');
   if(action.status==='pending')state=await this.command(id,{type:'begin-save',taskId:task.taskId,actionId:action.actionId});
   const previous=object(action.workingValues.execution);return projectAgentTask(this.ctx,await this.command(id,{type:'continue-review',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:{...object(action.workingValues.fields),candidateIndex:null},execution:{runId:saved.recordId,phase:saved.status,scientificInputHash:contentHash(science(object(action.workingValues.fields)))},attemptHistory:[...(action.workingValues.attemptHistory as unknown[]??[]),...(previous.runId?[{execution:previous,fields:action.workingValues.fields}]:[])],receipts:[...(action.workingValues.receipts as unknown[]??[]),{review:action.review,result}],pendingSave:null,reviewBaseline:null}}));
  }
  if(intent.operation!=='save_primer_design_assay')throw new AgentRuntimeError('Unknown accepted design operation.');
  const saved=await readPrimerDecision(this.service(),this.ctx,String(result.recordId)),planned=(compiled.writes as any[]).find(w=>w.recordId===saved.recordId),strip=(v:Record<string,unknown>)=>Object.fromEntries(Object.entries(v).filter(([k])=>!['createdBy','createdAt','updatedAt','@context','@id','@type'].includes(k)));
  if(!planned||contentHash(strip(planned.payload))!==contentHash(strip(saved.payload))||object(saved.payload.regionSetRef).id!==object(action.input.regionSetRef).id)throw new AgentRuntimeError('The saved assay differs from the reviewed native decision.');
  if(action.status!=='result-ready')state=await this.command(id,{type:'record-result',taskId:task.taskId,actionId:action.actionId,result:{kind:'accepted-draft',review:action.review!}});const final=this.current(state);await verifyInteractionReferences(this.ctx,this.actor,final.action.boundResult!);
  const url='/sequences/design/'+String(action.input.regionSetId)+'?'+new URLSearchParams({decision:saved.recordId,agentConversation:id,agentTask:task.taskId,agentInspect:action.actionId}),summary='Saved the reviewed '+saved.candidate.origin+' primer/probe assay with exact region, model, chemistry and comparator-scope lineage.',delivery=action.continuation??{deliveryId:'primer-result-'+action.actionId,prompt:task.prompt,result:{success:true,notes:[summary]},nativeSelection:{studyId:action.input.studyId,regionSetId:action.input.regionSetId,decisionId:saved.recordId,assayId:result.assayId,url}};
  if(!action.continuation)await this.runtime.recordContinuation(id,task.taskId,action.actionId,delivery);await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:summary,metadata:{agentTaskDelivery:delivery.deliveryId,nativeSelection:delivery.nativeSelection}}},state.binding.scope,state.binding.threadId);return projectAgentTask(this.ctx,await this.runtime.finishNativeTask(id,task.taskId,action.actionId,summary));
 }
 // Poll lifecycle receipts cheaply; result readers and native Save verify full scientific evidence.
 async restoreRead(id:string){return this.locked(id,async()=>{let state=await this.runtime.get(id);if(!state.activeTaskId)return projectAgentTask(this.ctx,state);let {task,action}=this.current(state),draft=await this.draft(id,task,action);if(draft?.status==='accepted'){const next=await this.reconcile(id);state=next.state;if(!state.activeTaskId||state.tasks.find(t=>t.taskId===state.activeTaskId)?.actions.find(a=>a.actionId===state.tasks.find(t=>t.taskId===state.activeTaskId)?.currentActionId)?.adapterId!=='primer-design')return next;({task,action}=this.current(state));}if(draft?.status==='rejected'&&action.status==='pending'){state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,fields:action.workingValues.reviewBaseline??action.workingValues.fields,pendingSave:null,reviewBaseline:null}});({task,action}=this.current(state));}const ex=object(action.workingValues.execution);if(ex.runId){const record=await this.service().read(String(ex.runId)),run=object(record.payload);if(run.kind!=='analysis-run'||object(object(run.inputs).regions).id!==object(action.input.regionSetRef).id)throw new AgentRuntimeError('The design execution receipt changed.');const phase=run.status==='running'?'uncertain':run.status;if(ex.phase!==phase&&phase==='succeeded')await reopenPrimerDesign(this.service(),this.ctx,String(ex.runId));if(ex.phase!==phase)state=await this.command(id,{type:'update-action',taskId:task.taskId,actionId:action.actionId,workingValues:{...action.workingValues,execution:{...ex,phase}}})}return projectAgentTask(this.ctx,state)})}
 get(id:string){return this.restoreRead(id)}
 async advance(id:string,raw:unknown){this.validate(raw,base+'agent-task-runtime.schema.yaml#/$defs/materialAdvance');return this.restoreRead(id)}
 private historical(state:AgentTaskState,actionId?:string){const action=actionId?state.tasks.flatMap(t=>t.actions).find(a=>a.actionId===actionId&&a.adapterId==='primer-design'):state.tasks.find(t=>t.taskId===state.activeTaskId)?.actions.find(a=>a.actionId===state.tasks.find(t=>t.taskId===state.activeTaskId)?.currentActionId)??state.tasks.flatMap(t=>t.actions).filter(a=>a.adapterId==='primer-design').at(-1);if(!action||action.adapterId!=='primer-design')throw new AgentRuntimeError('The native design action is unavailable.');return action}
 async source(id:string,actionId?:string){const reader=this.service().forReading();const s=await this.runtime.get(id),action=this.historical(s,actionId),saved=await readConservationSet(reader,this.ctx,String(object(action.input.regionSetRef).id)),catalog:Record<string,any[]>={endpoints:[],readouts:[]};for(const [key,kind] of [['endpoints','sequence-endpoint'],['readouts','readout-definition']] as const){const records=await this.ctx.store.list({kind,limit:primerPolicy().catalogLimit+1});if(records.length>primerPolicy().catalogLimit)throw new AgentRuntimeError('The readable design catalog exceeds its configured review limit.');for(const record of records){try{await reader.read(record.recordId)}catch{continue}const p=object(record.payload);if(key==='endpoints'&&p.engine!=='primer3')continue;catalog[key]!.push({recordId:record.recordId,...p})}}return {regionSetId:action.input.regionSetId,studyId:action.input.studyId,question:object(saved.declaration.objective).question,groups:saved.declaration.groups,members:saved.source.members,regions:saved.intervals,rows:saved.source.rows,scope:saved.payload.sourceScope,policy:primerPolicy(),engineContract:primer3EngineContract(),...catalog}}
 async result(id:string,actionId?:string){const state=await this.runtime.get(id),action=this.historical(state,actionId),run=object(action.workingValues.execution).runId;return run?reopenPrimerDesign(this.service(),this.ctx,String(run)):null}
 async revise(id:string,raw:unknown){const input=this.validate<Scope>(raw,schema+'#/$defs/scope');return this.locked(id,async()=>{const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===input.taskId),action=task?.actions.find(a=>a.actionId===input.actionId);if(!task||action?.adapterId!=='primer-design'||!action.boundResult)throw new AgentRuntimeError('Choose a completed native design decision.');const previous=await readPrimerDecision(this.service(),this.ctx,String(object(action.continuation?.nativeSelection).decisionId)),supersedes=await this.service().pin({id:previous.recordId},['primer-design-decision']),spec=await interactionAdapter(this.ctx,'primer-design'),next=await this.runtime.reviseNativeTask(id,task.taskId,action.actionId,input.expectedRevision,{type:'request-action',taskId:task.taskId,actionId:'primer-revision-'+contentHash([action.actionId,input.expectedRevision]).slice(0,24),capabilityId:spec.capability,surfaceId:spec.surface,input:{...action.input,supersedes,revisesActionId:action.actionId}},{fields:action.workingValues.fields,execution:action.workingValues.execution,attemptHistory:action.workingValues.attemptHistory??[]});return projectAgentTask(this.ctx,next)})}
 /** Native evidence snapshot per native-ai-context.schema.yaml: synchronized
   * working fields, displayed sources at observed revisions, producing run
   * state distinct from unsaved edits, the versioned engine-semantics contract
   * and explicit evidence limits. Reads only — never pins, writes or executes. */
 async chatContext(id:string){
  const state=await this.runtime.get(id),{task,action}=this.current(state),fields=object(action.workingValues.fields),execution=object(action.workingValues.execution);
  const displayedSources:Array<Record<string,unknown>>=[];
  const observe=async(role:string,recordId:string)=>{const record=await this.ctx.store.get(recordId);if(!record)throw new AgentRuntimeError('A displayed design source is unavailable.',422);displayedSources.push({role,recordId,revision:token(record)??contentHash(record.payload),artifacts:[]});return record};
  await observe('region-set',String(object(action.input.regionSetRef).id));
  if(typeof fields.endpoint==='string'&&fields.endpoint)await observe('design-endpoint',fields.endpoint);
  let producing:Record<string,unknown>|null=null;
  if(execution.runId){
   const reopened=await reopenPrimerDesign(this.service(),this.ctx,String(execution.runId));
   await observe('design-run',reopened.recordId);
   const artifacts:Array<Record<string,string>>=[];
   if(reopened.status==='succeeded'&&reopened.artifactRecordId){const artifact=await this.ctx.store.get(reopened.artifactRecordId);if(artifact)artifacts.push({role:'design-result',recordId:reopened.artifactRecordId,revision:token(artifact)??contentHash(artifact.payload)});}
   const entry=displayedSources.find(source=>source.role==='design-run');if(entry)entry.artifacts=artifacts;
   producing={runId:reopened.recordId,runRef:{kind:'record',type:'analysis-run',id:reopened.recordId},status:reopened.status,endpoint:{recordId:String(object(reopened.endpoint).id),engine:object(reopened.endpoint).engine,version:object(reopened.endpoint).version},parameters:object(object(reopened.plan).parameters)};
  }
  const evidenceLimits=[...new Set([...(primerPolicy().limitations as string[]??[]),...primer3EngineLimits()])];
  const snapshot={contextVersion:1,studyId:action.input.studyId,regionSetId:action.input.regionSetId,fields,review:action.review??null,execution:execution??null,displayedSources,evidenceLimits,producing,engineContract:primer3EngineContract(),readTool:'inspect_primer_design',proposalBasis:contentHash({taskId:task.taskId,actionId:action.actionId,fields,review:action.review??null,execution:execution??null})};
  return {...snapshot,modelContext:{...snapshot,omissions:['per-column alignment rows and per-candidate comparison tables beyond the saved result summary'],detailRead:'inspect_primer_design'}};
 }
 /** Source-pinned read-only inspection for one captured snapshot: zero writes,
   * zero engine submission; every read re-verifies the captured task, fields
   * and displayed-source identities. */
 async chatReadTools(id:string,snapshot?:Record<string,any>):Promise<NativeReadTools>{
  return analysisReadTools('inspect_primer_design',snapshot??await this.chatContext(id),()=>this.chatContext(id),async args=>{
   const state=await this.runtime.get(id),{action}=this.current(state),fields=object(action.workingValues.fields),section=String(args.section);
   if(section==='settings'){const current=await this.chatContext(id);return {working:fields,producing:current.producing,engineContract:primer3EngineContract()};}
   if(section==='sources')return (await this.chatContext(id)).displayedSources;
   if(section==='design'){
    const execution=object(action.workingValues.execution);
    if(execution.runId){const reopened=await reopenPrimerDesign(this.service(),this.ctx,String(execution.runId));return {status:reopened.status,parameters:object(object(reopened.plan).parameters),endpoint:{recordId:String(object(reopened.endpoint).id),engine:object(reopened.endpoint).engine,version:object(reopened.endpoint).version},result:reopened.result??null};}
    return {status:'not-run',hint:'Accept a reviewed design preparation first; running the design stays a separate explicit native action.'};
   }
   throw new AgentRuntimeError('Choose a primer design inspection section.',400);
  },['settings','design','sources']);
 }
 async select(){throw new AgentRuntimeError('Choose a candidate and readout in the native design review.',422)}
 async dependency(){throw new AgentRuntimeError('Review missing source regions before starting a design; supply authored bases in Check supplied primers.',422)}
}
