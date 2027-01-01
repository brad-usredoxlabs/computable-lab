/**
 * Deterministic fixture seed for the Controls Plan 2 channel-evaluation
 * e2e proof (isolated :5216/:3216 stack — never live :5174/:3001).
 *
 * Seeds through the ordinary record API (the embedded-git store is the only
 * writer authority — no side-loaded YAML), idempotently: every record is
 * created only when absent. One plate (RUN-CTRL-EVAL / EVG-CTRL-EVAL /
 * PLATE-CTRL-EVAL) with a TWO-channel fluorescence measurement context and
 * control declarations on both channels:
 *
 *  - Channel 1 (Fluo 644/665): positive control A1/A2 HIGH over vehicle
 *    B1/B2 → the scalar-comparator evaluates `supports`.
 *  - Channel 2 (Fluo 350/461): positive control A1/A2 LOW under its own
 *    channel-2 vehicle C1 → `refutes` on the SAME wells.
 *
 * Control designations are created through the ordinary
 * POST /api/semantics/well-role-assignments boundary (RoleAssignmentService)
 * so the CTX-/ASN- declarations exist exactly as the evaluator expects.
 */
import type { APIRequestContext } from '@playwright/test'

const HEADERS = { 'x-user-id': 'USR-LOCAL-ADMIN', 'Content-Type': 'application/json' }
const SCHEMA = (name: string) => `https://computable-lab.com/schema/computable-lab/${name}.schema.yaml`

const ref = (id: string, type: string, label?: string) => ({
  kind: 'record', id, type, ...(label ? { label } : {}),
})

export interface EvalSeedResult { created: string[]; existing: string[] }

