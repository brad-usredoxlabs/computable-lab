import type { Labware } from '../types/labware'
import { getLabwareDefinitionById } from '../types/labwareDefinition'
import { LABWARE_TYPE_LABELS } from '../types/labware'

function normalizedName(name: string | undefined): string {
  return (name ?? '').trim().toLowerCase()
}

const placeholder = /^labware\s*\d*$/i

function descriptiveName(item: Labware) {
  const name = item.name?.trim()
  const label = LABWARE_TYPE_LABELS[item.labwareType]
  const definition = getLabwareDefinitionById(item.definitionId)
  if (name && !placeholder.test(name) && name !== label && name !== item.definitionId && name !== definition?.display_name) return name
  if (definition?.display_name && item.labwareType === 'definition') return definition.display_name
  if (label && item.labwareType !== 'definition') return label.replace(/ \([^)]*\)$/, '')
  return (item.definitionId || item.renderProfile || 'Vessel').replace(/[_-]+/g, ' ')
}

function uniqueName(base: string, used: Set<string>) {
  let name = base
  for (let n = 2; used.has(normalizedName(name)); n++) name = base + ' ' + n
  return name
}

// Show meaningful labels for legacy placeholders without editing the stored graph.
export function visibleLabwares(items: Record<string, Labware>) {
  const used = new Set(Object.values(items).map(item => normalizedName(item.name)))
  let result = items
  for (const [id, item] of Object.entries(items)) {
    if (!placeholder.test(item.name?.trim() ?? '')) continue
    if (result === items) result = {...items}
    const name = uniqueName(descriptiveName(item), used)
    used.add(normalizedName(name))
    result[id] = {...item, name}
  }
  return result
}

export function assignVisibleLabwareHandle(labware: Labware, existing: Iterable<Labware>): Labware {
  const byId = Object.fromEntries(Array.from(existing, item => [item.labwareId, item]))
  const used = new Set(Object.values(visibleLabwares(byId)).map(item => normalizedName(item.name)))
  const name = uniqueName(descriptiveName(labware), used)
  return name === labware.name ? labware : {...labware, name}
}

/**
 * Find an existing labware whose name collides with `name` (case-insensitive,
 * trimmed). `excludeLabwareId` skips the labware being renamed so changing
 * only the casing of its own name ("plate1" → "Plate1") is not a conflict.
 * Duplicate display names are rejected because the AI's loose labware-ref
 * repair requires a unique name match.
 */
export function findLabwareNameConflict(
  name: string,
  existing: Iterable<Labware>,
  excludeLabwareId?: string,
): Labware | null {
  const needle = normalizedName(name)
  if (!needle) return null
  for (const labware of existing) {
    if (excludeLabwareId !== undefined && labware.labwareId === excludeLabwareId) continue
    if (normalizedName(labware.name) === needle) return labware
  }
  return null
}

export function assignVisibleLabwareHandles(
  labwares: Record<string, Labware>,
  existing: Iterable<Labware>,
): Record<string, Labware> {
  const assigned: Record<string, Labware> = {}
  const seen = Array.from(existing)
  for (const [id, labware] of Object.entries(labwares)) {
    const handled = assignVisibleLabwareHandle(labware, seen)
    assigned[id] = handled
    seen.push(handled)
  }
  return assigned
}
