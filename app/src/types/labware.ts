/**
 * Labware types and configurations.
 * Supports multiple labware types: plates, reservoirs, tubes, etc.
 */

import type { WellId } from './plate'
import type { TubeDescriptor } from './events'
import { nearestTubePreset } from './tubeSizes'
import { unknownCapacityPolicy } from './labwareFacts'
import {
  buildAddressingFromDefinition,
  getDefinitionAllowedOrientations,
  getDefinitionDefaultOrientation,
  getLabwareDefinitionById,
  getLabwareDefinitionByLegacyType,
  validateLabwareDefinition,
  type LabwareDefinition,
} from './labwareDefinition'
import { deriveGridFootprintMm } from './labwareFootprint'

export function alphaRowLabels(count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    let n = index
    let label = ''
    do {
      label = String.fromCharCode(65 + (n % 26)) + label
      n = Math.floor(n / 26) - 1
    } while (n >= 0)
    return label
  })
}

/**
 * Labware type discriminator
 */

/**
 * Bench instrument sub-kind used to draw a per-instrument silhouette on the
 * tile and in instrument focus. Biologists recognize a qPCR machine, plate
 * reader, heater-shaker, and vortex instantly; `'generic'` is the fallback for
 * anything else (centrifuge, incubator, …).
 */
export type InstrumentKind =
  | 'qpcr'
  | 'plate_reader'
  | 'heater_shaker'
  | 'vortex'
  | 'water_bath'
  | 'generic'

/**
 * Render hints, NOT the vocabulary. Which instruments exist is declared as data
 * (instrument-definition records in `schema/registry/instruments/`, and
 * equipment-class / equipment-capability records); this list only says which
 * silhouettes the app knows how to draw. Adding a kind here without a matching
 * record kind buys a glyph, not a capability (D1, plan 2026-09-19_130430).
 */
export const INSTRUMENT_KINDS: readonly InstrumentKind[] = [
  'qpcr',
  'plate_reader',
  'heater_shaker',
  'vortex',
  'water_bath',
  'generic',
]

export const INSTRUMENT_KIND_LABELS: Record<InstrumentKind, string> = {
  qpcr: 'qPCR machine',
  plate_reader: 'Plate reader',
  heater_shaker: 'Heater-shaker',
  vortex: 'Vortex',
  water_bath: 'Water bath',
  generic: 'Other / generic',
}

/**
 * Best-effort classify an instrument label into a drawing kind. The user can
 * still pick explicitly in AddToDeckDialog (equipment tab); this just pre-selects a sensible
 * default from the vendor name so the tile looks right even before they edit.
 */
export function inferInstrumentKind(label: string): InstrumentKind {
  // Equipment requirements arrive as TOKENS (`equipment:heater_shaker`,
  // `CL:plate_reader`), where `_` is part of the word — a `\b`-anchored pattern
  // sees no boundary after "heater" and falls through to `generic` (a generated
  // equipment then drew the generic glyph). Normalize the token form to words
  // first; plain display labels are unaffected by a no-op replace.
  const t = label.trim().toLowerCase()
    .replace(/^(?:equipment|eqp|eqc|cl):/, '')
    .replace(/[_-]+/g, ' ')
  if (/\b(qpcr|qrt\-?pcr|thermocycler|thermal\s*cycler|cycler|real\s*-?time\s*(pcr)?)\b/.test(t)) return 'qpcr'
  if (/\b(plate\s*reader|microplate\s*reader|multimode\s*reader|reader)\b/.test(t)) return 'plate_reader'
  if (/\b(thermomixer|heater\s*shaker|heater\-?shaker|heat\s*block|shaker\s*with\s*heat|thermo\s*shaker|shaking\s*incubator|orbital\s*shaker|plate\s*shaker|rocker)\b/.test(t)) return 'heater_shaker'
  if (/\b(vortex|vortexer)\b/.test(t)) return 'vortex'
  // A bath is a bath whether it circulates, shakes, or sonicates — the
  // *capability* (heat / sonicate) lives in the equipment-capability record,
  // not in the glyph kind.
  if (/\b(water[_\s-]*bath|waterbath|circulating[_\s-]*bath|sonicating[_\s-]*bath|bath)\b/.test(t)) return 'water_bath'
  return 'generic'
}

export type LabwareType =
  | 'plate_96'
  | 'plate_384'
  | 'plate_1536'
  | 'plate_6'
  | 'plate_12'
  | 'plate_24'
  | 'plate_48'
  | 'reservoir_12'
  | 'reservoir_8'
  | 'reservoir_16'
  | 'reservoir_24'
  | 'reservoir_1'
  | 'tube'
  | 'tubeset_24'
  // TODO: migrate to record-store-driven labware types (see task #13 / future UI-migration session)
  | 'tubeset_6x15ml'
  | 'tubeset_4x50ml'
  | 'tubeset_50x1p5ml'
  | 'tubeset_96x0p2ml'
  | 'tubeset_mixed_4x50ml_6x15ml'
  // Four-way bench tube rack — one physical rack, four orientations (lawn-only,
  // see LABWARE_CONFIGS lawnOnly + isLawnOnlyLabwareType). It doesn't fit on an
  // automation deck, so each side is its own definition.
  | 'tubeset_4way_4x50ml'
  | 'tubeset_4way_12x15ml'
  | 'tubeset_4way_32x2ml'
  | 'tubeset_4way_32x0p5ml'
  // Classic dense bench tube rack — 5×16 of 1.5/2 mL tubes; too large for an
  // automation deck, so lawn-only (see LABWARE_CONFIGS).
  | 'tubeset_80x2ml'
  // Glassware — single-vessel, lawn-only bench equipment.
  | 'beaker_25ml'
  | 'beaker_50ml'
  | 'beaker_100ml'
  | 'beaker_250ml'
  | 'beaker_500ml'
  | 'beaker_1000ml'
  | 'flask_25ml'
  | 'flask_50ml'
  | 'flask_100ml'
  | 'flask_250ml'
  | 'flask_500ml'
  | 'flask_1000ml'
  // Cell-culture (T-) flasks: rectangular vented vessels used for adherent cell
  // culture. Unlike the Erlenmeyer bench flasks these can sit on a deck slot
  // (they are NOT lawnOnly) so a biologist can place their culture flask in the
  // event editor's labware menu from a slot.
  | 'flask_t25'
  | 'flask_t75'
  // Bench instruments (shaker, incubator, plate reader, centrifuge, …) — lawn-only
  // bench equipment minted from an Exa equipment record (sourceRecordId = the EQP-*).
  // Forward-compatible with the future "move plate onto instrument" deck-flow.
  | 'instrument'
  | 'deepwell_96'
  | 'tiprack_ot2_20'
  | 'tiprack_ot2_200'
  | 'tiprack_ot2_300'
  | 'tiprack_ot2_1000'
  | 'tiprack_flex_50'
  | 'tiprack_flex_200'
  | 'tiprack_flex_1000'
  | 'tiprack_assist_12_5_384'
  | 'tiprack_assist_125_384'
  | 'tiprack_assist_300'
  | 'tiprack_assist_1250'
  // Definition-driven sentinel: a labware instance built from a labware-definition
  // record whose legacy_labware_types name no enum member (arbitrary topology).
  // Rendered by its definition display_name, never squashed into plate_96.
  // Contained escape hatch only — wholesale enum retirement is task #13.
  | 'definition'

/**
 * Labware type display names
 */
