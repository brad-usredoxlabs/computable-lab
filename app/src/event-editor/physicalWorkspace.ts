import { homeOf, projectLocations, surfaceKeys, type Location } from '../../../server/src/workspace/locations'
import { getPlatformManifest, getVariantManifest } from '../shared/lib/platformRegistry'
import { labwareFootprintMm } from '../types/labwareFootprint'
import { generateEventId, type PlateEvent } from '../types/events'
import type { EventEditorState, EventEditorPreview } from './EventEditorContext'
import type { EventEditorPlacement } from './types'
import { nextLawnPosition } from './right-pane/ai/draftPreview'
import { resolveOrientation, validatePlacement } from './lib/placementRules'

export function planMove(labwareId: string, from: Location, to: Location): EventEditorPreview {
  return {
    previewLabwares: {},
    previewPlacements: [],
    previewEvents: [
      {
        event_type: 'move_labware',
        eventId: generateEventId(),
        details: { labwareId, from, to },
      },
    ],
  }
}

type WorkspaceState = Pick<
  EventEditorState,
  'labwares' | 'equipments' | 'placements' | 'platforms' | 'platformId' | 'variantId'
>
export function workspaceAt(state: WorkspaceState, events: PlateEvent[], through = events.length) {
  const variant = getVariantManifest(state.platforms ?? [], state.platformId, state.variantId)
  const platform = getPlatformManifest(state.platforms ?? [], state.platformId)
  const anchors = state.placements ?? []
  const equipment = new Map<string, string>()
  for (const p of anchors) {
    if (p.entityKind !== 'equipment') continue
    const item = state.equipments?.[p.equipmentId ?? p.labwareId]
    if (item?.recordId) equipment.set(item.recordId, item.name)
  }
  const scope = {
    equipment: new Set(equipment.keys()),
    labware: new Set(Object.keys(state.labwares ?? {})),
    surfaces: variant ? surfaceKeys(variant) : new Set<string>(),
  }
  const projection = projectLocations(anchors, events, scope, through)
  const { positions, errors } = projection
  for (const { move } of projection.changes) {
    if (!anchors.some((p) => p.labwareId === move.labwareId))
      errors.push('Place ' + move.labwareId + ' in the workspace before recording a move.')
    if (variant && platform && move.to.startsWith('slot:')) {
      const check = validatePlacement({
        platform,
        variant,
        location: { kind: 'slot', slotId: move.to.slice(5) },
        labware: state.labwares[move.labwareId]!,
      })
      if (!check.ok) errors.push(...check.errors)
    }
  }
  const placements: EventEditorPlacement[] = []
  const offBench: EventEditorPlacement[] = []
  const destinations = new Map<string, string>()
  for (const key of scope.surfaces)
    destinations.set(key, key === 'bench' ? 'Bench' : key === 'side' ? 'Side bench' : key)
  for (const [id, name] of equipment) destinations.set('equipment:' + id, name)
  for (const { move } of projection.changes)
    for (const loc of [move.from, move.to]) {
      if (loc.startsWith('storage:')) destinations.set(loc, loc.slice(8))
    }
  const label = (location: string) => destinations.get(location) ?? location
  const relocating: EventEditorPlacement[] = []
  for (const p of anchors) {
    if (
      !p.location ||
      p.entityKind === 'equipment' ||
      !positions.has(p.labwareId) ||
      positions.get(p.labwareId) === homeOf(p)
    )
      placements.push(p)
    else relocating.push(p)
  }
  for (const p of relocating) {
    const labware = state.labwares[p.labwareId]!
    const loc = positions.get(p.labwareId)!
    if (loc.startsWith('slot:') && variant && platform) {
      const location = { kind: 'slot' as const, slotId: loc.slice(5) }
      const check = validatePlacement({ platform, variant, location, labware })
      if (check.ok)
        placements.push({ ...p, location, orientation: resolveOrientation(check, p.orientation, labware) })
      else {
        errors.push(...check.errors)
        offBench.push(p)
      }
    } else if (loc === 'bench' || loc === 'side') {
      const surfaceId = loc === 'side' ? 'side' : 'primary'
      const surface = loc === 'side' ? variant?.sideLawn : variant?.surface
      const fp = labwareFootprintMm(labware, p.orientation === 'portrait' ? 'portrait' : 'landscape')
      const existing = placements.filter(
        (a) => a.location.kind === 'lawn' && (a.location.surfaceId ?? 'primary') === surfaceId,
      )
      const location = nextLawnPosition(
        { wMm: fp.length, hMm: fp.width },
        existing,
        [],
        state.labwares,
        surface,
      )
      if (
        !surface ||
        location.xMm + fp.length > surface.widthMm ||
        location.yMm + fp.width > surface.heightMm
      ) {
        errors.push('No space on ' + label(loc) + ' for ' + labware.name)
        offBench.push(p)
      } else placements.push({ ...p, location: { ...location, surfaceId } })
    } else offBench.push(p)
  }
  return { ...projection, placements, offBench, destinations, label, equipment }
}

export function workspaceInventory(state: EventEditorState) {
  const view = workspaceAt(state, state.events ?? [])
  return (state.placements ?? []).map((p) => {
    const item = p.entityKind === 'equipment' ? state.equipments?.[p.equipmentId ?? p.labwareId] : undefined
    return item
      ? { slotId: homeOf(p), moduleId: item.recordId ?? item.equipmentId }
      : {
          slotId: view.positions.get(p.labwareId) ?? (p.location ? homeOf(p) : 'unknown'),
          labwareId: p.labwareId,
        }
  })
}

// All editor entry points derive infrastructure from the same manifest.
// Inventory is descriptive and cannot restrict subsequent additions.
export function workspaceScope(
  state: EventEditorState,
  platformId = state.platformId,
  variantId = state.variantId,
) {
  const variant = getVariantManifest(state.platforms ?? [], platformId, variantId)
  if (!variant) return undefined
  const keys = surfaceKeys(variant)
  const allowedSurfaces: Array<'slot' | 'lawn'> = []
  if (variant.slots.length) allowedSurfaces.push('slot')
  if (variant.surface || variant.sideLawn) allowedSurfaces.push('lawn')
  if (!allowedSurfaces.length) return undefined
  const focus = state.placements?.find(
    (p) => p.placementId === state.focusPlacementId && p.entityKind !== 'equipment',
  )
  return {
    locked: Boolean(state.runId),
    ...(state.runId ? { runId: state.runId } : {}),
    platformId,
    variantId,
    allowedSurfaces,
    allowedSlots: [...keys].filter((k) => k.startsWith('slot:')).map((k) => k.slice(5)),
    existingLabwareIds: Object.keys(state.labwares ?? {}),
    ...(focus ? { focusedLabwareId: focus.labwareId } : {}),
  }
}
