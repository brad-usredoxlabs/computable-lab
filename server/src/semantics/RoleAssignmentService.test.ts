import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { RunWorkspaceService } from '../run-workspace/RunWorkspaceService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });
let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
let service: RoleAssignmentService;
const measurement = { kind: 'measurement-context', id: 'MCTX-ROS', name: 'ROS',
  source_ref: ref('PLATE-1', 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
  readout_def_refs: [ref('RDEF-ROS', 'readout-definition')] };
const input = (): RoleDesignation => ({ requestId: 'review-1', measurementContextRef: ref('MCTX-ROS', 'measurement-context'),
  subjectRefs: [ref('PLATE-1#A1', 'well-selection'), ref('PLATE-1#A2', 'well-selection')],
  groupName: 'Treatment group', roleFamily: 'control', roleType: 'positive_control', expectedBehavior: 'increase',
  justification: 'Checks the response in this readout.', sourceVersions: { 'MCTX-ROS': contentHash(measurement) } });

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
  root = await mkdtemp(join(tmpdir(), 'cl-role-designation-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  const saved = await store.create({ envelope: { recordId: measurement.id, schemaId: BASE + 'measurement-context.schema.yaml', payload: measurement } });
  expect(saved.success).toBe(true);
  service = new RoleAssignmentService({ store }, 'USR-scientist');
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

describe('intended meaning through the real schema/lint/store pipeline', () => {
  it('records a group, source snapshots and declaration without claiming an observation or evidence', async () => {
    const result = await service.accept(input());
    const assignment = object((await store.get(result.assignmentId))!.payload);
    expect(assignment).toMatchObject({ role_type: 'positive_control', expected_behavior: 'increase', justification: input().justification, createdBy: 'USR-scientist' });
    expect(assignment.generated_evidence_ref).toBeUndefined();
    const assertion = object((await store.get(String(object(assignment.generated_assertion_ref).id)))!.payload);
    expect(assertion).toMatchObject({ scope: 'single_context', evidence_refs: [] });
    expect(assertion.outcome).toBeUndefined();
    expect(assertion.claim_ref).toBeUndefined();
    expect(assertion.roles).toBeUndefined();
    expect(await store.list({ kind: 'evidence' })).toHaveLength(0);
    const context = object((await store.get(String(object(assignment.generated_context_ref).id)))!.payload);
    expect(object(context.subject_ref)).toMatchObject({ type: 'well-group', id: result.wellGroupRef.id });
    expect(context).toMatchObject({ completeness: 'partial' });
    const revision = object((await store.get(String(object(object(context.subject_ref).revisionRef).id)))!.payload);
    expect(revision.snapshot).toMatchObject({ well_ids: ['A1', 'A2'] });
  });

  it('reuses one complete designation across concurrent accepts and a new service instance', async () => {
    const [a, b] = await Promise.all([service.accept(input()), service.accept(input())]);
    expect(a).toEqual(b);
    const count = (await store.list()).length;
    expect(await new RoleAssignmentService({ store }, 'USR-scientist').accept(input())).toEqual(a);
    expect((await store.list()).length).toBe(count);
    expect(await store.list({ kind: 'well-role-assignment' })).toHaveLength(1);
    await expect(service.accept({ ...input(), expectedBehavior: 'decrease' })).rejects.toMatchObject({ code: 'REQUEST_CHANGED', status: 409 });
  });

  it.each([
    { roleType: 'invalid_role' },
    { roleFamily: 'invalid_family' },
    { expectedBehavior: 'invalid_expectation' },
    { readoutDefRef: ref('RDEF-OTHER', 'readout-definition') },
    { subjectRefs: [ref('OTHER-PLATE#A1', 'well-selection')] },
  ])('prevalidates the whole bundle before any write: %j', async patch => {
    const before = await store.list();
    await expect(service.accept({ ...input(), ...patch })).rejects.toThrow();
    expect(await store.list()).toEqual(before);
  });

  it('refuses a changed measurement context before creating any records', async () => {
    const old = (await store.get(measurement.id))!;
    await store.update({ envelope: { ...old, payload: { ...measurement, name: 'Changed ROS' } } });
    const before = await store.list();
    await expect(service.accept(input())).rejects.toMatchObject({ code: 'STALE_SOURCE', status: 409 });
    expect(await store.list()).toEqual(before);
  });

  it('pins an existing readout definition and refuses a changed physical readout before a new designation', async () => {
    const definition = { kind: 'readout-definition', id: 'RDEF-ROS', name: 'Far red', instrument_type: 'plate_reader', mode: 'fluorescence', excitation_nm: 640, emission_nm: 665 };
    const created = await store.create({ envelope: { recordId: definition.id, schemaId: BASE + 'readout-definition.schema.yaml', payload: definition } });
    expect(created.success).toBe(true);
    const request = { ...input(), sourceVersions: { ...input().sourceVersions, [definition.id]: contentHash(definition) } };
    const saved = await service.accept(request);
    const assignment = object((await store.get(saved.assignmentId))!.payload);
    const pin = object(object(assignment.readout_def_ref).revisionRef);
    expect(object((await store.get(String(pin.id)))!.payload).snapshot).toEqual(definition);
    await store.update({ envelope: { recordId: definition.id, schemaId: BASE + 'readout-definition.schema.yaml', payload: { ...definition, emission_nm: 670 } } });
    const before = await store.list();
    await expect(service.accept({ ...request, requestId: 'new-readout-review' })).rejects.toMatchObject({ code: 'STALE_SOURCE', status: 409 });
    expect(await store.list()).toEqual(before);
  });

  it('reconciles an interrupted bundle by stable identity instead of leaving duplicate partial sets', async () => {
    const original = store.create.bind(store);
    let failed = false;
    vi.spyOn(store, 'create').mockImplementation(async options => {
      if (!failed && object(options.envelope.payload).kind === 'assertion') { failed = true; return { success: false, error: 'simulated disk failure' }; }
      return original(options);
    });
    await expect(service.accept(input())).rejects.toMatchObject({ code: 'SAVE_INCOMPLETE', status: 503 });
    expect(await store.list({ kind: 'well-role-assignment' })).toHaveLength(0);
    const result = await new RoleAssignmentService({ store }, 'USR-scientist').accept(input());
    expect(result.success).toBe(true);
    expect(await store.list({ kind: 'assertion' })).toHaveLength(1);
    expect(await store.list({ kind: 'well-group' })).toHaveLength(1);
  });

  it('keeps one group identity while assigning a different role to a second readout', async () => {
    const first = await service.accept(input());
    const secondMeasurement = { ...measurement, id: 'MCTX-MORPH', name: 'Morphology', readout_def_refs: [ref('RDEF-MORPH', 'readout-definition')] };
    await store.create({ envelope: { recordId: secondMeasurement.id, schemaId: BASE + 'measurement-context.schema.yaml', payload: secondMeasurement } });
    const second = await service.accept({ ...input(), requestId: 'morphology-review',
      measurementContextRef: ref(secondMeasurement.id, 'measurement-context'), subjectRefs: [ref(first.wellGroupRef.id, 'well-group')],
      sourceVersions: { [secondMeasurement.id]: contentHash(secondMeasurement) }, roleFamily: 'sample', roleType: 'sample', expectedBehavior: 'none' });
    expect(second.wellGroupRef.id).toBe(first.wellGroupRef.id);
    expect(await store.list({ kind: 'well-group' })).toHaveLength(1);
  });

  it('preserves sample-role assignment without manufacturing a plate or well group', async () => {
    const sample = { kind: 'sample', recordId: 'SMP-calibration', requestRef: ref('REQ-fixture', 'request'), status: 'registered' };
    const created = await store.create({ envelope: { recordId: sample.recordId, schemaId: BASE + 'sample.schema.yaml', payload: sample } });
    expect(created.success, JSON.stringify(created)).toBe(true);
    const context = { ...measurement, id: 'MCTX-SAMPLE', source_ref: ref(sample.recordId, 'sample') };
    await store.create({ envelope: { recordId: context.id, schemaId: BASE + 'measurement-context.schema.yaml', payload: context } });
    const saved = await service.accept({ requestId: 'sample-designation', measurementContextRef: ref(context.id, 'measurement-context'),
      subjectRefs: [ref(sample.recordId, 'sample')], roleFamily: 'calibration', roleType: 'internal_standard' });
    expect(saved.wellGroupRef).toBeUndefined();
    expect(saved.subjectRefs).toMatchObject([{ id: sample.recordId, type: 'sample', revisionRef: { type: 'record-revision' } }]);
    expect(await store.list({ kind: 'well-group' })).toHaveLength(0);
  });

  it('reads definitions and contexts without creating records', async () => {
    const handlers = createSemanticsHandlers({ store } as AppContext);
    const before = await store.list();
    await handlers.listReadouts({ query: {} } as never);
    await handlers.listMeasurementContexts({ query: { sourceRef: 'PLATE-1' } } as never, { status() { return this; } } as never);
    expect(await store.list()).toEqual(before);
  });

  it('binds an explicitly selected reusable role to its immutable revision', async () => {
    const role = { kind: 'context-role', id: 'CR-reviewed-role', name: 'Reviewed ROS control', prerequisites: [] };
    await store.create({ envelope: { recordId: role.id, schemaId: BASE + 'context-role.schema.yaml', payload: role } });
    const saved = await service.accept({ ...input(), contextRoleRef: ref(role.id, 'context-role') });
    const assignment = object((await store.get(saved.assignmentId))!.payload);
    const assertion = object((await store.get(String(object(assignment.generated_assertion_ref).id)))!.payload);
    const binding = (assertion.roles as Array<{ role_ref: { id: string; revisionRef: { id: string } } }>)[0]!;
    expect(binding.role_ref.id).toBe(role.id);
    const revision = object((await store.get(binding.role_ref.revisionRef.id))!.payload);
    expect(revision.snapshot).toEqual(role);
  });

  it('preserves the original expectation while recording an explicit revision of meaning', async () => {
    const first = await service.accept(input());
    const revised = { ...input(), requestId: 'review-2', subjectRefs: [ref(first.wellGroupRef.id, 'well-group')],
      supersedesRef: ref(first.assignmentId, 'well-role-assignment'), expectedBehavior: 'decrease' };
    const second = await service.accept(revised);
    expect(object((await store.get(first.assignmentId))!.payload).expected_behavior).toBe('increase');
    expect(object((await store.get(second.assignmentId))!.payload)).toMatchObject({ expected_behavior: 'decrease', supersedes_ref: { id: first.assignmentId } });
    await expect(service.accept({ ...revised, requestId: 'competing-review' })).rejects.toMatchObject({ code: 'STALE_SOURCE', status: 409 });
    expect(await store.list({ kind: 'well-role-assignment' })).toHaveLength(2);
  });

  it('scopes declarations to their run and retains refuting and inconclusive evidence', async () => {
    const graph = { kind: 'event-graph', id: 'EVG-1', events: [], labwares: [{ labwareId: 'PLATE-1', labwareType: 'plate_96' }] };
    for (const [id, schemaName, payload] of [
      ['EVG-1', 'event-graph', graph],
      ['RUN-1', 'run', { kind: 'run', recordId: 'RUN-1', status: 'planned', methodEventGraphId: 'EVG-1' }],
      ['RUN-unrelated', 'run', { kind: 'run', recordId: 'RUN-unrelated', status: 'planned' }],
    ] as const) {
      const result = await store.create({ envelope: { recordId: id, schemaId: BASE + schemaName + '.schema.yaml', payload } });
      expect(result.success, JSON.stringify(result)).toBe(true);
    }
    const saved = await service.accept(input());
    const asn = saved.generatedRecordIds.find(id => id.startsWith('ASN-'))!;
    const context = saved.generatedRecordIds.find(id => id.startsWith('CTX-'))!;
    for (const stance of ['supports', 'refutes', 'assesses']) {
      const result = await store.create({ envelope: { recordId: `EVD-${stance}`, schemaId: BASE + 'evidence.schema.yaml', payload: {
        kind: 'evidence', id: `EVD-${stance}`, [stance]: [ref(asn, 'assertion')],
        sources: [{ type: 'result', ref: ref('AOUT-1', 'analysis-output-artifact') }, { type: 'context', ref: ref(context, 'context') }],
      } } });
      expect(result.success, JSON.stringify(result)).toBe(true);
    }
    const workspaces = new RunWorkspaceService(store);
    const own = (await workspaces.getRunWorkspace('RUN-1'))!;
    expect(own.assertions.map(a => a.recordId)).toEqual([asn]);
    expect(own.evidence).toHaveLength(3);
    const unrelated = (await workspaces.getRunWorkspace('RUN-unrelated'))!;
    expect(unrelated.assertions).toEqual([]);
    expect(unrelated.evidence).toEqual([]);
  });

  it('does not publish the context/assertion from an interrupted designation', async () => {
    const sourceRun = { kind: 'run', recordId: 'RUN-pending', status: 'planned' };
    await store.create({ envelope: { recordId: 'RUN-pending', schemaId: BASE + 'run.schema.yaml', payload: sourceRun } });
    await store.create({ envelope: { recordId: 'CTX-pending', schemaId: 'computable-lab/context', payload: {
      id: 'CTX-pending', subject_ref: ref('RUN-pending', 'run'), properties: { assignment_id: 'WRA-uncommitted' },
    } } });
    await store.create({ envelope: { recordId: 'ASN-pending', schemaId: BASE + 'assertion.schema.yaml', payload: {
      kind: 'assertion', id: 'ASN-pending', scope: 'single_context', context_refs: [ref('CTX-pending', 'context')], statement: 'Incomplete declaration',
    } } });
    const workspace = (await new RunWorkspaceService(store).getRunWorkspace('RUN-pending'))!;
    expect(workspace.assertions).toEqual([]);
  });
});
