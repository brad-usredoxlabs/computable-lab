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
import type { RecordStore } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { createSemanticsHandlers } from '../api/handlers/SemanticsHandlers.js';
import type { AppContext } from '../server.js';
import { RoleAssignmentService, type RoleDesignation } from './RoleAssignmentService.js';
import { deriveWellContext, resolveSourceEventGraph } from './deriveWellContext.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });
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

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cl-derive-well-context-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const graph = (id: string, labwareId: string, labwareType: string, events: unknown[]) => ({
  kind: 'event-graph', id, recordId: id, events, labwares: [{ labwareId, labwareType }],
});
const add = async (payload: Record<string, unknown>, schemaId: string) => {
  const recordId = String(payload.id ?? payload.recordId);
  const result = await store.create({ envelope: { recordId, schemaId: BASE + schemaId + '.schema.yaml', payload } });
  expect(result.success, JSON.stringify(result)).toBe(true);
  return recordId;
};

describe('deterministic well-context derivation', () => {
  it('(a) derives a cell-based ROS control context exactly from the seeded events', async () => {
    await add(graph('EVG-ROS', 'PLATE-ROS', 'plate_96', [
      { eventId: 'E1', event_type: 'add_material', details: { labwareId: 'PLATE-ROS', wells: ['A1', 'A2'],
        material_ref: { kind: 'record', id: 'MAT-hepg2', label: 'HepG2 cells' }, count: 50000,
        volume: { value: 100, unit: 'uL' }, role: 'cells' } },
      { eventId: 'E2', event_type: 'add_material', details: { labwareId: 'PLATE-ROS', wells: ['A1', 'A2'],
        material_ref: { kind: 'ontology', id: 'CHEBI:11111', label: 'DMEM' }, volume: { value: 100, unit: 'uL' }, role: 'medium' } },
      { eventId: 'E3', event_type: 'add_material', details: { labwareId: 'PLATE-ROS', wells: ['A1', 'A2'],
        material_ref: { kind: 'record', id: 'MAT-rotenone', label: 'rotenone' }, volume: { value: 1, unit: 'uL' },
        concentration: { value: 10, unit: 'uM' }, role: 'perturbation' } },
      { eventId: 'E4', event_type: 'add_material', details: { labwareId: 'PLATE-ROS', wells: ['A1', 'A2'],
        aliquot_ref: { kind: 'record', id: 'ALQ-cellrox', label: 'CellROX aliquot' }, volume: { value: 2, unit: 'uL' }, role: 'detection' } },
      { eventId: 'E5', event_type: 'incubate', details: { labwareId: 'PLATE-ROS', wells: ['A1', 'A2'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT1H', co2Percent: 5, atmosphere: 'humidified' } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-ROS' }, wellIds: ['A1', 'A2'] });
    expect(derived.event_graph_ref).toMatchObject({ id: 'EVG-ROS', type: 'event-graph' });
    expect(derived.contents).toHaveLength(4);
    expect(derived.contents.map(c => c.provenance_layer)).toEqual(['material', 'material', 'material', 'aliquot']);
    expect(derived.contents[2]).toMatchObject({ material_ref: { id: 'MAT-rotenone' }, volume: { value: 1, unit: 'uL' }, concentration: { value: 10, unit: 'uM' } });
    expect(derived.contents[0]).toMatchObject({ count: 50000 });
    expect(derived.conditions).toEqual([expect.objectContaining({ event_id: 'E5', kind: 'incubate',
      temperature: { value: 37, unit: 'C' }, duration: 'PT1H', co2_percent: 5, atmosphere: 'humidified' })]);
    expect(derived.total_volume).toEqual({ value: 203, unit: 'uL' });
    expect(derived.heterogeneous_wells).toEqual([]);
    expect(derived.completeness).toBe('complete');
    expect(derived.missing).toEqual([]);
    expect(derived.per_well_events['A1']).toEqual(['E1', 'E2', 'E3', 'E4', 'E5']);
  });

  it('(b) derives a cell-free enzymatic context on an absorbance workflow', async () => {
    await add(graph('EVG-ABS', 'PLATE-ABS', 'plate_96', [
      { eventId: 'B1', event_type: 'add_material', details: { labwareId: 'PLATE-ABS', wells: ['B1'],
        material_ref: { kind: 'record', id: 'MAT-enzyme-a', label: 'Enzyme A' }, volume: { value: 5, unit: 'uL' } } },
      { eventId: 'B2', event_type: 'add_material', details: { labwareId: 'PLATE-ABS', wells: ['B1'],
        material_ref: { kind: 'record', id: 'MAT-substrate', label: 'chromogenic substrate' }, volume: { value: 90, unit: 'uL' } } },
      { eventId: 'B3', event_type: 'add_material', details: { labwareId: 'PLATE-ABS', wells: ['B1'],
        material_ref: { kind: 'record', id: 'MAT-buffer-74', label: 'pH 7.4 buffer' }, volume: { value: 5, unit: 'uL' }, role: 'buffer' } },
      { eventId: 'B4', event_type: 'incubate', details: { labwareId: 'PLATE-ABS', wells: ['B1'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT30M' } },
      { eventId: 'B5', event_type: 'read', details: { labwareId: 'PLATE-ABS', wells: ['B1'], modality: 'absorbance', channels: ['620 nm'] } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-ABS' }, wellIds: ['B1'] });
    expect(derived.contents).toHaveLength(3);
    expect(derived.contents.map(c => c.material_ref?.id)).toEqual(['MAT-enzyme-a', 'MAT-substrate', 'MAT-buffer-74']);
    expect(derived.conditions).toEqual([
      expect.objectContaining({ kind: 'incubate', temperature: { value: 37, unit: 'C' }, duration: 'PT30M' }),
      expect.objectContaining({ kind: 'read', modality: 'absorbance', channels: ['620 nm'] }),
    ]);
    expect(derived.total_volume).toEqual({ value: 100, unit: 'uL' });
    expect(derived.completeness).toBe('complete');
  });

  it('(c) surfaces heterogeneous well selections explicitly instead of averaging', async () => {
    await add(graph('EVG-HET', 'PLATE-HET', 'plate_96', [
      { eventId: 'H1', event_type: 'add_material', details: { labwareId: 'PLATE-HET', wells: ['A1'],
        material_ref: { kind: 'record', id: 'MAT-treatment', label: 'treatment' }, volume: { value: 10, unit: 'uL' } } },
      { eventId: 'H2', event_type: 'add_material', details: { labwareId: 'PLATE-HET', wells: ['A2'],
        material_ref: { kind: 'record', id: 'MAT-vehicle', label: 'vehicle' }, volume: { value: 20, unit: 'uL' } } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-HET' }, wellIds: ['A1', 'A2'] });
    expect(derived.heterogeneous_wells).toHaveLength(1);
    expect(derived.heterogeneous_wells[0]).toMatchObject({ well_id: 'A2', differs_from: ['A1'] });
    expect(derived.completeness).toBe('partial');
    expect(derived.missing.some(m => m.includes('different recorded events'))).toBe(true);
    expect(derived.total_volume).toBeUndefined();
    expect(derived.missing.some(m => m.includes('total volume'))).toBe(true);
  });

  it('(d) reports honest gaps for empty/unpopulated wells without fabricating entries', async () => {
    await add(graph('EVG-EMPTY', 'PLATE-EMPTY', 'plate_96', [
      { eventId: 'X1', event_type: 'add_material', details: { labwareId: 'PLATE-EMPTY', wells: ['C3'],
        material_ref: { kind: 'record', id: 'MAT-other', label: 'other' }, volume: { value: 10, unit: 'uL' } } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-EMPTY' }, wellIds: ['A1', 'A2'] });
    expect(derived.contents).toEqual([]);
    expect(derived.completeness).toBe('partial');
    expect(derived.missing).toContain('No recorded material events for A1.');
    expect(derived.missing).toContain('No recorded material events for A2.');
    expect(derived.event_graph_ref).toMatchObject({ id: 'EVG-EMPTY' });
  });

  it('reports the missing graph honestly when no event graph records the source', async () => {
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-UNKNOWN' }, wellIds: ['A1'] });
    expect(derived.completeness).toBe('partial');
    expect(derived.missing).toContain('No event graph records events for this source.');
    expect(derived.contents).toEqual([]);
    expect(derived.event_graph_ref).toBeUndefined();
  });

  it('reuses the same derivation interface for non-plate subjects (tube)', async () => {
    await add(graph('EVG-TUBE', 'TUBE-1', 'tube', [
      { eventId: 'T1', event_type: 'add_material', details: { labwareId: 'TUBE-1',
        material_ref: { kind: 'record', id: 'MAT-standard', label: 'certified standard' }, volume: { value: 100, unit: 'uL' } } },
      { eventId: 'T2', event_type: 'incubate', details: { labwareId: 'TUBE-1', temperature: { value: 4, unit: 'C' } } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'TUBE-1' }, wellIds: [], subjectRef: { id: 'TUBE-1', type: 'tube' } });
    expect(derived.subjects).toEqual(['TUBE-1']);
    expect(derived.contents).toHaveLength(1);
    expect(derived.conditions).toEqual([expect.objectContaining({ kind: 'incubate', temperature: { value: 4, unit: 'C' } })]);
    expect(derived.completeness).toBe('complete');
  });

  it('resolves the graph deterministically and through a run’s methodEventGraphId', async () => {
    await add({ kind: 'run', recordId: 'RUN-1', status: 'planned', methodEventGraphId: 'EVG-RUN' }, 'run');
    await add(graph('EVG-RUN', 'PLATE-RUN', 'plate_96', []), 'event-graph');
    const resolution = await resolveSourceEventGraph(store, { sourceRef: { id: 'RUN-1' }, wellIds: ['A1'] });
    expect(resolution.graph?.recordId).toBe('EVG-RUN');
    const byPlate = await resolveSourceEventGraph(store, { sourceRef: { id: 'PLATE-RUN' }, wellIds: ['A1'] });
    expect(byPlate.graph?.recordId).toBe('EVG-RUN');
  });

  it('never collapses the material provenance hierarchy', async () => {
    await add(graph('EVG-LAYERS', 'PLATE-L', 'plate_96', [
      { eventId: 'L1', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'],
        material_ref: { kind: 'record', id: 'MAT-concept', label: 'concept' } } },
      { eventId: 'L2', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'],
        material_spec_ref: { kind: 'record', id: 'SPEC-form', label: 'formulation' } } },
      { eventId: 'L3', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'],
        material_instance_ref: { kind: 'record', id: 'INST-1', label: 'instance' } } },
      { eventId: 'L4', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'],
        aliquot_ref: { kind: 'record', id: 'ALQ-1', label: 'aliquot' } } },
      { eventId: 'L5', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'],
        vendor_product_ref: { kind: 'record', id: 'VP-1', label: 'vendor product' } } },
      { eventId: 'L6', event_type: 'add_material', details: { labwareId: 'PLATE-L', wells: ['A1'], material: 'bare name' } },
    ]), 'event-graph');
    const derived = await deriveWellContext(store, { sourceRef: { id: 'PLATE-L' }, wellIds: ['A1'] });
    expect(derived.contents.map(c => c.provenance_layer)).toEqual([
      'material', 'formulation', 'material-instance', 'aliquot', 'vendor-product', 'unlinked-name',
    ]);
    expect(derived.contents[5]).toMatchObject({ name: 'bare name' });
    expect(derived.completeness).toBe('partial');
    expect(derived.missing.some(m => m.includes('recorded by name only'))).toBe(true);
  });
});

describe('RoleAssignmentService writes the derived context', () => {
  const measurement = { kind: 'measurement-context', id: 'MCTX-D', name: 'Derived',
    source_ref: ref('PLATE-D', 'labware'), equipment_ref: ref('EQP-D', 'equipment'),
    readout_def_refs: [ref('RDEF-D', 'readout-definition')] };

  beforeEach(async () => {
    await add(measurement, 'measurement-context');
    await add(graph('EVG-D', 'PLATE-D', 'plate_96', [
      { eventId: 'D1', event_type: 'add_material', details: { labwareId: 'PLATE-D', wells: ['A1'],
        material_ref: { kind: 'record', id: 'MAT-d', label: 'reagent D' }, volume: { value: 50, unit: 'uL' } } },
      { eventId: 'D2', event_type: 'incubate', details: { labwareId: 'PLATE-D', wells: ['A1'],
        temperature: { value: 37, unit: 'C' }, duration: 'PT10M' } },
    ]), 'event-graph');
  });

  const designation = (patch: Partial<RoleDesignation> = {}): RoleDesignation => ({
    requestId: 'derive-1', measurementContextRef: ref('MCTX-D', 'measurement-context'),
    subjectRefs: [ref('PLATE-D#A1', 'well-selection')], roleFamily: 'control', roleType: 'positive_control',
    ...patch,
  });

  it('generates a CTX record carrying the derived contents, conditions, and graph pin', async () => {
    const service = new RoleAssignmentService({ store }, 'USR-scientist');
    const saved = await service.accept(designation({ expectedBehavior: 'increase' }));
    const context = object((await store.get(saved.generatedRecordIds.find(id => id.startsWith('CTX-'))!))!.payload);
    expect(object(context.event_graph_ref)).toMatchObject({ id: 'EVG-D', type: 'event-graph',
      revisionRef: { kind: 'record', type: 'record-revision' } });
    expect(context.contents).toEqual([expect.objectContaining({ provenance_layer: 'material',
      material_ref: expect.objectContaining({ id: 'MAT-d' }), volume: { value: 50, unit: 'uL' } })]);
    expect(object(context.properties).derived_conditions).toEqual([expect.objectContaining({ kind: 'incubate', duration: 'PT10M' })]);
    expect(object(context.properties).event_ids).toEqual(['D1', 'D2']);
    expect(object(context.properties).per_well_events).toMatchObject({ A1: ['D1', 'D2'] });
    expect(context.completeness).toBe('partial'); // prerequisites + expected behavior law
    expect(context.missing).toEqual(expect.arrayContaining([
      'Scientific prerequisites have not been evaluated for this designation.',
    ]));
    const assignment = object((await store.get(saved.assignmentId))!.payload);
    expect(object(assignment.source_versions)['EVG-D']).toBeTruthy();
  });

  it('records an explicit unresolved gap when no expected behavior is given', async () => {
    const service = new RoleAssignmentService({ store }, 'USR-scientist');
    const saved = await service.accept(designation());
    const context = object((await store.get(saved.generatedRecordIds.find(id => id.startsWith('CTX-'))!))!.payload);
    expect(context.missing).toContain('Expected response not recorded for this control.');
  });

  it('degrades honestly when no event graph exists for the source', async () => {
    await add({ ...measurement, id: 'MCTX-NOG', source_ref: ref('PLATE-NOG', 'labware') }, 'measurement-context');
    const service = new RoleAssignmentService({ store }, 'USR-scientist');
    const saved = await service.accept({ requestId: 'nog-1', measurementContextRef: ref('MCTX-NOG', 'measurement-context'),
      subjectRefs: [ref('PLATE-NOG#A1', 'well-selection')], roleFamily: 'control', roleType: 'blank', expectedBehavior: 'absent' });
    const context = object((await store.get(saved.generatedRecordIds.find(id => id.startsWith('CTX-'))!))!.payload);
    expect(context.completeness).toBe('partial');
    expect(context.missing).toContain('No event graph records events for this source.');
    expect(context.contents).toBeUndefined();
    expect(context.event_graph_ref).toBeUndefined();
  });
});

describe('well-context preview endpoint', () => {
  it('previews the derivation with zero writes', async () => {
    await add({ kind: 'measurement-context', id: 'MCTX-P', name: 'P', source_ref: ref('PLATE-P', 'labware'),
      equipment_ref: ref('EQP-P', 'equipment'), readout_def_refs: [ref('RDEF-P', 'readout-definition')] }, 'measurement-context');
    await add(graph('EVG-P', 'PLATE-P', 'plate_96', [
      { eventId: 'P1', event_type: 'add_material', details: { labwareId: 'PLATE-P', wells: ['A1'],
        material_ref: { kind: 'record', id: 'MAT-p', label: 'reagent P' }, volume: { value: 25, unit: 'uL' } } },
    ]), 'event-graph');
    const handlers = createSemanticsHandlers({ store } as AppContext);
    const before = await store.list();
    const reply = { status() { return this; } } as never;
    const result = await handlers.previewWellContext({ query: { measurementContextRef: 'MCTX-P', wells: 'A1' } } as never, reply);
    const preview = result as { derived: { contents: unknown[]; completeness: string } };
    expect(preview.derived.contents).toHaveLength(1);
    expect(preview.derived.completeness).toBe('complete');
    expect(await store.list()).toEqual(before);
  });
});