import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash} from '../revisions/RecordRevisionService.js';
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js';
import {taskRoot} from '../agent-runtime/WorkspaceTaskEntry.js';
import {readAgentTask} from '../agent-runtime/TaskProjection.js';
interface NativeDraft {id:string;revision:number;status:string;input:{adapter:string;intent:Record<string,unknown>;taskOwner?:{conversationId:string;taskId:string}};compiled:{reviewHash:string;result:Record<string,unknown>}}
async function owner(ctx:AppContext,actor:string,draft:Pick<NativeDraft,'input'>){
 const spec=(parse(readFileSync(new URL('../../../config/drafting/adapters.yaml',import.meta.url),'utf8')).adapters as Record<string,{chatTask?:{proposalField:string;matchFields:string[]}}>)[draft.input.adapter]?.chatTask;
 const binding=draft.input.taskOwner;if(!spec||!binding)return;
 const runtime=new AgentTaskRuntime(ctx,taskRoot(ctx),actor),state=await runtime.get(binding.conversationId),task=state.tasks.find(task=>task.taskId===binding.taskId);
 if(!task||task.currentActionId||state.activeTaskId&&state.activeTaskId!==task.taskId)return;
 const delivery=task.turns?.filter(turn=>turn.mode!=='dialogue'&&turn.delivery).at(-1)?.delivery??task.chatTurn?.delivery,proposal=object(object(delivery?.result)[spec.proposalField]);
 if(!delivery||!spec.matchFields.every(key=>contentHash(proposal[key])===contentHash(draft.input.intent[key])))return;
 return {binding,runtime,state,task,delivery};
}
/** One server identity per controller delivery, including concurrent clients.
 * A repeated delivery restores the latest scientist review instead of replacing it. */
export async function nativeTaskDraftId(ctx:AppContext,actor:string,input:NativeDraft['input']){
 const owned=await owner(ctx,actor,{input});if(!owned)return;
 const review=object(owned.task.context.nativeReview);
 if(review.deliveryId===owned.delivery.deliveryId&&review.adapter===input.adapter&&typeof review.draftId==='string')return review.draftId;
 return 'DRAFT-'+contentHash([actor,owned.binding,owned.delivery.deliveryId,input.adapter]).slice(0,32);
}
/** A native review is controller metadata. It is not a new scientific writer. */
export async function bindNativeDraftTask(ctx:AppContext,actor:string,draft:NativeDraft){
 const owned=await owner(ctx,actor,draft);if(!owned||owned.task.status!=='active')return;
 const review={draftId:draft.id,revision:draft.revision,reviewHash:draft.compiled.reviewHash,adapter:draft.input.adapter,deliveryId:owned.delivery.deliveryId};
 const valid=ctx.validator.validate(review,'https://computable-lab.com/schema/computable-lab/workflow/protocol-library.schema.yaml#/$defs/reviewBinding');if(!valid.valid)throw new Error('Invalid native review identity.');
 await owned.runtime.bindNativeReview(owned.binding.conversationId,owned.task.taskId,review);
}
export async function settleNativeDraftTask(ctx:AppContext,actor:string,draft:NativeDraft){
 if(!['accepted','rejected'].includes(draft.status))return;
 const owned=await owner(ctx,actor,draft);if(!owned)return;
 if(owned.task.status==='active')await owned.runtime.command(owned.binding.conversationId,{expectedRevision:owned.state.revision,commandId:'native-review-'+draft.id+'-'+draft.revision,command:draft.status==='accepted'?{type:'complete-task',taskId:owned.task.taskId,summary:String(draft.compiled.result.summary??'The scientist accepted the native review.')}:{type:'cancel-task',taskId:owned.task.taskId,reason:'The scientist rejected the native review.'}});
 return readAgentTask(ctx,taskRoot(ctx),actor,owned.binding.conversationId);
}
