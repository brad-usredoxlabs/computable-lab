import {request} from './client'
import type {AgentTaskView,TaskReview} from '../../types/agentTask'
import type {JourneyCheckpointRef} from '../../types/ai'
import type {ProductExtraction} from '../../types/vendorProductIntake'
const path=(id:string)=>'/agent/interactions/'+encodeURIComponent(id)
const reviewRef=(review:TaskReview)=>({draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash})
export const agentTaskApi={
  composition:(id:string,operation:'start'|'compile'|'reject',body:{taskId:string;expectedRevision:number;commandId:string;reviewHash?:string;instruction?:string})=>request<AgentTaskView>('/agent/compositions/'+encodeURIComponent(id)+'/'+operation,{method:'POST',body:JSON.stringify(body)}),
  attach:(binding:AgentTaskView['state']['binding'])=>request<{view:AgentTaskView|null}>('/agent/chat-tasks/attach',{method:'POST',body:JSON.stringify({binding})}),
  start:(body:{checkpoint:JourneyCheckpointRef;requestId:string;doorId:string},adapterId='material-acquisition')=>request<AgentTaskView>('/agent/interactions/start',{method:'POST',body:JSON.stringify({adapterId,input:body})}),
  get:(id:string)=>request<AgentTaskView>('/agent/chat-tasks/'+encodeURIComponent(id)),
  review:(id:string)=>request<(ProductExtraction&{dirty?:boolean})|null>(path(id)+'/review'),
  update:(id:string,body:{taskId:string;actionId:string;workingValues:Record<string,unknown>;review?:TaskReview;expectedRevision:number;expectedActionRevision?:number})=>request<AgentTaskView>(path(id)+'/update',{method:'POST',keepalive:true,body:JSON.stringify({...body,...(body.review?{review:reviewRef(body.review)}:{})})}),
  select:(id:string,body:{taskId:string;actionId:string;recordId:string;expectedRevision:number})=>request<AgentTaskView>(path(id)+'/select',{method:'POST',body:JSON.stringify(body)}),
  save:(id:string,body:{taskId:string;actionId:string;expectedRevision:number}&({review:TaskReview}|{input:Record<string,unknown>}))=>request<AgentTaskView>(path(id)+'/save',{method:'POST',body:JSON.stringify({...body,...('review' in body?{review:reviewRef(body.review)}:{})})}),
  advance:(id:string,taskId:string)=>request<AgentTaskView>(path(id)+'/advance',{method:'POST',body:JSON.stringify({taskId})}),
  settle:(id:string,taskId:string,outcome:'accepted'|'rejected')=>request<AgentTaskView>('/agent/material-tasks/'+encodeURIComponent(id)+'/settle',{method:'POST',body:JSON.stringify({taskId,outcome})}),
}
