import { parse } from 'yaml'
import raw from '../../../config/journey/protocol-review.yaml?raw'
import controller from '../../../config/journey/presentation/controller.yaml?raw'
import type { ProtocolAuthoringView, ProtocolAcceptanceView } from '../types/protocolWorkbench'

export const journey = parse(raw) as {
  review: { primaryField: string; title: string; instruction: string }
  workbench: { board: string; route: string; stages: Record<'source' | 'choices' | 'draft' | 'local', string>
    actions: Record<'local' | 'choose' | 'stale' | 'select', string> }
  handoff: { board: string; runRoute: string; action: string }
}
const boards = parse(controller).steps
export function protocolDestination(runId: string, source: string, draft: string,
  view: ProtocolAuthoringView, acceptance?: ProtocolAcceptanceView, verifiedMethod?: string) {
  const { workbench, handoff } = journey
  if (!runId || !source || !draft || view.source.id !== source || view.authoring?.familyDraftId !== draft ||
    boards[workbench.board]?.board !== workbench.board || !boards[workbench.board].operations.includes('save-source')) return null
  const run = encodeURIComponent(runId)
  const route = workbench.route.replace(':runId', run)
  const stage = view.stale ? 'stale' : view.preview ? 'local' : 'choose'
  const plan = acceptance?.compiled?.result
  const method = verifiedMethod ?? (acceptance?.attached ? plan?.localProtocolId ?? plan?.procedureId : undefined)
  const attached = !view.stale && acceptance?.status === 'accepted' && plan?.sourceId === source && plan.runId === runId && method &&
    boards[handoff.board]?.operations.includes('attach-source')
  return {
    runId, method,
    title: plan?.runTitle ?? runId,
    label: workbench.actions[stage],
    href: route + '?' + new URLSearchParams({ stage: 'draft', reviewDraft: draft, reviewSource: source, section: stage }),
    inspect: attached ? handoff.runRoute.replace(':runId', run) + '?protocol=' + encodeURIComponent(method) : null,
  }
}

export const sourceJourney = {
  title: boards['add-source'].label as string,
  canDraft: boards['add-source'].operations.includes('review-source') &&
    boards[journey.workbench.board].operations.includes('draft-source'),
}
