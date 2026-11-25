import {readJourneyView} from '../journeys/JourneyViewService.js';
import {taskJourneyDefinition} from '../journeys/TaskJourneyDefinition.js';
import type {AppContext} from '../server.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {interactionAdapter,adapterForAction} from './InteractionAdapters.js';
import type {MaterialTaskCompile} from './MaterialTaskService.js';
import {object} from '../revisions/RecordRevisionService.js';
import {interactionHandlers} from './InteractionHandlers.js';
import {readAgentTask} from './TaskProjection.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {nativeProposalContract,validateNativeProposalRequest,NATIVE_AI_PROFILE,NATIVE_CONTEXT_SCHEMA} from './NativeProposal.js';

/** Native adapters own compilation and scientific writes. This dispatcher owns
 * admission/restoration only; adding a declaration never makes an adapter live. */
export interface InteractionHandler {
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
 async chatContext(id:string){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===task.currentActionId);
  if(!action?.adapterId)return null;
  const handler=await this.handler(action.adapterId),spec=await interactionAdapter(this.ctx,action.adapterId),definition=taskJourneyDefinition(task!);
  const native=handler.chatContext?await handler.chatContext(id):{fields:object(action.workingValues.fields),review:action.review??null};
  if(spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE&&!this.ctx.validator.validate(native,NATIVE_CONTEXT_SCHEMA).valid)throw new AgentRuntimeError('The component is missing required native evidence fields.',503);
  if(spec.discovery?.aiContext&&!this.ctx.validator.validate(native,spec.discovery.aiContext.schema).valid)throw new AgentRuntimeError('The component AI evidence snapshot does not match its declared contract.',503);
  return native||definition?{component:action.adapterId,...native,...(definition?{journey:await readJourneyView(this.ctx,this.root,this.actor,definition,{conversationId:id,taskId:task!.taskId})}:{})}:null;
 }
 async chatReadTools(id:string,snapshot?:Record<string,unknown>){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId),action=task?.actions.find(action=>action.actionId===task.currentActionId);
  if(!action?.adapterId)return null;
  const spec=await interactionAdapter(this.ctx,action.adapterId),declared=spec.discovery?.aiContext?.readTools??[];
  const strict=spec.discovery?.conformanceProfile===NATIVE_AI_PROFILE;
  if(!declared.length&&!strict)return null;
  const tools=await (await this.handler(action.adapterId)).chatReadTools?.(id,snapshot)??null;
  if(strict&&!tools)throw new AgentRuntimeError('The component has no current-source verifier.',503);
  if(tools&&typeof tools.verifyCurrent!=='function')throw new AgentRuntimeError('The component has no native inspection source verifier.',503);
  if(tools&&(new Set(tools.definitions.map(tool=>tool.function.name)).size!==tools.definitions.length||tools.definitions.some(tool=>tool.function.name==='agent_intent')))throw new AgentRuntimeError('The component inspection tool names conflict with native proposal transport.',503);
  if(tools?.definitions.some(tool=>!declared.some(item=>item.name===tool.function.name)))throw new AgentRuntimeError('The component offered an undeclared AI inspection tool.',503);
  return tools?{definitions:tools.definitions,verifyCurrent:()=>tools.verifyCurrent(),execute:async(name:string,args:Record<string,unknown>)=>{
   const definition=tools.definitions.find(tool=>tool.function.name===name);
   if(!definition||!this.ctx.validator.validateWithSchema(args,definition.function.parameters).valid)throw new AgentRuntimeError('Invalid arguments for the declared native inspection tool.',400);
   return tools.execute(name,args);
  }}:null;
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
 async dispatch(id:string,operation:Exclude<keyof InteractionHandler,'start'|'startPorts'|'chatReadTools'>,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(t=>t.taskId===state.activeTaskId);
  if(task?.composition?.status==='running'){const {CompositionService}=await import('./CompositionService.js');return new CompositionService(this.ctx,this.root,this.actor,this.compile).dispatch(id,operation,input);}
  return this.nativeDispatch(id,operation,input);
 }
 async nativeDispatch(id:string,operation:Exclude<keyof InteractionHandler,'start'|'startPorts'|'chatReadTools'>,input?:unknown){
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
