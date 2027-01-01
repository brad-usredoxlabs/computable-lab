/**
 * Types for plate events - UI representation of kernel event schemas.
 * These mirror the kernel's plate-event.schema.yaml structure.
 */

import type { WellId } from './plate'
import type { Ref } from './ref'
import type { MacroProgram } from './macroProgram'
import type { CompositionEntryValue, ConcentrationValue, FormulationKind, MaterialRefValue } from './material'

/**
 * Event type discriminator - matches kernel schema enum
 */
export type EventType =
  | 'create_container'
  | 'add_material'
  | 'transfer'
  | 'multi_dispense'
  | 'mix'
  | 'wash'
  | 'aspirate'
  | 'incubate'
  | 'read'
  | 'centrifuge'
  | 'harvest'
  | 'macro_program'
  | 'serial_dilution'
  | 'place_tube'
  | 'move_labware'
  | 'move_tube'
  | 'remove_tube'
  | 'deviation'
  | 'other'

/**
 * Event type display names
 */
export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  create_container: 'Place Labware',
  add_material: 'Add Material',
  transfer: 'Transfer',
  multi_dispense: 'Multi-Dispense',
  mix: 'Mix',
  wash: 'Wash',
  aspirate: 'Aspirate',
  incubate: 'Incubate',
  read: 'Read',
  centrifuge: 'Centrifuge',
  harvest: 'Harvest',
  macro_program: '⚙ Macro Program',
  serial_dilution: '⚙ Serial Dilution',
  place_tube: 'Place Tube',
  move_labware: 'Move labware',
  move_tube: 'Move Tube',
  remove_tube: 'Remove Tube',
  deviation: 'Deviation',
  other: 'Other',
}

/**
 * Event type icons (emoji for now, could be SVG later)
 */
export const EVENT_TYPE_ICONS: Record<EventType, string> = {
  create_container: '🧫',
  add_material: '💧',
  transfer: '↔️',
  multi_dispense: '⬇️⬇️',
  mix: '🔄',
  wash: '🚿',
  aspirate: '↥',
  incubate: '🌡️',
  read: '📊',
  centrifuge: '🔄',
  harvest: '🧪',
  macro_program: '🧩',
  serial_dilution: '⚙️',
  place_tube: '🧪',
  move_labware: '↪',
  move_tube: '↪️',
  remove_tube: '🗑️',
  deviation: '⚠️',
  other: '📝',
}

/**
 * Event type colors
 */
export const EVENT_TYPE_COLORS: Record<EventType, string> = {
  create_container: '#fd7e14',
  add_material: '#339af0',
  transfer: '#be4bdb',
  multi_dispense: '#7950f2',
  mix: '#20c997',
  wash: '#74c0fc',
  aspirate: '#74c0fc',
  incubate: '#f59f00',
  read: '#ff6b6b',
  centrifuge: '#15aabf',
  harvest: '#40c057',
  macro_program: '#5f3dc4',
  serial_dilution: '#845ef7',
  place_tube: '#fd7e14',
  move_labware: '#367db2',
  move_tube: '#fd7e14',
  remove_tube: '#fd7e14',
  deviation: '#e03131',
  other: '#868e96',
}

/**
 * Base details shared by all event types
 */
interface BaseEventDetails {
  /** Labware this event applies to (for multi-labware support) */
  labwareId?: string
  /** Wells affected by this event */
  wells?: WellId[]
}

/**
 * Add material event details
 */
export type CountMeasuredBy = 'cell_counter' | 'hemocytometer' | 'od600' | 'total_protein' | 'hoechst_nuclei' | 'manual'

export interface CountEstimate {
  measuredBy: CountMeasuredBy
  isEstimate?: boolean
  tolerancePct?: number
}

