import { type ReactNode } from 'react'
import type { AgentTaskView } from '../types/agentTask'
import type { AssistAttachedProtocol } from '../event-editor/right-pane/ai/assistStream'
import { ProtocolNavPanel } from '../event-editor/right-pane/protocol/ProtocolNavPanel'
import { useRunProcedure } from '../run/RunProcedureDraft'
import { requestedStep } from '../run/requestedStep'
import '../event-editor/right-pane/protocol/ProtocolNavPanel.css'
import './JourneyReference.css'

export interface JourneyReference {
  key: string
  label: string
  summary?: string
  pane: ReactNode
}

type Task = AgentTaskView['state']['tasks'][number]
type Step = AssistAttachedProtocol['steps'][number]

function ProtocolReference({protocol, current, title, runId}: {
  protocol: AssistAttachedProtocol
  current?: Step
  title: string
  runId?: string
}) {
  const draft = useRunProcedure(runId)
  const matches = draft.attached && draft.attached.id === protocol.recordId && protocol.revisionRef?.id &&
    draft.attached.revision === protocol.revisionRef.id
  return <ProtocolNavPanel {...(runId ? {runId} : {})} title="Protocol · Read only" reference={protocol}
    referenceTitle={title} workingStepId={current?.stepId} evidence={matches ? draft.evidence : undefined} />
}

function protocolReference(task: Task): JourneyReference | undefined {
  const editor = task.context?.editorContext as Record<string, unknown> | undefined
  const protocol = editor?.attachedProtocol as AssistAttachedProtocol | undefined
  if (!protocol?.recordId || !Array.isArray(protocol.steps)) return
  const steps = protocol.steps.filter(step => step && typeof step.stepId === 'string' &&
    typeof step.label === 'string' && Number.isInteger(step.ordinal))
  if (!steps.length) return
  const current = requestedStep(task,steps)
  const runId = editor?.runId
  const source = typeof protocol.sourceContext?.text === 'string' ? protocol.sourceContext.text.trim() : ''
  const title = source.match(/^#\s+(.+)$/m)?.[1] || protocol.recordId
  return {
    key: 'protocol',
    label: 'Protocol',
    ...(current ? {summary: `Step ${current.ordinal} · ${current.label}`} : {}),
    pane: <ProtocolReference protocol={{...protocol,steps}} title={title} {...(typeof runId==='string'?{runId}:{})} {...(current ? {current} : {})} />,
  }
}

// Resolve references from the saved origin, independent of destination adapter.
// A different document type can supply its own read-only pane here.
const providers = [protocolReference]
export function journeyReference(view: AgentTaskView | undefined | null, params: URLSearchParams) {
  if (!view || params.has('agentInspect') || params.get('agentConversation') !== view.state.conversationId ||
      params.get('agentTask') !== view.state.activeTaskId || view.projection.taskId !== view.state.activeTaskId) return
  const task = view.state.tasks.find(t => t.taskId === view.state.activeTaskId)
  if (!task?.currentActionId || params.get('agentAction') !== task.currentActionId ||
      task.status === 'completed' || task.status === 'cancelled') return
  for (const provider of providers) {
    const reference = provider(task)
    if (reference) return {...reference, key: `journey:${task.taskId}:${reference.key}`}
  }
}
