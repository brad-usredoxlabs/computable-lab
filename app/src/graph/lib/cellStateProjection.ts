import {parse} from 'yaml'
import raw from '../../../../config/drafting/cell-state-projection.yaml?raw'
import type {WellComputedState, WellComponentLedgerEntry} from './eventGraph'

export const cellStatePolicy = parse(raw) as {
  cellRole: string; retainedGrowthModes: string[]
  growth: {model: string; multiplierPerDoubling: number; origin: string; label: string; unmodelledLabel: string; mixedCohorts: string; unknownDuration: string; overflow: string}
  durationTerms: Array<{pattern: string; hoursPerUnit: number}>
  isoDurationPattern: string; isoDurationTerms: Array<{group: number; hoursPerUnit: number}>
  operations: {aspirate: {removeAllWhenVolumeOmitted: boolean}}
}
export interface GrowthProjection {
  initialCount: number
  elapsedHours: number
  doublingTimeHours: number
  incubationEventIds: string[]
}
export function incubationHours(duration: string | undefined): number | undefined {
  if (!duration) return undefined
  const iso = duration.match(new RegExp(cellStatePolicy.isoDurationPattern, 'i'))
  if (iso && iso.slice(1).some(value => value !== undefined)) {
    return cellStatePolicy.isoDurationTerms.reduce((sum, term) => sum + Number(iso[term.group] ?? 0) * term.hoursPerUnit, 0)
  }
  let hours = 0, found = false, residue = duration
  for (const term of cellStatePolicy.durationTerms) {
    residue = residue.replace(new RegExp(term.pattern, 'gi'), (_match, value: string) => {
      hours += Number(value) * term.hoursPerUnit; found = true; return ''
    })
  }
  return found && !residue.trim() ? hours : undefined
}
export function retainedCell(component: WellComponentLedgerEntry): boolean {
  return component.role === cellStatePolicy.cellRole && cellStatePolicy.retainedGrowthModes.includes(component.growthMode ?? '')
}
export function projectGrowth(component: WellComponentLedgerEntry, state: WellComputedState, doublingTimeHours?: number): WellComponentLedgerEntry {
  if (!retainedCell(component) || typeof component.count !== 'number' || !doublingTimeHours || doublingTimeHours <= 0) return component
  if (component.growthNotModelled) return component
  const afterSeed = state.eventHistory.indexOf(component.sourceEventId)
  const covered = new Set(component.growthProjections?.flatMap(projection => projection.incubationEventIds) ?? [])
  const incubations = state.incubations.filter(incubation => state.eventHistory.indexOf(incubation.eventId) > afterSeed && !covered.has(incubation.eventId))
  if (!incubations.length) return component
  const durations = incubations.map(incubation => incubationHours(incubation.duration))
  if (durations.some(hours => hours === undefined)) return {...component, growthNotModelled: cellStatePolicy.growth.unknownDuration}
  const elapsedHours = (durations as number[]).reduce((sum, hours) => sum + hours, 0)
  if (cellStatePolicy.growth.model !== 'exponential_doubling') throw new Error('Unsupported declared cell growth model')
  const count = component.count * cellStatePolicy.growth.multiplierPerDoubling ** (elapsedHours / doublingTimeHours)
  if (!Number.isFinite(count)) return {...component, growthNotModelled: cellStatePolicy.growth.overflow}
  return {...component, count, growthProjections: [...(component.growthProjections ?? []), {
    initialCount: component.count, elapsedHours, doublingTimeHours, incubationEventIds: incubations.map(incubation => incubation.eventId),
  }]}
}
export function describeProjectedGrowth(count: number | undefined, projections: GrowthProjection[] | undefined, unmodelled?: string): string | undefined {
  if (unmodelled && count !== undefined) return cellStatePolicy.growth.unmodelledLabel.replace('{reason}', unmodelled).replace('{count}', Math.round(count).toLocaleString('en-US'))
  const projection = projections?.at(-1)
  if (count === undefined || !projection) return undefined
  return cellStatePolicy.growth.label.replace('{count}', Math.round(count).toLocaleString('en-US'))
    .replace('{hours}', String(projection.doublingTimeHours)).replace('{elapsed}', String(projection.elapsedHours))
}
