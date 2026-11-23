import type {JourneyView} from '../../../server/src/journeys/types'
/** Compatibility accessor; GC facts and rules are now evaluated server-side. */
export function gcJourneyMap(view:JourneyView):JourneyView{return view}
