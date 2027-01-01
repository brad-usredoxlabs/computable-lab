import { useAgentTask } from '../../agent/AgentTaskProvider'
import { useProtocolSelection } from './ProtocolSelectionContext'
import { proposalOrigin, sameOccurrence, type PlanOrigin } from './stepPlan'
import type { PlateEvent } from '../../types/events'
import { useCallback } from 'react'

export function useProposalOrigin(runId: string | null, plans?: Record<string, PlanOrigin>) {
  const view = useAgentTask()?.view
  const selection = useProtocolSelection()
  return useCallback(
    (events: PlateEvent[], event: PlateEvent) => {
      const base = proposalOrigin(
        view ?? undefined,
        runId,
        selection?.protocol ?? null,
        selection?.steps ?? [],
        events,
      )
      const reviewed = plans?.[event.eventId]
      if (reviewed && (!base || !sameOccurrence(base, reviewed)))
        throw new Error('The planned step changed. Review this preview again.')
      return reviewed ?? base
    },
    [plans, view, runId, selection?.protocol, selection?.steps],
  )
}