export const LABWARE_TYPE_LABELS: Record<LabwareType, string> = {
  plate_96: '96-Well Plate (200 µL)',
  plate_384: '384-Well Plate (112 µL)',
  plate_1536: '1536-Well Plate',
  plate_6: '6-Well Plate',
  plate_12: '12-Well Plate',
  plate_24: '24-Well Plate',
  plate_48: '48-Well Plate',
  reservoir_12: '12-Well Reservoir',
  reservoir_8: '8-Well Reservoir',
  reservoir_16: '16-Well Reservoir (384 Pitch)',
  reservoir_24: '24-Well Reservoir (384 Pitch)',
  reservoir_1: 'Single Reservoir',
  tube: 'Single Tube',
  tubeset_24: '24-Tube Rack',
  tubeset_6x15ml: '6 × 15 mL Tube Rack',
  tubeset_4x50ml: '4 × 50 mL Tube Rack',
  tubeset_50x1p5ml: '50 × 1.5 mL Tube Rack',
  tubeset_96x0p2ml: '96 × 0.2 mL PCR Tube Rack',
  tubeset_mixed_4x50ml_6x15ml: '10-Tube Mixed Rack (4×50mL + 6×15mL)',
  tubeset_4way_4x50ml: '4-Way Bench Rack — 4 × 50 mL',
  tubeset_4way_12x15ml: '4-Way Bench Rack — 12 × 15 mL',
  tubeset_4way_32x2ml: '4-Way Bench Rack — 32 × 1.5/2 mL',
  tubeset_4way_32x0p5ml: '4-Way Bench Rack — 32 × 0.5 mL',
  tubeset_80x2ml: '80-Tube Bench Rack — 1.5/2 mL (5×16)',
  beaker_25ml: '25 mL Beaker',
  beaker_50ml: '50 mL Beaker',
  beaker_100ml: '100 mL Beaker',
  beaker_250ml: '250 mL Beaker',
  beaker_500ml: '500 mL Beaker',
  beaker_1000ml: '1 L Beaker',
  flask_25ml: '25 mL Flask',
  flask_50ml: '50 mL Flask',
  flask_100ml: '100 mL Flask',
  flask_250ml: '250 mL Flask',
  flask_500ml: '500 mL Flask',
  flask_1000ml: '1 L Flask',
  flask_t25: 'T25 Flask',
  flask_t75: 'T75 Flask',
  instrument: 'Instrument (Exa)',
  deepwell_96: '96-Well Deep Well (2 mL)',
  tiprack_ot2_20: 'OT-2 Tip Rack 20 uL',
  tiprack_ot2_200: 'OT-2 Tip Rack 200 uL',
  tiprack_ot2_300: 'OT-2 Tip Rack 300 uL',
  tiprack_ot2_1000: 'OT-2 Tip Rack 1000 uL',
  tiprack_flex_50: 'Flex Tip Rack 50 uL',
  tiprack_flex_200: 'Flex Tip Rack 200 uL',
  tiprack_flex_1000: 'Flex Tip Rack 1000 uL',
  tiprack_assist_12_5_384: 'Assist Tip Rack 12.5 uL (384)',
  tiprack_assist_125_384: 'Assist Tip Rack 125 uL (384)',
  tiprack_assist_300: 'Assist Tip Rack 300 uL (96)',
  tiprack_assist_1250: 'Assist Tip Rack 1250 uL (96)',
  definition: 'Labware (definition-driven)',
}

/**
 * Display summary for a labware ROW (View changes, deck rows, …): the instance's
 * own name plus the geometry it actually carries. Never a static capacity from
 * LABWARE_TYPE_LABELS — those entries bake in capacities (e.g. plate_96 → "200 µL")
 * that may not match the definition the vessel is bound to (gate r16 D2: a generic
 * 96-well plate at 350 µL rendered as "200 µL"). A value the labware does not carry
 * is left out, not invented.
 */
export function labwareGeometrySummary(lw: Pick<Labware, 'name' | 'addressing' | 'geometry'>): string {
  const parts: string[] = [lw.name]
  if (lw.addressing?.type === 'grid' && lw.addressing.rows && lw.addressing.columns) {
    parts.push(`${lw.addressing.rows} × ${lw.addressing.columns}`)
  }
  if (typeof lw.geometry?.maxVolume_uL === 'number' && lw.geometry.maxVolume_uL > 0) {
    parts.push(`${lw.geometry.maxVolume_uL} µL max`)
  } else if (lw.geometry?.maxVolume_uL === undefined) {
    parts.push(unknownCapacityPolicy.label)
  }
  return parts.join(' · ')
}

/**
 * Labware type icons
 */
export const LABWARE_TYPE_ICONS: Record<LabwareType, string> = {
  plate_96: '🔬',
  plate_384: '🔬',
  plate_1536: '🔬',
  plate_6: '🔬',
  plate_12: '🔬',
  plate_24: '🔬',
  plate_48: '🔬',
  reservoir_12: '📦',
  reservoir_8: '📦',
  reservoir_16: '📦',
  reservoir_24: '📦',
  reservoir_1: '🧴',
  tube: '🧪',
  tubeset_24: '🧪',
  tubeset_6x15ml: '🧪',
  tubeset_4x50ml: '🧪',
  tubeset_50x1p5ml: '🧪',
  tubeset_96x0p2ml: '🧪',
  tubeset_mixed_4x50ml_6x15ml: '🧪',
  tubeset_4way_4x50ml: '🧪',
  tubeset_4way_12x15ml: '🧪',
  tubeset_4way_32x2ml: '🧪',
  tubeset_4way_32x0p5ml: '🧪',
  tubeset_80x2ml: '🧪',
  beaker_25ml: '🧫',
  beaker_50ml: '🧫',
  beaker_100ml: '🧫',
  beaker_250ml: '🧫',
  beaker_500ml: '🧫',
  beaker_1000ml: '🧫',
  flask_25ml: '🍶',
  flask_50ml: '🍶',
  flask_100ml: '🍶',
  flask_250ml: '🍶',
  flask_500ml: '🍶',
  flask_1000ml: '🍶',
  flask_t25: '🧴',
  flask_t75: '🧴',
  instrument: '⚙️',
  deepwell_96: '🔬',
  tiprack_ot2_20: '🪡',
  tiprack_ot2_200: '🪡',
  tiprack_ot2_300: '🪡',
  tiprack_ot2_1000: '🪡',
  tiprack_flex_50: '🪡',
  tiprack_flex_200: '🪡',
  tiprack_flex_1000: '🪡',
  tiprack_assist_12_5_384: '🪡',
  tiprack_assist_125_384: '🪡',
  tiprack_assist_300: '🪡',
  tiprack_assist_1250: '🪡',
  definition: '🧬',
}

/**
 * Labware category for grouping in UI
 */
export type LabwareCategory = 'plate' | 'reservoir' | 'tube' | 'tiprack' | 'glassware' | 'instrument'

export const LABWARE_CATEGORIES: Record<LabwareType, LabwareCategory> = {
  plate_96: 'plate',
  plate_384: 'plate',
  plate_1536: 'plate',
  plate_6: 'plate',
  plate_12: 'plate',
  plate_24: 'plate',
  plate_48: 'plate',
  reservoir_12: 'reservoir',
  reservoir_8: 'reservoir',
  reservoir_16: 'reservoir',
  reservoir_24: 'reservoir',
  reservoir_1: 'reservoir',
  tube: 'tube',
  tubeset_24: 'tube',
  tubeset_6x15ml: 'tube',
  tubeset_4x50ml: 'tube',
  tubeset_50x1p5ml: 'tube',
  tubeset_96x0p2ml: 'tube',
  tubeset_mixed_4x50ml_6x15ml: 'tube',
  tubeset_4way_4x50ml: 'tube',
  tubeset_4way_12x15ml: 'tube',
  tubeset_4way_32x2ml: 'tube',
  tubeset_4way_32x0p5ml: 'tube',
  tubeset_80x2ml: 'tube',
  beaker_25ml: 'glassware',
  beaker_50ml: 'glassware',
  beaker_100ml: 'glassware',
  beaker_250ml: 'glassware',
  beaker_500ml: 'glassware',
  beaker_1000ml: 'glassware',
  flask_25ml: 'glassware',
  flask_50ml: 'glassware',
  flask_100ml: 'glassware',
  flask_250ml: 'glassware',
  flask_500ml: 'glassware',
  flask_1000ml: 'glassware',
  flask_t25: 'glassware',
  flask_t75: 'glassware',
  instrument: 'instrument',
  deepwell_96: 'plate',
  tiprack_ot2_20: 'tiprack',
  tiprack_ot2_200: 'tiprack',
  tiprack_ot2_300: 'tiprack',
  tiprack_ot2_1000: 'tiprack',
  tiprack_flex_50: 'tiprack',
  tiprack_flex_200: 'tiprack',
  tiprack_flex_1000: 'tiprack',
  tiprack_assist_12_5_384: 'tiprack',
  tiprack_assist_125_384: 'tiprack',
  tiprack_assist_300: 'tiprack',
  tiprack_assist_1250: 'tiprack',
  // Arbitrary-topology sentinel; has no real category. Grouped with 'tube'
  // (labware tab); the add-deck catalog enumerates labels but SKIPS this key.
  definition: 'tube',
}

