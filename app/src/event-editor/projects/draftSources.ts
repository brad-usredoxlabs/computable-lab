import { parseCaymanRows } from '../../../../server/src/ingestion/adapters/caymanPlateMapRows'
import { apiClient } from '../../shared/api/client'
import type { PlateLayoutTemplate } from '../../types/reuse'

export interface SourceWell {
  name: string
  page?: number
  concentration?: { value: number; unit: string }
}
export interface SourcePlate {
  id: string
  title: string
  wells: Map<string, SourceWell>
}

export function readPlates(id: string, title: string, pages: Array<{ pageNumber: number; text: string }>) {
  const plates = new Map<number, SourcePlate>()
  for (const row of parseCaymanRows(pages)) {
    const plate = plates.get(row.plateNumber) ?? {
      id: id + '#' + row.plateNumber,
      title: title + ' · Plate ' + row.plateNumber,
      wells: new Map<string, SourceWell>(),
    }
    if (plate.wells.has(row.well)) throw Error('Duplicate well ' + row.well + ' in ' + plate.title)
    if (row.unused || row.itemNumber)
      plate.wells.set(row.well, { name: row.unused ? '' : row.normalizedContents, page: row.pageNumber })
    plates.set(row.plateNumber, plate)
  }
  return [...plates.values()].filter((p) => p.wells.size)
}

export async function sourcePlates(label: string) {
  const cayman = /\bcayman\b/i.test(label)
  const templates = await apiClient.searchRecordsByKind(label, 'plate-layout-template', 50)
  const plates: SourcePlate[] = []
  for (const item of templates.records) {
    const template = (await apiClient.getRecord(item.recordId)).payload as unknown as PlateLayoutTemplate
    const wells = new Map<string, SourceWell>()
    for (const { selector, inputs } of template.assignments) {
      if (selector.kind !== 'explicit') continue
      const [input] = inputs
      for (const well of selector.wells) {
        if (wells.has(well)) throw Error('Ambiguous source well ' + well)
        if (inputs.length === 1 && input?.material_ref?.label)
          wells.set(well, { name: input.material_ref.label, concentration: input.concentration })
      }
    }
    if (wells.size) plates.push({ id: item.recordId, title: item.title, wells })
  }
  if (!cayman) return plates
  const pdfs = await apiClient.searchRecordsByKind('Cayman', 'vendor-pdf', 100)
  for (const item of pdfs.records) {
    if (/\bsds\b/i.test(item.title.replaceAll('_', ' '))) continue
    const pages = (await apiClient.getRecord(item.recordId)).payload.extractedText
    if (!Array.isArray(pages) || !pages.every((p) => typeof p?.text === 'string')) continue
    const header = pages[0]?.text ?? ''
    if (!/screening library/i.test(header) || !/plate\s+well\s+contents/i.test(header)) continue
    if (/\bnatural\b/i.test(label) && !/natural products/i.test(header)) continue
    plates.push(...readPlates(item.recordId, item.title, pages))
  }
  return plates
}
