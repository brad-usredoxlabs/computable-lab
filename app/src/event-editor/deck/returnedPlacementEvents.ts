import type { PlateEvent } from '../../types/events'
import type { Labware } from '../../types/labware'
import type { EventEditorPlacement } from '../types'
import {parse} from 'yaml'
import raw from '../../../../config/drafting/labware-operations.yaml?raw'
const referencePaths=(parse(raw) as {placementReferencePaths:string[]}).placementReferencePaths

/** The same accepted return identifies the vessel in preview and persistence.
 * An unresolved compiler placeholder must not override its reviewed definition. */
export function bindReturnedPlacementEvents(events: PlateEvent[], labwares: Record<string, Labware>, placements: EventEditorPlacement[]): PlateEvent[] {
  const returned = placements.filter(placement => labwares[placement.labwareId]?.placementRequestId||labwares[placement.labwareId]?.productBinding?.creationRequest)
  const placement = returned.length === 1 ? returned[0] : undefined
  if (!placement || events.filter(event => event.event_type === 'create_container').length !== 1) return events
  const vessel = labwares[placement.labwareId]!
  const aliases=new Set([vessel.sourceRecordId,vessel.productBinding?.productId,vessel.recordId].filter((id):id is string=>Boolean(id)))
  return events.map(event => {
    const bound=structuredClone(event)
    for(const path of referencePaths){
      const keys=path.split('.'),field=keys.pop()!
      let object:Record<string,unknown>|undefined=bound as unknown as Record<string,unknown>
      for(const key of keys){const value:unknown=object?.[key];object=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined}
      const value=object?.[field]
      if(object&&typeof value==='string'&&aliases.has(value.replace(/^local:/,'')))object[field]=placement.labwareId
    }
    return event.event_type === 'create_container'
    ? { ...event, details: { ...event.details, labwareId: placement.labwareId, labwareType: vessel.labwareType } }
    : bound
  })
}
