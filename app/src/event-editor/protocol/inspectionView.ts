import type {ProtocolReplayProjection} from './protocolReplay'
import {getWellEvents} from '../../graph/lib/eventGraph'
import {getLabwareWellIds,type Labware} from '../../types/labware'
import type {WellId} from '../../types/plate'
/** Same event coverage authority as scientific replay, including both transfer
 * sides and whole-labware operations. This never touches the AI preview. */
export function inspectionWellStatuses(inspection:ProtocolReplayProjection|null|undefined,labware:Labware|undefined):ReadonlyMap<WellId,'past'|'current'>{
 const statuses=new Map<WellId,'past'|'current'>();if(!inspection||inspection.diagnostics.length||!labware)return statuses
 const labwares=new Map(Object.entries(inspection.labwares));
 for(const id of getLabwareWellIds(labware)){
  if(getWellEvents(inspection.currentEvents,labware.labwareId,id,labwares).length)statuses.set(id,'current')
  else if(getWellEvents(inspection.beforeEvents,labware.labwareId,id,labwares).length)statuses.set(id,'past')
 }
 return statuses
}
