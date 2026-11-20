import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {AgentEvent,AgentResult,EditorContext,JourneyCheckpointRef} from '../ai/types.js';
import type {AiSurface} from '../ai/systemPrompt.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {contentHash,object,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {projectAgentTask,readAgentTask} from './TaskProjection.js';
import {publishChatTurn,hasNativeTaskProposal} from './ChatTaskDelivery.js';
import type {ConversationBinding,RuntimeTask} from './types.js';

export class ChatTaskService {
 constructor(private readonly ctx:AppContext,private readonly root:string){}
 async attach(actor:string,binding:ConversationBinding){
  const state=await new AgentTaskRuntime(this.ctx,this.root,actor).attach({binding});
  return state.activeTaskId?readAgentTask(this.ctx,this.root,actor,state.conversationId):null;
 }
 async run(actor:string,prompt:string,surface:AiSurface,context:EditorContext,execute:()=>Promise<AgentResult>,emit:(event:AgentEvent)=>void):Promise<AgentResult>{
  const thread=context.journeyThread;
  // Older callers retain their existing contract; the native return controller
  // already owns legacy receipt delivery and must not be replaced by a new turn.
  if(!thread||context.materialReturn||context.journeyReturn)return execute();
  const runtime=new AgentTaskRuntime(this.ctx,this.root,actor);
  let state=await runtime.attach({binding:{endpoint:thread.endpoint,threadId:thread.threadId,...(thread.scope?{scope:thread.scope}:{})}});
  const policy=parse(await readFile(new URL('../../../config/agent/chat-task.yaml',import.meta.url),'utf8')) as {sourceContextFields:string[]};
  const valid=this.ctx.validator.validate(policy,'https://computable-lab.com/schema/computable-lab/workflow/agent-task-runtime.schema.yaml#/$defs/chatPolicy');
  if(!valid.valid)throw new AgentRuntimeError('The chat task policy is unavailable.',503);
  const sources:NonNullable<RuntimeTask['chatTurn']>['sources']=[];
  for(const field of policy.sourceContextFields){
   const id=object(context)[field];if(typeof id!=='string'||!id)continue;
   const record=await this.ctx.store.get(id),revision=record&&token(record);
   if(!record||!revision)throw new AgentRuntimeError(`The original working record ${id} is unavailable.`);
   if(!await this.ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError(`Original working record access denied: ${id}.`,403);
   sources.push({recordId:id,revision});
  }
  const origin=new URL(thread.originRoute,'http://task.invalid');
  if(!thread.originRoute.startsWith('/')||thread.originRoute.startsWith('//'))throw new AgentRuntimeError('The original working surface is unavailable.');
  origin.searchParams.delete('agentConversation');origin.searchParams.delete('agentTask');
  const requestId=`chat-${contentHash(thread.messageId)}`;
  const begin=()=>runtime.beginChat(state.conversationId,{requestId,prompt,context:{originRoute:origin.pathname+origin.search+origin.hash,surface,editorContext:structuredClone(context)},turn:{messageId:thread.messageId,requestHash:contentHash({prompt,surface,context}),phase:'compiling',sources}});
  state=await withFileLock(join(this.root,'_tasks',actor,`${state.conversationId}.flow.lock`),begin);
  emit({type:'agent_task',view:projectAgentTask(this.ctx,state)});
  const task=state.tasks.find(task=>task.requestId===requestId)!;
  // Separate from the flow lock: reads and newer turns remain responsive while
  // inference runs, but duplicate HTTP calls cannot execute the same turn twice.
  return withFileLock(join(this.root,'_tasks',actor,`${state.conversationId}.${task.taskId}.run.lock`),async()=>{
   state=await runtime.get(state.conversationId);
   if(state.activeTaskId!==task.taskId)throw new AgentRuntimeError('This chat request was superseded.');
   let current=state.tasks.find(item=>item.taskId===task.taskId)!;
   await publishChatTurn(this.root,actor,state,task.taskId);
   let failure:unknown;
   if(!current.chatTurn?.delivery){
    let result:AgentResult;
    try{
     result=await execute();
     if(hasNativeTaskProposal(result))await this.checkSources(actor,current);
    }catch(error){failure=error;result={success:false,events:[],notes:[],error:(error as Error).message}}
    const checkpoint=result.clarificationRequests?.find(request=>request.kind==='material'&&request.pendingCheckpoint)?.pendingCheckpoint;
    const parked=checkpoint?await this.parked(actor,checkpoint):null;
    if(parked&&parked.request_anchor.message_id!==thread.messageId)throw new AgentRuntimeError('The material checkpoint belongs to a different instruction.');
    const patch=checkpoint?{checkpoint,query:result.clarificationRequests?.find(request=>request.pendingCheckpoint===checkpoint)?.query??''}:{};
    state=await runtime.finishChat(state.conversationId,task.taskId,{deliveryId:thread.messageId+'-reply',prompt,result},patch,parked?object(parked.restoration_state.held_intent):undefined);
    current=state.tasks.find(item=>item.taskId===task.taskId)!;
   }
   if(current.chatTurn?.delivery&&hasNativeTaskProposal(current.chatTurn.delivery.result)&&!current.actions.length)await this.checkSources(actor,current);
   await publishChatTurn(this.root,actor,state,current.taskId);
   emit({type:'agent_task',view:projectAgentTask(this.ctx,state)});
   if(failure)throw failure;
   return current.chatTurn!.delivery!.result;
  });
 }
 private async checkSources(actor:string,task:RuntimeTask){
  for(const source of task.chatTurn?.sources??[]){
   const record=await this.ctx.store.get(source.recordId);
   if(!record||token(record)!==source.revision)throw new AgentRuntimeError('The original working records changed while the request was running. Resend it against their current state.');
   if(!await this.ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Original working record access denied.',403);
  }
 }
 private parked(actor:string,ref:JourneyCheckpointRef){return new PendingIntentStore({rootDir:this.root,userId:actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{})}).load(ref.checkpointId)}
}
