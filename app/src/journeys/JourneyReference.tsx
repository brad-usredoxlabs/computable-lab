import { useEffect, useRef, type ReactNode } from 'react'
import type { AgentTaskView } from '../types/agentTask'
import type { AssistAttachedProtocol } from '../event-editor/right-pane/ai/assistStream'
import { ProcedureList } from '../run/ProcedureList'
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

function ProtocolReference({steps, current, source, title}: {
  steps: Step[]
  current?: Step
  source?: string
  title: string
}) {
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    row.current?.scrollIntoView?.({block: 'nearest'})
  }, [current?.stepId])
  return <aside className="protocol-nav journey-reference" aria-label="Protocol reference">
    <div className="protocol-nav__head">Protocol · Read only</div>
    <strong>{title}</strong>
    {source && <details><summary>View source</summary><div>{source}</div></details>}
    <ProcedureList attached steps={steps} focused={current?.stepId} render={step =>
      <div className="protocol-nav__step" ref={step === current ? row : null}
        aria-current={step === current ? 'step' : undefined}>
        <span>{step.ordinal}</span><span>{step.label}</span>
      </div>
    }/>
  </aside>
}

function protocolReference(task: Task): JourneyReference | undefined {
  const editor = task.context?.editorContext as Record<string, unknown> | undefined
  const protocol = editor?.attachedProtocol as AssistAttachedProtocol | undefined
  if (!protocol?.recordId || !Array.isArray(protocol.steps)) return
  const steps = protocol.steps.filter(step => step && typeof step.stepId === 'string' &&
    typeof step.label === 'string' && Number.isInteger(step.ordinal))
  if (!steps.length) return
  // Older journeys only retained the request. Highlight a single explicit
  // ordinal, never infer progress from completed events or an action index.
  const prompt = typeof task.context.intentPrompt === 'string' ? task.context.intentPrompt : task.prompt
  const ordinal = prompt?.trim().match(/^(?:implement\s+)?step\s*#?(\d+)[.!]?$/i)?.[1]
  const matches = steps.filter(step => ordinal ? step.ordinal === Number(ordinal) : step.stepId === editor?.focusedProtocolStepId)
  const current = matches.length === 1 ? matches[0] : undefined
  const source = typeof protocol.sourceContext?.text === 'string' ? protocol.sourceContext.text.trim() : ''
  const title = source.match(/^#\s+(.+)$/m)?.[1] || protocol.recordId
  return {
    key: 'protocol',
    label: 'Protocol',
    ...(current ? {summary: `Step ${current.ordinal} · ${current.label}`} : {}),
    pane: <ProtocolReference steps={steps} title={title} source={source} {...(current ? {current} : {})} />,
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
