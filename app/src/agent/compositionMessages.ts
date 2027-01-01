import type {ChatMessage} from '../types/ai'
import type {AgentTaskView} from '../types/agentTask'

/** Journey ownership outlives the active task. Scope it to the original reply:
 * deterministic fact IDs can recur in a later instruction or another thread.
 * Only the displayed cards change; the saved transcript stays intact. */
export function compositionMessages(messages:ChatMessage[],view:AgentTaskView|null|undefined,threadId:string|undefined):ChatMessage[]{
  if(!view||view.state.binding.threadId!==threadId)return messages
  const ownedByMessage=new Map<string,Set<string>>()
  for(const task of view.state.tasks){
    const plan=task.composition
    if(!plan)continue
    const owned=plan.steps.flatMap(step=>
      ['proposed','running','completed'].includes(plan.status)||step.status==='completed'
        ? step.coversRequestIds??(step.requestId?[step.requestId]:[]) : [])
    if(!owned.length)continue
    for(const turn of [...(task.turns??[]),...(task.chatTurn?[task.chatTurn]:[])]){
      const replyId=turn.delivery?.deliveryId??`${turn.messageId}-reply`
      const requests=ownedByMessage.get(replyId)??new Set<string>()
      owned.forEach(id=>requests.add(id))
      ownedByMessage.set(replyId,requests)
    }
  }
  if(!ownedByMessage.size)return messages
  return messages.map(message=>{
    const owned=ownedByMessage.get(message.id)
    if(!owned)return message
    const remaining=message.clarificationRequests?.filter(request=>!owned.has(request.id))
    const typedChanged=remaining?.length!==message.clarificationRequests?.length
    const legacyOwned=message.clarification?.id&&owned.has(message.clarification.id)
    if(!typedChanged&&!legacyOwned)return message
    const {clarification:_legacy,...rest}=message
    return {...rest,...(remaining?{clarificationRequests:remaining}:{})}
  })
}