export interface AddMaterialDetails extends BaseEventDetails {
  material_ref?: string | Ref
  material_spec_ref?: string | Ref
  aliquot_ref?: string | Ref
  material_instance_ref?: string | Ref
  vendor_product_ref?: string | Ref
  /** L2-PROMPT1-GHOST-1: the compiler writes the material NAME under this
   * bare key for accepted add_material (real committed shape — scout
   * receipt record-after.json: details = { material, volumeUl, volume,
   * wells }, no *_ref). Declared data, not an undeclared extra: it is the
   * LAST fallback of getAddMaterialRef (the five *_ref precedences are
   * unchanged), so tooltip/ribbon/summary name the material. */
  material?: string
  /** Declared local material label retained by older compiler drafts. This
   * names the contents for display; it is not a saved material reference. */
  mint?: { label: string; domain?: string }
  formulation_kind?: FormulationKind
  material_source_requirement?: {
    status: 'unresolved' | 'provided' | 'linked'
    material_ref?: MaterialRefValue
    material_spec_ref?: MaterialRefValue
    vendor_product_ref?: MaterialRefValue
    source_ref?: MaterialRefValue
    reason?: string
    source_details?: {
      manufacturer?: string
      vendor?: string
      catalog_number?: string
      lot_number?: string
      expiration_date?: string
      solvent_ref?: MaterialRefValue
      concentration?: ConcentrationValue
      ncbi_taxon_ref?: MaterialRefValue
      uberon_tissue_ref?: MaterialRefValue
    }
  }
  volume?: { value: number; unit: string }
  role?: string
  concentration?: ConcentrationValue
  composition_snapshot?: CompositionEntryValue[]
  count?: number
  /** Resolved biological-type term ref (organism/cell-line type or strain). Picks the measure rule. */
  biological_type?: Ref
  /** Optional organism strain term ref (species→strain spine). */
  strain_ref?: Ref
  /** Honesty layer over a seed count: mechanism + that it is an estimate. */
  count_estimate?: CountEstimate
  /** Culture-system/condition term refs (term.kind: condition) — anoxic, organ-on-a-chip, ... */
  condition_refs?: Ref[]
  /** Optional source/counter density (count_per_volume, e.g. cells/uL). */
  counter_density_origin?: 'assumed' | 'reported' | 'measured'
  cell_growth_mode?: 'adherent' | 'suspension' | 'unknown'
  counter_density?: ConcentrationValue
  note?: string
  instance_lot?: {
    vendor?: string
    catalog_number?: string
    lot_number?: string
  }
}

/**
 * Transfer event details
 */
export interface TransferDetails extends BaseEventDetails {
  /** Explicitly requested pipette channel count; volume remains per well. */
  channels?: number
  /** Source labware for cross-labware transfers */
  source_labwareId?: string
  source_wells?: WellId[]
  /** Destination labware for cross-labware transfers */
  dest_labwareId?: string
  dest_wells?: WellId[]
  volume?: { value: number; unit: string }
  /** Dead volume / overage - extra liquid aspirated and discarded (for multi-dispense accuracy) */
  dead_volume?: {
    value: number
    /** 'uL', 'mL', or '%' (percentage of total transfer volume) */
    unit: 'uL' | 'mL' | '%'
  }
  /** If true, source volume is aspirated and discarded (no destination wells required) */
  discard_to_waste?: boolean
  /** Canonical transfer endpoint shape (schema-aligned) */
  source?: {
    labwareInstanceId?: string | Ref
    wells?: WellId[]
  }
  /** Canonical transfer endpoint shape (schema-aligned) */
  target?: {
    labwareInstanceId?: string | Ref
    wells?: WellId[]
  }
  /** Optional explicit source->target mapping */
  mapping?: Array<{
    source_well: WellId
    target_well: WellId
    volume_uL?: number
  }>
  /** Optional lineage inputs (aliquot from upstream context) */
  inputs?: Array<{
    contextRef: string | Ref
    amount?: { value: number; unit: string }
  }>
  /** Optional execution-oriented hints for downstream planning/robot compilers. */
  execution_hints?: {
    tip_policy?: 'inherit' | 'new_tip_each_transfer' | 'new_tip_each_source' | 'reuse_within_batch'
    aspirate_height_mm?: number
    dispense_height_mm?: number
    air_gap?: {
      value: number
      unit: 'uL' | 'mL'
    }
    pre_mix?: {
      enabled?: boolean
      cycles?: number
      volume?: { value: number; unit: string }
    }
    post_mix?: {
      enabled?: boolean
      cycles?: number
      volume?: { value: number; unit: string }
    }
    touch_tip_after_aspirate?: boolean
    touch_tip_after_dispense?: boolean
    blowout?: boolean
  }
}

/**
 * Mix event details
 */
export interface MixDetails extends BaseEventDetails {
  mix_count?: number
  speed?: string
}

/**
 * Wash event details
 */
