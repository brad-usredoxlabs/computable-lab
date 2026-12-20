import type {AppContext} from '../server.js';
import {AgentTaskRuntime,AgentRuntimeError} from './AgentTaskRuntime.js';
import {discoverComponents} from './ComponentCatalogue.js';
import {inspectGenomicsHandoff,GENOMICS_HANDOFF_SCHEMA} from '../sequences/GenomicsHandoff.js';
import {alignmentEvidence} from '../sequences/SequenceAnalysisInspection.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import type {ComponentCatalogue} from './ComponentCatalogue.js';
import type {AgentTaskState,RuntimeAction,RuntimeTask} from './types.js';

/** Durable plan shape; validated by the agent-task-runtime envelope schema
 * ($defs/promptJourney) through the task store. Never hand-validated here. */
export interface PromptJourneyPlan {
 id:string;
 revision:number;
 status:'planned'|'started'|'waiting'|'completed'|'partial';
 origin:{kind:'chatObjective';requestId:string;routeId:string;edges:Array<{id:string;from:string;to:string;title:string;bindings:Record<string,string>}>;binding:{endpoint:string;threadId:string;scope?:string};messageId:string};
 prompt:string;
 currentStep?:string;
 steps:Array<{
  id:string;component:string;title:string;purpose:string;
  status:'expected'|'current'|'waiting'|'ready'|'completed'|'blocked';
  bindings?:Record<string,{step:string;output:string}>;
  needs?:{output:string;label:string};
  receipt?:{recordId:string;revision:string;recordKind:string;output:string;draftId:string};
  reason?:string;
 }>;
 partial?:{requestedStep:string;reachable:string[];reason:string};
 createdAt:string;
 updatedAt:string;
}
export interface PromptJourneyOrigin {requestId:string;binding:{endpoint:string;threadId:string;scope?:string};messageId:string}
interface StepFacts {
 completed:boolean;
 receipt?:{recordId:string;revision:string;recordKind:string;output:string;draftId:string};
 reason?:string;
}
const stepId=(index:number)=>'step-'+(index+1);
function at(value:unknown,path:string):unknown{
 let current=value;
 for(const key of path.split('.')){const item=object(current);if(!Object.hasOwn(item,key))return undefined;current=item[key]}
 return current;
}
/** The native receipt identity retained with a step: the accepted form-draft
 * when the native save produced one, otherwise the durable native delivery
 * identity of the engine result. Never invented. */
const receiptDraft=(action:RuntimeAction):string=>{
 const values=object(action.workingValues);
 const review=object(object(values.lastAccepted).review??object(Array.isArray(values.receipts)?values.receipts.at(-1):undefined));
 if(typeof review.draftId==='string')return review.draftId;
 if(action.review&&typeof action.review.draftId==='string')return action.review.draftId;
 if(action.result?.kind==='accepted-draft')return action.result.review.draftId;
 const delivery=object(action.continuation);
 if(typeof delivery.deliveryId==='string')return delivery.deliveryId;
 return action.actionId;
};
const unstablePhases=['queued','running','not-started','uncertain','failed'];
const outputMeaning=(component:ComponentCatalogue['components'][number]|undefined,port:string):string|undefined=>{
 // The discovery response is schema-validated; read the declared output
 // meaning — the continuation handoff port first (the native contract the
 // journey verifies), then the native receipt output declaration.
 const continuation=(component as {contract?:{continuation?:{outputs?:Record<string,{meaning?:unknown}>}}}).contract?.continuation?.outputs?.[port]?.meaning;
 if(typeof continuation==='string'&&continuation)return continuation;
 const outputs=(component as {outputs?:Record<string,{meaning?:unknown}>}|undefined)?.outputs;
 const meaning=outputs?.[port]?.meaning;
 return typeof meaning==='string'&&meaning?meaning:undefined;
};
/** Steps are positioned only by verified native receipts: a saved reference at
 * the exact observed revision, re-checked for access on every read. Queued,
 * running, failed or uncertain engine phases never satisfy a step, and a
 * failed verification never appears as a completion. */