/**
 * Addressing scheme for labware locations
 */
export interface AddressingScheme {
  /** Type of addressing */
  type: 'grid' | 'linear' | 'single'
  /** Number of rows (for grid) */
  rows?: number
  /** Number of columns (for grid) */
  columns?: number
  /** Row labels (e.g., ['A', 'B', 'C', ...]) */
  rowLabels?: string[]
  /** Column labels (e.g., ['1', '2', '3', ...]) */
  columnLabels?: string[]
  /** Linear labels for reservoirs/tubes (e.g., ['1', '2', ...]) */
  linearLabels?: string[]
}

/**
 * Labware geometry for volume calculations
 */
export interface LabwareGeometry {
  /** Maximum volume per well/slot in µL; absent when unknown. */
  maxVolume_uL?: number
  /** Minimum recommended volume in µL; absent when unknown. */
  minVolume_uL?: number
  /** Well shape (optional for visualization) */
  wellShape?: 'round' | 'square' | 'v-bottom' | 'conical' | 'cylindrical'
  /** Well diameter in mm (optional) */
  wellDiameter_mm?: number
}

/**
 * Labware instance - a specific labware in an experiment
 */
export interface Labware {
  /** Unique identifier for this labware instance */
  labwareId: string
  /**
   * The durable record this vessel is (an `lbw-…` id) once one exists. A vessel the
   * draft proposed has none until Accept creates it — see `proposedRecord`.
   */
  recordId?: string
  /** Durable labware-instance created on Apply; distinct from its definition. */
  instanceRecordId?: string
  productBinding?: LabwareProductBinding
  placementRequestId?: string
  definitionBinding?: {definitionId:string;definitionRevision:string}
  placementOriginRevisions?:Array<{record_id:string;revision:string;placementSnapshot?:Record<string,unknown>}>
  /** Type of labware */
  labwareType: LabwareType
  /** User-friendly name (e.g., "Source Plate", "Cell Plate 1") */
  name: string
  /** How wells/slots are addressed */
  addressing: AddressingScheme
  /** Physical geometry */
  geometry: LabwareGeometry
  /** Canonical layout family (geometry semantics) */
  layoutFamily?: 'sbs_plate' | 'hamilton_strip_carrier' | 'reservoir' | 'tube'
  /** Canonical center-to-center pitch in mm (grid labware) */
  wellPitch_mm?: number
  /** Orientation behavior policy for view transforms */
  orientationPolicy?: 'rotatable' | 'fixed_columns'
  /** Optional color for visualization */
  color?: string
  /** Canonical labware definition id (new pipeline) */
  definitionId?: string
  /** Definition binding state */
  definitionSource?: 'registry' | 'legacy_fallback' | 'unmapped'
  /** Optional platform alias that generated this instance */
  platformAlias?: string
  /** Visual render profile from definition */
  renderProfile?: 'plate' | 'tiprack' | 'reservoir' | 'tubeset' | 'tube'
  /** Linear well style hint from definition */
  linearWellStyle?: 'trough' | 'channels'
  /** Canonical linear axis in landscape orientation */
  linearAxis?: 'x' | 'y'
  /** Definition validation/derivation warnings */
  definitionWarnings?: string[]
  /** Optional notes */
  notes?: string
  /** Source record ID if this labware was created from a persisted record */
  sourceRecordId?: string
  /**
   * Bench instrument sub-kind (only meaningful when labwareType === 'instrument').
   * Drives the per-instrument silhouette drawn on the tile and in instrument
   * focus. Absent → 'generic'. Tags a bench instrument so the biologist can tell
   * a qPCR machine from a plate reader from a vortex at a glance on the bench.
   */
  instrumentKind?: InstrumentKind
  /** Generic labware class requirement backing this instance, e.g. CL:96_well_plate. */
  requirementClassCurie?: string
  /** Optional trait constraints from a labware requirement, e.g. CL:black. */
  requirementConstraints?: string[]
  /** Requirement specificity before binding to a concrete vendor/platform definition. */
  requirementSpecificity?: 'generic' | 'constrained' | 'concrete'
  /** Optional per-well geometry overrides for heterogeneous labware (e.g., mixed tube racks) */
  wellOverrides?: Record<string, { maxVolume_uL?: number; wellShape?: 'round' | 'square' | 'v-bottom' | 'conical' | 'cylindrical' }>
  /**
   * Physical footprint in mm (landscape axes: length = X long edge, width = Y),
   * stamped at build time from the labware definition's
   * physical_geometry.overall_dimensions_mm, or derived from grid topology
   * via deriveGridFootprintMm (see types/labwareFootprint).
   * Lawn clamp/collision reads this first; absent → documented legacy
   * SBS fallback. Never invented — omitted when the definition is honest about
   * not knowing and the topology can't derive it.
   */
  physicalFootprintMm?: { length: number; width: number }
  /**
   * Set on a draft-minted vessel that does not exist as a record yet. Accept
   * materializes it and clears this; until then the review pane must say so.
   */
  proposedRecord?: true
  /** Attribution for a `proposedRecord`: `user-description` | `exa:<url>` | `record:<id>`. */
  attribution?: string
  /**
   * When true, this labware may only be placed on a freeform bench surface
   * (a lawn), never an automation deck slot — it's bench equipment that doesn't
   * fit a robot deck. Enforced by validatePlacement and the add-labware palette.
   * Source of truth is the type's LABWARE_CONFIGS entry; read it via
   * isLawnOnlyLabwareType() rather than this (possibly unset) instance flag.
   */
  lawnOnly?: boolean
  /**
   * Tube sizes a position on this rack accepts, offered in the "Place tube"
   * picker. Absent ⇒ a single default size is derived from
   * geometry.maxVolume_uL. Placement is permissive — this is a convenience
   * menu, not a constraint (any size may be placed in any slot).
   */
  tubeOptions?: TubeDescriptor[]
  /** Which `tubeOptions` entry (by sizeLabel) is the default when placing a tube. */
  defaultTubeSizeLabel?: string
}

/**
 * Standard labware configurations
 */