export interface AspirationDetails extends BaseEventDetails {
  volume?: {value: number; unit: string}
  growth_assumption?: {doublingTimeHours: number; origin: 'assumed'}
}
export interface WashDetails extends BaseEventDetails {
  buffer_label?: string
  remove_after?: boolean
  buffer_ref?: string
  volume?: { value: number; unit: string }
  cycles?: number
}

/**
 * Incubate event details
 */
export interface IncubateDetails extends BaseEventDetails {
  instrument?: string
  instrument_label?: string
  duration?: string // Declared duration
  temperature?: { value: number; unit: string }
  co2Percent?: number
  rpm?: number
  atmosphere?: string
}

/**
 * Read event details
 */
export interface ReadDetails extends BaseEventDetails {
  assay_ref?: string
  instrument?: string
  parameters?: Record<string, unknown>
  /** Read modality (fluorescence/absorbance/microscopy/luminescence/ms/qpcr/other). */
  modality?: string
  /** Optional channel labels (e.g. the verification mechanism: Hoechst, total protein). */
  channels?: string[]
  /** Optional free-form note (e.g. which seed estimate this read verifies). */
  notes?: string
}

/**
 * Harvest event details
 */
export interface HarvestDetails extends BaseEventDetails {
  method?: string
  destination?: string
}

/**
 * Other event details (freeform)
 */
export interface OtherDetails extends BaseEventDetails {
  description?: string
}

/**
 * Macro program event details (compound event compiled to primitives for replay).
 */
export interface MacroProgramDetails extends BaseEventDetails {
  program?: MacroProgram
}

/**
 * Tube vessel descriptor placed in a rack position. Size only — no barcodes or
 * separate records (lightweight occupancy). Capacity follows the placed tube.
 */
export interface TubeDescriptor {
  sizeLabel: string
  maxVolume_uL: number
  wellShape?: 'round' | 'square' | 'v-bottom' | 'conical' | 'cylindrical'
}

/**
 * Place a tube into one or more rack positions (occupancy authoring).
 */
export interface PlaceTubeDetails extends BaseEventDetails {
  tube: TubeDescriptor
}

/**
 * Remove a tube (and its contents) from one or more rack positions.
 */
export type RemoveTubeDetails = BaseEventDetails

/**
 * Move a tube — with its contents — from one position to another, within a rack
 * or between racks. Contents are derived at replay, not serialized here.
 */
export interface MoveTubeDetails {
  source: { labwareId?: string; well: WellId }
  target: { labwareId?: string; well: WellId }
}

/**
 * Union type for all event details
 */
export type EventDetails =
  | AddMaterialDetails
  | TransferDetails
  | MixDetails
  | WashDetails
  | AspirationDetails
  | IncubateDetails
  | ReadDetails
  | HarvestDetails
  | MacroProgramDetails
  | PlaceTubeDetails
  | RemoveTubeDetails
  | (BaseEventDetails & import('../../../server/src/workspace/locations').Move)
  | MoveTubeDetails
  | OtherDetails

/**
 * Execution state of an individual event during a live run.
 */
export type ExecutionEventState =
  | 'pending'
  | 'current'
  | 'running'
  | 'completed'
  | 'skipped'
  | 'deviated'

/**
 * Per-event execution tracking metadata.
 */
export interface ExecutionState {
  state: ExecutionEventState
  startedAt?: string
  completedAt?: string
  deviationNote?: string
  deviationDetails?: Record<string, unknown>
  operatorRef?: string
}

/**
 * Deviation data for inline tracking.
 *
 * Captures a single field-level deviation with full provenance:
 * which field changed, what it was, what it became, why, and who recorded it.
 */
export interface DeviationData {
  /** Unique identifier for this deviation record */
  eventId: string
  /** The field/parameter that changed (e.g., 'temperature', 'duration', 'volume') */
  field: string
  /** The value before the deviation */
  originalValue: unknown
  /** The value after the deviation */
  newValue: unknown
  /** Human-readable explanation of why the deviation occurred */
  reason: string
  /** Who or what system recorded this deviation (provenance) */
  recordedBy: string
  /** ISO 8601 timestamp when the deviation was recorded */
  recordedAt: string
  /** Category of deviation — measurement dimensions */
  deviationType: 'timing' | 'volume' | 'temperature' | 'concentration' | 'operator' | 'system' | 'environmental' | 'inserted'
  /** Severity level of the deviation */
  severity: 'info' | 'warning' | 'error'
  /** Machine-readable deviation code */
  code: string
  /** Short human-readable message */
  message: string
  /** Original reporter (may differ from recorder if relayed) */
  reportedBy: string
  /** When the deviation was first reported */
  reportedAt: string
  /** Expected value per protocol specification */
  expectedValue?: unknown
  /** Actual observed value (for multi-step deviations where newValue differs from actual) */
  actualValue?: unknown
}