export class PromptJourneyService {
 readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,root:string,private readonly actor:string){this.runtime=new AgentTaskRuntime(ctx,root,actor)}
 /** Compile a durable plan from a resolved registry route and the individual
 * handoff declarations between its components. Declaration reads only: no
 * navigation, no science, no invented outputs or destinations.
 *
 * Refusal path for an unsupported step: routes are composed only from declared
 * handoffs (surfaceDiscovery.journey), so a discovered route always compiles
 * here; an objective whose last step has no declared handoff never becomes a
 * route at all — the journey lookup returns undefined and the chat falls
 * through to ordinary navigation, never a fabricated plan. The schema's
 * `partial` status is reserved for a resumable partial route (requested step
 * beyond the reachable prefix, labelled and never receipt-complete); no
 * producer exists yet, and none is fabricated here. */
 async plan(args:{routeId:string;mode:'start'|'describe';entry:string;destinations:string[];prompt:string;origin:PromptJourneyOrigin}):Promise<PromptJourneyPlan>{
  const catalogue=await discoverComponents(this.ctx,{availability:'installed'});
  const components=[catalogue.components.find(component=>component.surface?.id===args.entry&&component.contract)];
  for(const id of args.destinations)components.push(catalogue.components.find(component=>component.id===id&&component.contract));
  if(components.some(component=>!component))throw new AgentRuntimeError('The journey route names a component that is not installed with a contract.',422);
  const installed=components as Array<NonNullable<(typeof components)[number]>>;
  const edges:PromptJourneyPlan['origin']['edges']=[];
  for(let index=0;index<installed.length-1;index++){
   const edge=installed[index]!.contract!.continuation?.destinations.find(destination=>destination.component===installed[index+1]!.id);
   if(!edge)throw new AgentRuntimeError('The journey route has no declared handoff between '+installed[index]!.id+' and '+installed[index+1]!.id+'.',422);
   edges.push({id:edge.id,from:installed[index]!.id,to:installed[index+1]!.id,title:edge.title,bindings:{...edge.bindings}});
  }
  const now=new Date().toISOString();
  const steps=installed.map((component,index)=>{
   const edge=index>0?edges[index-1]!:undefined;
   const bindings:Record<string,{step:string;output:string}>={};
   let needs:{output:string;label:string}|undefined;
   if(edge)for(const [input,port] of Object.entries(edge.bindings)){
    bindings[input]={step:stepId(index-1),output:port};
    if(!needs)needs={output:port,label:outputMeaning(installed[index-1],port)??edge.title};
   }
   return {
    id:stepId(index),component:component.id,title:component.contract!.title,purpose:component.contract!.purpose,
    status:args.mode==='describe'?'expected' as const:index===0?'current' as const:Object.keys(bindings).length?'waiting' as const:'ready' as const,
    ...(Object.keys(bindings).length?{bindings}:{}),...(needs?{needs}:{}),
   };
  });
  return {
   id:'PJ-'+contentHash({route:args.routeId,prompt:args.prompt,message:args.origin.messageId}).slice(0,24),
   revision:1,
   status:args.mode==='describe'?'planned':'started',
   origin:{kind:'chatObjective',requestId:args.origin.requestId,routeId:args.routeId,edges,messageId:args.origin.messageId,binding:{...args.origin.binding}},
   prompt:args.prompt,
   ...(args.mode==='start'?{currentStep:steps[0]!.id}:{}),
   steps,createdAt:now,updatedAt:now,
  };
 }
 /** Restore and advance a durable journey from verified native receipts.
 * Reload, tab switch and restart all read through this path. Returns the
 * updated state only when a step position actually changed. */
 async progress(conversationId:string):Promise<{plan?:PromptJourneyPlan;state:AgentTaskState}>{
  const state=await this.runtime.get(conversationId);
  const task=state.tasks.find(item=>item.taskId===state.activeTaskId);
  const plan=task?.promptJourney;
  if(!task||!plan||['completed','partial'].includes(plan.status))return {state};
  const catalogue=await discoverComponents(this.ctx,{availability:'installed'});
  const componentFor=(component:string):ComponentCatalogue['components'][number]|undefined=>catalogue.components.find(item=>item.id===component);
  const facts=new Map<string,StepFacts>();
  // 1. Verify every step's declared outputs against its native receipts.
  for(const step of plan.steps){
   facts.set(step.id,await this.stepFacts(task,step,plan,componentFor).catch(():StepFacts=>({completed:false,reason:'The declared native dependency could not be verified.'})));
  }
  // 2. Derive the honest position: completed steps keep their verified
  // receipt; the first open step is current; later steps are ready only when
  // every declared handoff input holds a verified receipt.
  const derived=structuredClone(plan);
  const openIndex=plan.steps.findIndex((_,index)=>!facts.get(plan.steps[index]!.id)!.completed);
  const verified=new Map<string,string>();
  for(const [index,step] of derived.steps.entries()){
   const fact=facts.get(step.id)!;
   delete step.receipt;delete step.reason;delete step.needs;
   if(fact.completed&&fact.receipt){
    step.status='completed';step.receipt=fact.receipt;
    verified.set(step.id+':'+fact.receipt.output,fact.receipt.revision);
    continue;
   }
   if(index===openIndex){
    step.status=plan.status!=='planned'&&fact.reason?'blocked':plan.status==='planned'?'expected':'current';
    if(step.status==='blocked'&&fact.reason)step.reason=fact.reason;
    continue;
   }
   const inputs=Object.entries(step.bindings??{});
   const missing=inputs.filter(([,binding])=>!verified.has(binding.step+':'+binding.output));
   if(!missing.length){step.status=plan.status==='planned'?'expected':'ready';continue}
   step.status='waiting';
   const [input,binding]=missing[0]!;
   step.needs={output:binding.output,label:outputMeaning(componentFor(plan.steps.find(item=>item.id===binding.step)?.component??''),binding.output)??input};
  }
  const completedCount=derived.steps.filter(step=>step.status==='completed').length;
  derived.status=completedCount===derived.steps.length?'completed':derived.steps.some(step=>step.status==='blocked')?'waiting':plan.status==='planned'?'planned':'started';
  const nextCurrent=derived.status==='completed'||plan.status==='planned'||openIndex<0?undefined:plan.steps[openIndex]!.id;
  if(nextCurrent)derived.currentStep=nextCurrent;else delete derived.currentStep;
  if(contentHash({steps:derived.steps,status:derived.status,currentStep:derived.currentStep})===contentHash({steps:plan.steps,status:plan.status,currentStep:plan.currentStep}))return {state};
  derived.revision=plan.revision+1;derived.updatedAt=new Date().toISOString();
  const fresh=await this.runtime.get(conversationId);
  const freshTask=fresh.tasks.find(item=>item.taskId===state.activeTaskId);
  if(!freshTask?.promptJourney||freshTask.promptJourney.id!==plan.id)return {state};
  try{
   const stored=await this.runtime.storePromptJourney(conversationId,freshTask.taskId,fresh.revision,derived,{key:'progress-'+contentHash({plan:plan.id,revision:plan.revision,status:derived.status}),payload:{plan:plan.id,revision:plan.revision}});
   return {plan:derived,state:stored};
  }catch{
   // A concurrent device may have moved the conversation; the next read
   // re-derives from its current receipts. Never fabricate a position.
   return {state};
  }
 }
 private async stepFacts(task:RuntimeTask,step:PromptJourneyPlan['steps'][number],plan:PromptJourneyPlan,componentFor:(component:string)=>ComponentCatalogue['components'][number]|undefined):Promise<StepFacts>{
  const action=task.actions.filter(candidate=>candidate.adapterId===step.component&&candidate.status!=='cancelled').at(-1);
  const outputs=this.outputsFor(plan,step.component);
  if(!action||!outputs.length)return {completed:false};
  const phase=String(object(action.workingValues.execution).phase);
  if(unstablePhases.includes(phase))return {completed:false,...(step.id===plan.currentStep?{reason:String(object(action.workingValues.execution).error??'The declared native execution has not produced a verified successful result.')}:{})};
  const declaration=componentFor(step.component)?.contract?.continuation;
  const verified:Record<string,{recordId:string;revision:string;recordKind:string}>={};
  for(const output of outputs){
   const found=await this.verifyOutput(action,output,declaration).catch(()=>undefined);
   if(found)verified[output]=found;
  }
  if(Object.keys(verified).length<outputs.length)return {completed:false};
  const output=outputs[0]!,reference=verified[output]!;
  return {completed:true,receipt:{recordId:reference.recordId,revision:reference.revision,recordKind:reference.recordKind,output,draftId:receiptDraft(action)}};
 }
 /** Output ports of this component that a later step binds. A terminal step
 * without bound outputs has nothing for a journey to verify. */
 private outputsFor(plan:PromptJourneyPlan,component:string):string[]{
  const bound=new Set<string>();
  for(const step of plan.steps)for(const binding of Object.values(step.bindings??{})){
   const producer=plan.steps.find(item=>item.id===binding.step);
   if(producer?.component===component)bound.add(binding.output);
  }
  return [...bound];
 }
 /** Verify one declared output against the action's native receipts. Only a
 * saved value at the exact observed revision with current access counts; a
 * queued or failed engine run never satisfies the step. */
 private async verifyOutput(action:RuntimeAction,output:string,declaration:{outputs:Record<string,{schema:string;acceptedPaths:string[]}>}|undefined){
  // An accepted native save receipt is the verification, whatever the
  // surrounding action status is: a pending review later in the flow does not
  // undo an already accepted, exact-revision output.
  const values=object(action.workingValues);
  // 1. Server-verified bound references from the native result.
  const reference=action.boundResult?.references?.[output];
  if(reference){
   const bound=await this.verifyReference(reference.recordId,reference.revision,reference.recordKind);
   if(bound)return bound;
  }
  // 2. Accepted native save receipts, read through the declared acceptedPaths.
  const schema=declaration?.outputs?.[output]?.schema;
  const paths=declaration?.outputs?.[output]?.acceptedPaths??[];
  const receipts=[...(Array.isArray(values.receipts)?values.receipts:[]),values.lastAccepted].filter(Boolean).reverse();
  for(const raw of receipts){
   const result=object(object(raw).result);
   for(const path of paths){
    const found=at({accepted:result},path);
    const ref=object(found);
    if(typeof ref.id==='string'&&(!schema||this.ctx.validator.validate(found,schema).valid))return this.verifyReference(String(ref.id),undefined,ref.type==='record-revision'?'record-revision':undefined);
   }
  }
  // 3. A declared genomics alignment handoff is verified natively against its
  // producing run, artifact and collection. A queued or failed run never
  // qualifies, and the native inspection re-checks access and lineage.
  if(schema===GENOMICS_HANDOFF_SCHEMA+'#/$defs/alignment'){
   const selection=object(action.continuation?.nativeSelection);
   const runId=reference?.recordId??(typeof selection.alignmentRunId==='string'?selection.alignmentRunId:undefined);
   if(!runId)return undefined;
   const run=await this.ctx.store.get(runId);
   if(!run||!token(run))return undefined;
   if(!await this.ctx.authorizationService.canAccess(this.actor,'read',run))return undefined;
   const body=object(run.payload),snapshot=object(body.snapshot);
   if(String(body.status??snapshot.status)!=='succeeded')return undefined;
   const evidence=await alignmentEvidence(this.ctx,this.actor,{runId});
   const port={handoffType:'alignment',runRef:{kind:'record',type:'record-revision',id:runId},artifactRef:{kind:'record',type:'record-revision',id:evidence.producing.artifactId},collectionRef:{kind:'record',type:'record-revision',id:evidence.collectionId}};
   await inspectGenomicsHandoff(this.ctx,this.actor,port);
   return {recordId:runId,revision:token(run)!,recordKind:'analysis-run'};
  }
  return undefined;
 }
 private async verifyReference(recordId:string,revision:string|undefined,recordKind:string|undefined){
  const record=await this.ctx.store.get(recordId);
  if(!record)return undefined;
  const observed=token(record);
  if(!observed||(revision&&observed!==revision))return undefined;
  if(!await this.ctx.authorizationService.canAccess(this.actor,'read',record))return undefined;
  const kind=String(object(record.payload).kind??recordKind??'');
  return {recordId,revision:observed,recordKind:kind||recordKind||''};
 }
}