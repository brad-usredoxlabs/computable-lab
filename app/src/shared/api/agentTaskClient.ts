import {request} from './client'
import type {AgentTaskView,TaskReview,ComponentSource,ComponentContext,WorkingAnalysisView} from '../../types/agentTask'
import type {JourneyCheckpointRef} from '../../types/ai'
import type {ProductExtraction} from '../../types/vendorProductIntake'
const path=(id:string)=>'/agent/interactions/'+encodeURIComponent(id)
const reviewRef=(review:TaskReview)=>({draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash})
type NativeCompiled=Awaited<ReturnType<typeof import('./client').apiClient.compileWorkstateDraft>>
export const agentTaskApi={
  openGcAnalysis:(runId:string,conversationId?:string)=>request<AgentTaskView>('/runs/'+encodeURIComponent(runId)+'/gc-analysis/open',{method:'POST',body:JSON.stringify(conversationId?{conversationId}:{})}),
  openGcReview:(runId:string,conversationId?:string)=>request<AgentTaskView>('/runs/'+encodeURIComponent(runId)+'/gc-review/open',{method:'POST',body:JSON.stringify(conversationId?{conversationId}:{})}),
  workingEvidence:(id:string,window?:[number,number])=>request<import('../../run/gc/working/types').GcWorkingEvidence|null>(path(id)+'/working-analysis/evidence'+(window?'?'+new URLSearchParams({startMin:String(window[0]),endMin:String(window[1])}):'')),
  workingAnalysis:(id:string)=>request<WorkingAnalysisView|null>(path(id)+'/working-analysis'),
  performOperation:(id:string,body:{taskId:string;actionId:string;expectedRevision:number;requestId:string;intent:Record<string,unknown>})=>request<{view:AgentTaskView;working:WorkingAnalysisView;decision?:import("../../../../server/src/analysis/GcDecisionTypes").GcDecisionView}>(path(id)+'/operations',{method:'POST',body:JSON.stringify(body)}),
  continuation:(id:string,source:ComponentSource)=>request<ComponentContext>(path(id)+'/continuation?'+new URLSearchParams({taskId:source.taskId,actionId:source.actionId,...(source.consumerActionId?{consumerActionId:source.consumerActionId}:{})})),
  transition:(id:string,body:{taskId:string;sourceActionId:string;transitionId:string;expectedRevision:number;commandId:string;contractHash:string;evidenceHash:string;disposition:'keep-working-values'})=>request<AgentTaskView>(path(id)+'/transition',{method:'POST',body:JSON.stringify(body)}),
  resume:(id:string,body:{taskId:string;actionId:string;expectedRevision:number;commandId:string;disposition:'keep-working-values'})=>request<AgentTaskView>(path(id)+'/resume',{method:'POST',body:JSON.stringify(body)}),
  revise:(id:string,body:{taskId:string;actionId:string;expectedRevision:number})=>request<AgentTaskView>(path(id)+'/revise',{method:'POST',body:JSON.stringify(body)}),
  compileReview:(id:string,body:{taskId:string;actionId:string;expectedRevision:number;intent:Record<string,unknown>})=>request<{view:AgentTaskView;compiled:NativeCompiled}>(path(id)+'/compile',{method:'POST',body:JSON.stringify(body)}),
  nativeReview:(id:string)=>request<NativeCompiled|null>(path(id)+'/review'),
  rejectReview:(id:string,body:{taskId:string;actionId:string;expectedRevision:number;workingValues:Record<string,unknown>})=>request<AgentTaskView>(path(id)+'/reject',{method:'POST',body:JSON.stringify(body)}),
  dependency:(id:string,body:{taskId:string;actionId:string;expectedRevision:number;slotId:string;bindingId:string;query:string})=>request<AgentTaskView>(path(id)+'/dependency',{method:'POST',body:JSON.stringify(body)}),
  composition:(id:string,operation:'start'|'compile'|'reject',body:{taskId:string;expectedRevision:number;commandId:string;reviewHash?:string;instruction?:string})=>request<AgentTaskView>('/agent/compositions/'+encodeURIComponent(id)+'/'+operation,{method:'POST',body:JSON.stringify(body)}),
  attach:(binding:AgentTaskView['state']['binding'])=>request<{view:AgentTaskView|null}>('/agent/chat-tasks/attach',{method:'POST',body:JSON.stringify({binding})}),
  start:(body:{checkpoint:JourneyCheckpointRef;requestId:string;doorId:string}|{conversationId:string;taskId:string;expectedRevision:number;creationIndex:number},adapterId='material-acquisition')=>request<AgentTaskView>('/agent/interactions/start',{method:'POST',body:JSON.stringify({adapterId,input:body})}),
  get:(id:string)=>request<AgentTaskView>('/agent/chat-tasks/'+encodeURIComponent(id)),
  review:(id:string)=>request<(ProductExtraction&{dirty?:boolean})|null>(path(id)+'/review'),
  update:(id:string,body:{taskId:string;actionId:string;workingValues:Record<string,unknown>;review?:TaskReview;expectedRevision:number;expectedActionRevision?:number})=>{
    const serialized=JSON.stringify({...body,...(body.review?{review:reviewRef(body.review)}:{})})
    // Browsers reject large keepalive bodies before sending them. Large
    // sequence inputs use the ordinary awaited foreground save instead.
    return request<AgentTaskView>(path(id)+'/update',{method:'POST',keepalive:new TextEncoder().encode(serialized).length<=60000,body:serialized})
  },
  select:(id:string,body:{taskId:string;actionId:string;recordId:string;expectedRevision:number})=>request<AgentTaskView>(path(id)+'/select',{method:'POST',body:JSON.stringify(body)}),
  save:(id:string,body:{taskId:string;actionId:string;expectedRevision:number}&({review:TaskReview}|{input:Record<string,unknown>}))=>request<AgentTaskView>(path(id)+'/save',{method:'POST',body:JSON.stringify({...body,...('review' in body?{review:reviewRef(body.review)}:{})})}),
  advance:(id:string,taskId:string)=>request<AgentTaskView>(path(id)+'/advance',{method:'POST',body:JSON.stringify({taskId})}),
  settle:(id:string,taskId:string,outcome:'accepted'|'rejected')=>request<AgentTaskView>('/agent/material-tasks/'+encodeURIComponent(id)+'/settle',{method:'POST',body:JSON.stringify({taskId,outcome})}),
}
