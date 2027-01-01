import type { TaskComposition } from '../types/agentTask'

export function compositionGuidance(plan?: TaskComposition, project = false) {
  if (!plan || (plan.status !== 'blocked' && plan.status !== 'proposed')) return
  const finished = plan.steps.filter(step => step.status === 'completed').length
  const unavailable = plan.compilation.diagnostics.some(d => d.code === 'COMPOSITION_ORIGIN_UNAVAILABLE')
  const blocked = plan.status === 'blocked'
  return {
    label: `${blocked ? 'Blocked' : 'Ready for review'} · ${finished} of ${plan.steps.length} resolved`,
    message: blocked
      ? unavailable && project
        ? 'Select Recheck journey in chat to validate this saved plan. Review it before starting.'
      : unavailable
        ? 'This page cannot resume the request after review. Open a run workspace or the event editor and send the original request there. This plan won’t transfer automatically.'
        : 'Check the journey review in chat for the issue preventing progress.'
      : 'Review the steps in chat and select Continue journey to begin.',
    unavailable,
  }
}