export interface PlanOrigin {
  protocolId: string
  revisionId: string
  stepId: string
  occurrenceId: string
  childStepIds?: string[]
  parentEventId?: string
  output?: {
    kind: 'measurement'
    name: string
    unit?: string
    sample?: { labwareId: string; wellId: string }
    instrumentId?: string
    instrumentRoleId?: string
    consumerStepIds: string[]
  }
}

/**
 * PlateEvent - A single event in the event graph
 */
export interface PlateEvent {
  eventId: string
  event_type: EventType
  planOrigin?: PlanOrigin
  stepId?: string       // Optional reference to the originating protocol step
  at?: string           // ISO datetime - actual execution time
  t_offset?: string     // ISO duration - planned offset from run start
  notes?: string
  /**
   * Explicit compartment hint for well-state propagation: whether the
   * material(s) affected by this event are in free solution ('soluble') or
   * immobilized on a solid phase ('adsorbed'). Absent defaults to 'soluble'.
   * The well-state tracker never infers this from context.
   */
  phase?: 'soluble' | 'adsorbed'
  details: EventDetails
  deviations?: DeviationData[]
  executionState?: ExecutionState
}

function serialDilutionPathsForRead(program: MacroProgram): WellId[] {
  if (program.kind !== 'serial_dilution') return []
  const params = program.params as unknown as Record<string, unknown>
  if (Array.isArray(params.lanes)) {
    return params.lanes.flatMap((lane) => {
      if (!lane || typeof lane !== 'object') return []
      const path = (lane as { path?: unknown }).path
      const finalTargets = (lane as { finalTargets?: unknown }).finalTargets
      return [
        ...(Array.isArray(path) ? path.filter((well): well is WellId => typeof well === 'string') : []),
        ...(Array.isArray(finalTargets) ? finalTargets.filter((well): well is WellId => typeof well === 'string') : []),
      ]
    })
  }
  const pathSpec = params.pathSpec as { addresses?: unknown } | undefined
  return Array.isArray(pathSpec?.addresses)
    ? pathSpec.addresses.filter((well): well is WellId => typeof well === 'string')
    : []
}

/**
 * Get affected wells from an event
 */
export function getAffectedWells(event: PlateEvent): WellId[] {
  const details = event.details
  const wells: WellId[] = []

  if ('wells' in details && details.wells) {
    wells.push(...details.wells)
  }
  if ('source_wells' in details && details.source_wells) {
    wells.push(...details.source_wells)
  }
  if ('dest_wells' in details && details.dest_wells) {
    wells.push(...details.dest_wells)
  }
  if ('source' in details) {
    const srcWells = (details.source as { wells?: WellId[] } | undefined)?.wells
    if (srcWells) wells.push(...srcWells)
  }
  if ('target' in details) {
    const tgtWells = (details.target as { wells?: WellId[] } | undefined)?.wells
    if (tgtWells) wells.push(...tgtWells)
  }
  if ('mapping' in details && Array.isArray(details.mapping)) {
    for (const edge of details.mapping) {
      if (edge?.source_well) wells.push(edge.source_well)
      if (edge?.target_well) wells.push(edge.target_well)
    }
  }
  if (event.event_type === 'move_tube') {
    const d = details as MoveTubeDetails
    if (d.source?.well) wells.push(d.source.well)
    if (d.target?.well) wells.push(d.target.well)
  }
  if (event.event_type === 'macro_program') {
    const program = (details as MacroProgramDetails).program
    if (program?.kind === 'serial_dilution') {
      wells.push(...serialDilutionPathsForRead(program))
    }
    if (program?.kind === 'quadrant_replicate') {
      wells.push(...program.params.sourceWells)
    }
    if (program?.kind === 'spacing_transition_transfer') {
      wells.push(...program.params.sourceWells)
      wells.push(...program.params.targetWells)
    }
    if (program?.kind === 'transfer_vignette') {
      wells.push(...program.params.sourceWells)
      wells.push(...program.params.targetWells)
    }
  }

  return [...new Set(wells)] // Deduplicate
}

