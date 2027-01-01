/**
 * Event Graph State Computation Library.
 *
 * Computes the state of each well/slot after applying all events in the graph.
 * Tracks volumes, materials, and event history.
 */

import type { WellId } from '../../types/plate'
import type { Labware } from '../../types/labware'
import { isTubeRack, defaultTubeForLabware, getLabwareWellIds } from '../../types/labware'
import type {
  PlateEvent,
  AddMaterialDetails,
  TransferDetails,
  MixDetails,
  WashDetails,
  AspirationDetails,
  IncubateDetails,
  HarvestDetails,
  PlaceTubeDetails,
  MoveTubeDetails,
} from '../../types/events'
import { getAddMaterialRef, getRefLabel, normalizeTransferDetails } from '../../types/events'
import {
  inferConcentrationBasis,
  normalizeConcentrationUnit,
  type ConcentrationBasis,
  type ConcentrationValue,
} from '../../types/material'
import { compileMacroProgram } from './macroPrograms'
import { resolvePlacedVesselAttribution } from './placedVesselAttribution'
import { loadParticipationConvention } from '../../shared/lib/participationConvention'
import { loadMixtureShareConvention, formatMixtureShare, wellVolumePercentFormatter } from './mixtureShareFormat'
import { coversWholeLabware } from '../../shared/lib/labwareOperations'
import {cellStatePolicy, retainedCell, projectGrowth, type GrowthProjection} from './cellStateProjection'

export interface MaterialEntry {
  growthNotModelled?: string
  growthMode?: string
  growthProjections?: GrowthProjection[]
  sourceContributions?: Array<{sourceEventId:string; sourceLabel:string; volume_uL:number; materialSpecRef?:string; materialInstanceRef?:string; vendorProductRef?:string}>
  materialRef: string
  role?: string
  materialSpecRef?: string
  aliquotRef?: string
  materialInstanceRef?: string
  vendorProductRef?: string
  volume_uL: number
  /** SH-QA-4: true when volume_uL is the MIXTURE's carrier volume stamped on a
   * multi-entry composition_snapshot row — NOT this material's own volume.
   * Presentation must not publish it as a per-component volume. */
  volumeIsCarrier?: boolean
  /** Attributable volume from a declared volume fraction, before display rounding. */
  componentVolume_uL?: number
  /** SH-QA-4: proportion share generically parsed from the snapshot entry's
   * `source` string (e.g. "50%"); absent when the source does not parse. */
  fractionOfMixture?: string
  /** SH-QA-4: event-level counter density attached to the row carrying the count. */
  counterDensityOrigin?: string
  counterDensity?: ConcentrationValue
  concentration?: ConcentrationValue & { fixedDisplayUnit?: boolean }
  concentrationUnknown?: boolean
  count?: number
  sourceEventId: string
}

type CanonicalAmountKind = 'mol' | 'g' | 'U' | 'count' | 'uL' | 'ratio'

export interface WellComponentLedgerEntry {
  growthNotModelled?: string
  growthMode?: string
  growthProjections?: GrowthProjection[]
  componentKey: string
  componentIdentity?: string
  sourceLabel?: string
  materialRef: string
  role?: string
  materialSpecRef?: string
  aliquotRef?: string
  materialInstanceRef?: string
  vendorProductRef?: string
  carrierVolume_uL: number
  /** SH-QA-4 ledger marker: this row came from a multi-entry composition_snapshot;
   * carrierVolume_uL is the mixture's carrier, not the component's own volume.
   * The ledger keeps the carrier (transfer/dilution bookkeeping scales it) — only
   * the per-row PUBLICATION changes. */
  volumeIsCarrier?: boolean
  fractionOfMixture?: string
  counterDensityOrigin?: string
  counterDensity?: ConcentrationValue
  concentrationUnit?: string
  concentrationBasis?: ConcentrationBasis
  canonicalAmountKind?: CanonicalAmountKind
  canonicalAmountValue?: number
  concentrationUnknown: boolean
  count?: number
  sourceEventId: string
}

export interface WellComputedState {
  volume_uL: number
  components: WellComponentLedgerEntry[]
  materials: MaterialEntry[]
  eventHistory: string[]
  lastEventId: string | null
  harvested: boolean
  incubations: Array<{
    duration?: string
    temperature?: { value: number; unit: string }
    eventId: string
    co2Percent?: number
    atmosphere?: string
  }>
  /**
   * Tube occupying this rack position, if any (lightweight occupancy — size
   * only). Undefined = empty slot. Set by place_tube/move_tube and auto-implied
   * when material lands in a tubeless rack well; capacity follows this tube.
   */
  tube?: {
    sizeLabel: string
    maxVolume_uL: number
    wellShape?: 'round' | 'square' | 'v-bottom' | 'conical' | 'cylindrical'
    /** True when this tube was auto-implied (material added without an explicit place_tube). */
    implied?: boolean
  }
}

type ConcentrationDescriptor = {
  basis?: ConcentrationBasis
  amountKind: CanonicalAmountKind
  baseVolume: 'L' | 'mL' | 'uL'
  toCanonicalPerBaseVolume: (value: number) => number
  fromCanonicalPerBaseVolume: (value: number) => number
}

