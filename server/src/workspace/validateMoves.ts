import { EquipmentCapabilityService } from '../capabilities/EquipmentCapabilityService.js'
import { EquipmentAcceptanceService } from '../capabilities/EquipmentAcceptanceService.js'
import { labwarePhysicalFacts, type LabwareLike } from '../capabilities/labwarePhysicalFacts.js'
import type { PlatformRegistry } from '../platform-registry/PlatformRegistry.js'
import type { RecordStore } from '../store/types.js'
import { projectLocations, surfaceKeys, type Location, type LocationEvent } from './locations.js'

/** The record boundary covers both direct edits and accepted proposals. */
export async function validateMoves(
  payload: Record<string, unknown>,
  store: RecordStore,
  registry?: PlatformRegistry,
) {
  const events = (Array.isArray(payload.events) ? payload.events : []) as LocationEvent[]
  if (!events.some((e) => e?.event_type === 'move_labware')) return
  const layout = payload.editorLayout as
    | {
        placements?: Parameters<typeof projectLocations>[0]
        equipments?: Array<{ recordId?: string }>
      }
    | undefined
  const equipment = new Set((layout?.equipments ?? []).flatMap((e) => (e.recordId ? [e.recordId] : [])))
  const items = new Map<string, LabwareLike>()
  for (const item of (payload.labwares ?? []) as LabwareLike[])
    if (item.labwareId) items.set(item.labwareId, item)
  const run = typeof payload.runId === 'string' ? await store.get(payload.runId) : null
  const lock = (run?.payload as { methodDeckLock?: { platformId: string; variantId: string } })
    ?.methodDeckLock
  const variant = lock && registry?.getVariant(lock.platformId, lock.variantId)
  if (lock && !variant) return 'The saved workspace layout is unavailable.'
  const replay = projectLocations(layout?.placements ?? [], events, {
    equipment,
    labware: new Set(items.keys()),
    ...(variant ? { surfaces: surfaceKeys(variant) } : {}),
  })
  if (replay.errors.length) return replay.errors.join(' ')
  const service = new EquipmentCapabilityService(store)
  const acceptance = new EquipmentAcceptanceService(service)
  const current = new Map<string, Location>()
  async function place(id: string, host: Location) {
    current.set(id, host)
    if (!host.startsWith('equipment:')) return
    const equipmentId = host.slice(10)
    const { entries } = await service.inventoryEquipmentCapabilities(equipmentId)
    const count = [...current.values()].filter((v) => v === host).length
    const item = labwarePhysicalFacts(items.get(id)!)
    let reason = 'No verified containment rule for ' + equipmentId
    for (const entry of entries) {
      if (!entry.constraints?.seat || entry.methodIds.length) continue
      const result = await acceptance.evaluate({ equipmentId, verbId: entry.verbId, item })
      if (result.verdict !== 'accepted') {
        reason = result.reason
        continue
      }
      if (entry.capabilityRecordId !== result.capabilityRecordId || result.seat !== entry.constraints.seat)
        continue
      const capacity = entry.constraints.capacity
      if (capacity === 'unbounded' || (typeof capacity === 'number' && count <= capacity)) return
      reason = 'Insufficient or unknown capacity for ' + equipmentId
    }
    return reason
  }
  for (const [id, host] of replay.initial) {
    const error = await place(id, host)
    if (error) return error
  }
  for (const { move } of replay.changes) {
    const error = await place(move.labwareId, move.to)
    if (error) return error
  }
  return undefined
}
