import type { AgentTaskView } from '../types/agentTask'

// Only an explicit request at the start of a message changes the workspace.
// Explanations, quoted examples and clarification answers stay in place.
const editorRequest = /^(?:(?:can|could|would) you )?(?:please )?(?:navigate to|go to|open|show(?: me)?|return to|switch to) (?:the )?(?:plate[ -]layout(?: view)?|event[ -]editor)\b/i

export function requestsProjectEditor(prompt: string) {
  return editorRequest.test(prompt.trim().replace(/\s+/g, ' '))
}

// Recover only a project-owned canvas with no existing run or graph to bind.
export function pendingProjectCanvas(view: AgentTaskView | null | undefined, threadId?: string) {
  if (!view || !threadId) return
  const {state, projection} = view
  const {binding} = state
  const task = state.tasks.find(item => item.taskId === state.activeTaskId)
  const delivery = projection.delivery
  if (!task || task.taskId !== projection.taskId || task.currentActionId || task.status !== 'active' ||
      binding.endpoint !== 'browser' || binding.threadId !== threadId || !binding.scope ||
      !/^STU-[A-Za-z0-9_-]+$/.test(binding.scope) || task.context?.conversationProjectId !== binding.scope ||
      delivery?.mode !== 'preview' || !requestsProjectEditor(delivery.payload.prompt)) return
  const {result} = delivery.payload
  if (!result.success || !result.events?.length || result.events.some(event => event.event_type !== 'create_container') ||
      result.recordCreations?.length || result.assurance?.decision === 'CONFIRM') return
  const project = '/project/' + binding.scope
  const origin = projection.originRoute.split('?')[0]
  if (origin !== '/ingestion' && origin !== project) return
  return {project, studyId: binding.scope, id: delivery.payload.deliveryId}
}
