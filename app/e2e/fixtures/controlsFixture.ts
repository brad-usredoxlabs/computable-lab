/**
 * Deterministic fixture seed for the controls Mark-as-Control e2e proof.
 *
 * Seeds through the ordinary record API (the embedded-git store is the only
 * writer authority — no side-loaded YAML), idempotently: every record is
 * created only when absent. Two plates:
 *
 *  - RUN-CTRL-FLUO / EVG-CTRL-FLUO / PLATE-CTRL-FLUO — HepG2 + DMEM +
 *    rotenone + CellROX, 37 °C/1 h incubation; measurement context with
 *    TWO fluorescence channels (Fluo 644/665, Fluo 350/461).
 *  - RUN-CTRL-ABS / EVG-CTRL-ABS / PLATE-CTRL-ABS — Enzyme A + chromogenic
 *    substrate + pH 7.4 buffer, 37 °C/30 min; measurement context with the
 *    single Abs 620 nm channel (auto-select case).
 */
import type { APIRequestContext } from '@playwright/test'

const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN', 'Content-Type': 'application/json' }
const SCHEMA = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}.schema.yaml`

const ref = (id: string, type: string, label?: string) => ({
  kind: 'record', id, type, ...(label ? { label } : {}),
})

export interface SeedResult { created: string[]; existing: string[] }

export async function seedControlsFixture(request: APIRequestContext): Promise<SeedResult> {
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

  // Equipment + materials + readout definitions
  await ensure('equipment', { kind: 'equipment', id: 'EQP-PLATE-READER', name: 'Control plate reader' })
  await ensure('material', { kind: 'material', id: 'MAT-HEPG2', name: 'HepG2 cells', domain: 'cell_line' })
  await ensure('material', { kind: 'material', id: 'MAT-DMEM', name: 'DMEM', domain: 'media' })
  await ensure('material', { kind: 'material', id: 'MAT-ROTENONE', name: 'rotenone', domain: 'chemical' })
  await ensure('material', { kind: 'material', id: 'MAT-ENZYME-A', name: 'Enzyme A', domain: 'chemical' })
  await ensure('material', { kind: 'material', id: 'MAT-CHROMOGENIC-SUBSTRATE', name: 'chromogenic substrate', domain: 'reagent' })
  await ensure('material', { kind: 'material', id: 'MAT-BUFFER-PH74', name: 'pH 7.4 buffer', domain: 'reagent' })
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
    kind: 'readout-definition', id: 'RDEF-ABS-620', name: 'Abs 620 nm',
    instrument_type: 'plate_reader', mode: 'absorbance', channel_label: 'Abs 620',
  })

  // Fluorescence plate: real events over A1–A3.
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-FLUO', recordId: 'EVG-CTRL-FLUO',
    labwares: [{ labwareId: 'PLATE-CTRL-FLUO', labwareType: 'plate_96', name: 'Control plate (fluorescence)' }],
    events: [
      { eventId: 'E-FLUO-1', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-FLUO', wells: ['A1', 'A2', 'A3'],
        material_ref: ref('MAT-HEPG2', 'material', 'HepG2 cells'), count: 50000, volume: { value: 100, unit: 'uL' }, role: 'cells' } },
      { eventId: 'E-FLUO-2', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-FLUO', wells: ['A1', 'A2', 'A3'],
        material_ref: ref('MAT-DMEM', 'material', 'DMEM'), volume: { value: 100, unit: 'uL' }, role: 'medium' } },
      { eventId: 'E-FLUO-3', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-FLUO', wells: ['A1', 'A2', 'A3'],
        material_ref: ref('MAT-ROTENONE', 'material', 'rotenone'), volume: { value: 1, unit: 'uL' },
        concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
      { eventId: 'E-FLUO-4', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-FLUO', wells: ['A1', 'A2', 'A3'],
        aliquot_ref: ref('ALQ-CELLROX', 'aliquot', 'CellROX Deep Red aliquot'), volume: { value: 2, unit: 'uL' }, role: 'detection' } },
      { eventId: 'E-FLUO-5', event_type: 'incubate', details: { labwareId: 'PLATE-CTRL-FLUO', wells: ['A1', 'A2', 'A3'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT1H', co2Percent: 5, atmosphere: 'humidified' } },
    ],
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-FLUO', name: 'ROS fluorescence readout',
    source_ref: ref('PLATE-CTRL-FLUO', 'labware', 'Control plate (fluorescence)'),
    equipment_ref: ref('EQP-PLATE-READER', 'equipment', 'Control plate reader'),
    readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition', 'Fluo 644/665'), ref('RDEF-FLUO-350-461', 'readout-definition', 'Fluo 350/461')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-FLUO', status: 'planned', methodEventGraphId: 'EVG-CTRL-FLUO' })

  // Absorbance plate: real events over B1–B2.
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-ABS', recordId: 'EVG-CTRL-ABS',
    labwares: [{ labwareId: 'PLATE-CTRL-ABS', labwareType: 'plate_96', name: 'Control plate (absorbance)' }],
    events: [
      { eventId: 'E-ABS-1', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-ABS', wells: ['B1', 'B2'],
        material_ref: ref('MAT-ENZYME-A', 'material', 'Enzyme A'), volume: { value: 5, unit: 'uL' }, role: 'enzyme' } },
      { eventId: 'E-ABS-2', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-ABS', wells: ['B1', 'B2'],
        material_ref: ref('MAT-CHROMOGENIC-SUBSTRATE', 'material', 'chromogenic substrate'), volume: { value: 90, unit: 'uL' }, role: 'substrate' } },
      { eventId: 'E-ABS-3', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-ABS', wells: ['B1', 'B2'],
        material_ref: ref('MAT-BUFFER-PH74', 'material', 'pH 7.4 buffer'), volume: { value: 5, unit: 'uL' }, role: 'buffer' } },
      { eventId: 'E-ABS-4', event_type: 'incubate', details: { labwareId: 'PLATE-CTRL-ABS', wells: ['B1', 'B2'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT30M' } },
    ],
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-ABS', name: 'Enzyme absorbance readout',
    source_ref: ref('PLATE-CTRL-ABS', 'labware', 'Control plate (absorbance)'),
    equipment_ref: ref('EQP-PLATE-READER', 'equipment', 'Control plate reader'),
    readout_def_refs: [ref('RDEF-ABS-620', 'readout-definition', 'Abs 620 nm')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-ABS', status: 'planned', methodEventGraphId: 'EVG-CTRL-ABS' })

  return { created, existing }
}