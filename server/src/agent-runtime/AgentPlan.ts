import type {ChatTurn} from './types.js'

export interface AgentPlan {
  status: 'active' | 'paused' | 'cancelled' | 'completed'
  steps: Array<{
    title: string
    status: 'pending' | 'running' | 'waiting' | 'blocked' | 'failed' | 'review' | 'completed'
    messageId?: string
    reason?: string
  }>
}

export function planTitles(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 12 ||
      raw.some(t => typeof t !== 'string' || !t.trim() || t.length > 500 || /[\r\n]/.test(t))) {
    throw new Error('Provide 1–12 phases, each on one line of up to 500 characters.')
  }
  return raw.map(t => t.trim())
}

export function startPhase(plan: AgentPlan, turn: ChatTurn) {
  const index = plan.steps.findIndex(s => s.status !== 'completed')
  const step = plan.steps[index]
  if (turn.actionId) return
  const requested = turn.prompt?.match(/^Run phase (\d+) of my plan\.\n/)
  if (!step || plan.status !== 'active') {
    if (requested) throw new Error('This plan is not active.')
    return
  }
  if (requested) {
    if (Number(requested[1]) !== index + 1 || !turn.prompt?.endsWith('\n' + step.title) ||
        !['pending','failed','blocked'].includes(step.status)) throw new Error('This phase is no longer ready. Refresh the plan.')
  } else if (turn.purpose !== 'revise' || !['waiting','review','blocked','failed'].includes(step.status)) return
  step.status = 'running'
  step.messageId = turn.messageId
  delete step.reason
}

export function settlePhase(plan: AgentPlan, turn: ChatTurn) {
  const step = plan.steps.find(s => s.status === 'running' && s.messageId === turn.messageId)
  const result = turn.delivery?.result
  if (!step || !result || plan.status === 'cancelled') return
  const unsupported = result.clarificationRequests?.find(q => q.unresolvedFact?.reason === 'unrealized-declared-argument')
  const needsAnswers = result.clarificationRequests?.some(q => q.unresolvedFact?.reason !== 'unrealized-declared-argument')
  if (unsupported && !needsAnswers) {
    step.status = 'blocked'
    step.reason = unsupported.prompt
  } else if (!result.success) {
    step.status = 'failed'
    step.reason = result.error || 'The request failed. Retry this phase.'
  } else if (result.clarificationRequests?.length || result.clarification) {
    step.status = 'waiting'
    if (unsupported) step.reason = 'Also blocked by a missing capability. ' + unsupported.prompt
  } else if (result.notes?.some(n => n.trim()) || result.events?.length || result.labwareAdditions?.length ||
             result.recordCreations?.length || result.workstateProposal || result.inquiryProposal || result.surfaceDecisions?.length) {
    // A successful delivery is evidence for review only. It cannot certify a save.
    step.status = 'review'
  } else {
    step.status = 'failed'
    step.reason = 'No reviewable result was returned.'
  }
}

export function changePlan(plan: AgentPlan, command: unknown, titles?: unknown) {
  if (plan.status === 'completed' || plan.status === 'cancelled') throw new Error('This plan is closed.')
  const index = plan.steps.findIndex(s => s.status !== 'completed')
  const step = plan.steps[index]
  if (!step) throw new Error('No remaining phase.')
  if (command === 'cancel') plan.status = 'cancelled'
  else if (command === 'pause' && plan.status === 'active') plan.status = 'paused'
  else if (command === 'resume' && plan.status === 'paused') plan.status = 'active'
  else if (command === 'edit' && step.status !== 'running') {
    const next = planTitles(titles)
    if (next.length + index > 12) throw new Error('A plan can contain at most 12 phases.')
    plan.steps.splice(index, Infinity, ...next.map((title, i) =>
      i === 0 && title === step.title ? step : {title, status:'pending' as const}))
  } else if (command === 'confirm' && plan.status === 'active' && step.status === 'review' && step.messageId) {
    step.status = 'completed'
    if (index + 1 === plan.steps.length) plan.status = 'completed'
  } else throw new Error('This command is unavailable for the current phase.')
}
