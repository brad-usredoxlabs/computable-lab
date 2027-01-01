/**
 * Definition-driven placement factory (spec: 2026-09-18
 * definition-driven-labware-placement, task B1, decisions 1 + 3).
 *
 * A labware-definition search hit must build an editor Labware with its
 * topology INTACT — a 5×16 rack stays 5×16 — never collapse through
 * pickEditorLabwareType into plate_96/tubeset_24. The collapse stays reachable
 * ONLY for topology-less payloads (the exa tier), which is exactly what the
 * regression-boundary test below pins.
 */
import { describe, expect, it } from 'vitest'
import {
  createLabware,
  createLabwareFromDefinitionPayload,
  labwareRecordToEditorLabware,
  pickEditorLabwareType,
  type LabwareDefinitionSearchHit,
} from './labware'
import { labwareFootprintMm } from './labwareFootprint'

const rack516Hit: LabwareDefinitionSearchHit = {
  recordId: 'lbw-def-generic-80x2ml-tube-rack',
  label: 'Generic 80-Position 1.5/2 mL Bench Tube Rack (5×16)',
  kind: 'labware-definition',
  definitionId: 'generic/80x2ml_tube_rack@v1',
  topology: {
    addressing: 'grid',
    rows: 5,
    columns: 16,
    well_pitch_mm: 13,
    orientation_default: 'landscape',
    orientation_allowed: ['landscape', 'portrait'],
  },
  capacity: { max_well_volume_uL: 2000, min_working_volume_uL: 100 },
  render_hints: { profile: 'tubeset' },
}

describe('createLabwareFromDefinitionPayload', () => {
  it('builds a 5×16 rack with topology intact — no enum collapse', () => {
    const lw = createLabwareFromDefinitionPayload(rack516Hit)
    expect(lw.addressing.type).toBe('grid')
    expect(lw.addressing.rows).toBe(5)
    expect(lw.addressing.columns).toBe(16)
    expect(lw.renderProfile).toBe('tubeset')
    expect(lw.layoutFamily).toBe('tube')
    expect(lw.definitionSource).toBe('registry')
    expect(lw.definitionId).toBe('generic/80x2ml_tube_rack@v1')
    expect(lw.sourceRecordId).toBe('lbw-def-generic-80x2ml-tube-rack')
    expect(lw.labwareType).toBe('definition') // no legacy enum member in the hit
    // 80 wells including E16 (rows 5 = A..E, columns 16).
    const ids = (lw.addressing.rowLabels ?? []).flatMap((r) =>
      (lw.addressing.columnLabels ?? []).map((c) => `${r}${c}`),
    )
    expect(ids).toHaveLength(80)
    expect(ids).toContain('E16')
    // Derived footprint: (16·13+12) × (5·13+12) = 220 × 77 (spec decision 3).
    expect(lw.physicalFootprintMm).toEqual({ length: 220, width: 77 })
  })

  it('names a real legacy enum member when the hit declares one', () => {
    const lw = createLabwareFromDefinitionPayload({
      ...rack516Hit,
      legacy_labware_types: ['tubeset_80x2ml'],
    })
    expect(lw.labwareType).toBe('tubeset_80x2ml')
    expect(lw.addressing.rows).toBe(5)
    expect(lw.addressing.columns).toBe(16)
  })

  it('vendor overall_dimensions_mm beat the derivation', () => {
    const lw = createLabwareFromDefinitionPayload({
      ...rack516Hit,
      physical_geometry: { overall_dimensions_mm: { length: 207, width: 130 } },
    })
    expect(lw.physicalFootprintMm).toEqual({ length: 207, width: 130 })
  })

  it('omits the footprint rather than inventing one (no grid pitch, no dims)', () => {
    const lw = createLabwareFromDefinitionPayload({
      ...rack516Hit,
      topology: { addressing: 'grid', rows: 5, columns: 16 }, // no pitch
      physical_geometry: undefined,
    })
    expect(lw.physicalFootprintMm).toBeUndefined()
  })

  it('fails LOUD on a topology-less hit — no fabricated geometry', () => {
    const { topology: _t, ...noTopo } = rack516Hit
    expect(() => createLabwareFromDefinitionPayload(noTopo)).toThrow(/topology/i)
  })

  it('custom name wins; label is the fallback', () => {
    expect(createLabwareFromDefinitionPayload(rack516Hit, 'My Rack').name).toBe('My Rack')
    expect(createLabwareFromDefinitionPayload(rack516Hit).name).toBe(rack516Hit.label)
  })

  it('REGRESSION BOUNDARY: the legacy path still collapses (documented debt, pinned)', () => {
    // pickEditorLabwareType is NOT touched by the definition path. A
    // tube-rack record without a usable definition still returns tubeset_24 —
    // that is the collapse this spec confines to topology-less payloads only.
    expect(
      pickEditorLabwareType({
        kind: 'labware',
        recordId: 'lbw-def-generic-80x2ml-tube-rack',
        name: '80-Position 1.5/2 mL Bench Tube Rack (5×16)',
        labwareType: 'tube_rack',
      }),
    ).toBe('tubeset_24')
    // And the legacy factory refuses to mint the bare sentinel (decision 1).
    expect(() => createLabware('definition')).toThrow(/definition/i)
  })

  it('controlled vocabulary WINS: an exact enum labwareType is never re-guessed by heuristics', () => {
    // The record's `labwareType` is already an ontology term (an enum member
    // from LABWARE_CONFIGS, e.g. a definition payload's legacy_labware_types[0]).
    // Substring heuristics must not degrade it — 'tubeset_24'.includes('tube')
    // used to collapse a 24-well grid plate to a single-well tube, losing 23
    // wells of topology (spec: kill the legacy-enum collapse).
    expect(
      pickEditorLabwareType({
        kind: 'labware',
        recordId: 'def:opentrons/corning_24_wellplate_3.4ml_flat@v1',
        name: 'corning_24_wellplate_3.4ml_flat',
        labwareType: 'tubeset_24',
        format: { rows: 4, cols: 6, wellCount: 24 },
      }),
    ).toBe('tubeset_24')
    // Free-text values (not enum members) still flow through the heuristics.
    expect(
      pickEditorLabwareType({
        kind: 'labware',
        recordId: 'x',
        name: 'Some tube',
        labwareType: 'tube_rack',
      }),
    ).toBe('tubeset_24')
    // The sentinel is never revived from a record.
    expect(
      pickEditorLabwareType({ kind: 'labware', recordId: 'y', name: 'Z', labwareType: 'definition' }),
    ).not.toBe('definition')
  })

  it('24-well definition addition keeps grid topology and derives a 93x66 footprint', () => {
    // End-to-end through the draft-addition path's mapper: the corning_24
    // definition payload must land as a 4×6 grid labware (not a single-well
    // 'tube') whose resolved footprint derives from its 13.5 mm pitch.
    const labware = labwareRecordToEditorLabware({
      kind: 'labware',
      recordId: 'def:opentrons/corning_24_wellplate_3.4ml_flat@v1',
      name: 'corning_24_wellplate_3.4ml_flat',
      labwareType: 'tubeset_24',
      format: { rows: 4, cols: 6, wellCount: 24 },
    })
    expect(labware.labwareType).toBe('tubeset_24')
    expect(labware.addressing.type).toBe('grid')
    expect(labwareFootprintMm(labware, 'landscape')).toEqual({ length: 93, width: 66 })
  })
})
