import {
  projectMixture,
  projectCombinedMixture,
  projectRetainedMixture,
  type WellComputedState,
} from '../../graph/lib/eventGraph'
import type { CompositionEntryValue, ConcentrationValue } from '../../types/material'
import type { SourceWell } from './draftSources'

export interface Recipe {
  medium: string
  supplement: string
  percent: string
  solvent: string
  vehiclePercent: string
  stockMm: string
  prefill: string
  transfer: string
}

function component(
  label: string,
  role: CompositionEntryValue['role'],
  concentration?: ConcentrationValue,
): CompositionEntryValue {
  return { componentRef: { kind: 'record', id: 'draft:' + label, label }, role, concentration }
}
const fraction = (value: number) => ({ value, unit: '% v/v' })
const ul = (value: number) => ({ value, unit: 'uL' })

export function seriesVolumes(recipe: Recipe) {
  const prefill = Number(recipe.prefill)
  const transfer = Number(recipe.transfer)
  const pct = Number(recipe.percent)
  if (
    !recipe.medium.trim() ||
    !(pct >= 0 && pct < 100) ||
    !!pct !== !!recipe.supplement.trim() ||
    (recipe.stockMm && !(Number.isFinite(Number(recipe.stockMm)) && Number(recipe.stockMm) > 0))
  )
    return
  const fixed = recipe.vehiclePercent.trim() !== ''
  const fraction = Number(recipe.vehiclePercent) / 100
  const mixed = prefill + transfer
  if (
    ![prefill, transfer, mixed].every((v) => Number.isFinite(v) && v > 0) ||
    (fixed && (!(fraction > 0 && fraction < 1) || !recipe.solvent.trim()))
  )
    return
  const stock = fixed ? mixed * fraction : transfer
  const vehicle = fixed ? prefill * fraction : 0
  return {
    prefill,
    transfer,
    mixed,
    stock,
    firstMedium: mixed - stock,
    vehicle,
    otherMedium: prefill - vehicle,
  }
}

export function calculateSeries(recipe: Recipe, source: SourceWell, count: number) {
  const volumes = seriesVolumes(recipe)
  const pct = Number(recipe.percent)
  const stock = recipe.stockMm ? { value: Number(recipe.stockMm), unit: 'mM' } : source.concentration
  if (!source.name || !volumes || (stock && !(Number.isFinite(stock.value) && stock.value > 0))) return []
  const base = [component(recipe.medium, 'solvent', fraction(100 - pct))]
  if (pct) base.push(component(recipe.supplement, 'additive', fraction(pct)))
  const treatment = [component(source.name, 'solute', stock)]
  if (recipe.solvent.trim()) treatment.push(component(recipe.solvent, 'solvent', fraction(100)))
  const { transfer, stock: stockVolume, vehicle, firstMedium, otherMedium } = volumes
  const medium = (value: number) =>
    projectMixture({ material: recipe.medium, volume: ul(value), composition_snapshot: base })
  const stockSolution = projectMixture({
    material: source.name,
    volume: ul(stockVolume),
    composition_snapshot: treatment,
  })
  let mixed = projectCombinedMixture(medium(firstMedium), stockSolution, stockVolume)
  let receiver = medium(otherMedium)
  if (vehicle) {
    const solvent = projectMixture({
      material: recipe.solvent,
      volume: ul(vehicle),
      composition_snapshot: [component(recipe.solvent, 'solvent', fraction(100))],
    })
    receiver = projectCombinedMixture(receiver, solvent, vehicle)
  }
  const results: WellComputedState[] = []
  for (let i = 0; i < count; i++) {
    if (i > 0) mixed = projectCombinedMixture(receiver, mixed, transfer)
    const retained = projectRetainedMixture(mixed, transfer)
    for (const entry of retained.materials) {
      // Compare a series in one concentration unit. A carrier volume belongs
      // to the stock solution, never to the dissolved compound.
      if (entry.concentration) entry.concentration.fixedDisplayUnit = true
      if (entry.concentration?.unit === '% v/v' && entry.role !== 'solute') {
        // Only a volume fraction supports an individual component volume.
        entry.volumeIsCarrier = false
        entry.volume_uL = (entry.concentration.value * retained.volume_uL) / 100
      }
      if (entry.role === 'solute') {
        entry.volumeIsCarrier = true
        if (!stock) entry.concentrationUnknown = true
      }
    }
    results.push(retained)
  }
  return results
}
