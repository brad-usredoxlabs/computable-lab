import type { DeckAdoptionState, DeckPreviewLike } from './deckAdoption'
import { bindReturnedPlacementEvents } from './returnedPlacementEvents'

export function moveReviewGraph(state: DeckAdoptionState, preview: DeckPreviewLike, events = preview.previewEvents) {
  if (!events.some(event => event.event_type === 'move_labware')) return undefined
  const proposed = bindReturnedPlacementEvents(events, preview.previewLabwares, preview.previewPlacements, state)
  return {
    runId: state.runId,
    events: [...state.events, ...proposed].filter(event => event.event_type === 'move_labware'),
    labwares: Object.values({ ...state.labwares, ...preview.previewLabwares }),
    editorLayout: {
      placements: [...state.placements, ...preview.previewPlacements],
      equipments: Object.values({ ...state.equipments, ...preview.previewEquipments }),
    },
  }
}
