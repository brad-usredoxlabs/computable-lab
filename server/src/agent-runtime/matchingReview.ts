import {contentHash, object} from '../revisions/RecordRevisionService.js'
import type {AgentTaskState} from './types.js'

// A review belongs to its original conversation. Offer navigation only, never
// copy an answer, adopt a product, or resume the current draft on its behalf.
export function matchingReview(current:AgentTaskState, other:AgentTaskState, requestId:string) {
  if (current.actor !== other.actor || current.binding.threadId !== other.binding.threadId ||
      !current.binding.scope || current.binding.scope !== other.binding.scope) return
  const task=current.tasks.find(t=>t.taskId===current.activeTaskId)
  const original=other.tasks.find(t=>t.taskId===other.activeTaskId)
  if (!task || task.status!=='active' || !original || original.status!=='waiting') return
  const prompt=(t:typeof task)=>String(t.context.intentPrompt ?? t.prompt).trim().toLowerCase()
  if (!prompt(task) || prompt(task)!==prompt(original)) return
  const result=(task.turns?.at(-1) ?? task.chatTurn)?.delivery?.result
  const question=result?.clarificationRequests?.find(q=>q.id===requestId && q.kind==='material')
  const action=original.actions.find(a=>a.actionId===original.currentActionId)
  if (!question?.query || !action?.review || action.status!=='pending' || action.input.requestId!==requestId ||
      !question.journey?.doors.some(d=>d.surface===action.surfaceId && d.capabilityRef===action.capabilityId) ||
      question.query.trim().toLowerCase()!==String(action.input.query).trim().toLowerCase()) return
  const revisions=question.pendingCheckpoint?.originRecordRevisions
  if (!revisions?.length || contentHash(revisions)!==contentHash(object(action.input.checkpoint).originRecordRevisions ?? [])) return
  const title=object(action.workingValues.vendorCandidate).title
  return {title:typeof title==='string' ? title : question.query}
}