export const LABWARE_CONFIGS: Record<LabwareType, Omit<Labware, 'labwareId' | 'name' | 'notes'>> = {
  // Sentinel entry exists ONLY to satisfy Record<LabwareType, …> exhaustiveness.
  // createLabware() throws before it is ever read; a definition-driven instance
  // carries its real addressing/geometry from the definition record, never here.
  definition: {
    labwareType: 'definition',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 0, minVolume_uL: 0, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    orientationPolicy: 'fixed_columns',
  },
  plate_96: {
    labwareType: 'plate_96',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: {
      maxVolume_uL: 300,
      minVolume_uL: 10,
      wellShape: 'round',
    },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'rotatable',
    color: '#339af0',
  },
  plate_384: {
    labwareType: 'plate_384',
    addressing: {
      type: 'grid',
      rows: 16,
      columns: 24,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'],
      columnLabels: Array.from({ length: 24 }, (_, i) => String(i + 1)),
    },
    geometry: {
      maxVolume_uL: 120,
      minVolume_uL: 5,
      wellShape: 'square',
    },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 4.5,
    orientationPolicy: 'rotatable',
    color: '#7950f2',
  },
  plate_1536: {
    labwareType: 'plate_1536',
    addressing: {
      type: 'grid',
      rows: 32,
      columns: 48,
      rowLabels: alphaRowLabels(32),
      columnLabels: Array.from({ length: 48 }, (_, i) => String(i + 1)),
    },
    geometry: {
      maxVolume_uL: 10,
      minVolume_uL: 1,
      wellShape: 'square',
    },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 2.25,
    orientationPolicy: 'rotatable',
    color: '#6741d9',
  },
  plate_6: {
    labwareType: 'plate_6',
    addressing: {
      type: 'grid',
      rows: 2,
      columns: 3,
      rowLabels: ['A', 'B'],
      columnLabels: ['1', '2', '3'],
    },
    geometry: { maxVolume_uL: 16000, minVolume_uL: 500, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 39,
    orientationPolicy: 'rotatable',
    color: '#1c7ed6',
  },
  plate_12: {
    labwareType: 'plate_12',
    addressing: {
      type: 'grid',
      rows: 3,
      columns: 4,
      rowLabels: ['A', 'B', 'C'],
      columnLabels: ['1', '2', '3', '4'],
    },
    geometry: { maxVolume_uL: 6800, minVolume_uL: 200, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 26,
    orientationPolicy: 'rotatable',
    color: '#228be6',
  },
  plate_24: {
    labwareType: 'plate_24',
    addressing: {
      type: 'grid',
      rows: 4,
      columns: 6,
      rowLabels: ['A', 'B', 'C', 'D'],
      columnLabels: ['1', '2', '3', '4', '5', '6'],
    },
    geometry: { maxVolume_uL: 3400, minVolume_uL: 100, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 19.3,
    orientationPolicy: 'rotatable',
    color: '#339af0',
  },
  plate_48: {
    labwareType: 'plate_48',
    addressing: {
      type: 'grid',
      rows: 6,
      columns: 8,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8'],
    },
    geometry: { maxVolume_uL: 1600, minVolume_uL: 50, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 13,
    orientationPolicy: 'rotatable',
    color: '#4dabf7',
  },
  reservoir_12: {
    labwareType: 'reservoir_12',
    addressing: {
      type: 'linear',
      linearLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: {
      maxVolume_uL: 20000,
      minVolume_uL: 1000,
      wellShape: 'v-bottom',
    },
    layoutFamily: 'reservoir',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
  },
  reservoir_8: {
    labwareType: 'reservoir_8',
    addressing: {
      type: 'linear',
      linearLabels: ['1', '2', '3', '4', '5', '6', '7', '8'],
    },
    geometry: {
      maxVolume_uL: 30000,
      minVolume_uL: 1000,
      wellShape: 'v-bottom',
    },
    layoutFamily: 'reservoir',
    orientationPolicy: 'fixed_columns',
    color: '#12b886',
  },
  reservoir_16: {
    labwareType: 'reservoir_16',
    addressing: {
      type: 'linear',
      linearLabels: Array.from({ length: 16 }, (_, i) => String(i + 1)),
    },
    geometry: { maxVolume_uL: 6000, minVolume_uL: 200, wellShape: 'v-bottom' },
    layoutFamily: 'reservoir',
    wellPitch_mm: 4.5,
    orientationPolicy: 'fixed_columns',
    color: '#0ca678',
  },
  reservoir_24: {
    labwareType: 'reservoir_24',
    addressing: {
      type: 'linear',
      linearLabels: Array.from({ length: 24 }, (_, i) => String(i + 1)),
    },
    geometry: { maxVolume_uL: 4000, minVolume_uL: 200, wellShape: 'v-bottom' },
    layoutFamily: 'reservoir',
    wellPitch_mm: 4.5,
    orientationPolicy: 'fixed_columns',
    color: '#087f5b',
  },
  reservoir_1: {
    labwareType: 'reservoir_1',
    addressing: {
      type: 'single',
    },
    geometry: {
      maxVolume_uL: 300000,
      minVolume_uL: 5000,
      wellShape: 'square',
    },
    layoutFamily: 'reservoir',
    orientationPolicy: 'fixed_columns',
    color: '#099268',
  },
  tube: {
    labwareType: 'tube',
    addressing: {
      type: 'single',
    },
    geometry: {
      maxVolume_uL: 50000,
      minVolume_uL: 100,
      wellShape: 'v-bottom',
    },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#f59f00',
  },
  tubeset_24: {
    labwareType: 'tubeset_24',
    addressing: {
      type: 'grid',
      rows: 4,
      columns: 6,
      rowLabels: ['A', 'B', 'C', 'D'],
      columnLabels: ['1', '2', '3', '4', '5', '6'],
    },
    geometry: {
      maxVolume_uL: 1500,
      minVolume_uL: 50,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 13.5,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
  },
  // TODO: migrate to record-store-driven labware types (see task #13 / future UI-migration session)
  tubeset_6x15ml: {
    labwareType: 'tubeset_6x15ml',
    addressing: {
      type: 'grid',
      rows: 2,
      columns: 3,
      rowLabels: ['A', 'B'],
      columnLabels: ['1', '2', '3'],
    },
    geometry: {
      maxVolume_uL: 15000,
      minVolume_uL: 200,
      wellShape: 'conical',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 20,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
  },
  tubeset_4x50ml: {
    labwareType: 'tubeset_4x50ml',
    addressing: {
      type: 'grid',
      rows: 2,
      columns: 2,
      rowLabels: ['A', 'B'],
      columnLabels: ['1', '2'],
    },
    geometry: {
      maxVolume_uL: 50000,
      minVolume_uL: 500,
      wellShape: 'conical',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 30,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
  },
  tubeset_50x1p5ml: {
    labwareType: 'tubeset_50x1p5ml',
    addressing: {
      type: 'grid',
      rows: 5,
      columns: 10,
      rowLabels: ['A', 'B', 'C', 'D', 'E'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    },
    geometry: {
      maxVolume_uL: 1500,
      minVolume_uL: 50,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 13,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
  },
  tubeset_96x0p2ml: {
    labwareType: 'tubeset_96x0p2ml',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: {
      maxVolume_uL: 200,
      minVolume_uL: 10,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 9,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
  },
  // Opentrons opentrons_10_tuberack_falcon_4x50ml_6x15ml_conical.
  // Wells A1, B1, A2, B2, A3, B3 hold 15 mL conicals.
  // Wells A4, B4, A5, B5 hold 50 mL conicals.
  // Geometry and max volume vary per cell — use heterogeneous well
  // entries below.
  // Note: wellOverrides is an optional field added to support mixed-tube racks.
  // It is not part of the YAML schema, only the TypeScript config type.
  tubeset_mixed_4x50ml_6x15ml: {
    labwareType: 'tubeset_mixed_4x50ml_6x15ml',
    addressing: {
      type: 'grid',
      rows: 2,
      columns: 5,
      rowLabels: ['A', 'B'],
      columnLabels: ['1', '2', '3', '4', '5'],
    },
    geometry: {
      maxVolume_uL: 15000,
      minVolume_uL: 50,
      wellShape: 'conical',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 25,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    wellOverrides: {
      A1: { maxVolume_uL: 15000, wellShape: 'conical' },
      B1: { maxVolume_uL: 15000, wellShape: 'conical' },
      A2: { maxVolume_uL: 15000, wellShape: 'conical' },
      B2: { maxVolume_uL: 15000, wellShape: 'conical' },
      A3: { maxVolume_uL: 15000, wellShape: 'conical' },
      B3: { maxVolume_uL: 15000, wellShape: 'conical' },
      A4: { maxVolume_uL: 50000, wellShape: 'conical' },
      B4: { maxVolume_uL: 50000, wellShape: 'conical' },
      A5: { maxVolume_uL: 50000, wellShape: 'conical' },
      B5: { maxVolume_uL: 50000, wellShape: 'conical' },
    },
  },
  // Four-way bench rack — one physical rack used four ways depending on which
  // side faces up. Bench equipment that doesn't fit an automation deck, so each
  // side is its own lawn-only labware type.
  // Side 1: a row of four 50 mL conicals.
  tubeset_4way_4x50ml: {
    labwareType: 'tubeset_4way_4x50ml',
    addressing: {
      type: 'grid',
      rows: 1,
      columns: 4,
      rowLabels: ['A'],
      columnLabels: ['1', '2', '3', '4'],
    },
    geometry: {
      maxVolume_uL: 50000,
      minVolume_uL: 5000,
      wellShape: 'conical',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 30,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    lawnOnly: true,
  },
  // Side 2 (primary): two rows of six 15 mL conicals. Each well also accepts a
  // 5 mL tube, so 15/5 mL can be mixed freely.
  tubeset_4way_12x15ml: {
    labwareType: 'tubeset_4way_12x15ml',
    addressing: {
      type: 'grid',
      rows: 2,
      columns: 6,
      rowLabels: ['A', 'B'],
      columnLabels: ['1', '2', '3', '4', '5', '6'],
    },
    geometry: {
      maxVolume_uL: 15000,
      minVolume_uL: 1000,
      wellShape: 'conical',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 25,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    lawnOnly: true,
    tubeOptions: [
      { sizeLabel: '15 mL', maxVolume_uL: 15000, wellShape: 'conical' },
      { sizeLabel: '5 mL', maxVolume_uL: 5000, wellShape: 'round' },
    ],
    defaultTubeSizeLabel: '15 mL',
  },
  // Side 3: a 4×8 grid; each well holds a 1.5 mL Eppendorf or a 2 mL cryo tube.
  tubeset_4way_32x2ml: {
    labwareType: 'tubeset_4way_32x2ml',
    addressing: {
      type: 'grid',
      rows: 4,
      columns: 8,
      rowLabels: ['A', 'B', 'C', 'D'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8'],
    },
    geometry: {
      maxVolume_uL: 2000,
      minVolume_uL: 100,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 18,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    lawnOnly: true,
    tubeOptions: [
      { sizeLabel: '2 mL', maxVolume_uL: 2000, wellShape: 'round' },
      { sizeLabel: '1.5 mL', maxVolume_uL: 1500, wellShape: 'round' },
    ],
    defaultTubeSizeLabel: '2 mL',
  },
  // Side 4: the flip side of side 3 — same footprint, smaller holes for 0.5 mL tubes.
  tubeset_4way_32x0p5ml: {
    labwareType: 'tubeset_4way_32x0p5ml',
    addressing: {
      type: 'grid',
      rows: 4,
      columns: 8,
      rowLabels: ['A', 'B', 'C', 'D'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8'],
    },
    geometry: {
      maxVolume_uL: 500,
      minVolume_uL: 20,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 18,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    lawnOnly: true,
  },
  // Classic dense bench rack — 5×16 of 1.5/2 mL tubes (80 positions). About
  // 160% the length of an SBS plate and 85% the depth, so it overhangs an
  // automation deck slot → lawn-only.
  tubeset_80x2ml: {
    labwareType: 'tubeset_80x2ml',
    addressing: {
      type: 'grid',
      rows: 5,
      columns: 16,
      rowLabels: ['A', 'B', 'C', 'D', 'E'],
      columnLabels: Array.from({ length: 16 }, (_, i) => String(i + 1)),
    },
    geometry: {
      maxVolume_uL: 2000,
      minVolume_uL: 100,
      wellShape: 'round',
    },
    layoutFamily: 'tube',
    wellPitch_mm: 13,
    orientationPolicy: 'rotatable',
    color: '#fd7e14',
    lawnOnly: true,
    tubeOptions: [
      { sizeLabel: '2 mL', maxVolume_uL: 2000, wellShape: 'round' },
      { sizeLabel: '1.5 mL', maxVolume_uL: 1500, wellShape: 'round' },
    ],
    defaultTubeSizeLabel: '2 mL',
  },
  // Glassware — single-vessel, lawn-only bench equipment.
  beaker_25ml: {
    labwareType: 'beaker_25ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 25000, minVolume_uL: 1000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  beaker_50ml: {
    labwareType: 'beaker_50ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 50000, minVolume_uL: 2000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  beaker_100ml: {
    labwareType: 'beaker_100ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 100000, minVolume_uL: 5000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  beaker_250ml: {
    labwareType: 'beaker_250ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 250000, minVolume_uL: 5000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  beaker_500ml: {
    labwareType: 'beaker_500ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 500000, minVolume_uL: 10000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  beaker_1000ml: {
    labwareType: 'beaker_1000ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 1000000, minVolume_uL: 20000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#20c997',
    lawnOnly: true,
  },
  flask_25ml: {
    labwareType: 'flask_25ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 25000, minVolume_uL: 1000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  flask_50ml: {
    labwareType: 'flask_50ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 50000, minVolume_uL: 2000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  flask_100ml: {
    labwareType: 'flask_100ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 100000, minVolume_uL: 5000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  flask_250ml: {
    labwareType: 'flask_250ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 250000, minVolume_uL: 5000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  flask_500ml: {
    labwareType: 'flask_500ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 500000, minVolume_uL: 10000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  flask_1000ml: {
    labwareType: 'flask_1000ml',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 1000000, minVolume_uL: 20000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#7950f2',
    lawnOnly: true,
  },
  // Cell-culture (T-) flasks — rectangular vented vessels, surface area 25 / 75 cm².
  // These can be placed on a deck SLOT (NOT lawnOnly), so they surface in the
  // deck-slot labware menu rather than only the freeform bench lawn.
  flask_t25: {
    labwareType: 'flask_t25',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 25000, minVolume_uL: 2000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#4dabf7',
  },
  flask_t75: {
    labwareType: 'flask_t75',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 75000, minVolume_uL: 5000, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#4dabf7',
  },
  instrument: {
    labwareType: 'instrument',
    addressing: { type: 'single' },
    geometry: { maxVolume_uL: 0, minVolume_uL: 0, wellShape: 'cylindrical' },
    layoutFamily: 'tube',
    orientationPolicy: 'fixed_columns',
    color: '#ff922b',
    lawnOnly: true,
  },
  deepwell_96: {
    labwareType: 'deepwell_96',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: {
      maxVolume_uL: 2000,
      minVolume_uL: 100,
      wellShape: 'square',
    },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'rotatable',
    color: '#845ef7',
  },
  tiprack_ot2_20: {
    labwareType: 'tiprack_ot2_20',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 20, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0f766e',
  },
  tiprack_ot2_200: {
    labwareType: 'tiprack_ot2_200',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 200, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0f766e',
  },
  tiprack_ot2_300: {
    labwareType: 'tiprack_ot2_300',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 300, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0f766e',
  },
  tiprack_ot2_1000: {
    labwareType: 'tiprack_ot2_1000',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 1000, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0f766e',
  },
  tiprack_flex_50: {
    labwareType: 'tiprack_flex_50',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 50, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0369a1',
  },
  tiprack_flex_200: {
    labwareType: 'tiprack_flex_200',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 200, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0369a1',
  },
  tiprack_flex_1000: {
    labwareType: 'tiprack_flex_1000',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 1000, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'fixed_columns',
    color: '#0369a1',
  },
  tiprack_assist_12_5_384: {
    labwareType: 'tiprack_assist_12_5_384',
    addressing: {
      type: 'grid',
      rows: 16,
      columns: 24,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'],
      columnLabels: Array.from({ length: 24 }, (_, i) => String(i + 1)),
    },
    geometry: { maxVolume_uL: 12.5, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 4.5,
    orientationPolicy: 'rotatable',
    color: '#7c3aed',
  },
  tiprack_assist_125_384: {
    labwareType: 'tiprack_assist_125_384',
    addressing: {
      type: 'grid',
      rows: 16,
      columns: 24,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'],
      columnLabels: Array.from({ length: 24 }, (_, i) => String(i + 1)),
    },
    geometry: { maxVolume_uL: 125, minVolume_uL: 1, wellShape: 'square' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 4.5,
    orientationPolicy: 'rotatable',
    color: '#7c3aed',
  },
  tiprack_assist_300: {
    labwareType: 'tiprack_assist_300',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 300, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'rotatable',
    color: '#7c3aed',
  },
  tiprack_assist_1250: {
    labwareType: 'tiprack_assist_1250',
    addressing: {
      type: 'grid',
      rows: 8,
      columns: 12,
      rowLabels: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
      columnLabels: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
    },
    geometry: { maxVolume_uL: 1250, minVolume_uL: 1, wellShape: 'round' },
    layoutFamily: 'sbs_plate',
    wellPitch_mm: 9,
    orientationPolicy: 'rotatable',
    color: '#7c3aed',
  },
}

/**
 * Generate a unique labware ID
 */
export function generateLabwareId(): string {
  return `lw-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
}

/**
 * Create a new labware instance from a type
 */
export function createLabware(labwareType: LabwareType, name?: string): Labware {
  if (labwareType === 'definition') {
    // The arbitrary-topology sentinel is only meaningful alongside a real
    // labware-definition record. Mint it via createLabwareFromDefinitionPayload
    // (the dialog's lab-db tier) — never standalone from the enum.
    throw new Error(
      'createLabware: the "definition" sentinel requires a labware-definition payload; ' +
      'use createLabwareFromDefinition() with the definition, not the enum.',
    )
  }
  const definition = getLabwareDefinitionByLegacyType(labwareType)
  if (definition) {
    return createLabwareFromDefinition(definition, labwareType, name)
  }

  const config = LABWARE_CONFIGS[labwareType]
  if (!config) {
    throw new Error(
      `createLabware: unknown labwareType "${labwareType}". ` +
      `Use labwareRecordToEditorLabware() for persisted records.`,
    )
  }
  return {
    labwareId: generateLabwareId(),
    name: name || LABWARE_TYPE_LABELS[labwareType],
    ...config,
    definitionSource: 'legacy_fallback',
  }
}

function createLabwareFromDefinition(definition: LabwareDefinition, labwareType: LabwareType, name?: string): Labware {
  const definitionWarnings = validateLabwareDefinition(definition)
  const addressing = buildAddressingFromDefinition(definition)
  const geometry: LabwareGeometry = {
    ...(definition.capacity?.max_well_volume_uL !== undefined ? { maxVolume_uL: definition.capacity.max_well_volume_uL } : {}),
    ...(definition.capacity?.min_working_volume_uL !== undefined ? { minVolume_uL: definition.capacity.min_working_volume_uL } : {}),
    wellShape:
      definition.render_hints?.profile === 'reservoir'
        ? 'v-bottom'
        : definition.topology.addressing === 'grid'
          ? 'round'
          : 'square',
  }
  const canRotate = (definition.topology.orientation_allowed || []).includes('portrait')
    && (definition.topology.orientation_allowed || []).includes('landscape')

  return {
    labwareId: generateLabwareId(),
    labwareType,
    name: name || definition.display_name || LABWARE_TYPE_LABELS[labwareType],
    addressing,
    geometry,
    layoutFamily:
      definition.render_hints?.profile === 'tube' || definition.render_hints?.profile === 'tubeset'
        ? 'tube'
        : definition.render_hints?.profile === 'reservoir'
          ? 'reservoir'
          : 'sbs_plate',
    wellPitch_mm: definition.topology.well_pitch_mm ?? definition.topology.row_pitch_mm ?? definition.topology.col_pitch_mm,
    orientationPolicy: canRotate ? 'rotatable' : 'fixed_columns',
    definitionId: definition.id,
    definitionSource: 'registry',
    renderProfile: definition.render_hints?.profile,
    linearWellStyle: definition.render_hints?.linear_well_style,
    linearAxis: definition.topology.linear_axis || 'x',
    ...(definitionWarnings.length > 0 ? { definitionWarnings } : {}),
  }
}

/**
 * A labware-definition search hit as returned by
 * POST /labware-definitions/search (server unions the vendored registry dir
 * with record-store definitions; see server/src/api/labwareDefinitionSearch.ts).
 * Optional fields are present exactly when the source definition declares them.
 */
export interface LabwareDefinitionSearchHit {
  recordId: string
  label: string
  kind: 'labware-definition'
  /** Canonical definition id; differs from recordId for vendored copies. */
  definitionId?: string
  topology?: LabwareDefinition['topology']
  capacity?: LabwareDefinition['capacity']
  render_hints?: LabwareDefinition['render_hints']
  physical_geometry?: LabwareDefinition['physical_geometry']
  legacy_labware_types?: string[]
  /** The SERVER's offerability decision, present exactly when the server
   *  computed it (the search path always does). `offerable: false` marks a
   *  non-stock catalogue reference; ABSENT = pre-marker wire shape (the
   *  consumer fails open — see splitLabDbDeckRows). */
  offerable?: boolean
  /** Present exactly when `offerable` is false — the server's stated reason. */
  offer_reason?: string
}

/** Runtime membership test against the legacy enum's config table. */
function isLegacyLabwareType(value: string): value is LabwareType {
  return value !== 'definition' && Object.prototype.hasOwnProperty.call(LABWARE_CONFIGS, value)
}

/** Drawing a grid needs its counts. Partial authoring records remain valid
 * records, but cannot supply missing positions to a placement renderer. */
function hasRenderableTopology(topology: LabwareDefinition['topology'] | undefined): topology is LabwareDefinition['topology'] {
  if (!topology) return false
  if (topology.addressing === 'single') return true
  const counts = topology.addressing === 'grid' ? [topology.rows, topology.columns]
    : topology.addressing === 'linear' ? [topology.linear_count] : [undefined]
  return counts.every(count => typeof count === 'number' && Number.isInteger(count) && count > 0)
}

/**
 * Build an editor Labware from a definition search hit WITH ITS TOPOLOGY
 * INTACT (spec decision 1). This is the lab-db placement path: arbitrary
 * rows × columns × pitch survive because the definition record — not
 * pickEditorLabwareType's legacy collapse — is the source of truth.
 *
 * labwareType is set from `legacy_labware_types[0]` when it names a real enum
 * member; otherwise the widened 'definition' sentinel, rendered by the hit's
 * display_name. A hit without complete topology fails LOUD — the caller keeps
 * the legacy record-mapper for topology-less payloads (the exa tier); nothing
 * is silently fabricated.
 */
export function createLabwareFromDefinitionPayload(
  hit: LabwareDefinitionSearchHit,
  name?: string,
): Labware {
  if (!hasRenderableTopology(hit.topology)) {
    throw new Error(
      `createLabwareFromDefinitionPayload: definition hit "${hit.recordId}" lacks complete topology — ` +
      `cannot place without topology. Legacy records with no definition belong in labwareRecordToEditorLabware.`,
    )
  }
  const definitionId = hit.definitionId ?? (hit.recordId.startsWith('def:') ? hit.recordId.slice(4) : hit.recordId)
  const legacyTypes = hit.legacy_labware_types ?? []
  const resolvedType: LabwareType = legacyTypes.find(isLegacyLabwareType) ?? 'definition'

  const definition: LabwareDefinition = {
    id: definitionId,
    display_name: hit.label,
    legacy_labware_types: legacyTypes.length > 0 ? legacyTypes : [resolvedType],
    topology: hit.topology,
    ...(hit.capacity ? { capacity: hit.capacity } : {}),
    ...(hit.render_hints ? { render_hints: hit.render_hints } : {}),
    ...(hit.physical_geometry ? { physical_geometry: hit.physical_geometry } : {}),
  }

  const base = createLabwareFromDefinition(definition, resolvedType, name?.trim() || hit.label)

  // Stamp the physical footprint from DATA (spec decision 3): vendor
  // overall_dimensions_mm wins; else derive from grid pitch geometry; else
  // leave absent (labwareFootprintMm then falls back to the documented legacy
  // SBS constant at consumption time — never invented here).
  const vendor = hit.physical_geometry?.overall_dimensions_mm
  let footprint: Labware['physicalFootprintMm'] | undefined
  if (vendor && typeof vendor.length === 'number' && typeof vendor.width === 'number') {
    footprint = { length: vendor.length, width: vendor.width }
  } else if (
    hit.topology.addressing === 'grid'
    && typeof hit.topology.rows === 'number'
    && typeof hit.topology.columns === 'number'
  ) {
    const pitch =
      hit.topology.well_pitch_mm
      ?? (hit.topology.row_pitch_mm === hit.topology.col_pitch_mm ? hit.topology.row_pitch_mm : undefined)
      ?? hit.topology.row_pitch_mm
    if (typeof pitch === 'number' && pitch > 0) {
      footprint = deriveGridFootprintMm(hit.topology.rows, hit.topology.columns, pitch)
    }
  }

  return {
    ...base,
    labwareType: resolvedType,
    name: name?.trim() || hit.label || definition.display_name,
    definitionId,
    definitionSource: 'registry',
    sourceRecordId: hit.recordId,
    ...(footprint ? { physicalFootprintMm: footprint } : {}),
  }
}

/**
 * A labware-definition RECORD payload as returned by GET /api/records
 * (records/seed/labware-definition/*.yaml). Unlike LabwareRecordPayload it
 * carries the definition's own topology/capacity — exactly what the legacy
 * record mapper (labwareRecordToEditorLabware) collapses away through the
 * first-wins legacy-type map.
 */
export interface LabwareDefinitionRecordPayload {
  recordId?: string
  id?: string
  definitionId?: string
  display_name?: string
  name?: string
  topology?: LabwareDefinition['topology']
  capacity?: LabwareDefinition['capacity']
  render_hints?: LabwareDefinition['render_hints']
  physical_geometry?: LabwareDefinition['physical_geometry']
  legacy_labware_types?: string[]
}

/**
 * Spec decision 1 (topology-intact definition placement) for a resolved
 * definition RECORD: place through createLabwareFromDefinitionPayload so the
 * confirmed definition's own topology, capacity and definitionId survive —
 * instead of resolving plate_96 through the legacy first-wins type map (which
 * yields the first vendor plate, e.g. nest 200 uL, for every 96-well record).
 *
 * Returns null when the record is not topology-carrying; callers keep the
 * existing legacy chain for those, unchanged.
 */
export function labwareDefinitionRecordToEditorLabware(
  record: LabwareDefinitionRecordPayload | null | undefined,
  fallbackRecordId?: string,
): Labware | null {
  if (!hasRenderableTopology(record?.topology)) return null
  if (!record) return null
  const definitionId = record.definitionId ?? record.id
  const recordId = record.recordId ?? fallbackRecordId ?? definitionId
  const label = record.display_name ?? record.name ?? definitionId ?? recordId
  if (!recordId || !label) return null
  return createLabwareFromDefinitionPayload({
    recordId,
    label,
    kind: 'labware-definition',
    ...(definitionId ? { definitionId } : {}),
    topology: record.topology,
    ...(record.capacity ? { capacity: record.capacity } : {}),
    ...(record.render_hints ? { render_hints: record.render_hints } : {}),
    ...(record.physical_geometry ? { physical_geometry: record.physical_geometry } : {}),
    ...(record.legacy_labware_types ? { legacy_labware_types: record.legacy_labware_types } : {}),
  })
}

export function normalizeLabwareWithDefinition(labware: Labware): Labware {
  const byId = getLabwareDefinitionById(labware.definitionId)
  const byType = getLabwareDefinitionByLegacyType(labware.labwareType)
  const definition = byId || (labware.definitionSource === 'registry' ? null : byType)
  if (!definition) {
    return {
      ...labware,
      definitionSource: labware.definitionSource || 'unmapped',
    }
  }

  const addressing = buildAddressingFromDefinition(definition)
  const mergedAddressing = labware.addressing?.type ? labware.addressing : addressing
  const mergedGeometry: LabwareGeometry = {
    ...(labware.geometry?.maxVolume_uL !== undefined || definition.capacity?.max_well_volume_uL !== undefined
      ? { maxVolume_uL: labware.geometry?.maxVolume_uL ?? definition.capacity!.max_well_volume_uL } : {}),
    ...(labware.geometry?.minVolume_uL !== undefined || definition.capacity?.min_working_volume_uL !== undefined
      ? { minVolume_uL: labware.geometry?.minVolume_uL ?? definition.capacity!.min_working_volume_uL } : {}),
    ...(labware.geometry?.wellShape ? { wellShape: labware.geometry.wellShape } : {}),
  }
  const orientationAllowed = definition.topology.orientation_allowed || []
  const canRotate = orientationAllowed.includes('portrait') && orientationAllowed.includes('landscape')

  const definitionWarnings = validateLabwareDefinition(definition)

  return {
    ...labware,
    name: labware.name || definition.display_name,
    addressing: mergedAddressing,
    geometry: mergedGeometry,
    layoutFamily:
      labware.layoutFamily ||
      (definition.render_hints?.profile === 'tube' || definition.render_hints?.profile === 'tubeset'
        ? 'tube'
        : definition.render_hints?.profile === 'reservoir'
          ? 'reservoir'
          : 'sbs_plate'),
    wellPitch_mm: labware.wellPitch_mm ?? definition.topology.well_pitch_mm ?? definition.topology.row_pitch_mm ?? definition.topology.col_pitch_mm,
    orientationPolicy: labware.orientationPolicy || (canRotate ? 'rotatable' : 'fixed_columns'),
    definitionId: definition.id,
    definitionSource: 'registry',
    renderProfile: labware.renderProfile || definition.render_hints?.profile,
    linearWellStyle: labware.linearWellStyle || definition.render_hints?.linear_well_style,
    linearAxis: labware.linearAxis || definition.topology.linear_axis || 'x',
    definitionWarnings: (labware.definitionWarnings && labware.definitionWarnings.length > 0)
      ? labware.definitionWarnings
      : (definitionWarnings.length > 0 ? definitionWarnings : undefined),
  }
}

export function getLabwareDefinitionForInstance(labware: Labware): LabwareDefinition | null {
  return getLabwareDefinitionById(labware.definitionId) || getLabwareDefinitionByLegacyType(labware.labwareType)
}

export function getLabwareDefaultOrientation(labware: Labware): 'portrait' | 'landscape' {
  const definition = getLabwareDefinitionForInstance(labware)
  if (definition) {
    return getDefinitionDefaultOrientation(definition)
  }
  if (labware.addressing?.type === 'grid') return 'landscape'
  if (labware.linearWellStyle === 'trough') return 'landscape'
  return 'portrait'
}

export function getLabwareAllowedOrientations(labware: Labware): Array<'portrait' | 'landscape'> {
  const definition = getLabwareDefinitionForInstance(labware)
  if (definition) return getDefinitionAllowedOrientations(definition)
  return labware.orientationPolicy === 'fixed_columns' ? ['landscape'] : ['landscape', 'portrait']
}

export function clampLabwareOrientation(
  labware: Labware,
  requested: 'portrait' | 'landscape'
): 'portrait' | 'landscape' {
  const allowed = getLabwareAllowedOrientations(labware)
  if (allowed.includes(requested)) return requested
  return getLabwareDefaultOrientation(labware)
}

/**
 * Get all valid well IDs for a labware
 */
export function getLabwareWellIds(labware: Labware): WellId[] {
  const { addressing } = labware
  const wells: WellId[] = []

  if (addressing.type === 'grid') {
    const rows = addressing.rowLabels || []
    const cols = addressing.columnLabels || []
    for (const row of rows) {
      for (const col of cols) {
        wells.push(`${row}${col}`)
      }
    }
  } else if (addressing.type === 'linear') {
    wells.push(...(addressing.linearLabels || []))
  } else if (addressing.type === 'single') {
    wells.push('1')
  }

  return wells
}

/**
 * Get the total number of wells in a labware
 */
export function getLabwareWellCount(labware: Labware): number {
  const { addressing } = labware
  
  if (addressing.type === 'grid') {
    return (addressing.rows || 0) * (addressing.columns || 0)
  } else if (addressing.type === 'linear') {
    return addressing.linearLabels?.length || 0
  } else {
    return 1
  }
}

/**
 * Check if a well ID is valid for a labware
 */
export function isValidWellId(labware: Labware, wellId: WellId): boolean {
  const validWells = getLabwareWellIds(labware)
  return validWells.includes(wellId)
}

export function isTipRackType(labwareType: LabwareType): boolean {
  return labwareType.startsWith('tiprack_')
}

/**
 * True when a labware type may only live on a freeform lawn surface, never an
 * automation deck slot. Driven by the type's LABWARE_CONFIGS entry so it stays
 * a single source of truth and survives serialization (the instance `lawnOnly`
 * flag may be absent on a reloaded record).
 */
export function isLawnOnlyLabwareType(labwareType: LabwareType): boolean {
  return LABWARE_CONFIGS[labwareType]?.lawnOnly === true
}

/**
 * True when a labware is a tube RACK — a multi-position holder of tubes — as
 * opposed to a single tube, a plate, a reservoir, or a tip rack. Tube actions
 * (place/move/remove tube) and per-placement capacity apply only to these.
 */
export function isTubeRack(labware: Labware): boolean {
  return labware.layoutFamily === 'tube' && labware.addressing.type !== 'single'
}

/**
 * The default tube to imply/place for a rack: its configured default option, or
 * the first option, or a descriptor derived from the rack's nominal geometry
 * (capacity = the rack's max well volume; label = nearest preset size).
 */
export function defaultTubeForLabware(labware: Labware): TubeDescriptor | null {
  if (labware.tubeOptions && labware.tubeOptions.length > 0) {
    const byLabel = labware.defaultTubeSizeLabel
      ? labware.tubeOptions.find((tube) => tube.sizeLabel === labware.defaultTubeSizeLabel)
      : undefined
    return byLabel ?? labware.tubeOptions[0]
  }
  const maxVolume_uL = labware.geometry.maxVolume_uL
  if (maxVolume_uL === undefined || !Number.isFinite(maxVolume_uL) || maxVolume_uL <= 0) return null
  const preset = nearestTubePreset(maxVolume_uL)
  return {
    sizeLabel: preset.sizeLabel,
    maxVolume_uL,
    ...(labware.geometry.wellShape ? { wellShape: labware.geometry.wellShape } : { wellShape: preset.wellShape }),
  }
}

/**
 * Parse a grid well ID (e.g., "A1") into row/column indices
 */
export function parseGridWellId(wellId: WellId, labware: Labware): { row: number; col: number } | null {
  const { addressing } = labware
  if (addressing.type !== 'grid') return null

  const rowLabels = addressing.rowLabels || []
  const colLabels = addressing.columnLabels || []

  // Extract row letter(s) and column number
  const match = wellId.match(/^([A-Z]+)(\d+)$/)
  if (!match) return null

  const rowLabel = match[1]
  const colLabel = match[2]

  const row = rowLabels.indexOf(rowLabel)
  const col = colLabels.indexOf(colLabel)

  if (row === -1 || col === -1) return null

  return { row, col }
}

/**
 * Payload shape for a persisted labware record from the record store.
 * This is the shape returned from the /ai/search-records endpoint for labware records.
 */
export interface LabwareProductBinding {
  checkpoint?: import('./ai').JourneyCheckpointRef
  creationRequest?: string
  productId: string
  productRevision: string
  definitionId: string
  definitionRevision: string
}

export interface LabwareRecordPayload extends Partial<LabwareDefinitionRecordPayload> {
  productBinding?: LabwareProductBinding
  placementRequestId?: string
  definitionBinding?: {definitionId:string;definitionRevision:string}
  placementOriginRevisions?:Array<{record_id:string;revision:string;placementSnapshot?:Record<string,unknown>}>
  kind: 'labware'
  recordId: string
  name: string
  labwareType?: string
  format?: {
    rows?: number
    cols?: number
    wellCount?: number
    wellNaming?: string
  }
  manufacturer?: {
    name?: string
    catalogNumber?: string
    url?: string
  }
  tags?: string[]
  aliases?: string[]
}

function normalizeDefinitionRecordId(recordId: string): string {
  return recordId.startsWith('def:') ? recordId.slice(4) : recordId
}

export function labwareDefinitionRecordToPayload(recordId: string): LabwareRecordPayload | null {
  const definition = getLabwareDefinitionById(normalizeDefinitionRecordId(recordId))
  if (!definition) return null
  return {
    ...definition,
    kind: 'labware',
    recordId,
    name: definition.display_name,
    labwareType: definition.legacy_labware_types[0],
    format: {
      rows: definition.topology.rows,
      cols: definition.topology.columns ?? definition.topology.linear_count,
      wellCount: definition.topology.addressing === 'grid'
        ? (definition.topology.rows ?? 1) * (definition.topology.columns ?? 1)
        : definition.topology.linear_count,
    },
    aliases: definition.platform_aliases?.map((alias) => alias.alias),
  }
}

/**
 * Map a persisted labware record (from the record store) into the in-memory
 * editor Labware shape. The editor's reducer uses a small fixed union of
 * LabwareType values for rendering. This mapper picks the best-matching
 * LabwareType from the record's format + labwareType fields.
 */
export function labwareRecordToEditorLabware(
  record: LabwareRecordPayload,
): Labware {
  // A hydrated definition is authoritative. Routing it through a legacy
  // rendering type would silently substitute the first vendor's geometry.
  const definitionLabware = labwareDefinitionRecordToEditorLabware(record, record.recordId)
  if (definitionLabware) return {
    ...definitionLabware,
    labwareId: record.recordId,
    ...(record.productBinding ? { productBinding: record.productBinding } : {}),
    ...(record.placementRequestId?{placementRequestId:record.placementRequestId}:{}),
    ...(record.definitionBinding?{definitionBinding:record.definitionBinding}:{}),
    ...(record.placementOriginRevisions?{placementOriginRevisions:record.placementOriginRevisions}:{}),
  }
  const editorType = pickEditorLabwareType(record)
  // Delegate geometry/wells/etc. to the existing factory, then overwrite
  // name + a few metadata fields from the record.
  const base = createLabware(editorType, record.name)
  return {
    ...base,
    labwareId: record.recordId,
    // Store the source recordId so the editor knows this labware came
    // from a persisted record rather than a manual click.
    sourceRecordId: record.recordId,
  }
}

export function pickEditorLabwareType(record: LabwareRecordPayload): LabwareType {
  const format = record.format ?? {}
  const rows = format.rows
  const cols = format.cols
  const wellCount = format.wellCount ?? (rows && cols ? rows * cols : undefined)
  const kind = (record.labwareType ?? '').toLowerCase()
  const tagBlob = (record.tags ?? []).join(' ').toLowerCase()
  const nameBlob = (record.name ?? '').toLowerCase()
  const aliasBlob = (record.aliases ?? []).join(' ').toLowerCase()
  const haystack = `${kind} ${tagBlob} ${nameBlob} ${aliasBlob}`

  // Pull a "<n> well/channel/position" count out of the haystack as a fallback
  // for records whose `format` field is missing (e.g. a search hit that
  // couldn't load full payload).
  const countMatch = haystack.match(/(\d+)\s*[-\s]?\s*(?:well|channel|chan|position)/)
  const namedCount = countMatch ? Number(countMatch[1]) : undefined

  // Controlled vocabulary WINS: when `labwareType` is already an enum member
  // (LABWARE_CONFIGS key — e.g. a labware-definition payload's
  // legacy_labware_types[0]), honor it verbatim. Substring heuristics below
  // used to degrade such records ('tubeset_24' contains 'tube' → a single-well
  // tube lost 23 wells of topology; tip racks lost their real types to
  // plate_96). The sentinel is excluded — records never mint it (decision 1).
  if (isLegacyLabwareType(record.labwareType ?? '')) {
    return record.labwareType as LabwareType
  }

  // Reservoirs
  if (kind.includes('reservoir') || haystack.includes('reservoir')) {
    if (cols === 12 || namedCount === 12) return 'reservoir_12'
    if (cols === 8 || namedCount === 8) return 'reservoir_8'
    if (cols === 1 || namedCount === 1) return 'reservoir_1'
    return 'reservoir_1'
  }

  // Tip racks — keep as plate_96 for now unless the union has a tip type
  if (kind.includes('tip')) {
    return 'plate_96'
  }

  // Tube racks and tubes
  if (kind.includes('tube_rack') || kind.includes('tuberack')) {
    return 'tubeset_24'
  }
  if (kind.includes('tube')) {
    return 'tube'
  }

  // Plates — prefer explicit wellCount, then fall back to name/tag hints.
  if (wellCount === 384 || namedCount === 384 || haystack.includes('384')) return 'plate_384'
  if ((wellCount === 96 && kind.includes('deep')) || haystack.includes('deep-well') || haystack.includes('deepwell') || haystack.includes('deep well')) return 'deepwell_96'
  if (wellCount === 96 || namedCount === 96 || haystack.includes('96-well') || haystack.includes('96 well')) return 'plate_96'

  return 'plate_96'
}

export type LabwareTemplate = {
  definition: {
    id: string
    recordId: string
    display_name: string
    topology: { addressing: string; rows?: number; columns?: number; linear_count?: number }
    capacity?: { max_well_volume_uL: number }
    render_hints?: { profile?: string }
  }
  local: boolean | null
}
