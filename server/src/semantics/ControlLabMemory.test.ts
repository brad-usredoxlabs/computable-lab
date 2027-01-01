/**
 * Controls Plan 3 (M1) — deterministic lab-memory pattern lookup.
 *
 * Friction law: the lookup is read-only. These tests prove that after one
 * accepted control on a fluorescence plate, a NEW plate with the SAME
 * ingredients in DIFFERENT wells matches in a single lookup; an independent
 * absorbance pattern matches independently; a private prior control is never
 * surfaced to an actor who cannot read it; and the lookup performs zero
 * writes.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { createValidator } from '../validation/AjvValidator.js';
import { createLintEngine } from '../lint/LintEngine.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { RecordEnvelope, RecordStore } from '../store/types.js';
import { object } from '../revisions/RecordRevisionService.js';
import { ControlLabMemory } from './ControlLabMemory.js';
import { RoleAssignmentService, type RoleDesignation } from './RoleAssignmentService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string, label?: string) => ({ kind: 'record' as const, id, type, ...(label ? { label } : {}) });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;

beforeAll(async () => {
  const basePath = fileURLToPath(new URL('../../../schema', import.meta.url));
  const loaded = await loadAllSchemas({ basePath, recursive: true });
  expect(loaded.errors).toEqual([]);
  const registry = createSchemaRegistry(); registry.addSchemas(loaded.entries);
  validator = createValidator();
  for (const id of registry.getTopologicalOrder()) { const e = registry.getById(id); if (e) validator.addSchema(e.schema, id); }
  lint = createLintEngine();
  const specs = await loadAllLintSpecs({ basePath, recursive: true });
  for (const { name, spec } of specs.specs) lint.addSpec(name, spec);
});

async function create(schema: string, payload: Record<string, unknown>): Promise<void> {
  const saved = await store.create({ envelope: { recordId: String(payload.id ?? payload.recordId), schemaId: BASE + schema + '.schema.yaml', payload } });
  if (!saved.success) throw new Error(`seed ${String(payload.id)}: ${saved.error ?? JSON.stringify(saved.validation?.errors)}`);
}

/** Same ingredient stack as the fluorescence fixture: HepG2 + DMEM + rotenone + CellROX aliquot. */
function fluoroEvents(plateId: string, wells: string[], prefix: string) {
  return [
    { eventId: `${prefix}-1`, event_type: 'add_material', details: { labwareId: plateId, wells, material_ref: ref('MAT-HEPG2', 'material', 'HepG2 cells'), count: 50000, volume: { value: 100, unit: 'uL' }, role: 'cells' } },
    { eventId: `${prefix}-2`, event_type: 'add_material', details: { labwareId: plateId, wells, material_ref: ref('MAT-DMEM', 'material', 'DMEM'), volume: { value: 100, unit: 'uL' }, role: 'medium' } },
    { eventId: `${prefix}-3`, event_type: 'add_material', details: { labwareId: plateId, wells, material_ref: ref('MAT-ROTENONE', 'material', 'rotenone'), volume: { value: 1, unit: 'uL' }, concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
    { eventId: `${prefix}-4`, event_type: 'add_material', details: { labwareId: plateId, wells, aliquot_ref: ref('ALQ-CELLROX', 'aliquot', 'CellROX Deep Red aliquot'), volume: { value: 2, unit: 'uL' }, role: 'detection' } },
    { eventId: `${prefix}-5`, event_type: 'incubate', details: { labwareId: plateId, wells, temperature: { value: 37, unit: 'C' }, duration: 'PT1H', co2Percent: 5, atmosphere: 'humidified' } },
  ];
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cl-control-memory-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  await create('material', { kind: 'material', id: 'MAT-HEPG2', name: 'HepG2 cells', domain: 'cell_line' });
  await create('material', { kind: 'material', id: 'MAT-DMEM', name: 'DMEM', domain: 'media' });
  await create('material', { kind: 'material', id: 'MAT-ROTENONE', name: 'rotenone', domain: 'chemical' });
  await create('material', { kind: 'material', id: 'MAT-CELLROX', name: 'CellROX Deep Red', domain: 'reagent' });
  await create('material', { kind: 'material', id: 'MAT-ENZYME-A', name: 'Enzyme A', domain: 'chemical' });
  await create('material', { kind: 'material', id: 'MAT-BLUE-DYE', name: 'blue dye', domain: 'reagent' });
  await create('material-instance', { kind: 'material-instance', id: 'INST-CELLROX', name: 'CellROX Deep Red (bottle)', material_ref: ref('MAT-CELLROX', 'material', 'CellROX Deep Red') });
  await create('aliquot', { kind: 'aliquot', id: 'ALQ-CELLROX', name: 'CellROX Deep Red aliquot', parent_material_instance_ref: ref('INST-CELLROX', 'material-instance', 'CellROX Deep Red (bottle)') });
  await create('readout-definition', { kind: 'readout-definition', id: 'RDEF-FLUO-644-665', name: 'Fluo 644/665', instrument_type: 'plate_reader', mode: 'fluorescence', channel_label: 'Channel 1', excitation_nm: 644, emission_nm: 665 });
  await create('readout-definition', { kind: 'readout-definition', id: 'RDEF-ABS-620', name: 'Abs 620 nm', instrument_type: 'plate_reader', mode: 'absorbance', channel_label: 'Abs 620' });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function seedPlate(plateId: string, contextId: string, graphId: string, readoutIds: string[], events: unknown[]): Promise<void> {
  await create('event-graph', { kind: 'event-graph', id: graphId, recordId: graphId,
    labwares: [{ labwareId: plateId, labwareType: 'plate_96', name: plateId }], events });
  await create('measurement-context', { kind: 'measurement-context', id: contextId, name: contextId,
    source_ref: ref(plateId, 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
    readout_def_refs: readoutIds.map(id => ref(id, 'readout-definition')) });
}

const accept = (input: RoleDesignation, actor = 'USR-scientist') => new RoleAssignmentService({ store }, actor).accept(input);

describe('ControlLabMemory — deterministic pattern reuse', () => {
  it('matches a saved HepG2+DMEM+rotenone+CellROX Cy5 control on a new plate with different wells', async () => {
    await seedPlate('PLATE-1', 'MCTX-1', 'EVG-1', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-1', ['A1', 'A2'], 'E1'));
    await seedPlate('PLATE-2', 'MCTX-2', 'EVG-2', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-2', ['C5', 'C6'], 'E2'));
    const saved = await accept({
      requestId: 'req-1', measurementContextRef: ref('MCTX-1', 'measurement-context'),
      subjectRefs: [ref('PLATE-1#A1', 'well-selection'), ref('PLATE-1#A2', 'well-selection')],
      roleFamily: 'control', roleType: 'positive_control', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition'),
      expectedBehavior: 'increase', justification: 'ROS induction positive control',
    });
    expect(saved.success).toBe(true);

    // A NEW plate, DIFFERENT wells, SAME ingredients → one lookup finds the pattern.
    const memory = new ControlLabMemory({ store }, 'USR-scientist');
    const result = await memory.matchingPatterns('USR-scientist', {
      measurementContextRef: 'MCTX-2', wells: ['C5', 'C6'], readoutDefRef: 'RDEF-FLUO-644-665',
    });
    expect(result.signature).toMatch(/^[a-f0-9]{32}$/);
    expect(result.patterns).toHaveLength(1);
    const pattern = result.patterns[0]!;
    expect(pattern.assignmentId).toBe(saved.assignmentId);
    expect(pattern.roleType).toBe('positive_control');
    expect(pattern.expectedBehavior).toBe('increase');
    expect(pattern.justification).toBe('ROS induction positive control');
    expect(object(pattern.readoutDefRef).id).toBe('RDEF-FLUO-644-665');
    expect(pattern.observable).toMatchObject({ mode: 'fluorescence', excitationNm: 644, emissionNm: 665 });
    expect(object(pattern.contextRef).id).toBe(String(object((await store.get(saved.assignmentId))!.payload).generated_context_ref && object(object((await store.get(saved.assignmentId))!.payload).generated_context_ref).id));

    // Well coordinates are NOT part of the signature: the same wells as the
    // prior control still produce the identical signature.
    const samePlate = await memory.matchingPatterns('USR-scientist', {
      measurementContextRef: 'MCTX-1', wells: ['A1', 'A2'], readoutDefRef: 'RDEF-FLUO-644-665',
    });
    expect(samePlate.signature).toBe(result.signature);
    expect(samePlate.patterns).toHaveLength(1);
  });

  it('matches an independent Enzyme A + blue dye control on Abs 620 nm', async () => {
    await seedPlate('PLATE-ABS-1', 'MCTX-ABS-1', 'EVG-ABS-1', ['RDEF-ABS-620'], [
      { eventId: 'EA-1', event_type: 'add_material', details: { labwareId: 'PLATE-ABS-1', wells: ['B1'], material_ref: ref('MAT-ENZYME-A', 'material', 'Enzyme A'), volume: { value: 5, unit: 'uL' }, role: 'enzyme' } },
      { eventId: 'EA-2', event_type: 'add_material', details: { labwareId: 'PLATE-ABS-1', wells: ['B1'], material_ref: ref('MAT-BLUE-DYE', 'material', 'blue dye'), volume: { value: 90, unit: 'uL' }, role: 'substrate' } },
    ]);
    await seedPlate('PLATE-ABS-2', 'MCTX-ABS-2', 'EVG-ABS-2', ['RDEF-ABS-620'], [
      { eventId: 'EA-3', event_type: 'add_material', details: { labwareId: 'PLATE-ABS-2', wells: ['D7'], material_ref: ref('MAT-ENZYME-A', 'material', 'Enzyme A'), volume: { value: 5, unit: 'uL' }, role: 'enzyme' } },
      { eventId: 'EA-4', event_type: 'add_material', details: { labwareId: 'PLATE-ABS-2', wells: ['D7'], material_ref: ref('MAT-BLUE-DYE', 'material', 'blue dye'), volume: { value: 90, unit: 'uL' }, role: 'substrate' } },
    ]);
    await accept({
      requestId: 'req-abs', measurementContextRef: ref('MCTX-ABS-1', 'measurement-context'),
      subjectRefs: [ref('PLATE-ABS-1#B1', 'well-selection')],
      roleFamily: 'control', roleType: 'positive_control', readoutDefRef: ref('RDEF-ABS-620', 'readout-definition'),
      expectedBehavior: 'increase',
    });
    const memory = new ControlLabMemory({ store }, 'USR-scientist');
    const result = await memory.matchingPatterns('USR-scientist', {
      measurementContextRef: 'MCTX-ABS-2', wells: ['D7'], readoutDefRef: 'RDEF-ABS-620',
    });
    expect(result.patterns).toHaveLength(1);
    expect(result.patterns[0]!.roleType).toBe('positive_control');
    expect(result.patterns[0]!.observable).toMatchObject({ mode: 'absorbance' });
    // The absorbance pattern does not leak into the fluorescence lookup.
    const fluoroPlate = await (async () => {
      await seedPlate('PLATE-1', 'MCTX-1', 'EVG-1', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-1', ['A1'], 'E1'));
      return memory.matchingPatterns('USR-scientist', { measurementContextRef: 'MCTX-1', wells: ['A1'], readoutDefRef: 'RDEF-FLUO-644-665' });
    })();
    expect(fluoroPlate.patterns).toHaveLength(0);
  });

  it('never surfaces a prior control the actor cannot read', async () => {
    await seedPlate('PLATE-1', 'MCTX-1', 'EVG-1', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-1', ['A1'], 'E1'));
    await seedPlate('PLATE-2', 'MCTX-2', 'EVG-2', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-2', ['C1'], 'E2'));
    await accept({
      requestId: 'req-priv', measurementContextRef: ref('MCTX-1', 'measurement-context'),
      subjectRefs: [ref('PLATE-1#A1', 'well-selection')],
      roleFamily: 'control', roleType: 'positive_control', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition'),
    }, 'USR-owner');
    // Stub authorization: only the record creator may read (private fallback law).
    const privateOnly = {
      canAccess: async (userId: string | null | undefined, _action: string, record: RecordEnvelope) =>
        object(record.payload).createdBy === userId || record.meta?.createdBy === userId,
      ensureOwnerPolicy: async () => undefined,
    };
    const memory = new ControlLabMemory({ store, authorizationService: privateOnly as never }, 'USR-other');
    const result = await memory.matchingPatterns('USR-other', {
      measurementContextRef: 'MCTX-2', wells: ['C1'], readoutDefRef: 'RDEF-FLUO-644-665',
    });
    expect(result.patterns).toHaveLength(0);
    // The owner still sees their own pattern.
    const owner = await new ControlLabMemory({ store, authorizationService: privateOnly as never }, 'USR-owner')
      .matchingPatterns('USR-owner', { measurementContextRef: 'MCTX-2', wells: ['C1'], readoutDefRef: 'RDEF-FLUO-644-665' });
    expect(owner.patterns).toHaveLength(1);
  });

  it('performs zero writes during lookup', async () => {
    await seedPlate('PLATE-1', 'MCTX-1', 'EVG-1', ['RDEF-FLUO-644-665'], fluoroEvents('PLATE-1', ['A1'], 'E1'));
    await accept({
      requestId: 'req-ro', measurementContextRef: ref('MCTX-1', 'measurement-context'),
      subjectRefs: [ref('PLATE-1#A1', 'well-selection')],
      roleFamily: 'control', roleType: 'positive_control', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition'),
    });
    const countsBefore = new Map<string, number>();
    for (const kind of ['well-role-assignment', 'context', 'record-revision', 'assertion', 'well-group', 'lab-state']) {
      countsBefore.set(kind, (await store.list({ kind })).length);
    }
    const memory = new ControlLabMemory({ store }, 'USR-scientist');
    await memory.matchingPatterns('USR-scientist', { measurementContextRef: 'MCTX-1', wells: ['A1'], readoutDefRef: 'RDEF-FLUO-644-665' });
    for (const [kind, count] of countsBefore) {
      expect((await store.list({ kind })).length, `no new ${kind} records`).toBe(count);
    }
  });
});