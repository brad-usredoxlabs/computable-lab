import type { ProtocolCandidate } from './vendor-protocol/types.js'
import type { ProtocolPreview } from './ProtocolWorkbenchProjection.js'

export function materialKey(label: string) {
  return label
    .trim()
    .toLowerCase()
    .replace(/\s+(?:with|plus|\+)\s+/g, ' plus ')
    .replace(/\s+/g, ' ')
}

// A document owns evidence. A procedure owns its own ordered steps. A citation
// to another section never moves a step out of its source section.
export function protocolDocument(candidate: ProtocolCandidate, draft: ProtocolPreview) {
  const formulations = candidate.tables.flatMap((table) => {
    const match = /^formulation\s*:\s*(.+)$/i.exec(table.title)
    if (!match || !table.rows.length) return []
    const name = match[1]!.trim()
    const matches = candidate.materials.filter((item) => materialKey(item.label) === materialKey(name))
    return [
      {
        tableId: table.id,
        name,
        sourceText: table.sourceText,
        page: table.provenance.pageStart,
        ...(matches.length === 1 ? { materialId: matches[0]!.id } : {}),
      },
    ]
  })
  const sources = new Map(candidate.steps.map((step) => [step.id, step]))
  const owner = (id: string) => sources.get(id)?.sectionId ?? sources.get(id)?.provenance.sectionId
  const sections = candidate.sections.filter(
    (section) => section.kind === 'protocol' && draft.steps.some((step) => owner(step.stepId) === section.id),
  )
  const ids = new Set(sections.map((section) => section.id))
  if (
    sections.length < 2 ||
    ids.size !== sections.length ||
    draft.steps.some((step) => !ids.has(owner(step.stepId) ?? ''))
  )
    return { formulations, procedures: [] }

  const procedures = sections.map((section) => {
    const steps: ProtocolPreview['steps'] = draft.steps
      .filter((step) => owner(step.stepId) === section.id)
      .map((step, i) => ({ ...step, ordinal: i + 1 }))
    const calls = steps.flatMap((step) => {
      const anchors =
        (step.intent as { provenance?: Array<{ id: string; sectionId?: string }> })?.provenance ?? []
      const primary = anchors.find((ref) => ref.sectionId === section.id)
      if (!primary?.id || step.procedureRef || step.subGraphRef) return []
      const targets = [
        ...new Set(
          anchors.flatMap((ref) =>
            ref.id === primary.id && ref.sectionId && ref.sectionId !== section.id && ids.has(ref.sectionId)
              ? [ref.sectionId]
              : [],
          ),
        ),
      ]
      return targets.length === 1 ? [{ stepId: step.stepId, sectionId: targets[0]! }] : []
    })
    return { sectionId: section.id, title: section.title, steps, calls }
  })
  return { formulations, procedures }
}
