import type {AppContext} from '../server.js';
import {join} from 'node:path';
import type {AgentResult,JourneyCheckpointRef} from '../ai/types.js';
import {PendingIntentStore} from '../ai-threads/PendingIntentStore.js';
import {restoreCheckpoint} from '../compiler/journey/checkpointRestoreCheck.js';
import {object,token} from '../revisions/RecordRevisionService.js';
import {withFileLock} from '../repo/withFileLock.js';
import {loadDefaultSurfacesRegistry} from '../surfaces/surfaces.js';
import {AgentRuntimeError,AgentTaskRuntime} from './AgentTaskRuntime.js';
import {hasNativeTaskProposal,publishChatTurn} from './ChatTaskDelivery.js';
import {verifyInteractionReferences} from './InteractionAdapters.js';
import type {AgentTaskState} from './types.js';

/** Projection is a controller decision, independent of a page's save callback. */
export function projectAgentTask(ctx:Pick<AppContext,'schemaDir'>,state:AgentTaskState){
 const task=state.tasks.find(task=>task.taskId===state.activeTaskId)??state.tasks.at(-1);
 if(!task)throw new AgentRuntimeError('This conversation has no task.',404);
 const action=task.actions.find(action=>action.actionId===task.currentActionId);
 let route=String(task.context.originRoute??'');
 if(action&&['pending','saving'].includes(action.status)){
  const surface=loadDefaultSurfacesRegistry(ctx.schemaDir).get(action.surfaceId);
  if(!surface)throw new AgentRuntimeError('The interaction surface is no longer registered.',422);
  route=surface.path;
 }
 if(!route.startsWith('/')||route.startsWith('//'))throw new AgentRuntimeError('The original working surface is unavailable.');
 const url=new URL(route,'http://task.invalid');
 url.searchParams.delete('agentAction');
 url.searchParams.set('agentConversation',state.conversationId);url.searchParams.set('agentTask',task.taskId);
 if(action&&['pending','saving'].includes(action.status)){url.searchParams.set('agentAction',action.actionId);url.searchParams.set('prefillName',String(action.input.query??task.context.query??''))}
 const latestTurn=task.turns?.at(-1),native=task.actions.filter(item=>!item.parent&&item.continuation).at(-1);
 // A follow-up on a pending form is dialogue. A returned native result is the
 // actionable delivery; a later root revision supersedes its earlier preview.
 const turnIsLatest=latestTurn?.delivery&&(!native||(latestTurn.finishedAt??'')>native.updatedAt);
 const proposalTurn=[...(task.chatTurn?[task.chatTurn]:[]),...(task.turns??[])].filter(turn=>turn.mode!=='dialogue'&&turn.delivery).at(-1);
 const proposal=native&&native.updatedAt>=(proposalTurn?.finishedAt??'')?native.continuation:proposalTurn?.delivery;
 const delivery=action&&latestTurn?.actionId===action.actionId&&latestTurn.mode==='dialogue'?latestTurn.delivery:!action?(turnIsLatest?latestTurn!.delivery:proposal):undefined;
 const mode=delivery===latestTurn?.delivery?latestTurn?.mode??'preview':'preview';
 const awaiting=proposal&&(hasNativeTaskProposal(proposal.result as AgentResult)||Boolean((proposal.result as AgentResult).clarificationRequests?.length||(proposal.result as AgentResult).sequenceProposal));
 const turnPurpose=action||latestTurn?.phase==='compiling'||task.chatTurn?.phase==='compiling'?'continue':awaiting?'revise':'new-task';
 return {state,projection:{route:url.pathname+url.search+url.hash,originRoute:String(task.context.originRoute),binding:state.binding,taskId:task.taskId,turnPurpose,...(delivery?{delivery:{payload:delivery,mode}}:{}),...(!action&&mode==='dialogue'&&proposal?{proposal}:{})}};
}

/** Shared restoration for chat and surface adapters. This reconciles metadata
 * from saved scientific evidence; it never writes scientific records. */
export async function readAgentTask(ctx:AppContext,root:string,actor:string,id:string){
 const runtime=new AgentTaskRuntime(ctx,root,actor);
 await runtime.get(id); // Validate actor-scoped identity before constructing the lock path.
 return withFileLock(join(root,'_tasks',actor,`${id}.flow.lock`),async()=>{
  let state=await runtime.get(id);
  const projection=projectAgentTask(ctx,state).projection;
  const task=state.tasks.find(task=>task.taskId===state.activeTaskId),delivery=projection.proposal??projection.delivery?.payload;
  const read=async(recordId:string)=>{
   const record=await ctx.store.get(recordId);
   if(!record)throw new AgentRuntimeError('A task source is unavailable.');
   if(!await ctx.authorizationService.canAccess(actor,'read',record))throw new AgentRuntimeError('Task source access denied.',403);
   return record;
  };
  if(task?.status==='active'&&delivery){
   const result=delivery.result as AgentResult,events=result.events??[],ref=task.context.checkpoint as unknown as JourneyCheckpointRef|undefined;
   const sourceAction=task.actions.find(action=>action.continuation?.deliveryId===delivery.deliveryId);
   if(sourceAction?.boundResult)await verifyInteractionReferences(ctx,actor,sourceAction.boundResult);
   const parked=ref?await new PendingIntentStore({rootDir:root,userId:actor,endpoint:ref.endpoint,threadId:ref.threadId,...(ref.scope?{scope:ref.scope}:{}),originCheck:checkpoint=>restoreCheckpoint(checkpoint,ctx.store)}).load(ref.checkpointId):null;
   const graphId=object(parked?.restoration_state.context??task.context.editorContext).eventGraphId;
   if(events.length&&typeof graphId==='string'){
    const graph=await read(graphId),saved=object(graph.payload).events;
    if(Array.isArray(saved)&&events.every(event=>saved.some(candidate=>object(candidate).eventId===event.eventId)))state=(await runtime.command(id,{commandId:`reconciled-${task.taskId}`,expectedRevision:state.revision,command:{type:'complete-task',taskId:task.taskId,summary:'The continued proposal is present in the saved event graph.'}})).state;
   }
   if(state.activeTaskId&&hasNativeTaskProposal(result)&&task.chatTurn&&!task.currentActionId){
    const turn=task.turns?.find(turn=>turn.delivery?.deliveryId===delivery.deliveryId)??(!task.actions.length?task.chatTurn:undefined);
    for(const source of turn?.sources??[])if(token(await read(source.recordId))!==source.revision)throw new AgentRuntimeError('The original working records changed. Resend the request against their current state.');
   }
  }
  if(task){if(task.chatTurn)await publishChatTurn(root,actor,state,task.taskId,task.chatTurn.messageId);for(const turn of task.turns??[])await publishChatTurn(root,actor,state,task.taskId,turn.messageId)}
  return projectAgentTask(ctx,state);
 });
}
