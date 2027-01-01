import {AiThreadStore} from '../ai-threads/AiThreadStore.js';
import {object} from '../revisions/RecordRevisionService.js';
import type {AgentTaskState} from './types.js';
import type {AgentResult} from '../ai/types.js';

export const hasNativeTaskProposal=(result:AgentResult)=>Boolean(result.workstateProposal||result.gcReviewProposal||result.runExecutionProposal||result.protocolMethodProposal||result.events?.length||result.labwareAdditions?.length||result.recordCreations?.length);

/** Repairable publication: the stored response is the delivery authority. */
export async function publishChatTurn(root:string,actor:string,state:AgentTaskState,taskId:string,messageId?:string){
 const task=state.tasks.find(task=>task.taskId===taskId),turn=messageId?(task?.chatTurn?.messageId===messageId?task.chatTurn:task?.turns?.find(item=>item.messageId===messageId)):(task?.turns?.at(-1)??task?.chatTurn);
 if(!task||!turn)return;
 const store=new AiThreadStore({rootDir:root}),binding=state.binding;
 const metadata=object(object(object(task.context.editorContext).journeyThread).messageMetadata);
 const designAnswers=turn.answers?.filter(answer=>/^cll-[a-f0-9]{64}-/.test(answer.requestId));
 await store.append(actor,binding.endpoint,{
   idempotencyKey:turn.messageId,
   message:{role:'user',content:turn.prompt??task.prompt,metadata:{
     ...(turn.purpose?{}:metadata),
     ...(designAnswers?.length?{clarificationAnswers:designAnswers.map(({requestId,value})=>({requestId,value,label:value}))}:{}),
     clarificationTurnId:turn.messageId,
   }},
 },binding.scope,binding.threadId);
 const delivery=turn.delivery;if(!delivery)return;
 const result=delivery.result;
 await store.append(actor,binding.endpoint,{idempotencyKey:delivery.deliveryId,message:{role:'assistant',content:result.error||(result.cllDesign && result.notes?.join('\n'))||result.clarificationNeeded||result.clarification?.prompt||result.clarificationRequests?.[0]?.prompt||result.notes?.join('\n')||'The request is ready for review.',metadata:{...result,clarificationTurnId:delivery.deliveryId,agentTaskDelivery:delivery.deliveryId,...(result.sequenceProposal?{sequenceProposalRequest:task.prompt}:{})}}},binding.scope,binding.threadId);
}