/**
 * Normalized transfer details used by UI + replay regardless of wire shape.
 */
export interface NormalizedTransferDetails {
  sourceLabwareId?: string
  destLabwareId?: string
  sourceWells: WellId[]
  destWells: WellId[]
  volume?: { value: number; unit: string }
  deadVolume?: { value: number; unit: 'uL' | 'mL' | '%' }
  discardToWaste?: boolean
  mapping?: Array<{ source_well: WellId; target_well: WellId; volume_uL?: number }>
  inputs?: Array<{ contextRef: string | Ref; amount?: { value: number; unit: string } }>
  executionHints?: TransferDetails['execution_hints']
}

function refId(value: unknown): string | undefined {
  if (!value) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && 'id' in value) {
    const id = (value as { id?: unknown }).id
    return typeof id === 'string' ? id : undefined
  }
  return undefined
}

/**
 * Resolve transfer details from legacy (source_wells) or canonical (source/target) shape.
 */
export function normalizeTransferDetails(details: TransferDetails): NormalizedTransferDetails {
  const mappedSourceWells = (details.mapping || [])
    .map((edge) => edge.source_well)
    .filter((wellId): wellId is WellId => typeof wellId === 'string')
  const mappedDestWells = (details.mapping || [])
    .map((edge) => edge.target_well)
    .filter((wellId): wellId is WellId => typeof wellId === 'string')
  const sourceLabwareId = details.source_labwareId || refId(details.source?.labwareInstanceId)
  const destLabwareId = details.dest_labwareId || refId(details.target?.labwareInstanceId)
  const sourceWells = details.source_wells || details.source?.wells || mappedSourceWells
  const destWells = details.dest_wells || details.target?.wells || mappedDestWells

  return {
    sourceLabwareId,
    destLabwareId,
    sourceWells: [...new Set(sourceWells)],
    destWells: [...new Set(destWells)],
    volume: details.volume,
    deadVolume: details.dead_volume,
    discardToWaste: details.discard_to_waste,
    mapping: details.mapping,
    inputs: details.inputs,
    executionHints: details.execution_hints,
  }
}

/**
 * Serialize normalized transfer details to both canonical and legacy fields.
 * This keeps older UI/replay paths working while writing schema-aligned fields.
 */
export function serializeTransferDetails(
  normalized: NormalizedTransferDetails,
  base: TransferDetails = {}
): TransferDetails {
  const source = normalized.sourceLabwareId || normalized.sourceWells.length > 0
    ? {
        labwareInstanceId: normalized.sourceLabwareId,
        wells: normalized.sourceWells,
      }
    : undefined
  const target = normalized.destLabwareId || normalized.destWells.length > 0
    ? {
        labwareInstanceId: normalized.destLabwareId,
        wells: normalized.destWells,
      }
    : undefined

  return {
    ...base,
    source_labwareId: normalized.sourceLabwareId,
    dest_labwareId: normalized.destLabwareId,
    source_wells: normalized.sourceWells,
    dest_wells: normalized.destWells,
    volume: normalized.volume,
    dead_volume: normalized.deadVolume,
    discard_to_waste: normalized.discardToWaste,
    source,
    target,
    mapping: normalized.mapping,
    inputs: normalized.inputs,
    execution_hints: normalized.executionHints,
  }
}

/**
 * Ensure transfer details include canonical source/target shape.
 */
export function withCanonicalTransferDetails(details: TransferDetails): TransferDetails {
  return serializeTransferDetails(normalizeTransferDetails(details), details)
}

/**
 * Extract a display label from a ref field (could be string or Ref object)
 */
export function getRefLabel(ref: string | { label?: string; id?: string } | undefined): string {
  if (!ref) return ''
  if (typeof ref === 'string') return ref
  // Handle Ref object
  return ref.label || ref.id || ''
}

export function getAddMaterialRef(details: AddMaterialDetails): string | Ref | undefined {
  // L2-PROMPT1-GHOST-1 (b): `details.material` (the compiler's material
  // NAME) is the LAST fallback — after the five *_ref fields, whose
  // precedence is unchanged.
  return details.aliquot_ref || details.material_instance_ref || details.material_spec_ref || details.vendor_product_ref || details.material_ref || details.material
}

