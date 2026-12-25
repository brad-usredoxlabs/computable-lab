import type { PlateEvent, PlanOrigin } from '../../types/events'
import type { AgentTaskView } from '../../types/agentTask'
import type { ProtocolIdentityRef, ProtocolStepSummary } from './ProtocolSelectionContext'
import { requestedStep } from '../../run/requestedStep'

export type { PlanOrigin } from '../../types/events'

// Evidence suggests a related section. Only an explicit selection makes it a child.
export function sourceSections(step: Record<string, unknown>) {
  const refs = (step.intent as { provenance?: unknown })?.provenance
  if (!Array.isArray(refs)) return {}
  const sections = [
    ...new Set(
      refs.flatMap((ref) =>
        typeof ref?.id === 'string' && typeof ref.sectionId === 'string'
          ? [JSON.stringify([ref.id, ref.sectionId])]
          : [],
      ),
    ),
  ]
  return sections.length ? { sections } : {}
}

export function relatedProcedures(step: ProtocolStepSummary, steps: ProtocolStepSummary[]) {
  if (step.procedure) return [step.procedure.steps]
  return (step.sections ?? []).slice(1).flatMap((section) => {
    const members = steps.filter(
      (s) => s.stepId !== step.stepId && s.sections?.length === 1 && s.sections[0] === section,
    )
    // A secondary section must be distinct from the parent's own procedure.
    if (
      members.length < 2 ||
      !step.sections?.some(
        (other) =>
          other !== section &&
          steps.some(
            (s) => s.stepId !== step.stepId && s.sections?.includes(other) && !s.sections.includes(section),
          ),
      )
    )
      return []
    return [members.slice().sort((a, b) => a.ordinal - b.ordinal)]
  })
}

export function planOrigin(
  protocol: ProtocolIdentityRef,
  step: ProtocolStepSummary,
  occurrenceId: string,
): PlanOrigin {
  if (!protocol.revisionRef?.id || !step.stepId || !occurrenceId)
    throw new Error('Choose a saved protocol revision and step.')
  return {
    protocolId: protocol.recordId,
    revisionId: protocol.revisionRef.id,
    stepId: step.stepId,
    occurrenceId,
  }
}

export function linkStep(event: PlateEvent, origin: PlanOrigin): PlateEvent {
  if (event.stepId && event.stepId !== origin.stepId)
    throw new Error('This event already belongs to another step.')
  if (event.planOrigin && !sameOccurrence(event.planOrigin, origin))
    throw new Error('This event already belongs to another occurrence.')
  const details = event.details as Record<string, unknown>
  const readout = typeof details?.readout === 'string' ? details.readout : 'Measurement'
  const plan =
    event.event_type === 'read' && !origin.output
      ? { ...origin, output: { kind: 'measurement' as const, name: readout, consumerStepIds: [] } }
      : origin
  return { ...event, stepId: origin.stepId, planOrigin: plan }
}

export function sameOccurrence(a: PlanOrigin, b: PlanOrigin) {
  return (
    a.protocolId === b.protocolId &&
    a.revisionId === b.revisionId &&
    a.stepId === b.stepId &&
    a.occurrenceId === b.occurrenceId
  )
}

// Match the exact delivered event IDs and the revision seen by the author.
// Cursor position, model-generated intent IDs and event order are not evidence.
export function proposalOrigin(
  view: AgentTaskView | undefined,
  runId: string | null,
  protocol: ProtocolIdentityRef | null,
  steps: ProtocolStepSummary[],
  events: PlateEvent[],
) {
  const task = view?.state.tasks.find((t) => t.taskId === view.state.activeTaskId)
  if (
    !runId ||
    !task ||
    !events.length ||
    !protocol?.revisionRef?.id ||
    (protocol.runId && protocol.runId !== runId)
  )
    return
  const editor = task.context.editorContext as
    | { runId?: string; attachedProtocol?: ProtocolIdentityRef }
    | undefined
  if (
    editor?.runId !== runId ||
    editor.attachedProtocol?.recordId !== protocol.recordId ||
    editor.attachedProtocol.revisionRef?.id !== protocol.revisionRef.id
  )
    return
  const deliveries = [
    task.chatTurn?.delivery,
    ...(task.turns ?? []).map((t) => t.delivery),
    ...(task.actions ?? []).map((a) => a.continuation),
  ]
  if (
    !deliveries.some(
      (d) => d && events.every((e) => d.result.events?.some((saved) => saved.eventId === e.eventId)),
    )
  )
    return
  const step = requestedStep({ ...task, context: { intentPrompt: task.context.intentPrompt } }, steps)
  if (!step || step.realizationMode === 'documentation-only') return
  return planOrigin(protocol, step, task.taskId)
}
