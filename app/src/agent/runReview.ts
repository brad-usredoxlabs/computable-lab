import type { AgentTaskView } from '../types/agentTask'

// A protocol workbench owns a browser thread. Its proposed events can only
// be reviewed in the plan editor for the same saved run.
export function pendingRunReview(view?: AgentTaskView | null) {
  const state = view?.state
  const projection = view?.projection
  const binding = state?.binding
  const run = binding?.scope
  if (!run || !/^RUN-[a-z0-9_-]+$/i.test(run) || binding.endpoint !== 'browser' ||
      !state?.activeTaskId || projection?.taskId !== state.activeTaskId) return
  const task = state.tasks.find(t => t.taskId === state.activeTaskId)
  const delivery = projection.delivery
  const result = delivery?.payload.result
  const path = '/runs/' + run
  if (task?.status !== 'active' || task.currentActionId || delivery?.mode !== 'preview' ||
      !result?.events?.length || result.assurance?.decision === 'CONFIRM' ||
      delivery.payload.nativeSelection || result.recordCreations?.length ||
      !delivery.payload.originRecordRevisions?.some(r => r.record_id === run) ||
      projection.originRoute.split('?')[0] !== path + '/protocol') return
  return path
}
