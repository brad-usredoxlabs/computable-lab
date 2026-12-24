import { usePlateTools } from '../../shared/shell/PlateWorkspace'
import { inspectionPlates } from '../../graph/lib/plateInspection'
import { DraftMixture, SourcePlatePicker } from './DraftMixture'
import { CllDesignPreview } from './CllDesignPreview'
import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode } from 'react'
import { QualityFocus } from '../../agent/QualityFocus'
import { useEventEditor, DesignDeckProjection } from '../EventEditorContext'
import { useProtocolSelection } from '../protocol/ProtocolSelectionContext'
import { useWorkspace } from '../workspace/WorkspaceContext'
import type { Deck } from './DraftLayout'
import uses from '../../../../server/src/agent-runtime/scientificUses.json'
import { alphaRowLabels } from '../../types/labware'

// Keep the project registrar mounted. Publish observations only, without
// registering event adoption handlers or changing the conversation scope.
export type Observation = {
  identity: string
  draftDeck: {
    messageId: string
    step?: number
    inspection?: import('../../../../server/src/agent-runtime/plateInspection').PlateInspection
    containers: {
      name: string
      rows: number
      columns: number
      contents: string[]
      focused: boolean
      selection: string[]
    }[]
  }
}
export const ObserveDesign = createContext<(value?: Observation) => void>(() => {})

export function DesignToolbar({ plan }: { plan: Deck }) {
  const { state, actions } = useEventEditor()
  const ws = useWorkspace()
  const tools = usePlateTools()
  const openTool = tools?.open ?? ws.setRightPaneMode
  const protocol = useProtocolSelection()
  const publish = useContext(ObserveDesign)
  const { review, preview, identity } = plan
  const { focusPlacementId, selection } = state
  const plate = review.cllDesign && preview.previewPlacements[0]?.placementId
  useLayoutEffect(() => {
    if (plate && state.loadState === 'ready') actions.setFocus(plate)
  }, [plate, identity, state.loadState, actions.setFocus])
  const step = protocol?.focusedStep?.ordinal
  useLayoutEffect(() => {
    if (!review.messageId) return
    const refs = preview.designReferences
    const plates = inspectionPlates(Object.values(preview.previewLabwares), id => refs?.[id]?.inspection?.mixtures)
    for (const item of plates) {
      const ref = refs?.[item.id]
      if (ref?.wells.size) item.assignments = [...ref.wells].map(well => ({
        well, point: ref.inspection?.points.get(well), sourceWell: ref.inspection?.sources?.get(well),
      }))
    }
    const mixture = plan.mixture
    const inspection = {
      sourceDigest: review.cllDesign?.sourceDigest,
      plates,
      library: mixture ? {
        name: mixture.inputs.library,
        selectedId: mixture.plate?.id ?? null,
        column: mixture.column || null,
        status: mixture.status || undefined,
        maps: mixture.plates.map(({ id, title, wells }) => ({
          id, title, entries: [...wells].map(([well, entry]) => ({
            well, name: entry.name || null, page: entry.page, concentration: entry.concentration,
          })),
        })),
      } : undefined,
    }
    if (review.cllDesign) {
      publish({identity, draftDeck: {messageId:review.messageId, containers:[], inspection}})
      return () => publish()
    }
    const containers = preview.previewPlacements.map(({ labwareId }) => {
      const draft = review.drafts[Number(labwareId.slice('design-'.length))]!
      const rows = Number(draft.rows),
        columns = Number(draft.columns)
      const focused = focusPlacementId === labwareId
      const grid = new Set(
        alphaRowLabels(rows).flatMap((row) => Array.from({ length: columns }, (_, i) => row + (i + 1))),
      )
      return {
        name: preview.previewLabwares[labwareId]!.name,
        rows,
        columns,
        contents: preview.designReferences![labwareId]!.contents,
        focused,
        selection:
          focused && selection?.labwareId === labwareId ? selection.wells.filter((w) => grid.has(w)) : [],
      }
    })
    publish({ identity, draftDeck: { messageId: review.messageId, step, containers, inspection } })
    return () => publish()
  }, [publish, review, identity, preview, focusPlacementId, selection, step, plan.mixture])
  if (review.cllDesign) return (
    <div className="event-editor viewer-toolbar viewer-toolbar--deck design-deck-status">
      <strong>CLL design · Read only</strong>
      {plate && <button onClick={() => actions.setFocus(focusPlacementId ? null : plate)}>{focusPlacementId ? 'Show deck' : 'Inspect plate'}</button>}
      <button onClick={() => openTool('details')}>Design details</button>
      {plan.mixture && plan.mixture.plates.length > 1 && (
        <SourcePlatePicker model={plan.mixture} label="Preview source plate" />
      )}
      {plan.mixture?.status && <button onClick={() => openTool('details')}>{plan.mixture.status}</button>}
      {!tools && <button onClick={() => openTool('ai')}>Chat</button>}
      <button onClick={plan.dismiss}>Close draft</button>
    </div>
  )
  return (
    <div className="event-editor viewer-toolbar viewer-toolbar--deck design-deck-status">
      <strong>Design · Draft</strong>
      <button disabled={!review.past.length} onClick={plan.undo}>
        Undo
      </button>
      <button disabled={!review.future.length} onClick={plan.redo}>
        Redo
      </button>
      <select
        aria-label="Draft view"
        value={preview.previewLabwares[focusPlacementId ?? ''] ? focusPlacementId! : ''}
        onChange={(e) => actions.setFocus(e.target.value || null)}
      >
        <option value="">Bench</option>
        {preview.previewPlacements.map((p) => (
          <option key={p.placementId} value={p.placementId}>
            {preview.previewLabwares[p.labwareId]!.name}
          </option>
        ))}
      </select>
      <button onClick={() => openTool('details')}>Review requirements</button>
      <button onClick={() => openTool('protocol')}>Draft steps</button>
      {step && <button onClick={() => protocol?.setFocusedStep(null)}>Step {step} · Show all</button>}
      <button onClick={plan.dismiss}>Close draft</button>
    </div>
  )
}

