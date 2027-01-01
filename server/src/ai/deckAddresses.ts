import type { LabwareSummary } from './types.js'
import { object } from '../revisions/RecordRevisionService.js'

function labels(raw: unknown): string[] | undefined {
  return Array.isArray(raw) && raw.every(value => typeof value === 'string' && value.trim()) ? raw : undefined
}

// Use the editor's address conventions (getLabwareWellIds). A single vessel
// has address "1". Linear and grid placements use their own labels.
export function soleAddress(row: LabwareSummary): string | undefined {
  const {addressing,wellIds} = row
  if (!addressing || (wellIds !== undefined && labels(wellIds)?.length !== 1)) return
  const id = wellIds?.[0]
  if (addressing.type === 'single') return id ?? '1'
  if (addressing.type === 'linear') {
    const linear = labels(addressing.linearLabels)
    if (addressing.linearLabels === undefined) return id
    return linear?.length === 1 && (!id || id === linear[0]) ? linear[0] : undefined
  }
  if (addressing.type !== 'grid') return
  const rows = labels(addressing.rowLabels), columns = labels(addressing.columnLabels)
  const one = (value: unknown) => Array.isArray(value) ? value.length === 1 : value === 1
  const height = [addressing.rows, row.rows, rows].filter(v=>v!==undefined)
  const width = [addressing.columns, row.columns, columns].filter(v=>v!==undefined)
  if (!height.length || !width.length || !height.every(one) || !width.every(one)) return
  if (!rows || !columns) return id
  const label = rows[0]! + columns[0]!
  return !id || id === label ? label : undefined
}

// Saved graph records contain much more than the chat needs. Preserve every
// placement for name ambiguity checks, without exposing the event history.
export function savedDeckSummaries(raw: unknown): LabwareSummary[] {
  if (!Array.isArray(raw)) return []
  const deck: LabwareSummary[] = []
  for (const item of raw) {
    const {labwareId,labwareType,name,addressing,wellIds} = object(item)
    if (typeof labwareId !== 'string' || !labwareId || typeof labwareType !== 'string') return []
    const row: LabwareSummary = {labwareId,labwareType,name:typeof name==='string'?name:labwareId}
    const a = object(addressing)
    if (a.type==='single' || a.type==='linear' || a.type==='grid') {
      row.addressing={type:a.type}
      for (const key of ['rowLabels','columnLabels','linearLabels'] as const)
        if (a[key]!==undefined) row.addressing[key]=labels(a[key])??[]
      for (const key of ['rows','columns'] as const)
        if (a[key]!==undefined) row.addressing[key]=typeof a[key]==='number'?a[key]:labels(a[key])??[]
    }
    if (wellIds!==undefined) row.wellIds=labels(wellIds)??[]
    const address=soleAddress(row)
    if (address) row.wellIds=[address]
    deck.push(row)
  }
  return deck
}