export async function seedControlsEvaluationFixture(request: APIRequestContext): Promise<EvalSeedResult> {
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

  // Equipment + materials + readout definitions (two channels).
  await ensure('equipment', { kind: 'equipment', id: 'EQP-CTRL-EVAL', name: 'Evaluation plate reader' })
  await ensure('material', { kind: 'material', id: 'MAT-HEPG2', name: 'HepG2 cells', domain: 'cell_line' })
  await ensure('material', { kind: 'material', id: 'MAT-DMEM', name: 'DMEM', domain: 'media' })
  await ensure('material', { kind: 'material', id: 'MAT-ROTENONE', name: 'rotenone', domain: 'chemical' })
  await ensure('material', { kind: 'material', id: 'MAT-CELLROX', name: 'CellROX Deep Red', domain: 'reagent' })
  await ensure('readout-definition', {
    kind: 'readout-definition', id: 'RDEF-EVAL-644-665', name: 'Fluo 644/665',
    instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 1',
    excitation_nm: 644, emission_nm: 665,
  })
  await ensure('readout-definition', {
    kind: 'readout-definition', id: 'RDEF-EVAL-350-461', name: 'Fluo 350/461',
    instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 2',
    excitation_nm: 350, emission_nm: 461,
  })

  // Real events over A1/A2 (subject) + B1/B2 (vehicle) + C1 (ch2 vehicle).
  await ensure('event-graph', {
    kind: 'event-graph', id: 'EVG-CTRL-EVAL', recordId: 'EVG-CTRL-EVAL',
    labwares: [{ labwareId: 'PLATE-CTRL-EVAL', labwareType: 'plate_96', name: 'Evaluation plate' }],
    events: [
      { eventId: 'E-EVAL-1', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-EVAL', wells: ['A1', 'A2', 'B1', 'B2', 'C1'],
        material_ref: ref('MAT-HEPG2', 'material', 'HepG2 cells'), count: 50000, volume: { value: 100, unit: 'uL' }, role: 'cells' } },
      { eventId: 'E-EVAL-2', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-EVAL', wells: ['A1', 'A2', 'B1', 'B2', 'C1'],
        material_ref: ref('MAT-DMEM', 'material', 'DMEM'), volume: { value: 100, unit: 'uL' }, role: 'medium' } },
      { eventId: 'E-EVAL-3', event_type: 'add_material', details: { labwareId: 'PLATE-CTRL-EVAL', wells: ['A1', 'A2'],
        material_ref: ref('MAT-ROTENONE', 'material', 'rotenone'), volume: { value: 1, unit: 'uL' },
        concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
      { eventId: 'E-EVAL-4', event_type: 'incubate', details: { labwareId: 'PLATE-CTRL-EVAL', wells: ['A1', 'A2', 'B1', 'B2', 'C1'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT1H' } },
    ],
  })
  await ensure('measurement-context', {
    kind: 'measurement-context', id: 'MCTX-CTRL-EVAL', name: 'Evaluation fluorescence readout',
    source_ref: ref('PLATE-CTRL-EVAL', 'labware', 'Evaluation plate'),
    equipment_ref: ref('EQP-CTRL-EVAL', 'equipment', 'Evaluation plate reader'),
    readout_def_refs: [ref('RDEF-EVAL-644-665', 'readout-definition', 'Fluo 644/665'), ref('RDEF-EVAL-350-461', 'readout-definition', 'Fluo 350/461')],
  })
  await ensure('run', { kind: 'run', recordId: 'RUN-CTRL-EVAL', status: 'planned', methodEventGraphId: 'EVG-CTRL-EVAL' })

  // The two-channel measurement: A HIGH over B on channel 1; A LOW under C
  // on channel 2 — the same wells, independent verdicts.
  await ensure('measurement', {
    kind: 'measurement', recordId: 'MSR-CTRL-EVAL-1', title: 'Evaluation read', assayType: 'plate_reader',
    measurementContextRef: ref('MCTX-CTRL-EVAL', 'measurement-context'),
    eventGraphRef: ref('EVG-CTRL-EVAL', 'event-graph'),
    data: [
      { well: 'A1', channelId: 'RDEF-EVAL-644-665', metric: 'RFU', value: 3200 },
      { well: 'A2', channelId: 'RDEF-EVAL-644-665', metric: 'RFU', value: 3400 },
      { well: 'B1', channelId: 'RDEF-EVAL-644-665', metric: 'RFU', value: 1000 },
      { well: 'B2', channelId: 'RDEF-EVAL-644-665', metric: 'RFU', value: 1050 },
      { well: 'A1', channelId: 'RDEF-EVAL-350-461', metric: 'RFU', value: 60 },
      { well: 'A2', channelId: 'RDEF-EVAL-350-461', metric: 'RFU', value: 55 },
      { well: 'C1', channelId: 'RDEF-EVAL-350-461', metric: 'RFU', value: 2100 },
    ],
  })

  // Control declarations through the ordinary designation boundary.
  const designate = async (body: Record<string, unknown>) => {
    const response = await request.post('/api/semantics/well-role-assignments', {
      headers: HEADERS,
      data: body,
    })
    if (!response.ok()) {
      throw new Error(`Designation failed: ${response.status()} ${await response.text()}`)
    }
    const result = await response.json() as { assignmentId: string }
    created.push(result.assignmentId)
    return result.assignmentId
  }
  const probeAssignment = async (roleType: string, readoutId: string) => {
    const response = await request.get('/api/semantics/well-role-assignments?measurementContextRef=MCTX-CTRL-EVAL', { headers: HEADERS })
    if (!response.ok()) return null
    const result = await response.json() as { items: Array<Record<string, unknown>> }
    const match = result.items.find(item =>
      item.role_type === roleType
      && object(item.readout_def_ref).id === readoutId)
    return match ? String(match.id) : null
  }
  const object = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

  const wellRefs = (wells: string[]) => wells.map(well => ref(`PLATE-CTRL-EVAL#${well}`, 'well-selection', well))
  const contextRef = ref('MCTX-CTRL-EVAL', 'measurement-context', 'Evaluation fluorescence readout')

  // Channel 1: positive control (A) + vehicle (B).
  let assignmentId = await probeAssignment('positive_control', 'RDEF-EVAL-644-665')
  if (!assignmentId) {
    assignmentId = await designate({
      requestId: 'seed-eval-pos-ch1', measurementContextRef: contextRef,
      subjectRefs: wellRefs(['A1', 'A2']), groupName: 'ROS positive', roleFamily: 'control',
      roleType: 'positive_control', readoutDefRef: ref('RDEF-EVAL-644-665', 'readout-definition', 'Fluo 644/665'),
      expectedBehavior: 'increase', justification: 'Positive ROS response on Channel 1.',
    })
  }
  if (!(await probeAssignment('vehicle_control', 'RDEF-EVAL-644-665'))) {
    await designate({
      requestId: 'seed-eval-veh-ch1', measurementContextRef: contextRef,
      subjectRefs: wellRefs(['B1', 'B2']), groupName: 'Vehicle ch1', roleFamily: 'control',
      roleType: 'vehicle_control', readoutDefRef: ref('RDEF-EVAL-644-665', 'readout-definition', 'Fluo 644/665'),
      expectedBehavior: 'none',
    })
  }
  // Channel 2: same subject wells, positive control under a ch2 vehicle.
  if (!(await probeAssignment('positive_control', 'RDEF-EVAL-350-461'))) {
    await designate({
      requestId: 'seed-eval-pos-ch2', measurementContextRef: contextRef,
      subjectRefs: wellRefs(['A1', 'A2']), groupName: 'ROS positive ch2', roleFamily: 'control',
      roleType: 'positive_control', readoutDefRef: ref('RDEF-EVAL-350-461', 'readout-definition', 'Fluo 350/461'),
      expectedBehavior: 'increase', justification: 'Cross-channel probe: expected increase on Channel 2.',
    })
  }
  if (!(await probeAssignment('vehicle_control', 'RDEF-EVAL-350-461'))) {
    await designate({
      requestId: 'seed-eval-veh-ch2', measurementContextRef: contextRef,
      subjectRefs: wellRefs(['C1']), groupName: 'Vehicle ch2', roleFamily: 'control',
      roleType: 'vehicle_control', readoutDefRef: ref('RDEF-EVAL-350-461', 'readout-definition', 'Fluo 350/461'),
      expectedBehavior: 'none',
    })
  }

  return { created, existing }
}