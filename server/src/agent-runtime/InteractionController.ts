import {readJourneyView} from '../journeys/JourneyViewService.js';
import {taskJourneyDefinition} from '../journeys/TaskJourneyDefinition.js';
import type {AppContext} from '../server.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {interactionAdapter,adapterForAction,type InteractionAdapter} from './InteractionAdapters.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {object} from '../revisions/RecordRevisionService.js';
import {interactionHandlers} from './InteractionHandlers.js';
import {readAgentTask} from './TaskProjection.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {nativeProposalContract,validateNativeProposalRequest,NATIVE_AI_PROFILE,NATIVE_CONTEXT_SCHEMA} from './NativeProposal.js';
import {inspectComponentContinuation,readContinuationSource,CONTINUATION_SCHEMA,type ContinuationNativeOwner,type ComponentLifecycle} from './ComponentContinuation.js';
import {discoverComponents} from './ComponentCatalogue.js';
import type {NativeReadTools} from '../ai/NativeReadTools.js';
import type {RuntimeTask,RuntimeAction} from './types.js';

/** Native adapters own compilation and scientific writes. This dispatcher owns
 * admission/restoration only; adding a declaration never makes an adapter live. */
export interface InteractionHandler extends ContinuationNativeOwner {
 chatReadTools?(id:string,snapshot?:Record<string,unknown>):Promise<import('../ai/NativeReadTools.js').NativeReadTools|null>;
 revise?(id:string,input:unknown):Promise<unknown>;
 chatContext?(id:string):Promise<Record<string,unknown>>;
 restoreRead?(id:string):Promise<unknown>;
 start(input:unknown):Promise<unknown>;
 startPorts?(input:Record<string,unknown>):Promise<unknown>;
 compileReview?(conversationId:string,input:unknown):Promise<unknown>;
 reject?(conversationId:string,input:unknown):Promise<unknown>;
 review(conversationId:string):Promise<unknown>;
 update(conversationId:string,input:unknown):Promise<unknown>;
 select(conversationId:string,input:unknown):Promise<unknown>;
 save(conversationId:string,input:unknown):Promise<unknown>;
 advance(conversationId:string,input:unknown):Promise<unknown>;
 dependency(conversationId:string,input:unknown):Promise<unknown>;
}
export type InteractionOperation=Exclude<keyof InteractionHandler,'start'|'startPorts'|'chatReadTools'|'verifyReusableOutput'|'inspectEntry'>;
export class InteractionController {
 private readonly handlers:Record<string,InteractionHandler>;
 private readonly runtime:AgentTaskRuntime;
 constructor(private readonly ctx:AppContext,private readonly root:string,private readonly actor:string,private readonly compile?:MaterialTaskCompile){
  this.runtime=new AgentTaskRuntime(ctx,root,actor);
  this.handlers=Object.fromEntries(Object.entries(interactionHandlers).map(([id,factory])=>[id,factory(ctx,root,actor,compile)]));
 }
 private async handler(id:string){
  const spec=await interactionAdapter(this.ctx,id),handler=this.handlers[spec.restoration];
  if(!handler)throw new AgentRuntimeError('The declared interaction has no installed native handler.',503);
  return handler;
 }
 async nativeProposalContract(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId);
  return action?.adapterId?nativeProposalContract(this.ctx,action.adapterId,await interactionAdapter(this.ctx,action.adapterId)):null;
 }
 private async continuation(id:string,task:RuntimeTask,action:RuntimeAction,spec:InteractionAdapter,owner:InteractionHandler,activePosition?:{taskId:string|null;actionId:string|null}){
  const catalogue=spec.discovery?.continuation?await discoverComponents(this.ctx):{components:[]};
  const current=catalogue.components.find(component=>component.id===action.adapterId);
  if(spec.discovery?.continuation&&(!current?.availability.installed||contentHash(current.contract?.continuation)!==contentHash(spec.discovery.continuation)))throw new AgentRuntimeError('The native continuation changed while this request was being prepared. Read its current state.',409);
  return inspectComponentContinuation({ctx:this.ctx,actor:this.actor,conversationId:id,task,action,spec,catalogue,owner,...(activePosition?{activePosition}:{}),destinationOwner:component=>{
   const restoration=catalogue.components.find(c=>c.id===component)?.restoration;
   return restoration&&Object.hasOwn(this.handlers,restoration)?this.handlers[restoration]:undefined;
  }});
 }
 /** Explicit read-only access to a producer, including a consumed action.
  * Inspection never changes the active task/owner or restores a working form. */
 async continuationContext(id:string,source:{taskId:string;actionId:string}){
  if(!this.ctx.validator.validateWithSchema(source,{type:'object',additionalProperties:false,required:['taskId','actionId'],properties:{taskId:{type:'string',minLength:1},actionId:{type:'string',minLength:1}}}).valid)throw new AgentRuntimeError('Choose an exact producer task and action.',400);
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===source.taskId),action=task?.actions.find(a=>a.actionId===source.actionId),active=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(!task||!action?.adapterId)throw new AgentRuntimeError('The producer is unavailable in this conversation.',404);
  const spec=await interactionAdapter(this.ctx,action.adapterId);
  return this.continuation(id,task,action,spec,this.handlers[spec.restoration]!,{taskId:state.activeTaskId??null,actionId:active?.currentActionId??null});
 }
 async chatContext(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===task.currentActionId);
  if(!action?.adapterId)return null;
  const spec=await interactionAdapter(this.ctx,action.adapterId),handler=this.handlers[spec.restoration]!,definition=taskJourneyDefinition(task!);
  const native=handler.chatContext?await handler.chatContext(id):{fields:object(action.workingValues.fields),review:action.review??null};
  if(spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE&&!this.ctx.validator.validate(native,NATIVE_CONTEXT_SCHEMA).valid)throw new AgentRuntimeError('The component is missing required native evidence fields.',503);
  if(spec.discovery?.aiContext&&!this.ctx.validator.validate(native,spec.discovery.aiContext.schema).valid)throw new AgentRuntimeError('The component AI evidence snapshot does not match its declared contract.',503);
  const lifecycle=await this.continuation(id,task!,action,spec,handler);
  return {component:action.adapterId,...native,lifecycle,...(native.modelContext?{modelContext:{...object(native.modelContext),lifecycle}}:{}),...(definition?{journey:await readJourneyView(this.ctx,this.root,this.actor,definition,{conversationId:id,taskId:task!.taskId})}:{})};
 }
 async chatReadTools(id:string,snapshot?:Record<string,unknown>){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===task.currentActionId);
  if(!action?.adapterId)return null;
  const spec=await interactionAdapter(this.ctx,action.adapterId),declared=spec.discovery?.aiContext?.readTools??[];
  const strict=spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE;
  if(!declared.length&&!strict&&!spec.discovery?.continuation)return null;
  const handler=this.handlers[spec.restoration]!,tools=await handler.chatReadTools?.(id,snapshot)??null;
  if(strict&&!tools)throw new AgentRuntimeError('The component has no current-source verifier.',503);
  if(tools&&typeof tools.verifyCurrent!=='function')throw new AgentRuntimeError('The component has no native inspection source verifier.',503);
  if(tools&&(new Set(tools.definitions.map(tool=>tool.function.name)).size!==tools.definitions.length||tools.definitions.some(tool=>tool.function.name==='agent_intent')))throw new AgentRuntimeError('The component inspection tool names conflict with native proposal transport.',503);
  if(tools?.definitions.some(tool=>!declared.some(item=>item.name===tool.function.name)))throw new AgentRuntimeError('The component offered an undeclared AI inspection tool.',503);
  const nativeTools:NativeReadTools|null=tools?{definitions:tools.definitions,verifyCurrent:()=>tools.verifyCurrent(),execute:async(name:string,args:Record<string,unknown>)=>{
   const definition=tools.definitions.find(tool=>tool.function.name===name);
   if(!definition||!this.ctx.validator.validateWithSchema(args,definition.function.parameters).valid)throw new AgentRuntimeError('Invalid arguments for the declared native inspection tool.',400);
   return tools.execute(name,args);
  }}:null;
  if(!spec.discovery?.continuation)return nativeTools;
  const initial=snapshot??await this.chatContext(id),lifecycle=object(initial?.lifecycle) as unknown as ComponentLifecycle;
  if(!this.ctx.validator.validate(lifecycle,CONTINUATION_SCHEMA+'#/$defs/snapshot').valid)throw new AgentRuntimeError('Read the current native lifecycle context before continuation inspection.',409);
  const inspectDefinition={type:'function' as const,function:{name:'inspect_component_continuation',description:'Read verified saved outputs, destination readiness, or one declared destination contract. Never navigates, accepts, saves or executes.',parameters:{type:'object',additionalProperties:false,required:['section'],properties:{section:{enum:['completion','destinations','destination']},destination:{type:'string'}},allOf:[{if:{properties:{section:{const:'destination'}}},then:{required:['destination']}}]}}};
  if(nativeTools?.definitions.some(d=>d.function.name===inspectDefinition.function.name))throw new AgentRuntimeError('Native inspection conflicts with the shared continuation tool.',503);
  const verifyCurrent=async()=>{
   await nativeTools?.verifyCurrent();
   const fresh=await this.runtime.get(id),current=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId),selected=current?.actions.find(a=>a.actionId===current.currentActionId);
   if(current?.taskId!==task!.taskId||selected?.actionId!==action.actionId)throw new AgentRuntimeError('The native continuation changed while this request was being prepared. Read its current state.',409);
   const acl=await this.ctx.authorizationService.buildAclSnapshot();
   for(const source of [...Object.values(lifecycle.acceptedOutputs).flatMap(o=>o.sources??[]),...lifecycle.destinations.flatMap(d=>d.sources)])await readContinuationSource(this.ctx,this.actor,source.recordId,source.revision,acl);
   const refreshed=await this.continuation(id,current!,selected!,spec,handler);
   if(contentHash(refreshed)!==contentHash(lifecycle))throw new AgentRuntimeError('Continuation readiness changed while this request was being prepared. Read its current state.',409);
  };
  return {definitions:[...(nativeTools?.definitions??[]),inspectDefinition],verifyCurrent,execute:async(name:string,args:Record<string,unknown>)=>{
   if(name!==inspectDefinition.function.name){if(!nativeTools)throw new AgentRuntimeError('Choose a declared native inspection tool.',400);await verifyCurrent();return nativeTools.execute(name,args)}
   if(!this.ctx.validator.validateWithSchema(args,inspectDefinition.function.parameters).valid)throw new AgentRuntimeError('Invalid continuation inspection arguments.',400);
   await verifyCurrent();
   if(args.section==='completion')return {pendingReview:lifecycle.pendingReview,acceptedOutputs:lifecycle.acceptedOutputs,completion:lifecycle.completion,execution:lifecycle.execution,position:lifecycle.position};
   if(args.section==='destinations')return lifecycle.destinations;
   const destination=lifecycle.destinations.find(d=>d.id===args.destination);
   if(!destination)throw new AgentRuntimeError('Choose a declared destination.',400);
   const catalogue=await discoverComponents(this.ctx,{componentId:destination.component});
   await verifyCurrent();return {readiness:destination,component:catalogue.components[0]??null};
  }};
 }
 async get(id:string):Promise<Awaited<ReturnType<typeof readAgentTask>>>{
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running'){const {CompositionService}=await import('./CompositionService.js');return new CompositionService(this.ctx,this.root,this.actor,this.compile).get(id);}
  const action=task?.actions.find(action=>action.actionId===task.currentActionId);if(action?.adapterId){const spec=await interactionAdapter(this.ctx,action.adapterId),handler=this.handlers[spec.restoration];if(handler?.restoreRead){try{return await handler.restoreRead(id) as Awaited<ReturnType<typeof readAgentTask>>}catch(error){
    // A save can finish while this reader waits for the owner's flow lock.
    // Restore the new current owner, rather than report the old owner's scope error.
    const fresh=await this.runtime.get(id),current=fresh.tasks.find(t=>t.taskId===fresh.activeTaskId);
    if(fresh.activeTaskId!==state.activeTaskId||current?.currentActionId!==task?.currentActionId)return this.get(id);
    throw error;
   }}}
  return readAgentTask(this.ctx,this.root,this.actor,id);
 }
 async start(raw:unknown){
  const checked=this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/interactionStart');if(!checked.valid)throw new AgentRuntimeError('Invalid interaction request.',400);
  const {adapterId,input}=raw as {adapterId:string;input:Record<string,unknown>},checkpoint=object(input.checkpoint);
  if(checkpoint.endpoint&&checkpoint.threadId){
   const state=await this.runtime.attach({binding:{endpoint:checkpoint.endpoint,threadId:checkpoint.threadId,...(checkpoint.scope?{scope:checkpoint.scope}:{})}}),task=state.tasks.find(t=>t.taskId===state.activeTaskId),plan=task?.composition;
   if(plan?.status==='blocked'&&!task?.currentActionId&&plan.steps.every(step=>step.status==='pending'&&!step.result)){
    // A failed, unstarted planner proposal cannot veto an explicit native door.
    // Native admission still validates its original checkpoint and source scope.
    await this.runtime.rejectComposition(state.conversationId,task!.taskId,state.revision,{key:'native-door-'+contentHash({plan:plan.id,raw}),payload:raw});
    return this.nativeStart(raw);
   }
   if(plan&&['proposed','running','blocked'].includes(plan.status)){
    const step=plan.steps.find(s=>s.id===(plan.currentStep??plan.steps[0]?.id));
    if(!step||step.component!==adapterId||contentHash(step.origin)!==contentHash(input))throw new AgentRuntimeError('Use the compiled journey to continue the next planned interaction.');
    const {CompositionService}=await import('./CompositionService.js'),service=new CompositionService(this.ctx,this.root,this.actor,this.compile);
    if(plan.status==='running')return service.get(state.conversationId);
    return service.start(state.conversationId,{taskId:task!.taskId,expectedRevision:state.revision,commandId:'door-'+plan.reviewHash,reviewHash:plan.reviewHash});
   }
  }
  return this.nativeStart(raw);
 }
 async startPorts(adapterId:string,ports:Record<string,unknown>){const handler=await this.handler(adapterId);if(!handler.startPorts)throw new AgentRuntimeError('This adapter has no native composition input owner.',422);return handler.startPorts(ports);}
 async nativeStart(raw:unknown){
  const valid=this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/interactionStart');
  if(!valid.valid)throw new AgentRuntimeError('Invalid interaction request.',400);
  const {adapterId,input}=raw as {adapterId:string;input:unknown};
  const spec=await interactionAdapter(this.ctx,adapterId);
  if(!this.ctx.validator.validate(input,spec.startInputSchema).valid)throw new AgentRuntimeError('Invalid input for this interaction adapter.',400);
  return (await this.handler(adapterId)).start(input);
 }
 async dispatch(id:string,operation:InteractionOperation,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running'){const {CompositionService}=await import('./CompositionService.js');return new CompositionService(this.ctx,this.root,this.actor,this.compile).dispatch(id,operation,input);}
  return this.nativeDispatch(id,operation,input);
 }
 async nativeDispatch(id:string,operation:InteractionOperation,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===(operation==='revise'?object(input).taskId:state.activeTaskId));
  if(!task)throw new AgentRuntimeError('This conversation has no active interaction.');
  const requested=object(input).actionId;
  const action=task.actions.find(action=>action.actionId===(requested??task.currentActionId))??(!requested?task.actions.at(-1):undefined);
  if(!action)throw new AgentRuntimeError('This interaction is no longer available.');
  const adapterId=action.adapterId??await adapterForAction(this.ctx,action.capabilityId,action.surfaceId);
  if(!adapterId)throw new AgentRuntimeError('This interaction has no installed adapter.',422);
  const handler=await this.handler(adapterId);
  if(operation==='compileReview'){
   const spec=await interactionAdapter(this.ctx,adapterId);
   if(spec.discovery?.nativeProposal)validateNativeProposalRequest(this.ctx,spec,state,task,action,input);
  }
  const method=handler[operation];if(!method)throw new AgentRuntimeError('This operation is not owned by the native interaction.',422);return method.call(handler,id,input);
 }
}
