// Shared by the editor and record validation. Coordinates describe the layout
// of a bench. A physical move changes the host and never edits those coordinates.
export type Location =
  | 'unknown'
  | 'bench'
  | 'side'
  | `slot:${string}`
  | `equipment:${string}`
  | `storage:${string}`
export interface Move {
  labwareId: string
  from: Location
  to: Location
}
export interface LocationEvent {
  eventId: string
  event_type: string
  details: unknown
}
interface Placement {
  labwareId: string
  location: { kind: string; slotId?: string; surfaceId?: string }
}
export function homeOf(p: Placement): Location {
  if (p.location?.kind === 'slot' && p.location.slotId) return `slot:${p.location.slotId}`
  if (p.location?.kind === 'lawn') return p.location.surfaceId === 'side' ? 'side' : 'bench'
  return 'unknown'
}
export function isLocation(value: unknown): value is Location {
  return typeof value === 'string' && /^(?:unknown|bench|side|(?:slot|equipment|storage):\S+)$/.test(value)
}
export function readMove(event: LocationEvent): Move | undefined {
  if (event.event_type !== 'move_labware') return
  const d = event.details as Partial<Move> | undefined
  if (typeof d?.labwareId !== 'string' || !d.labwareId.trim() || !isLocation(d.from) || !isLocation(d.to))
    return
  return { labwareId: d.labwareId, from: d.from, to: d.to }
}

export interface Infrastructure {
  labware: Set<string>
  equipment: Set<string>
  surfaces?: Set<string>
}
export function projectLocations(
  placements: Placement[],
  events: LocationEvent[],
  scope: Infrastructure,
  through = events.length,
) {
  const positions = new Map<string, Location>()
  const errors: string[] = []
  for (const id of scope.labware) positions.set(id, 'unknown')
  for (const p of placements) if (scope.labware.has(p.labwareId)) positions.set(p.labwareId, homeOf(p))
  const known = (loc: Location) =>
    loc.startsWith('equipment:')
      ? scope.equipment.has(loc.slice(10))
      : loc === 'unknown' || loc.startsWith('storage:') || !scope.surfaces || scope.surfaces.has(loc)
  const moves = events.map(readMove)
  // An explicit first origin records the starting host. The display anchor
  // remains available when a vessel returns from equipment or storage.
  const seen = new Set<string>()
  for (const m of moves) {
    if (!m || seen.has(m.labwareId) || !scope.labware.has(m.labwareId)) continue
    seen.add(m.labwareId)
    if (known(m.from)) positions.set(m.labwareId, m.from)
  }
  const initial = new Map(positions)
  const slots = new Set<string>()
  for (const loc of positions.values()) {
    if (!loc.startsWith('slot:')) continue
    if (slots.has(loc)) errors.push('Multiple initial occupants of ' + loc)
    slots.add(loc)
  }
  const changes: Array<{ move: Move; index: number }> = []
  for (let i = 0; i < Math.min(through, events.length); i++) {
    const event = events[i]!
    if (event.event_type !== 'move_labware') continue
    const m = moves[i]
    const fail = (reason: string) => errors.push('Move #' + (i + 1) + ' — ' + reason)
    if (!m) {
      fail('Specify labware, origin and destination.')
      continue
    }
    if (!positions.has(m.labwareId)) {
      fail('Unknown labware ' + m.labwareId)
      continue
    }
    if (!known(m.from) || !known(m.to)) {
      fail('Location unavailable for ' + m.from + ' → ' + m.to)
      continue
    }
    if (m.from === m.to || m.to === 'unknown') {
      fail('Choose a different, known destination.')
      continue
    }
    if (positions.get(m.labwareId) !== m.from) {
      fail('Origin conflicts with the previous move.')
      continue
    }
    if (m.to.startsWith('slot:') && slots.has(m.to)) {
      fail('Occupied ' + m.to)
      continue
    }
    slots.delete(m.from)
    if (m.to.startsWith('slot:')) slots.add(m.to)
    positions.set(m.labwareId, m.to)
    changes.push({ move: m, index: i })
  }
  return { initial, positions, changes, errors }
}

export function surfaceKeys(variant: {
  surface?: unknown
  sideLawn?: unknown
  slots: Array<{ id: string; kind: string; reachable?: boolean }>
}) {
  return new Set([
    ...(variant.surface ? ['bench'] : []),
    ...(variant.sideLawn ? ['side'] : []),
    ...variant.slots
      .filter((s) => s.reachable !== false && s.kind !== 'special' && s.kind !== 'trash')
      .map((s) => 'slot:' + s.id),
  ])
}