export function DesignView({ plan, children }: { plan: Deck; children: ReactNode }) {
  const step = useProtocolSelection()?.focusedStep?.ordinal
  const preview = useMemo(() => {
    if (!step) return plan.preview
    const designReferences = { ...plan.preview.designReferences }
    plan.review.containers.forEach((container, i) => {
      const id = 'design-' + i
      const ref = designReferences[id]
      if (!ref) return
      const mentions = container.mentions.flatMap((m, j) => (m.actionIndex + 1 === step ? [j] : []))
      designReferences[id] = {
        wells: new Set(
          mentions.flatMap((j) => container.mentions[j]!.positions).filter((w) => ref.wells.has(w)),
        ),
        contents: mentions.map((j) => plan.review.drafts[i]!.contents[j]!.trim()).filter(Boolean),
      }
    })
    return { ...plan.preview, designReferences }
  }, [step, plan])
  if (plan.review.cllDesign && !preview.previewPlacements.length) return <CllDesignPreview design={plan.review.cllDesign} />
  return <DesignDeckProjection preview={preview}>{children}</DesignDeckProjection>
}

export function DesignProtocol({ plan }: { plan: Deck }) {
  const protocol = useProtocolSelection()
  const { actions } = useEventEditor()
  if (plan.review.cllDesign) return <p>Design only. No protocol steps generated.</p>
  const steps = new Map<number, { label: string; placements: Set<string>; references: string[] }>()
  plan.review.containers.forEach((c, i) =>
    c.mentions.forEach((m) => {
      const step = steps.get(m.actionIndex) ?? {
        label: m.action.replaceAll('_', ' '),
        placements: new Set<string>(),
        references: [] as string[],
      }
      if (plan.preview.previewLabwares['design-' + i]) step.placements.add('design-' + i)
      step.references.push(
        [m.role, plan.review.drafts[i]!.name, m.positions.join(', ')].filter(Boolean).join(' · '),
      )
      steps.set(m.actionIndex, step)
    }),
  )
  return (
    <section className="draft-layout design-tools">
      <strong>Container references</strong>
      <p>
        Only steps that mention a container appear here. Highlights show proposed positions. No events have
        been applied.
      </p>
      <button onClick={() => protocol?.setFocusedStep(null)}>All steps</button>
      {[...steps]
        .sort(([a], [b]) => a - b)
        .map(([i, s]) => (
          <div key={i}>
            <button
              aria-pressed={protocol?.focusedStep?.ordinal === i + 1}
              onClick={() => {
                protocol?.setFocusedStep({ stepId: 'design-' + i, label: s.label, ordinal: i + 1 })
                actions.setFocus(s.placements.size === 1 ? [...s.placements][0]! : null)
              }}
            >
              Step {i + 1} · {s.label}
            </button>
            {s.references.map((ref, j) => (
              <div key={j}>{ref}</div>
            ))}
          </div>
        ))}
    </section>
  )
}

export function DesignDetails({ plan }: { plan: Deck }) {
  if (plan.review.cllDesign) return (
    <CllDesignPreview design={plan.review.cllDesign}>
      {plan.mixture && <DraftMixture model={plan.mixture} />}
    </CllDesignPreview>
  )
  const { requirements: report, drafts } = plan.review
  return (
    <section className="draft-layout design-tools">
      <strong>{report ? uses[report.intendedUse] : 'Design draft'}</strong>
      {report && (
        <p>
          <QualityFocus goal={report.intendedUse} />
        </p>
      )}
      <p>Local edits are provisional. Send corrections in chat for a new compiler review.</p>
      {drafts.map((d, i) => (
        <div key={i}>
          {d.name} ·{' '}
          {plan.preview.previewLabwares['design-' + i] ? d.rows + ' × ' + d.columns : 'Grid unknown'} ·{' '}
          {d.contents.filter(Boolean).join(', ') || 'Contents unspecified'}
        </div>
      ))}
      {report &&
        (['current-request', 'inventory-binding', 'event-generation'] as const).map((kind) => {
          const items = report.requirements.filter((r) => r.requiredFor === kind)
          if (kind === 'event-generation' && !items.length) return null
          return (
            <div key={kind}>
              <strong>
                {kind === 'event-generation' ? 'Layout only · Event generation unavailable' : kind === 'current-request' ? 'Needed now' : 'Deferred until inventory matching'} ·{' '}
                {items.length}
              </strong>
              {items.map((r, i) => (
                <div key={i}>
                  {r.label} · {kind === 'event-generation' ? 'Source wells' : r.reason.replaceAll('-', ' ')}
                </div>
              ))}
            </div>
          )
        })}
    </section>
  )
}
