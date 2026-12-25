import {compositionResumeOwners} from './CompositionResumeOwners.js';
import {join} from 'node:path';
import type {AppContext} from '../server.js';
import {withFileLock} from '../repo/withFileLock.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {InteractionController,type InteractionOperation} from './InteractionController.js';
import {compileComposition,compositionCandidates,compositionOrigin,verifyComposition} from './CompositionCompiler.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {COMPOSITION_SCHEMA,actionInComposition,type CompositionRequest,type CompositionProposal,type CompositionProposer} from './compositionTypes.js';
import type {AgentTaskState,RuntimeTask} from './types.js';
import type {EditorContext} from '../ai/types.js';
import {projectCatalogueForPlanning} from '../ai/surfaceDiscovery.js';
import {CompositionProposalError} from './CompositionProposer.js';
import type {CompilerDiagnostic} from '../compiler/types.js';

/** Sequential orchestration only. Native handlers own all domain effects;
 * saved outputs and receipts, never model claims, advance the durable plan. */
export class CompositionService {
 private readonly runtime:AgentTaskRuntime;
 private readonly native:InteractionController;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string,private readonly compiler?:MaterialTaskCompile,private readonly proposer?:CompositionProposer){this.runtime=new AgentTaskRuntime(ctx,root,actor);this.native=new InteractionController(ctx,root,actor,compiler);}
 private async locked<T>(id:string,work:()=>Promise<T>){await this.runtime.get(id);return withFileLock(join(this.root,'_tasks',this.actor,id+'.composition.lock'),work);}
 private task(state:AgentTaskState,taskId=state.activeTaskId){const task=state.tasks.find(t=>t.taskId===taskId);if(!task||state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This composition does not belong to the active task.');return task;}
 private request(raw:unknown):CompositionRequest{const valid=this.ctx.validator.validate(raw,COMPOSITION_SCHEMA+'#/$defs/request');if(!valid.valid)throw new AgentRuntimeError('Invalid composition request.',400);return raw as CompositionRequest;}
 async compile(id:string,raw:unknown){
  const input=this.request(raw);
  return this.locked(id,async()=>{
   const replay=await this.runtime.compositionReceipt(id,input.commandId,input);if(replay)return projectAgentTask(this.ctx,replay);
   const state=await this.runtime.get(id),task=this.task(state,input.taskId);
   if(state.revision!==input.expectedRevision)throw new AgentRuntimeError('Another device changed this journey. Reload its current review.');
   let proposal=input.proposal;
   // Recheck a previously blocked review from durable state. No model or
   // client-supplied step list can replace it on this path.
   if(proposal===undefined&&!input.instruction&&task.composition?.status==='blocked'&&
      task.composition.compilation.diagnostics.some(d=>d.code==='COMPOSITION_ORIGIN_UNAVAILABLE')){
     proposal=task.composition.proposal;
   }
   const plannerDiagnostics:CompilerDiagnostic[]=[];
   if(proposal===undefined){
    if(!input.instruction)throw new AgentRuntimeError('A journey proposal or explicit revision instruction is required.',400);
    if(!this.proposer)throw new AgentRuntimeError('The journey planner is temporarily unavailable.',503);
    const catalogue=await discoverComponents(this.ctx),candidates=await compositionCandidates(this.ctx,this.root,this.actor,state,task,catalogue);
    // The model plans from declared sections of the selected candidates only. The
    // authoritative catalogue stays server-side for compiler validation below.
    const planning=projectCatalogueForPlanning(catalogue,candidates.map(candidate=>candidate.component));
    try{proposal=await this.proposer({prompt:task.context.surface==='analysis'?task.prompt:String(task.context.intentPrompt??task.prompt),instruction:input.instruction,components:planning,candidates,...(task.composition?{previous:{proposal:task.composition.proposal,steps:task.composition.steps.map(s=>({id:s.id,component:s.component,requestId:s.requestId,status:s.status})),currentStep:task.composition.currentStep}}:{})});}
    catch(error){
     proposal={};
     const detail=error instanceof CompositionProposalError?error.message:'The journey planner did not return a valid proposal.';
     plannerDiagnostics.push({code:'COMPOSITION_PLANNER_UNAVAILABLE',stage:'plan',severity:'error',outcome:'needs-missing-fact',message:detail+' Retry planning or answer the questions individually; no native work was started.'});
    }
   }
   const plan=await compileComposition(this.ctx,this.root,this.actor,state,task,proposal,plannerDiagnostics);
   if(input.instruction)plan.instruction=input.instruction;
   return projectAgentTask(this.ctx,await this.runtime.storeComposition(id,task.taskId,input.expectedRevision,plan,{key:input.commandId,payload:input}));
  });
 }
 async autoPlan(id:string){
  const state=await this.runtime.get(id),task=this.task(state);if(task.composition||task.currentActionId||!this.proposer)return state;
  const catalogue=await discoverComponents(this.ctx),candidates=await compositionCandidates(this.ctx,this.root,this.actor,state,task,catalogue);
  if(task.chatTurn?.delivery?.result.clarificationRequests?.some(request=>request.protocolFormulationName))return state;
  // Eligibility depends on the saved task's installed return contract,
  // independent of the page that happens to submit the answer.
  const owner=catalogue.composition.origins?.[compositionOrigin(state,task)];
  if(!owner || !Object.hasOwn(compositionResumeOwners,owner))return state;
  if(new Set(candidates.map(c=>c.requestId)).size<catalogue.composition.minAutoPlanRequests)return state;
  const answers=task.turns?.flatMap(turn=>turn.answers??[]);
  return (await this.compile(id,{taskId:task.taskId,expectedRevision:state.revision,commandId:'automatic-'+task.requestId,instruction:answers?.length?JSON.stringify(answers):String(task.context.intentPrompt??task.prompt)})).state;
 }
 async start(id:string,raw:unknown){
  const input=this.request(raw);
  return this.locked(id,async()=>{
   const replay=await this.runtime.compositionReceipt(id,input.commandId,input);if(replay)return replay.activeTaskId?this.advanceLocked(id):projectAgentTask(this.ctx,replay);
   const state=await this.runtime.get(id),task=this.task(state,input.taskId);await verifyComposition(this.ctx,state,task);
   if(!input.reviewHash)throw new AgentRuntimeError('Review the compiled journey before starting it.',400);
   await this.runtime.beginComposition(id,task.taskId,input.expectedRevision,input.reviewHash,{key:input.commandId,payload:input});
   return this.advanceLocked(id);
  });
 }
 async defer(id:string,raw:unknown){
  const input=this.request(raw);
  if(!input.actionId)throw new AgentRuntimeError('Choose a product before continuing.',400);
  const actionId=input.actionId;
  return this.locked(id,async()=>{
    const state=await this.runtime.get(id),task=this.task(state,input.taskId);
    await verifyComposition(this.ctx,state,task);
    await this.runtime.deferIntake(id,task.taskId,actionId,input.expectedRevision,{key:input.commandId,payload:input});
    return this.advanceLocked(id);
  });
 }
 async reject(id:string,raw:unknown){const input=this.request(raw);return this.locked(id,async()=>projectAgentTask(this.ctx,await this.runtime.rejectComposition(id,input.taskId,input.expectedRevision,{key:input.commandId,payload:input})));}
 async get(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running')return this.locked(id,()=>this.advanceLocked(id));
  return readAgentTask(this.ctx,this.root,this.actor,id);
 }
 async dispatch(id:string,operation:InteractionOperation,input?:unknown){
  return this.locked(id,async()=>{
   const state=await this.runtime.get(id),task=this.task(state);await verifyComposition(this.ctx,state,task);
   const result=await this.native.nativeDispatch(id,operation,input);
   return ['select','save','advance'].includes(operation)?this.advanceLocked(id):result;
  });
 }
 private async advanceLocked(id:string):Promise<ReturnType<typeof projectAgentTask>>{
  let state=await this.runtime.get(id),task=this.task(state),plan=task.composition;
  if(!plan||plan.status!=='running')return projectAgentTask(this.ctx,state);
  const catalogue=await verifyComposition(this.ctx,state,task);
  await this.publishCompleted(state,task);
  let action=task.actions.find(a=>a.actionId===task.currentActionId);
  if(action?.status==='result-ready'&&!action.compositionReturn){await this.native.nativeDispatch(id,'advance',{taskId:task.taskId});state=await this.runtime.get(id);task=this.task(state);plan=task.composition!;action=task.actions.find(a=>a.actionId===task.currentActionId);}
  if(action?.compositionStep&&action.status==='result-ready'&&action.compositionReturn){
   const step=plan.steps.find(s=>s.id===action!.compositionStep)!,component=catalogue.components.find(c=>c.id===step.component)!;
   const boundary=component.contract!.composition!,result=action.boundResult;
   if(!result||!boundary.completionStages.includes(result.stage)||boundary.completionOutputs.some(port=>!result.references[port]))throw new AgentRuntimeError('The native result has not reached the declared completion boundary.');
   // A restored plan can end with a now-resolved placement. Recompile
   // through the normal admission checks and archive the old plan. Never
   // fabricate a creation receipt or replace a started interaction.
   const tail=plan.steps.at(-1)
   const editor=object(task.context.editorContext)
   if(tail && tail!==step && tail.status==='pending' && catalogue.components.find(c=>c.id===tail.component)?.contract?.composition?.requestKind==='labware' &&
      !task.actions.some(a=>a.intakeDeferred && a.status==='suspended') &&
      !task.actions.some(a=>a.compositionStep===tail.id && actionInComposition(a,plan!)) &&
      Array.isArray(editor.labwares) && editor.labwares.some(row=>object(row).labwareId===tail.query)) {
     const original=plan.proposal as CompositionProposal
     const proposal={...original,steps:original.steps.slice(0,-1)}
     const revised=await compileComposition(this.ctx,this.root,this.actor,state,task,proposal)
     if(revised.status==='proposed' && revised.steps.length===plan.steps.length-1) {
       state=await this.runtime.storeComposition(id,task.taskId,state.revision,revised,{
         key:'rebind-'+plan.id+'-'+plan.revision,payload:proposal,
       })
       task=this.task(state);plan=task.composition!
       await verifyComposition(this.ctx,state,task)
     }
   }
   if(step.status!=='completed'){
    const proposal=(plan.proposal as CompositionProposal).steps.find(s=>s.id===step.id)!;
    const inputs={...Object.fromEntries((step.origin.checkpoint.originRecordRevisions??[]).map(r=>[r.record_id,r.revision]))};
    for(const binding of Object.values(proposal.inputs??{}))if('step' in binding){const source=plan.steps.find(s=>s.id===binding.step)?.result?.references[binding.output];if(source)inputs[source.recordId]=source.revision;}
    state=await this.runtime.completeCompositionStep(id,task.taskId,action.actionId,inputs);task=this.task(state);plan=task.composition!;
    await this.publishCompleted(state,task);
   }
   if(plan.steps.every(s=>s.status==='completed'))return this.finish(id,state,task,action.actionId);
   action=task.actions.find(a=>a.actionId===task.currentActionId);
  }
  if(!action){
   const step=plan.steps.find(s=>s.id===plan.currentStep);if(!step)throw new AgentRuntimeError('The next composition step is unavailable.');
   const declared=(plan.proposal as CompositionProposal).steps.find(s=>s.id===step.id)!;
   const ports:Record<string,unknown>={origin:step.origin};
   for(const [port,binding] of Object.entries(declared.inputs??{})){
    if('value' in binding)ports[port]=binding.value;
    else{
     const source=plan.steps.find(s=>s.id===binding.step)?.result?.references[binding.output];
     const record=source?await this.ctx.store.get(source.recordId):null;
     if(!record||!source||token(record)!==source.revision||!await this.ctx.authorizationService.canAccess(this.actor,'read',record))throw new AgentRuntimeError('A bound composition input is unavailable or changed.');
     ports[port]=record.payload;
    }
   }
   await this.native.startPorts(step.component,ports);
   state=await this.runtime.get(id);
  }
  return projectAgentTask(this.ctx,state);
 }
 private async publishCompleted(state:AgentTaskState,task:RuntimeTask){
  const plan=task.composition!;
  for(const step of plan.steps.filter(s=>s.status==='completed')){
   const answer=task.actions.filter(a=>a.compositionStep===step.id&&actionInComposition(a,plan)&&a.compositionReturn).at(-1)?.compositionReturn?.answer;
   if(!answer)throw new AgentRuntimeError('The completed step has no native return evidence.');
   await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:`${plan.id}-${step.id}-answer`,message:{role:'assistant',content:`Selected ${answer.label}. Continuing the same instruction.`,metadata:{clarificationAnswers:[answer],materialSelectionLabel:answer.label}}},state.binding.scope,state.binding.threadId);
  }
 }
 private async finish(id:string,state:AgentTaskState,task:RuntimeTask,actionId:string){
  const plan=task.composition!,last=task.actions.find(a=>a.actionId===actionId)!;
  if(!last.continuation){
   const returned=plan.steps.map(step=>task.actions.filter(a=>a.compositionStep===step.id&&actionInComposition(a,plan)&&a.compositionReturn).at(-1)!.compositionReturn!);
   const context=Object.assign({},...returned.map(r=>r.context)) as EditorContext;
   const prompt=String(task.context.intentPrompt??task.prompt),answers=returned.map(r=>r.answer);
   const owner=plan.resumeOwner&&Object.hasOwn(compositionResumeOwners,plan.resumeOwner)?compositionResumeOwners[plan.resumeOwner]:undefined;
   if(!owner)throw new AgentRuntimeError('The original native resume owner is unavailable.',503);
   const result=await owner({ctx:this.ctx,root:this.root,actor:this.actor,task,prompt,context,answers,...(this.compiler?{compiler:this.compiler}:{})});
   await verifyComposition(this.ctx,state,task);
   const references=Object.values(Object.fromEntries(plan.steps.flatMap(s=>Object.values(s.result?.references??{})).map(r=>[r.recordId,{record_id:r.recordId,revision:r.revision}])));
   const sources=new Map<string,{record_id:string;revision:string;placementSnapshot?:Record<string,unknown>}>([...(plan.sources??task.chatTurn?.sources??[]).map(s=>({record_id:s.recordId,revision:s.revision})),...references].map(source=>[source.record_id,source]));
   // Keep one pin per source, including the native placement receipt's baseline.
   // A root revision may have newer sources than its first chat turn.
   for(const turn of [...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].filter(turn=>turn.mode!=='dialogue'))for(const source of turn.sources){
    if(source.placementSnapshot&&sources.get(source.recordId)?.revision===source.revision)sources.set(source.recordId,{record_id:source.recordId,revision:source.revision,placementSnapshot:source.placementSnapshot});
   }
   const delivery={deliveryId:`delivery-${plan.id}-${plan.revision}`,prompt:task.context.surface==='analysis'?task.prompt:prompt,result,...Object.assign({},...returned.map(r=>r.delivery??{})),originRecordRevisions:[...sources.values()]};
   state=await this.runtime.recordContinuation(id,task.taskId,actionId,delivery);task=this.task(state);
  }
  const delivery=task.actions.find(a=>a.actionId===actionId)!.continuation!,result=object(delivery.result);
  await new AiThreadStore({rootDir:this.root}).append(this.actor,state.binding.endpoint,{idempotencyKey:String(delivery.deliveryId),message:{role:'assistant',content:typeof result.error==='string'?result.error:Array.isArray(result.notes)?result.notes.join('\n'):'The original instruction is ready for native review.',metadata:{...result,agentTaskDelivery:delivery.deliveryId,clarificationTurnId:delivery.deliveryId,...(delivery.labwareBinding?{labwareBinding:delivery.labwareBinding}:{})}}},state.binding.scope,state.binding.threadId);
  return projectAgentTask(this.ctx,await this.runtime.finishComposition(id,task.taskId,actionId));
 }
}
