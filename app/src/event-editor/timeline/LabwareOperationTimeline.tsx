import {readMove} from '../../../../server/src/workspace/locations'
import {useEventEditor} from '../EventEditorContext'
import type {PlateEvent} from '../../types/events'
import {coversWholeLabware, labwareOperation, operationDetails} from '../../shared/lib/labwareOperations'
import {resolvePlacedVesselAttribution} from '../../graph/lib/placedVesselAttribution'
import './LabwareOperationTimeline.css'

/** Project the saved plan and existing staged preview. Review and persistence
 * remain with the ordinary Apply/Discard controls. */
export function LabwareOperationTimeline() {
  const {state} = useEventEditor()
  const saved = state.inspection&&!state.inspection.diagnostics.length?state.inspection.displayEvents:state.events ?? []
  const staged = state.preview?.previewEvents ?? []
  const seen = new Set(saved.map(event => event.eventId))
  const entries = [
    ...saved.map((event, index) => ({event, index, proposed: false})),
    ...staged.filter(event => !seen.has(event.eventId))
      .map((event, index) => ({event, index: saved.length + index, proposed: true})),
  ]
  const rows = entries.filter(({event}) => labwareOperation(event))
  const placed = (state.placements ?? []).filter(p=>p.entityKind!=='equipment').map(placement => placement.labwareId)
  const labwareOf = (event: PlateEvent) => {
    const details = event.details as Record<string, unknown>
    const top = (event as PlateEvent & {labwareId?: string}).labwareId
    const explicit = typeof details.labwareId === 'string' ? details.labwareId : top
    const id = explicit ?? resolvePlacedVesselAttribution([], placed)
    return {id, label: id ? (state.labwares?.[id]?.name ?? id) : 'Labware unspecified'}
  }

  return <section className="labware-operations" aria-label="Plate events">
    <details open={staged.length > 0 || undefined}>
    <summary className="labware-operations__header">
      <strong>Plate events</strong><span>{rows.length} operation{rows.length === 1 ? '' : 's'}</span>
    </summary>
    {rows.length ? <ol>{rows.map(({event, index, proposed}) => {
      const operation = labwareOperation(event)!
      const move=readMove(event)
      const details = move ? move.from+' → '+move.to : operationDetails(event)
      const labware = labwareOf(event)
      const wells = 'wells' in event.details ? event.details.wells : undefined
      const scope = !labware.id ? 'Scope unspecified' : coversWholeLabware(event) ? 'Whole labware'
        : Array.isArray(wells) ? wells.length ? `${wells.length} wells (${wells.join(', ')})` : 'No wells selected'
        : 'Scope unspecified'
      return <li key={event.eventId} data-event-id={event.eventId} data-proposed={proposed}>
        <span className="labware-operations__icon" aria-hidden="true">{operation.icon}</span>
        <div className="labware-operations__body">
          <div><strong>{operation.label}</strong>{' '}<span className="labware-operations__status">{proposed ? 'Proposed' : state.inspection?'Method inspection':'Saved plan'}</span></div>
          <div>{labware.label} · {scope}</div>
          {details && <div className="labware-operations__conditions">{details}</div>}
        </div>
        <span className="labware-operations__ordinal">#{index + 1}</span>
      </li>
    })}</ol> : <p>No plate operations yet.</p>}
    </details>
  </section>
}
