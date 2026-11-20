import type { PlateEvent } from '../../types/events'
import type { Labware } from '../../types/labware'
import type { EventEditorPlacement } from '../types'

/** The same accepted return identifies the vessel in preview and persistence.
 * An unresolved compiler placeholder must not override its reviewed definition. */
export function bindReturnedPlacementEvents(events: PlateEvent[], labwares: Record<string, Labware>, placements: EventEditorPlacement[]): PlateEvent[] {
  const returned = placements.filter(placement => labwares[placement.labwareId]?.placementRequestId||labwares[placement.labwareId]?.productBinding?.creationRequest)
  const placement = returned.length === 1 ? returned[0] : undefined
  if (!placement || events.filter(event => event.event_type === 'create_container').length !== 1) return events
  const vessel = labwares[placement.labwareId]!
  return events.map(event => event.event_type === 'create_container'
    ? { ...event, details: { ...event.details, labwareId: placement.labwareId, labwareType: vessel.labwareType } }
    : event)
}