export function parseMaterialLikeRef(ref: string | Ref | undefined): Ref | null {
  if (!ref) return null
  if (typeof ref === 'object' && 'kind' in ref) return ref as Ref
  if (typeof ref === 'string') {
    if (ref.includes(':')) {
      const [namespace] = ref.split(':')
      const knownNamespaces = ['CHEBI', 'CL', 'CLO', 'UBERON', 'GO', 'OBI', 'UO', 'NCBITAXON', 'MESH', 'XCO', 'MSIO']
      if (knownNamespaces.includes(namespace.toUpperCase())) {
        return {
          kind: 'ontology',
          id: ref,
          namespace: namespace.toUpperCase(),
          label: ref,
        }
      }
    }
    return { kind: 'record', id: ref, type: 'material', label: ref }
  }
  return null
}

export function applyAddMaterialSelection(details: AddMaterialDetails, ref: Ref | null): AddMaterialDetails {
  const currentRef = parseMaterialLikeRef(getAddMaterialRef(details))
  const isSameRef = Boolean(
    currentRef
    && ref
    && currentRef.kind === ref.kind
    && currentRef.id === ref.id
    && (currentRef.kind === 'record' ? currentRef.type : undefined) === (ref.kind === 'record' ? ref.type : undefined)
  )
  if (!ref) {
    return {
      ...details,
      material_ref: undefined,
      material_spec_ref: undefined,
      aliquot_ref: undefined,
      material_instance_ref: undefined,
      vendor_product_ref: undefined,
      concentration: undefined,
      composition_snapshot: undefined,
      count: undefined,
      instance_lot: undefined,
      material_source_requirement: undefined,
      formulation_kind: undefined,
    }
  }
  const next: AddMaterialDetails = {
    ...details,
    material_ref: ref,
    material_spec_ref: undefined,
    aliquot_ref: undefined,
    material_instance_ref: undefined,
    vendor_product_ref: undefined,
    ...(isSameRef ? {} : { concentration: undefined, composition_snapshot: undefined, count: undefined, material_source_requirement: undefined, formulation_kind: undefined }),
    ...(ref.kind === 'record' && ref.type === 'material-spec' ? {} : { instance_lot: undefined }),
  }
  if (ref.kind === 'record' && ref.type === 'material-spec') {
    next.material_spec_ref = ref
  }
  if (ref.kind === 'record' && ref.type === 'aliquot') {
    next.aliquot_ref = ref
  }
  if (ref.kind === 'record' && ref.type === 'material-instance') {
    next.material_instance_ref = ref
  }
  if (ref.kind === 'record' && ref.type === 'vendor-product') {
    next.vendor_product_ref = ref
  }
  return next
}

/**
 * Get a human-readable summary of an event
 */
