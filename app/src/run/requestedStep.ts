import type { AgentTaskView } from '../types/agentTask'
import type { ProtocolStepSummary } from '../event-editor/protocol/ProtocolSelectionContext'

export function requestedStep(task: AgentTaskView['state']['tasks'][number], steps: ProtocolStepSummary[]) {
  const editor = task.context?.editorContext as Record<string, unknown> | undefined
  const prompt = typeof task.context?.intentPrompt === 'string' ? task.context.intentPrompt : task.prompt
  const ordinal = prompt?.trim().match(/^(?:please\s+)?(?:(?:implement|draft)\s+)?step\s*#?\s*(\d+)[.!]?$/i)?.[1]
  const matches = steps.filter(step => ordinal ? step.ordinal === Number(ordinal) : step.stepId === editor?.focusedProtocolStepId)
  return matches.length === 1 ? matches[0] : undefined
}
