import type {AppContext} from '../server.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {interactionAdapter,adapterForAction} from './InteractionAdapters.js';
import {MaterialTaskService,type MaterialTaskCompile} from './MaterialTaskService.js';
import {object} from '../revisions/RecordRevisionService.js';
import {LabwareTaskService} from './LabwareTaskService.js';

/** Native adapters own compilation and scientific writes. This dispatcher owns
 * admission/restoration only; adding a declaration never makes an adapter live. */
export interface InteractionHandler {
 start(input:unknown):Promise<unknown>;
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
 constructor(private readonly ctx:AppContext,root:string,actor:string,compile?:MaterialTaskCompile){
  this.runtime=new AgentTaskRuntime(ctx,root,actor);
  this.handlers={'material-acquisition':new MaterialTaskService(ctx,root,actor,compile),'labware-creation':new LabwareTaskService(ctx,root,actor,compile)};
 }
 private async handler(id:string){
  const spec=await interactionAdapter(this.ctx,id),handler=this.handlers[spec.restoration];
  if(!handler)throw new AgentRuntimeError('The declared interaction has no installed native handler.',503);
  return handler;
 }
 async start(raw:unknown){
  const valid=this.ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/interactionStart');
  if(!valid.valid)throw new AgentRuntimeError('Invalid interaction request.',400);
  const {adapterId,input}=raw as {adapterId:string;input:unknown};
  const spec=await interactionAdapter(this.ctx,adapterId);
  if(!this.ctx.validator.validate(input,spec.startInputSchema).valid)throw new AgentRuntimeError('Invalid input for this interaction adapter.',400);
  return (await this.handler(adapterId)).start(input);
 }
 async dispatch(id:string,operation:Exclude<keyof InteractionHandler,'start'>,input?:unknown){
  const state=await this.runtime.get(id),task=state.tasks.find(task=>task.taskId===state.activeTaskId);
  if(!task)throw new AgentRuntimeError('This conversation has no active interaction.');
  const requested=object(input).actionId;
  const action=task.actions.find(action=>action.actionId===(requested??task.currentActionId))??(!requested?task.actions.at(-1):undefined);
  if(!action)throw new AgentRuntimeError('This interaction is no longer available.');
  const adapterId=action.adapterId??await adapterForAction(this.ctx,action.capabilityId,action.surfaceId);
  if(!adapterId)throw new AgentRuntimeError('This interaction has no installed adapter.',422);
  const handler=await this.handler(adapterId);
  return handler[operation](id,input);
 }
}