export function getEventSummary(event: PlateEvent): string {
  const wells = getAffectedWells(event)
  const wellCount = wells.length
  const wellPreview = wellCount > 1 && wellCount <= 6 ? wells.join(', ') : ''
  const wellStr = wellCount === 0
    ? ''
    : wellCount === 1
      ? `(${wells[0]})`
      : wellPreview
        ? `(${wellPreview})`
        : `(${wellCount} wells)`

  switch (event.event_type) {
    case 'add_material': {
      const d = event.details as AddMaterialDetails
      const vol = d.volume ? `${d.volume.value} ${d.volume.unit}` : ''
      const count = typeof d.count === 'number' && Number.isFinite(d.count) ? `${d.count}` : ''
      const materialLabel = getRefLabel(getAddMaterialRef(d) as string | { label?: string; id?: string } | undefined)
      const amount = [count, vol].filter(Boolean).join(' · ')
      const condLabels = Array.isArray(d.condition_refs)
        ? d.condition_refs.map((r) => (typeof r === 'object' && r && 'label' in r ? (r as { label?: string }).label : undefined)).filter((l): l is string => Boolean(l))
        : []
      const estimate = d.count_estimate?.measuredBy ? ` · est. via ${d.count_estimate.measuredBy}` : ''
      const condStr = condLabels.length > 0 ? ` · ${condLabels.join(', ')}` : ''
      return `Add ${materialLabel || 'material'} ${amount} ${wellStr}${estimate}${condStr}`.trim()
    }
    case 'transfer': {
      const d = event.details as TransferDetails
      return `Transfer ${d.volume ? `${d.volume.value} ${d.volume.unit}` : ''} ${wellStr}${d.channels ? ` · ${d.channels}-channel` : ''}`.trim()
    }
    case 'mix': {
      const d = event.details as MixDetails
      return `Mix ${d.mix_count ? `${d.mix_count}x` : ''} ${wellStr}`.trim()
    }
    case 'wash': {
      const d = event.details as WashDetails
      return `Wash ${d.cycles ? `${d.cycles}x` : ''} ${wellStr}`.trim()
    }
    case 'incubate': {
      const d = event.details as IncubateDetails
      const temp = d.temperature ? `at ${d.temperature.value}${d.temperature.unit}` : ''
      return `Incubate ${d.duration || ''} ${temp} ${wellStr}`.trim()
    }
    case 'read': {
      const d = event.details as ReadDetails
      return `Read ${d.assay_ref || ''} ${wellStr}`.trim()
    }
    case 'centrifuge': {
      const d = event.details as { rpm?: number; duration?: string; temperature?: number }
      const rpmStr = d.rpm ? `at ${d.rpm} rpm` : ''
      const durStr = d.duration ? `${d.duration}` : ''
      return `Centrifuge ${rpmStr} ${durStr} ${wellStr}`.trim()
    }
    case 'harvest': {
      const d = event.details as HarvestDetails
      return `Harvest ${d.method || ''} ${wellStr}`.trim()
    }
    case 'macro_program': {
      const d = event.details as MacroProgramDetails
      if (d.program?.kind === 'transfer_vignette') {
        const label = typeof d.program.template_ref === 'object' && d.program.template_ref !== null && 'label' in d.program.template_ref
          ? d.program.template_ref.label || d.program.template_ref.id
          : d.program.template_ref?.id
        return `${label || 'Transfer Program'} ${wellStr}`.trim()
      }
      const programKind = d.program?.kind || 'macro'
      return `Macro ${programKind.replace(/_/g, ' ')} ${wellStr}`.trim()
    }
    case 'place_tube': {
      const d = event.details as PlaceTubeDetails
      return `Place ${d.tube?.sizeLabel || ''} tube ${wellStr}`.trim()
    }
    case 'move_labware': {
      const d = event.details as Record<string, unknown>
      return `Move ${d.labwareId} · ${d.from} → ${d.to}`
    }
    case 'move_tube': {
      const d = event.details as MoveTubeDetails
      return `Move tube ${d.source?.well ?? ''}→${d.target?.well ?? ''}`.trim()
    }
    case 'remove_tube': {
      return `Remove tube ${wellStr}`.trim()
    }
    case 'other': {
      const d = event.details as OtherDetails
      return d.description || 'Other event'
    }
    default:
      return EVENT_TYPE_LABELS[event.event_type]
  }
}

/**
 * Sort events by time (t_offset or at)
 */
export function sortEventsByTime(events: PlateEvent[]): PlateEvent[] {
  return [...events].sort((a, b) => {
    // Prefer t_offset for sorting, fallback to at
    const aTime = a.t_offset || a.at || ''
    const bTime = b.t_offset || b.at || ''
    return aTime.localeCompare(bTime)
  })
}

/**
 * Generate a unique event ID
 */
export function generateEventId(): string {
  return `evt-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
}

/**
 * Create an empty event of a given type
 */
export function createEmptyEvent(eventType: EventType): PlateEvent {
  return {
    eventId: generateEventId(),
    event_type: eventType,
    t_offset: 'PT0M',
    details: (eventType === 'transfer' || eventType === 'multi_dispense')
      ? { source_wells: [], dest_wells: [] }
      : eventType === 'move_tube'
        ? { source: { well: '' }, target: { well: '' } }
        : { wells: [] },
  }
}

// ---------------------------------------------------------------------------
// Check-in types — mirror backend CheckinHandlers
// ---------------------------------------------------------------------------

/**
 * Observation recorded via the check-in chat.
 */
export interface CheckinObservation {
  text: string
  timestamp: string
  eventRef?: string
}

/**
 * Deviation recorded via the check-in chat.
 */
export interface CheckinDeviation {
  eventRef: string
  parameter: string
  plannedValue: string
  actualValue: string
  note?: string
  timestamp: string
}

/**
 * Persisted execution event (observation, deviation, or state change).
 */
export interface ExecutionEvent {
  id: string
  eventRef: string
  state?: 'pending' | 'current' | 'running' | 'completed' | 'skipped' | 'deviated'
  observations: CheckinObservation[]
  deviations: CheckinDeviation[]
  timestamp: string
}
