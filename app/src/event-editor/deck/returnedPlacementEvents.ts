import {resolvePlacementIdentity} from '../lib/eventWellIndex'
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
  const placement = returned.length === 1 && events.filter(event => event.event_type === 'create_container').length === 1 ? returned[0] : undefined
  const vessel = placement && labwares[placement.labwareId]
  const placed = Object.fromEntries(placements.flatMap(p => labwares[p.labwareId] ? [[p.labwareId,labwares[p.labwareId]!]] : []))
  return events.map(event => {
    const bound=structuredClone(event)
    for(const path of referencePaths){
      const keys=path.split('.'),field=keys.pop()!
      let object:Record<string,unknown>|undefined=bound as unknown as Record<string,unknown>
      for(const key of keys){const value:unknown=object?.[key];object=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined}
      const value=object?.[field]
      if(object && typeof value==='string' && !Object.hasOwn(placed,value)) {
        const id=value.replace(/^local:/,'')
        const target=resolvePlacementIdentity(id,placed)
        if(target!==id)object[field]=target
        else if(placement && vessel?.recordId===id)object[field]=placement.labwareId
      }
    }
    return placement && vessel && event.event_type === 'create_container'
    ? { ...event, details: { ...event.details, labwareId: placement.labwareId, labwareType: vessel.labwareType } }
    : bound
  })
}