const CONCENTRATION_DESCRIPTORS: Record<string, ConcentrationDescriptor> = {
  M: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
  mM: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-3,
    fromCanonicalPerBaseVolume: (value) => value / 1e-3,
  },
  uM: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-6,
    fromCanonicalPerBaseVolume: (value) => value / 1e-6,
  },
  nM: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-9,
    fromCanonicalPerBaseVolume: (value) => value / 1e-9,
  },
  pM: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-12,
    fromCanonicalPerBaseVolume: (value) => value / 1e-12,
  },
  fM: {
    basis: 'molar',
    amountKind: 'mol',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-15,
    fromCanonicalPerBaseVolume: (value) => value / 1e-15,
  },
  'g/L': {
    basis: 'mass_per_volume',
    amountKind: 'g',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
  'mg/mL': {
    basis: 'mass_per_volume',
    amountKind: 'g',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
  'ug/mL': {
    basis: 'mass_per_volume',
    amountKind: 'g',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-3,
    fromCanonicalPerBaseVolume: (value) => value / 1e-3,
  },
  'ng/mL': {
    basis: 'mass_per_volume',
    amountKind: 'g',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 1e-6,
    fromCanonicalPerBaseVolume: (value) => value / 1e-6,
  },
  'U/mL': {
    basis: 'activity_per_volume',
    amountKind: 'U',
    baseVolume: 'mL',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
  'U/uL': {
    basis: 'activity_per_volume',
    amountKind: 'U',
    baseVolume: 'mL',
    toCanonicalPerBaseVolume: (value) => value * 1000,
    fromCanonicalPerBaseVolume: (value) => value / 1000,
  },
  'cells/mL': {
    basis: 'count_per_volume',
    amountKind: 'count',
    baseVolume: 'mL',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
  'cells/uL': {
    basis: 'count_per_volume',
    amountKind: 'count',
    baseVolume: 'mL',
    toCanonicalPerBaseVolume: (value) => value * 1000,
    fromCanonicalPerBaseVolume: (value) => value / 1000,
  },
  '% v/v': {
    basis: 'volume_fraction',
    amountKind: 'uL',
    baseVolume: 'uL',
    toCanonicalPerBaseVolume: (value) => value / 100,
    fromCanonicalPerBaseVolume: (value) => value * 100,
  },
  '% w/v': {
    basis: 'mass_fraction',
    amountKind: 'g',
    baseVolume: 'L',
    toCanonicalPerBaseVolume: (value) => value * 10,
    fromCanonicalPerBaseVolume: (value) => value / 10,
  },
  '%': {
    amountKind: 'uL',
    baseVolume: 'uL',
    toCanonicalPerBaseVolume: (value) => value / 100,
    fromCanonicalPerBaseVolume: (value) => value * 100,
  },
  X: {
    amountKind: 'ratio',
    baseVolume: 'uL',
    toCanonicalPerBaseVolume: (value) => value,
    fromCanonicalPerBaseVolume: (value) => value,
  },
}

function createEmptyWellState(): WellComputedState {
  return {
    volume_uL: 0,
    components: [],
    materials: [],
    eventHistory: [],
    lastEventId: null,
    harvested: false,
    incubations: [],
  }
}

function cloneWellState(state: WellComputedState): WellComputedState {
  return {
    volume_uL: state.volume_uL,
    components: state.components.map((component) => ({ ...component })),
    materials: state.materials.map((material) => ({
      ...material,
      concentration: material.concentration ? { ...material.concentration } : undefined,
    })),
    eventHistory: [...state.eventHistory],
    lastEventId: state.lastEventId,
    harvested: state.harvested,
    incubations: state.incubations.map((incubation) => ({
      ...incubation,
      temperature: incubation.temperature ? { ...incubation.temperature } : undefined,
    })),
    ...(state.tube ? { tube: { ...state.tube } } : {}),
  }
}

function toBaseVolume(volume_uL: number, baseVolume: ConcentrationDescriptor['baseVolume']): number {
  if (baseVolume === 'L') return volume_uL / 1_000_000
  if (baseVolume === 'mL') return volume_uL / 1_000
  return volume_uL
}

function normalizeConcentration(concentration?: ConcentrationValue): ConcentrationValue | undefined {
  if (!concentration) return undefined
  const unit = normalizeConcentrationUnit(concentration.unit)
  return {
    ...concentration,
    unit,
    ...(concentration.basis || inferConcentrationBasis(unit)
      ? { basis: concentration.basis || inferConcentrationBasis(unit) }
      : {}),
  }
}

function getDescriptor(concentration?: ConcentrationValue): ConcentrationDescriptor | null {
  if (!concentration?.unit) return null
  return CONCENTRATION_DESCRIPTORS[normalizeConcentrationUnit(concentration.unit)] ?? null
}

function getRecordId(ref: string | { id?: string } | undefined): string | undefined {
  return typeof ref === 'string' ? ref : ref?.id
}

function addMaterialSourceKey(details: AddMaterialDetails, materialLabel: string): string {
  return getRecordId(details.aliquot_ref)
    || getRecordId(details.material_instance_ref)
    || getRecordId(details.material_spec_ref)
    || getRecordId(details.vendor_product_ref)
    || getRecordId(details.material_ref)
    || materialLabel
}

function createComponentKey(details: AddMaterialDetails, materialLabel: string, componentId?: string): string {
  const sourceKey = addMaterialSourceKey(details, materialLabel)
  return componentId ? `${sourceKey}::${componentId}` : sourceKey
}

// SH-QA-4: generic proportion-share parser for composition_snapshot `source`
// strings. The compiler emits "<fraction> of the mixture" (simpleVerbs.ts
// expander); this matches the SHAPE only — never keyed to any material name.
// Unparseable sources yield no fraction (display shows nothing, never a guess).
const MIXTURE_FRACTION_RE = /^\s*([\d.]+\s*%)\s+of\s+the\s+mixture\s*$/i

export function parseMixtureFraction(source: string | undefined): string | undefined {
  if (typeof source !== 'string') return undefined
  const match = MIXTURE_FRACTION_RE.exec(source)
  return match ? match[1].replace(/\s+/g, '') : undefined
}

function createLedgerEntry(
  event: Pick<PlateEvent, 'eventId'>,
  details: AddMaterialDetails,
  materialLabel: string,
  options?: {
    componentId?: string
    concentration?: ConcentrationValue
    role?: string
    count?: number
    /** SH-QA-4: composition-row marker (see MaterialEntry.volumeIsCarrier). */
    volumeIsCarrier?: boolean
    fractionOfMixture?: string
    counterDensityOrigin?: string
    counterDensity?: ConcentrationValue
    /** SH-QA-4 requirement 4: snapshot arms pass ONLY the entry's own
     * concentration — never fall through to the event-level (mixture's). */
    noEventConcentrationFallback?: boolean
    /** Per-row materialSpecRef from a record-kind component_ref (u7carrierref). */
    materialSpecRef?: string
    componentIdentity?: string
  },
): WellComponentLedgerEntry {
  const normalizedConcentration = normalizeConcentration(
    options?.noEventConcentrationFallback
      ? options?.concentration
      : options?.concentration ?? details.concentration,
  )
  const descriptor = getDescriptor(normalizedConcentration)
  const volume_uL = details.volume?.value || 0
  const canComputeAmount = Boolean(normalizedConcentration && descriptor && volume_uL > 0)
  const canonicalAmountValue = canComputeAmount
    ? descriptor!.toCanonicalPerBaseVolume(normalizedConcentration!.value) * toBaseVolume(volume_uL, descriptor!.baseVolume)
    : undefined
  // Per-row materialSpecRef wins over event-level (u7carrierref).
  // The event-level ref is the fallback for single-entry/legacy rows.
  const specRef = options?.materialSpecRef ?? getRecordId(details.material_spec_ref)

  return {
    componentKey: createComponentKey(details, materialLabel, options?.componentId),
    ...(options?.componentIdentity?{componentIdentity:options.componentIdentity}:{}),
    sourceLabel: (typeof details.material==='string'?details.material:getRefLabel(getAddMaterialRef(details))) || materialLabel,
    materialRef: materialLabel,
    ...(options?.role ? { role: options.role } : {}),
    ...(specRef ? { materialSpecRef: specRef } : {}),
    ...(getRecordId(details.aliquot_ref) ? { aliquotRef: getRecordId(details.aliquot_ref) } : {}),
    ...(getRecordId(details.material_instance_ref) ? { materialInstanceRef: getRecordId(details.material_instance_ref) } : {}),
    ...(getRecordId(details.vendor_product_ref) ? { vendorProductRef: getRecordId(details.vendor_product_ref) } : {}),
    carrierVolume_uL: volume_uL,
    ...(options?.volumeIsCarrier ? { volumeIsCarrier: true } : {}),
    ...(options?.fractionOfMixture ? { fractionOfMixture: options.fractionOfMixture } : {}),
    ...(options?.counterDensity ? { counterDensity: options.counterDensity, ...(details.counter_density_origin?{counterDensityOrigin:details.counter_density_origin}:{}) } : {}),
    ...(normalizedConcentration?.unit ? { concentrationUnit: normalizedConcentration.unit } : {}),
    ...(normalizedConcentration?.basis || descriptor?.basis
      ? { concentrationBasis: normalizedConcentration?.basis || descriptor?.basis }
      : {}),
    ...(descriptor?.amountKind ? { canonicalAmountKind: descriptor.amountKind } : {}),
    ...(canonicalAmountValue !== undefined ? { canonicalAmountValue } : {}),
    concentrationUnknown: Boolean(normalizedConcentration && !canComputeAmount),
    ...(typeof options?.count === 'number' ? { count: options.count } : {}),
    sourceEventId: event.eventId,
    ...(options?.role === cellStatePolicy.cellRole && details.cell_growth_mode ? {growthMode: details.cell_growth_mode} : {}),
  }
}

function mergeLedgerEntry(entries: WellComponentLedgerEntry[], incoming: WellComponentLedgerEntry): WellComponentLedgerEntry[] {
  const existing = entries.find((entry) => entry.componentKey === incoming.componentKey)
  if (!existing) return [...entries, incoming]

  if (retainedCell(existing) && incoming.sourceEventId !== existing.sourceEventId) {
    existing.growthNotModelled = cellStatePolicy.growth.mixedCohorts
  }

  existing.carrierVolume_uL += incoming.carrierVolume_uL
  if (typeof incoming.count === 'number') {
    existing.count = (existing.count || 0) + incoming.count
  }

  const compatibleKnownAmount = (
    existing.canonicalAmountKind
    && incoming.canonicalAmountKind
    && existing.canonicalAmountKind === incoming.canonicalAmountKind
    && existing.concentrationUnit === incoming.concentrationUnit
  )

  if (
    compatibleKnownAmount
    && existing.canonicalAmountValue !== undefined
    && incoming.canonicalAmountValue !== undefined
  ) {
    existing.canonicalAmountValue += incoming.canonicalAmountValue
  } else if (
    incoming.canonicalAmountValue !== undefined
    && existing.canonicalAmountValue === undefined
    && !existing.concentrationUnknown
  ) {
    existing.canonicalAmountValue = incoming.canonicalAmountValue
    existing.canonicalAmountKind = incoming.canonicalAmountKind
    existing.concentrationUnit = incoming.concentrationUnit
    existing.concentrationBasis = incoming.concentrationBasis
  } else if (
    incoming.canonicalAmountValue !== undefined
    && existing.canonicalAmountValue !== undefined
    && !compatibleKnownAmount
  ) {
    existing.concentrationUnknown = true
  }

  existing.concentrationUnknown = existing.concentrationUnknown || incoming.concentrationUnknown
  return entries
}

function isMeaningfulComponent(component: WellComponentLedgerEntry): boolean {
  return (component.role === 'solute' && component.carrierVolume_uL > 0)
    || component.carrierVolume_uL > 0.001
    || (component.canonicalAmountValue || 0) > 0
    || (component.count || 0) > 0
}

function transferLedgerEntries(sourceState: WellComputedState, transferVolume_uL: number): WellComponentLedgerEntry[] {
  if (transferVolume_uL <= 0 || sourceState.volume_uL <= 0) return []
  const fraction = Math.min(1, transferVolume_uL / sourceState.volume_uL)
  return sourceState.components
    .map((component) => ({
      ...component,
      carrierVolume_uL: component.carrierVolume_uL * fraction,
      ...(component.canonicalAmountValue !== undefined
        ? { canonicalAmountValue: component.canonicalAmountValue * fraction }
        : {}),
      ...(typeof component.count === 'number' ? { count: component.count * fraction } : {}),
    }))
    .filter(isMeaningfulComponent)
}

// SH-QA-4: structural predicate for the formulation-carrier solvent row —
// ALL five conditions must hold. The role string comes from DATA (convention),
// never hardcoded. Used by syncDerivedMaterials to derive fractionOfMixture.
function isFormulationCarrierRow(c: WellComponentLedgerEntry, carrierRole: string, sourceFields: string[]): boolean {
  return Boolean(c.volumeIsCarrier)
    && sourceFields.some(field => Boolean(c[field as keyof WellComponentLedgerEntry]))
    && c.fractionOfMixture === undefined
    && c.role === carrierRole
    && c.concentrationUnit === undefined
}

function deriveMaterialEntry(
  component: WellComponentLedgerEntry,
  totalVolume_uL: number,
  derivedFractionOfMixture?: string,
): MaterialEntry {
  const descriptor = component.concentrationUnit ? CONCENTRATION_DESCRIPTORS[component.concentrationUnit] ?? null : null
  let concentration: ConcentrationValue | undefined

  if (
    !component.concentrationUnknown
    && descriptor
    && component.canonicalAmountValue !== undefined
    && totalVolume_uL > 0
  ) {
    const baseVolume = toBaseVolume(totalVolume_uL, descriptor.baseVolume)
    const canonicalPerBaseVolume = baseVolume > 0 ? component.canonicalAmountValue / baseVolume : 0
    const value = descriptor.fromCanonicalPerBaseVolume(canonicalPerBaseVolume)
    concentration = {
      value: Number(value > 0 && value < 0.01 ? value.toPrecision(7) : value.toFixed(6)),
      unit: component.concentrationUnit!,
      ...(component.concentrationBasis ? { basis: component.concentrationBasis } : {}),
    }
  }

  return {
    materialRef: component.materialRef,
    ...(component.growthMode ? {growthMode: component.growthMode} : {}),
    ...(component.growthProjections ? {growthProjections: component.growthProjections} : {}),
    ...(component.growthNotModelled ? {growthNotModelled: component.growthNotModelled} : {}),
    ...(component.role ? { role: component.role } : {}),
    ...(component.materialSpecRef ? { materialSpecRef: component.materialSpecRef } : {}),
    ...(component.aliquotRef ? { aliquotRef: component.aliquotRef } : {}),
    ...(component.materialInstanceRef ? { materialInstanceRef: component.materialInstanceRef } : {}),
    ...(component.vendorProductRef ? { vendorProductRef: component.vendorProductRef } : {}),
    volume_uL: component.carrierVolume_uL,
    ...(component.volumeIsCarrier && concentration?.basis === 'volume_fraction' &&
        component.canonicalAmountKind === 'uL' && component.canonicalAmountValue !== undefined &&
        component.canonicalAmountValue >= 0 && component.canonicalAmountValue <= component.carrierVolume_uL
      ? {componentVolume_uL: component.canonicalAmountValue} : {}),
    ...(component.volumeIsCarrier ? { volumeIsCarrier: true } : {}),
    ...(component.fractionOfMixture ?? derivedFractionOfMixture ? { fractionOfMixture: component.fractionOfMixture ?? derivedFractionOfMixture } : {}),
    ...(component.counterDensity ? { counterDensity: component.counterDensity } : {}),
    ...(component.counterDensityOrigin?{counterDensityOrigin:component.counterDensityOrigin}:{}),
    ...(concentration ? { concentration } : {}),
    ...(component.concentrationUnknown ? { concentrationUnknown: true } : {}),
    ...(typeof component.count === 'number' ? { count: component.count } : {}),
    sourceEventId: component.sourceEventId,
  }
}

function materialDisplayPriority(material: MaterialEntry): number {
  if (material.role === 'solute' || material.role === 'activity_source' || material.role === 'cells') return 0
  if (material.concentration || material.concentrationUnknown) return 1
  if (material.role === 'additive' || material.role === 'buffer_component') return 2
  if (material.role === 'solvent') return 3
  return 4
}

function syncDerivedMaterials(state: WellComputedState): WellComputedState {
  // SCIENCE-CHAIN-1 unit 2: derive a denominator-stated mixture share for the
  // carrier solvent row when exactly ONE candidate exists. Read the convention
  // roles from DATA (never hardcoded). Derivation is OFF when participation
  // convention is absent — no fallback role.
  const participationConv = loadParticipationConvention()
  const mixConv = loadMixtureShareConvention()

  let derivedFractionOfMixture: string | undefined
  let carrierCandidateKey: string | undefined

  if (participationConv && mixConv) {
    const carrierRole = participationConv.promptEmission.carrierSnapshotRole
    const candidates = state.components.filter((c) => isFormulationCarrierRow(c, carrierRole, mixConv.sourceReferenceFields))

    if (candidates.length === 1) {
      carrierCandidateKey = candidates[0].componentKey
      derivedFractionOfMixture = formatMixtureShare(
        candidates[0].carrierVolume_uL,
        state.volume_uL,
        mixConv.displayRoundingFactor,
        formatVolume,
      )
    }
  }

  const entries=state.components.map(component=>({component,material:deriveMaterialEntry(component,state.volume_uL,component.componentKey===carrierCandidateKey?derivedFractionOfMixture:undefined)}))
  const grouping=mixConv?.componentVolumeAggregation
  const groups=new Map<string,typeof entries>()
  for(const entry of entries){
    const key=entry.component.componentIdentity ?? entry.component.componentKey
    const group=groups.get(key) ?? []; group.push(entry);groups.set(key,group)
  }
  state.materials=[...groups.values()].flatMap(group=>{
    if(grouping && group.length>1 && state.volume_uL>0){
      const volumes=group.map(({component})=>{
        if(grouping.excludedRoles.includes(component.role??''))return undefined
        if(component.canonicalAmountKind===grouping.amountKind)return component.canonicalAmountValue
        if(!component.volumeIsCarrier && !component.concentrationUnit && component.count===undefined)return component.carrierVolume_uL
        return undefined
      })
      const descriptor=CONCENTRATION_DESCRIPTORS[grouping.unit]
      if(descriptor && volumes.every((value):value is number=>typeof value==='number'&&Number.isFinite(value))){
        const total=volumes.reduce((sum,value)=>sum+value,0)
        const first=group[0]!.material
        const roles=new Set(group.map(({material})=>material.role))
        return [{materialRef:first.materialRef,...(roles.size===1&&first.role?{role:first.role}:{}),volume_uL:total,
          concentration:{value:Number(descriptor.fromCanonicalPerBaseVolume(total/state.volume_uL).toFixed(6)),unit:grouping.unit,basis:grouping.basis as ConcentrationBasis},
          sourceEventId:first.sourceEventId,
          sourceContributions:group.map(({component},index)=>({sourceEventId:component.sourceEventId,sourceLabel:component.sourceLabel??component.materialRef,volume_uL:volumes[index]!,
            ...(component.materialSpecRef?{materialSpecRef:component.materialSpecRef}:{}),...(component.materialInstanceRef?{materialInstanceRef:component.materialInstanceRef}:{}),...(component.vendorProductRef?{vendorProductRef:component.vendorProductRef}:{})})),
        }]
      }
    }
    return group.map(entry=>entry.material)
  }).filter(material=>material.volume_uL > 0.001 || (material.role === 'solute' && material.volume_uL > 0)
    || Boolean(material.concentration?.value) || typeof material.count === 'number')
    .sort((a,b)=>materialDisplayPriority(a)-materialDisplayPriority(b)||a.materialRef.localeCompare(b.materialRef))
  return state
}

function applyAddMaterial(state: WellComputedState, event: Pick<PlateEvent, 'eventId'>, details: AddMaterialDetails): WellComputedState {
  const newState = cloneWellState(state)
  const volume = details.volume?.value || 0

  newState.volume_uL += volume
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  const materialLabel = getRefLabel(getAddMaterialRef(details) as string | { label?: string; id?: string } | undefined)
    || details.mint?.label?.trim() || ''
  const snapshot = Array.isArray(details.composition_snapshot) ? details.composition_snapshot : []
  if (snapshot.length > 0) {
    // SH-QA-4: a multi-entry snapshot means the event volume is the MIXTURE's
    // carrier stamped on every component (duplicated, not divided). Mark those
    // rows so presentation states the volume once at well level. A single-entry
    // snapshot keeps today's display: the volume IS that material's own volume.
    const isCarrierComposition = snapshot.length > 1
    snapshot.forEach((entry, index) => {
      const componentRef = entry.componentRef || (entry as unknown as { component_ref?: typeof entry.componentRef }).component_ref
      const componentLabel = componentRef?.label || componentRef?.id || materialLabel || `component_${index + 1}`
      const count = typeof details.count === 'number' && (entry.role === 'cells' || snapshot.length === 1) ? details.count : undefined
      // u7carrierref: extract per-row materialSpecRef from a record-kind component_ref.
      // Plain string refs are NOT passed through — getRecordId returns strings verbatim,
      // which would mint a fake spec ref. Gate on kind === 'record', string id, AND
      // type === 'material-spec' so material-typed refs (e.g. MAT-trypsin) are excluded.
      const rowSpecRef =
        componentRef && typeof componentRef === 'object'
          && (componentRef as { kind?: string }).kind === 'record'
          && typeof (componentRef as { id?: string }).id === 'string'
          && (componentRef as { type?: string }).type === 'material-spec'
        ? (componentRef as { id: string }).id
        : undefined
      newState.components = mergeLedgerEntry(newState.components, createLedgerEntry(event, details, componentLabel, {
        componentId: componentRef?.id || `${index + 1}`,
        ...(componentRef?.id?{componentIdentity:`${componentRef.kind}:${componentRef.id}`} : {}),
        concentration: entry.concentration,
        role: entry.role,
        count,
        ...(isCarrierComposition ? { volumeIsCarrier: true } : {}),
        // The share is only meaningful on carrier rows; a single-entry snapshot
        // keeps today's display byte-identical (requirement 3).
        ...(isCarrierComposition && parseMixtureFraction(entry.source) ? { fractionOfMixture: parseMixtureFraction(entry.source) } : {}),
        // Density is event-level: attach it generically to the row that carries
        // the count (same predicate as the count grant), never by name lookup.
        // CELLRATE-1: a rate-only event (counter_density, NO count — the shape
        // the fixed compiler emits) must keep its density on the cells row;
        // the old count-gated predicate erased the declared rate. Legacy
        // count+density rows are unchanged (they always had a count).
        ...(details.counter_density && (count !== undefined || entry.role === 'cells')
          ? { counterDensity: details.counter_density }
          : {}),
        // The event-level concentration fallback is dead ONLY on multi-entry
        // carrier compositions (same predicate as the marker). A single-entry
        // snapshot is a single-material add (requirement 3): it keeps today's
        // event-level concentration display byte-unchanged.
        ...(isCarrierComposition ? { noEventConcentrationFallback: true } : {}),
        ...(rowSpecRef ? { materialSpecRef: rowSpecRef } : {}),
      }))
    })
  } else if (materialLabel) {
    // Older drafts can carry a comma-joined CURIE list ("CHEBI:1,XCO:2") in
    // one ref; render each component on its own ledger line. Only splits
    // when every part is CURIE-shaped, so "1,2-dichloroethane" stays whole.
    const curieParts = splitCurieList(materialLabel)
    if (curieParts) {
      curieParts.forEach((part) => {
        newState.components = mergeLedgerEntry(newState.components, createLedgerEntry(event, details, part, {
          componentId: part,
        }))
      })
    } else {
      newState.components = mergeLedgerEntry(newState.components, createLedgerEntry(event, details, materialLabel, {
        count: typeof details.count === 'number' ? details.count : undefined,
      }))
    }
  }

  return syncDerivedMaterials(newState)
}

const CURIE_PART_RE = /^[A-Za-z][\w.-]*:\S+$/

function splitCurieList(value: string): string[] | null {
  if (!value.includes(',')) return null
  const parts = value.split(',').map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return null
  return parts.every((p) => CURIE_PART_RE.test(p)) ? parts : null
}

function applyTransferSource(state: WellComputedState, event: Pick<PlateEvent, 'eventId'>, details: TransferDetails): WellComputedState {
  const newState = cloneWellState(state)
  const volume = details.volume?.value || 0

  newState.volume_uL = Math.max(0, newState.volume_uL - volume)
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  if (volume > 0 && state.volume_uL > 0) {
    const fraction = Math.max(0, 1 - (volume / state.volume_uL))
    newState.components = newState.components
      .map((component) => ({
        ...component,
        carrierVolume_uL: component.carrierVolume_uL * fraction,
        ...(component.canonicalAmountValue !== undefined
          ? { canonicalAmountValue: component.canonicalAmountValue * fraction }
          : {}),
        ...(typeof component.count === 'number' ? { count: component.count * fraction } : {}),
      }))
      .filter(isMeaningfulComponent)
  }

  return syncDerivedMaterials(newState)
}

function applyTransferDest(
  state: WellComputedState,
  sourceState: WellComputedState,
  event: Pick<PlateEvent, 'eventId'>,
  details: TransferDetails,
): WellComputedState {
  const newState = cloneWellState(state)
  const volume = details.volume?.value || 0

  newState.volume_uL += volume
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  if (volume > 0 && sourceState.volume_uL > 0) {
    for (const component of transferLedgerEntries(sourceState, volume)) {
      newState.components = mergeLedgerEntry(newState.components, {
        ...component,
        sourceEventId: event.eventId,
      })
    }
  }

  return syncDerivedMaterials(newState)
}

// Read-only composition projection. Use the same ledger as replay, without
// manufacturing an event history or attaching a preview to the graph.
export function projectMixture(addition: AddMaterialDetails): WellComputedState {
  const state = applyAddMaterial(createEmptyWellState(), {eventId: ''}, addition)
  return {...state, eventHistory: [], lastEventId: null}
}

export function projectCombinedMixture(
  receiving: WellComputedState, incoming: WellComputedState, volume_uL: number,
): WellComputedState {
  const state = applyTransferDest(receiving, incoming, {eventId: ''}, {volume: {value: volume_uL, unit: 'uL'}})
  return {...state, eventHistory: [], lastEventId: null}
}

export function projectRetainedMixture(mixed: WellComputedState, removed_uL: number): WellComputedState {
  const state = applyTransferSource(mixed, {eventId: ''}, {volume: {value: removed_uL, unit: 'uL'}})
  return {...state, eventHistory: [], lastEventId: null}
}

function applyAspiration(state: WellComputedState, event: PlateEvent, details: AspirationDetails): WellComputedState {
  const newState = cloneWellState(state)
  const volume = details.volume ? details.volume.value * (details.volume.unit === 'mL' ? 1000 : details.volume.unit === 'L' ? 1000000 : 1)
    : cellStatePolicy.operations.aspirate.removeAllWhenVolumeOmitted ? state.volume_uL : 0
  const remaining = state.volume_uL > 0 ? Math.max(0, 1 - volume / state.volume_uL) : 0
  newState.components = newState.components.map(component => {
    if (!retainedCell(component)) return {...component, carrierVolume_uL: component.carrierVolume_uL * remaining,
      ...(component.canonicalAmountValue !== undefined ? {canonicalAmountValue: component.canonicalAmountValue * remaining} : {}),
      ...(component.count !== undefined ? {count: component.count * remaining} : {})}
    const grown = projectGrowth(component, state, details.growth_assumption?.doublingTimeHours)
    const {counterDensity: _density, concentrationUnit: _unit, concentrationBasis: _basis, canonicalAmountKind: _kind, canonicalAmountValue: _amount, fractionOfMixture: _fraction, ...cell} = grown
    return {...cell, carrierVolume_uL: 0, volumeIsCarrier: false, concentrationUnknown: false}
  }).filter(component => retainedCell(component) || isMeaningfulComponent(component))
  newState.volume_uL = Math.max(0, state.volume_uL - volume)
  newState.eventHistory.push(event.eventId); newState.lastEventId = event.eventId
  return syncDerivedMaterials(newState)
}

function applyWash(state: WellComputedState, event: PlateEvent, details: WashDetails): WellComputedState {
  const newState = cloneWellState(state)
  const washVolume = details.volume?.value || 0

  newState.components = applyAspiration(state, event, {}).components
  newState.volume_uL = details.remove_after ? 0 : washVolume

  if (!details.remove_after && details.buffer_ref && washVolume > 0) {
    newState.components = mergeLedgerEntry(newState.components, {
      componentKey: details.buffer_ref,
      materialRef: details.buffer_ref,
      carrierVolume_uL: washVolume,
      concentrationUnknown: false,
      sourceEventId: event.eventId,
    })
  }

  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  return syncDerivedMaterials(newState)
}

function applyIncubate(state: WellComputedState, event: PlateEvent, details: IncubateDetails): WellComputedState {
  const newState = cloneWellState(state)

  newState.incubations.push({
    duration: details.duration,
    temperature: details.temperature,
    ...(details.co2Percent!==undefined?{co2Percent:details.co2Percent}:{}),
    ...(details.atmosphere?{atmosphere:details.atmosphere}:{}),
    eventId: event.eventId,
  })
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  return syncDerivedMaterials(newState)
}

function applyHarvest(state: WellComputedState, event: PlateEvent, _details: HarvestDetails): WellComputedState {
  const newState = cloneWellState(state)

  newState.harvested = true
  newState.volume_uL = 0
  newState.components = []
  newState.materials = []
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  return newState
}

function applyMix(state: WellComputedState, event: PlateEvent, _details: MixDetails): WellComputedState {
  const newState = cloneWellState(state)

  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  return syncDerivedMaterials(newState)
}

function applyGenericEvent(state: WellComputedState, event: PlateEvent): WellComputedState {
  const newState = cloneWellState(state)

  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId

  return syncDerivedMaterials(newState)
}

function applyPlaceTube(state: WellComputedState, event: PlateEvent, details: PlaceTubeDetails): WellComputedState {
  const newState = cloneWellState(state)
  newState.tube = { ...details.tube }
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId
  return newState
}

function applyRemoveTube(state: WellComputedState, event: PlateEvent): WellComputedState {
  // The tube leaves with its contents — the position becomes a fully empty slot.
  const newState = cloneWellState(state)
  newState.tube = undefined
  newState.volume_uL = 0
  newState.components = []
  newState.materials = []
  newState.eventHistory.push(event.eventId)
  newState.lastEventId = event.eventId
  return newState
}

export type LabwareStates = Map<string, Map<WellId, WellComputedState>>

type TransferEdge = {
  sourceWellId: WellId
  destWellId?: WellId
  transferVolume_uL: number
}

function convertDeadVolumeToUL(
  deadVolume: TransferDetails['dead_volume'] | undefined,
  totalTransferVolume_uL: number,
): number {
  if (!deadVolume || deadVolume.value <= 0) return 0
  if (deadVolume.unit === '%') return (deadVolume.value / 100) * totalTransferVolume_uL
  if (deadVolume.unit === 'mL') return deadVolume.value * 1000
  return deadVolume.value
}

function buildTransferEdges(normalized: ReturnType<typeof normalizeTransferDetails>): TransferEdge[] {
  const mappedEdges = (normalized.mapping || [])
    .filter((edge): edge is NonNullable<typeof normalized.mapping>[number] => Boolean(edge?.source_well))
    .map((edge) => ({
      sourceWellId: edge.source_well,
      ...(edge.target_well ? { destWellId: edge.target_well } : {}),
      transferVolume_uL: edge.volume_uL ?? normalized.volume?.value ?? 0,
    }))

  if (mappedEdges.length > 0) return mappedEdges

  const sourceWells = normalized.sourceWells
  const destWells = normalized.destWells
  const transferVolume_uL = normalized.volume?.value || 0

  if (sourceWells.length === 0) return []
  if (destWells.length === 0) {
    return sourceWells.map((sourceWellId) => ({ sourceWellId, transferVolume_uL }))
  }

  const isParallelDistribution = sourceWells.length > 1
    && destWells.length > sourceWells.length
    && destWells.length % sourceWells.length === 0

  if (isParallelDistribution) {
    const destsPerSource = destWells.length / sourceWells.length
    const edges: TransferEdge[] = []
    for (let sourceIndex = 0; sourceIndex < sourceWells.length; sourceIndex++) {
      for (let destIndex = 0; destIndex < destsPerSource; destIndex++) {
        const mappedDestIndex = sourceIndex + (destIndex * sourceWells.length)
        const destWellId = destWells[mappedDestIndex]
        if (!destWellId) continue
        edges.push({
          sourceWellId: sourceWells[sourceIndex]!,
          destWellId,
          transferVolume_uL,
        })
      }
    }
    return edges
  }

  if (sourceWells.length === 1 && destWells.length >= 1) {
    return destWells.map((destWellId) => ({
      sourceWellId: sourceWells[0]!,
      destWellId,
      transferVolume_uL,
    }))
  }

  if (sourceWells.length === destWells.length) {
    return sourceWells.map((sourceWellId, index) => ({
      sourceWellId,
      destWellId: destWells[index],
      transferVolume_uL,
    }))
  }

  if (sourceWells.length > 1 && destWells.length === 1) {
    return sourceWells.map((sourceWellId) => ({
      sourceWellId,
      destWellId: destWells[0]!,
      transferVolume_uL,
    }))
  }

  return [
    ...sourceWells.map((sourceWellId) => ({
      sourceWellId,
      transferVolume_uL,
    })),
    ...destWells.map((destWellId) => ({
      sourceWellId: sourceWells[0]!,
      destWellId,
      transferVolume_uL,
    })),
  ]
}

export function computeLabwareStates(events: PlateEvent[], labwares: Map<string, Labware>): LabwareStates {
  const eventsToProcess: PlateEvent[] = []
  for (const event of events) {
    if (event.event_type === 'macro_program') {
      const expanded = compileMacroProgram(event, labwares)
      if (expanded.length > 0) {
        eventsToProcess.push(...expanded)
        continue
      }
    }
    eventsToProcess.push(event)
  }

  const states: LabwareStates = new Map()
  for (const [labwareId] of labwares) {
    states.set(labwareId, new Map())
  }

  for (const event of eventsToProcess) {
    const details = event.details as Record<string, unknown>
    const labwareId = details.labwareId as string | undefined
    const eventType = event.event_type

    if (eventType === 'transfer' || eventType === 'multi_dispense') {
      const transferDetails = details as TransferDetails
      const normalized = normalizeTransferDetails(transferDetails)
      let sourceLabwareId = normalized.sourceLabwareId || labwareId
      let destLabwareId = normalized.destLabwareId || labwareId
      // L2-PROMPT1-GHOST-1: a transfer with NO resolvable side (reference-less,
      // the real committed shape) attributes that side to the SOLE placed
      // labware — the SAME shared single-placed-vessel rule (never guess:
      // zero or multiple placed => stays unresolvable, exactly as today).
      // An event WITH a resolvable side never consults the placed set (the
      // helper forbids re-routing explicit references).
      if (!labwareId && (!sourceLabwareId || !destLabwareId)) {
        const vessel = resolvePlacedVesselAttribution(
          [labwareId, normalized.sourceLabwareId, normalized.destLabwareId],
          [...labwares.keys()],
        )
        if (vessel) {
          sourceLabwareId ||= vessel
          destLabwareId ||= vessel
        }
      }
      const transferEdges = buildTransferEdges(normalized)
      const sourceLabwareState = states.get(sourceLabwareId || '') || new Map()
      const destLabwareState = states.get(destLabwareId || '') || new Map()

      const transferCountBySource = new Map<WellId, number>()
      const transferVolumeBySource = new Map<WellId, number>()
      for (const edge of transferEdges) {
        transferCountBySource.set(edge.sourceWellId, (transferCountBySource.get(edge.sourceWellId) || 0) + 1)
        transferVolumeBySource.set(
          edge.sourceWellId,
          (transferVolumeBySource.get(edge.sourceWellId) || 0) + edge.transferVolume_uL,
        )
      }

      const sourceStatesBeforeTransfer = new Map<WellId, WellComputedState>()
      for (const [sourceWellId, transferredVolume_uL] of transferVolumeBySource) {
        const sourceState = sourceLabwareState.get(sourceWellId) || createEmptyWellState()
        sourceStatesBeforeTransfer.set(sourceWellId, sourceState)
        const totalRemovedVolume_uL = transferredVolume_uL + convertDeadVolumeToUL(
          normalized.deadVolume,
          transferredVolume_uL,
        ) * (
          eventType === 'multi_dispense'
            ? 1
            : transferCountBySource.get(sourceWellId) || 0
        )
        sourceLabwareState.set(sourceWellId, applyTransferSource(sourceState, event, {
          ...transferDetails,
          volume: { value: totalRemovedVolume_uL, unit: 'uL' },
        }))
      }

      const destLabware = destLabwareId ? labwares.get(destLabwareId) : undefined
      for (const edge of transferEdges) {
        if (!edge.destWellId) continue
        const sourceState = sourceStatesBeforeTransfer.get(edge.sourceWellId) || createEmptyWellState()
        const destState = destLabwareState.get(edge.destWellId) || createEmptyWellState()
        let nextDest = applyTransferDest(destState, sourceState, event, {
          ...transferDetails,
          volume: { value: edge.transferVolume_uL, unit: 'uL' },
        })
        // Material into a tubeless rack well implies a default tube.
        if (destLabware && isTubeRack(destLabware) && !nextDest.tube) {
          const tube = defaultTubeForLabware(destLabware)
          if (tube) nextDest = { ...nextDest, tube: { ...tube, implied: true } }
        }
        destLabwareState.set(edge.destWellId, nextDest)
      }

      if (sourceLabwareId) states.set(sourceLabwareId, sourceLabwareState)
      if (destLabwareId) states.set(destLabwareId, destLabwareState)
      continue
    }

    if (eventType === 'move_tube') {
      // Whole-state move: the tube and its contents relocate; the source
      // position becomes empty. Works within a rack or between racks.
      const moveDetails = details as unknown as MoveTubeDetails
      let srcLabwareId = moveDetails.source?.labwareId || labwareId
      let tgtLabwareId = moveDetails.target?.labwareId || labwareId
      // L2-PROMPT1-GHOST-1: a move with NO resolvable side (reference-less)
      // attributes that side to the SOLE placed labware — the SAME shared
      // single-placed-vessel rule (never guess). A move between two racks
      // with a resolvable source/dest never consults the placed set.
      if (!labwareId && (!srcLabwareId || !tgtLabwareId)) {
        const vessel = resolvePlacedVesselAttribution(
          [labwareId, moveDetails.source?.labwareId, moveDetails.target?.labwareId],
          [...labwares.keys()],
        )
        if (vessel) {
          srcLabwareId ||= vessel
          tgtLabwareId ||= vessel
        }
      }
      const srcWell = moveDetails.source?.well
      const tgtWell = moveDetails.target?.well
      const sameWell = srcLabwareId === tgtLabwareId && srcWell === tgtWell
      if (srcLabwareId && tgtLabwareId && srcWell && tgtWell && !sameWell) {
        const srcLabwareState = states.get(srcLabwareId) || new Map()
        const tgtLabwareState = states.get(tgtLabwareId) || new Map()
        const moving = srcLabwareState.get(srcWell)
        if (moving && moving.tube) {
          const moved = cloneWellState(moving)
          moved.eventHistory.push(event.eventId)
          moved.lastEventId = event.eventId
          tgtLabwareState.set(tgtWell, moved)
          srcLabwareState.set(srcWell, createEmptyWellState())
          states.set(srcLabwareId, srcLabwareState)
          states.set(tgtLabwareId, tgtLabwareState)
        }
      }
      continue
    }

    // L2-PROMPT1-GHOST-1: an event that carries wells but NO explicit
    // labware reference (the REAL committed shape of an accepted AI
    // add_material: details = { material, volumeUl, volume, wells } with no
    // details.labwareId) previously fell off the grid here — computeLabware
    // States skipped it, so the Labware-focus well grid rendered every well
    // empty while the deck tile (eventWellIndex D2) showed the vessel. The
    // SAME single-placed-vessel rule the deck tile applies (ONE shared
    // helper, ONE vocabulary — placedVesselAttribution.ts) now attributes
    // the event to the SOLE placed labware of the `labwares` map; ZERO or
    // MULTIPLE placed labwares keep the skip exactly as today (never
    // guess). An event WITH an explicit details.labwareId is never
    // re-routed (the helper returns null on any explicit reference).
    const effectiveLabwareId = labwareId
      ?? resolvePlacedVesselAttribution([details.labwareId], [...labwares.keys()])
    if (!effectiveLabwareId) continue

    const labwareState = states.get(effectiveLabwareId) || new Map()
    const labware = labwares.get(effectiveLabwareId)
    const wells = Array.isArray(details.wells) ? details.wells as WellId[] : labware && coversWholeLabware(event) ? getLabwareWellIds(labware) : []

    for (const wellId of wells) {
      const currentState = labwareState.get(wellId) || createEmptyWellState()
      let newState: WellComputedState

      switch (eventType) {
        case 'add_material':
          newState = applyAddMaterial(currentState, event, details as AddMaterialDetails)
          break
        case 'wash':
          newState = applyWash(currentState, event, details as WashDetails)
          break
        case 'aspirate':
          newState = applyAspiration(currentState, event, details as AspirationDetails)
          break
        case 'incubate':
          newState = applyIncubate(currentState, event, details as IncubateDetails)
          break
        case 'harvest':
          newState = applyHarvest(currentState, event, details as HarvestDetails)
          break
        case 'mix':
          newState = applyMix(currentState, event, details as MixDetails)
          break
        case 'place_tube':
          newState = applyPlaceTube(currentState, event, details as unknown as PlaceTubeDetails)
          break
        case 'remove_tube':
          newState = applyRemoveTube(currentState, event)
          break
        case 'read':
        case 'other':
        default:
          newState = applyGenericEvent(currentState, event)
          break
      }

      // Material into a tubeless rack well implies a default tube.
      if (eventType === 'add_material' && labware && isTubeRack(labware) && !newState.tube) {
        const tube = defaultTubeForLabware(labware)
        if (tube) newState.tube = { ...tube, implied: true }
      }

      labwareState.set(wellId, newState)
    }

    states.set(effectiveLabwareId, labwareState)
  }

  return states
}

export function getWellState(states: LabwareStates, labwareId: string, wellId: WellId): WellComputedState {
  const labwareState = states.get(labwareId)
  if (!labwareState) return createEmptyWellState()
  return labwareState.get(wellId) || createEmptyWellState()
}

/**
 * L2-PROMPT1-GHOST-1: the same single-placed-vessel rule the FILL applies
 * (computeLabwareStates) must apply to the HISTORY reader, or an attributed
 * well would show fill but empty event-history. The optional `labwares` map
 * is the bench's placed set — the SAME facts the fill consumes, so the two
 * surfaces pick the SAME vessel for the SAME event set (history-vs-fill
 * consistency). Callers WITHOUT the map keep the legacy strict
 * reference-matching (no guess at the boundary — never-guess preserved).
 */
export function getWellEvents(events: PlateEvent[], labwareId: string, wellId: WellId, labwares?: Map<string, Labware>): PlateEvent[] {
  const placedIds = labwares ? [...labwares.keys()] : []
  return events.filter((event) => {
    const details = event.details as Record<string, unknown>

    if (event.event_type === 'transfer' || event.event_type === 'multi_dispense') {
      const transferDetails = details as TransferDetails
      const normalized = normalizeTransferDetails(transferDetails)
      let sourceLabwareId = normalized.sourceLabwareId || details.labwareId
      let destLabwareId = normalized.destLabwareId || details.labwareId
      // L2-PROMPT1-GHOST-1: the reference-less side attributes to the SOLE
      // placed labware (the shared rule — never guess) so history agrees
      // with the fill; an unresolvable side stays unresolvable (no match).
      if (!details.labwareId && (!sourceLabwareId || !destLabwareId)) {
        const vessel = resolvePlacedVesselAttribution(
          [details.labwareId, normalized.sourceLabwareId, normalized.destLabwareId],
          placedIds,
        )
        if (vessel) {
          sourceLabwareId ||= vessel
          destLabwareId ||= vessel
        }
      }

      if (sourceLabwareId === labwareId && normalized.sourceWells.includes(wellId)) return true
      if (destLabwareId === labwareId && normalized.destWells.includes(wellId)) return true
      return false
    }

    if (event.event_type === 'move_tube') {
      const moveDetails = details as unknown as MoveTubeDetails
      let srcLabwareId = moveDetails.source?.labwareId || details.labwareId
      let tgtLabwareId = moveDetails.target?.labwareId || details.labwareId
      // L2-PROMPT1-GHOST-1: same shared rule for the move's reference-less
      // side (never guess; no match when unresolvable).
      if (!details.labwareId && (!srcLabwareId || !tgtLabwareId)) {
        const vessel = resolvePlacedVesselAttribution(
          [details.labwareId, moveDetails.source?.labwareId, moveDetails.target?.labwareId],
          placedIds,
        )
        if (vessel) {
          srcLabwareId ||= vessel
          tgtLabwareId ||= vessel
        }
      }
      if (srcLabwareId === labwareId && moveDetails.source?.well === wellId) return true
      if (tgtLabwareId === labwareId && moveDetails.target?.well === wellId) return true
      return false
    }

    // L2-PROMPT1-GHOST-1: an explicit reference is never re-routed by the
    // placed-vessel rule, but it still must match the WELLS it affected —
    // the same `wells` membership the fill applies (computeLabwareStates),
    // so history and fill agree on explicit-reference events too. A
    // reference-less event matches its attributed vessel via the SAME shared
    // single-placed-vessel rule the fill applies (null = no match, never
    // guess; multiple placed => no match on any labware).
    if (details.labwareId) {
      return details.labwareId === labwareId && (coversWholeLabware(event) || ((details.wells as WellId[]) || []).includes(wellId))
    }
    const attributed = resolvePlacedVesselAttribution([details.labwareId], placedIds)
    if (!attributed) return false
    const wells = (details.wells as WellId[]) || []
    return attributed === labwareId && (coversWholeLabware(event) || wells.includes(wellId))
  })
}

export function formatVolume(volume_uL: number): string {
  if (volume_uL === 0) return '0 µL'
  return formatWellVolume(volume_uL, volume_uL)
}

// Keep summable rows in the header's unit without rounding trace amounts to zero.
function formatWellVolume(volume_uL: number, total_uL: number): string {
  const [scale, decimals, unit] = total_uL >= 1000 ? [0.001, 2, 'mL'] as const
    : total_uL > 0 && total_uL < 1 ? [1000, 1, 'nL'] as const : [1, 1, 'µL'] as const
  const value = volume_uL * scale
  const rounded = value.toFixed(decimals)
  return `${value > 0 && Number(rounded) === 0 ? value.toPrecision(2) : rounded} ${unit}`
}

export function materialVolumeUl(material: MaterialEntry): number | undefined {
  // Dissolved molar components contribute negligible extra volume. A separately
  // dispensed solution still contributes its recorded liquid volume.
  const c = material.concentration
  if (material.volumeIsCarrier && !material.concentrationUnknown && c &&
      (c.basis ?? inferConcentrationBasis(c.unit)) === 'molar') {
    return 0
  }
  return material.volumeIsCarrier ? material.componentVolume_uL : material.volume_uL
}

export function formatMaterialVolume(material: MaterialEntry, total_uL: number): string | undefined {
  const volume = materialVolumeUl(material)
  if (volume === undefined) return material.fractionOfMixture
  const approximate = material.volumeIsCarrier && volume === 0 && material.componentVolume_uL === undefined
  return (approximate ? '≈' : '') + formatWellVolume(volume, total_uL)
}

export function getMaterialsSummary(state: WellComputedState): string {
  if (state.materials.length === 0) return 'Empty'
  if (state.harvested) return 'Harvested'

  const percentage = wellVolumePercentFormatter(state)
  return state.materials
    .map((material) => {
      const share = percentage(material)
      if (share) return [material.materialRef + ' @ ' + share, formatMaterialVolume(material, state.volume_uL)].filter(Boolean).join(' · ')
      if (material.concentrationUnknown) return `${material.materialRef} @ unknown`
      if (material.concentration) return `${material.materialRef} @ ${material.concentration.value} ${material.concentration.unit}`
      if (typeof material.count === 'number') return `${material.materialRef} @ ${material.count.toFixed(0)} count`
      return material.materialRef
    })
    .slice(0, 3)
    .join(', ') + (state.materials.length > 3 ? ` +${state.materials.length - 3} more` : '')
}
