/**
 * Deterministic fixture seed for the Controls Plan 3 AI-translator e2e
 * proof (isolated :3217/:5217 stack).
 *
 * Extends the Plan 1 controls fixture pattern: idempotent `ensure` seeding
 * through the ordinary record API, plus:
 *
 *  - RDEF-FLUO-595-615 — the Texas-Red-only channel (channel-mismatch case);
 *  - RUN-CTRL-FLUO-TR / PLATE-CTRL-FLUO-TR / MCTX-CTRL-FLUO-TR — the same
 *    ingredient stack but a measurement context with ONLY the 595/615
 *    channel (CellROX 644/665 vs Texas Red 595/615 mismatch);
 *  - RUN-CTRL-FLUO-2 / PLATE-CTRL-FLUO-2 / MCTX-CTRL-FLUO-2 — a second plate
 *    with DIFFERENT wells (C1–C3) and the same ingredients/conditions
 *    (lab-memory reuse case).
 */
import type { APIRequestContext } from '@playwright/test'

const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN', 'Content-Type': 'application/json' }
const SCHEMA = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}.schema.yaml`

const ref = (id: string, type: string, label?: string) => ({
  kind: 'record', id, type, ...(label ? { label } : {}),
})

export interface SeedResult { created: string[]; existing: string[] }

export async function seedControlsTranslatorFixture(request: APIRequestContext): Promise<SeedResult> {
  const created: string[] = []
  const existing: string[] = []

  const ensure = async (schema: string, payload: Record<string, unknown>) => {
    const recordId = String(payload.recordId ?? payload.id)
    const probe = await request.get(`/api/records/${recordId}`, { headers: HEADERS })
    if (probe.ok()) {
      existing.push(recordId)
      return
    }
    const response = await request.post('/api/records', {
      headers: HEADERS,
      data: { schemaId: SCHEMA(schema), payload },
    })
    if (!response.ok()) {
      throw new Error(`Seed failed for ${recordId}: ${response.status()} ${await response.text()}`)
    }
    created.push(recordId)
  }

  // Equipment + materials + readout definitions (same stack as Plan 1).
  await ensure('equipment', { kind: 'equipment', id: 'EQP-PLATE-READER', name: 'Control plate reader' })
  await ensure('material', { kind: 'material', id: 'MAT-HEPG2', name: 'HepG2 cells', domain: 'cell_line' })
  await ensure('material', { kind: 'material', id: 'MAT-DMEM', name: 'DMEM', domain: 'media' })
  await ensure('material', { kind: 'material', id: 'MAT-ROTENONE', name: 'rotenone', domain: 'chemical' })
  await ensure('material', { kind: 'material', id: 'MAT-CELLROX', name: 'CellROX Deep Red', domain: 'reagent' })
  await ensure('material-instance', { kind: 'material-instance', id: 'INST-CELLROX', name: 'CellROX Deep Red (bottle)', material_ref: ref('MAT-CELLROX', 'material', 'CellROX Deep Red') })
  await ensure('aliquot', { kind: 'aliquot', id: 'ALQ-CELLROX', name: 'CellROX Deep Red aliquot', parent_material_instance_ref: ref('INST-CELLROX', 'material-instance', 'CellROX Deep Red (bottle)') })
  await ensure('readout-definition', {
    kind: 'readout-definition', id: 'RDEF-FLUO-644-665', name: 'Fluo 644/665',
    instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 1',
    excitation_nm: 644, emission_nm: 665,
  })
  await ensure('readout-definition', {
    kind: 'readout-definition', id: 'RDEF-FLUO-350-461', name: 'Fluo 350/461',
    instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 2',
    excitation_nm: 350, emission_nm: 461,
  })
  await ensure('readout-definition', {
    kind: 'readout-definition', id: 'RDEF-FLUO-595-615', name: 'Texas Red 595/615',
    instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 3',
    excitation_nm: 595, emission_nm: 615,
  })

  /** The shared ingredient stack: HepG2 + DMEM + rotenone + CellROX + 37 °C/1 h. */
  const fluoroEvents = (plateId: string, wells: string[], prefix: string) => [
    { eventId: `${prefix}-1`, event_type: 'add_material', details: { labwareId: plateId, wells,
      material_ref: ref('MAT-HEPG2', 'material', 'HepG2 cells'), count: 50000, volume: { value: 100, unit: 'uL' }, role: 'cells' } },
    { eventId: `${prefix}-2`, event_type: 'add_material', details: { labwareId: plateId, wells,
      material_ref: ref('MAT-DMEM', 'material', 'DMEM'), volume: { value: 100, unit: 'uL' }, role: 'medium' } },
    { eventId: `${prefix}-3`, event_type: 'add_material', details: { labwareId: plateId, wells,
      material_ref: ref('MAT-ROTENONE', 'material', 'rotenone'), volume: { value: 1, unit: 'uL' },
      concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
    { eventId: `${prefix}-4`, event_type: 'add_material', details: { labwareId: plateId, wells,
      aliquot_ref: ref('ALQ-CELLROX', 'aliquot', 'CellROX Deep Red aliquot'), volume: { value: 2, unit: 'uL' }, role: 'detection' } },
    { eventId: `${prefix}-5`, event_type: 'incubate', details: { labwareId: plateId, wells,
      temperature: { value: 37, unit: 'C' }, duration: 'PT1H', co2Percent: 5, atmosphere: 'humidified' } },
  ]

  // Plate 1: the happy-path plate (A1–A3), Cy5 644/665 + Fluo 350/461 channels.
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-FLUO', recordId: 'EVG-CTRL-FLUO',
    labwares: [{ labwareId: 'PLATE-CTRL-FLUO', labwareType: 'plate_96', name: 'Control plate (fluorescence)' }],
    events: fluoroEvents('PLATE-CTRL-FLUO', ['A1', 'A2', 'A3'], 'E-FLUO'),
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-FLUO', name: 'ROS fluorescence readout',
    source_ref: ref('PLATE-CTRL-FLUO', 'labware', 'Control plate (fluorescence)'),
    equipment_ref: ref('EQP-PLATE-READER', 'equipment', 'Control plate reader'),
    readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition', 'Fluo 644/665'), ref('RDEF-FLUO-350-461', 'readout-definition', 'Fluo 350/461')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-FLUO', status: 'planned', methodEventGraphId: 'EVG-CTRL-FLUO' })

  // Plate TR: Texas-Red-only measurement context (channel-mismatch case).
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-FLUO-TR', recordId: 'EVG-CTRL-FLUO-TR',
    labwares: [{ labwareId: 'PLATE-CTRL-FLUO-TR', labwareType: 'plate_96', name: 'Control plate (Texas Red only)' }],
    events: fluoroEvents('PLATE-CTRL-FLUO-TR', ['E1', 'E2', 'E3'], 'E-FLUO-TR'),
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-FLUO-TR', name: 'Texas Red only readout',
    source_ref: ref('PLATE-CTRL-FLUO-TR', 'labware', 'Control plate (Texas Red only)'),
    equipment_ref: ref('EQP-PLATE-READER', 'equipment', 'Control plate reader'),
    readout_def_refs: [ref('RDEF-FLUO-595-615', 'readout-definition', 'Texas Red 595/615')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-FLUO-TR', status: 'planned', methodEventGraphId: 'EVG-CTRL-FLUO-TR' })

  // Plate 2: lab-memory reuse — different wells (C1–C3), same ingredients.
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-FLUO-2', recordId: 'EVG-CTRL-FLUO-2',
    labwares: [{ labwareId: 'PLATE-CTRL-FLUO-2', labwareType: 'plate_96', name: 'Control plate 2 (fluorescence)' }],
    events: fluoroEvents('PLATE-CTRL-FLUO-2', ['C1', 'C2', 'C3'], 'E-FLUO-2'),
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-FLUO-2', name: 'ROS fluorescence readout (plate 2)',
    source_ref: ref('PLATE-CTRL-FLUO-2', 'labware', 'Control plate 2 (fluorescence)'),
    equipment_ref: ref('EQP-PLATE-READER', 'equipment', 'Control plate reader'),
    readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition', 'Fluo 644/665'), ref('RDEF-FLUO-350-461', 'readout-definition', 'Fluo 350/461')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-FLUO-2', status: 'planned', methodEventGraphId: 'EVG-CTRL-FLUO-2' })

  return { created, existing }
}