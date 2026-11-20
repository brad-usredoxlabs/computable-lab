import type { AiAgentResult, AiClarificationAnswer } from './ai'
import type { ProductCompiled } from './vendorProductIntake'
import type { ApplianceEndpoint } from '../shared/api/aiThreadClient'
export type TaskReview = Pick<ProductCompiled,'draftId'|'revision'|'reviewHash'>
export interface TaskInteraction {conversationId:string;taskId:string;actionId:string}
export interface TaskDelivery {deliveryId:string;prompt:string;answer:AiClarificationAnswer;result:AiAgentResult}
export interface TaskAction {
  actionId:string;status:'pending'|'saving'|'result-ready'|'consumed'|'cancelled'
  input:Record<string,unknown>;workingValues:Record<string,unknown>;review?:TaskReview;continuation?:TaskDelivery
}
export interface AgentTaskView {
  state:{conversationId:string;revision:number;activeTaskId:string|null;binding:{endpoint:ApplianceEndpoint;threadId:string;scope?:string};tasks:Array<{taskId:string;status:string;context:Record<string,unknown>;currentActionId?:string;actions:TaskAction[]}>}
  projection:{route:string;originRoute:string;binding:AgentTaskView['state']['binding'];taskId:string}
}
