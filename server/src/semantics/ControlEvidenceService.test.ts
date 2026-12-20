/**
 * Controls Plan 2 (M2) — native EVD-* publication through the ordinary
 * validation/lint authority, with exact REV- pins on both source kinds,
 * stale-source 409, idempotent retry, actor isolation, and durable refutes.
 */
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
import { AuthorizationService } from '../security/AuthorizationService.js';
import { OwnershipPolicyService } from '../security/OwnershipPolicyService.js';
import type { Observable } from './evaluateControls.js';
import { defaultScalarComparatorPolicyPath, registerControlEvaluator } from './evaluateControls.js';
import { ControlEvidenceService } from './ControlEvidenceService.js';
import type { RoleDesignation } from './RoleAssignmentService.js';
import { RoleAssignmentService } from './RoleAssignmentService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
const policyPath = defaultScalarComparatorPolicyPath();

const CONTEXT = { kind: 'measurement-context', id: 'MCTX-FLUO', name: 'ROS fluorescence',
  source_ref: ref('PLATE-FLUO', 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
  readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition')] };
const READOUT = { kind: 'readout-definition', id: 'RDEF-FLUO-644-665', name: 'Fluo 644/665', instrument_type: 'plate_reader', mode: 'fluorescence', excitation_nm: 644, emission_nm: 665 };

const rawObservable = (): Observable => ({ kind: 'raw-readout', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'), readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') });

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
  root = await mkdtemp(join(tmpdir(), 'cl-control-evidence-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  for (const [id, schema, payload] of [
    ['MCTX-FLUO', 'measurement-context', CONTEXT],
    ['RDEF-FLUO-644-665', 'readout-definition', READOUT],
  ] as const) {
    const saved = await store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } });
    expect(saved.success, JSON.stringify(saved.validation?.errors ?? saved.error)).toBe(true);
  }
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

async function designatePositive(roleType = 'positive_control', behavior = 'increase', wells: [string, string] = ['A1', 'A2']): Promise<{ assignmentId: string; payload: Record<string, unknown> }> {
  const input: RoleDesignation = { requestId: 'req-' + roleType + '-' + behavior + '-' + wells.join(''), measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
    subjectRefs: [ref(`PLATE-FLUO#${wells[0]}`, 'well-selection'), ref(`PLATE-FLUO#${wells[1]}`, 'well-selection')],
    groupName: 'Control group', roleFamily: 'control', roleType, expectedBehavior: behavior,
    readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') };
  const saved = await new RoleAssignmentService({ store }, 'USR-SCIENTIST').accept(input);
  const record = (await store.get(saved.assignmentId))!;
  return { assignmentId: saved.assignmentId, payload: object(record.payload) };
}

async function seedMeasurement(recordId = 'MSR-FLUO-1', ch2 = false) {
  // ch2=false: A (subject) is HIGH over B (vehicle) → supports.
  // ch2=true: A (subject) is LOW under B (vehicle) → refutes.
  const data = ch2 ? [
    { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 100 },
    { well: 'A2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 110 },
    { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3000 },
    { well: 'B2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3100 },
  ] : [
    { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3200 },
    { well: 'A2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3400 },
    { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1000 },
    { well: 'B2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1050 },
  ];
  const saved = await store.create({ envelope: { recordId, schemaId: BASE + 'measurement.schema.yaml', payload: { kind: 'measurement', recordId, title: 'ROS read', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'), data } } });
  expect(saved.success, JSON.stringify(saved.validation?.errors ?? saved.error)).toBe(true);
}

const revisionsOf = async (sourceId: string) => (await store.list({ kind: 'record-revision' }))
  .filter(record => object(record.payload).sourceRecordId === sourceId)
  .map(record => record.recordId);

describe('ControlEvidenceService — native EVD-* publication', () => {
  it('publishes a supports EVD-* with exact REV- pins on every raw-readout source and validates under Ajv + lint', async () => {
    await seedMeasurement();
    await designatePositive('vehicle_control', 'none', ['B1', 'B2']);
    const { assignmentId, payload } = await designatePositive('positive_control', 'increase', ['A1', 'A2']);
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    const result = await service.publish({ requestId: 'publish-1', observable: rawObservable(), assignmentId,
      sourceVersions: { [assignmentId]: contentHash(payload) } });
    expect(result.success).toBe(true);
    expect(result.assessment).toBe('supports');
    const evidence = (await store.get(result.evidenceId))!;
    expect(await store.validate(evidence)).toMatchObject({ valid: true });
    expect(await store.lint(evidence)).toMatchObject({ valid: true });
    const p = object(evidence.payload);
    expect(p.assessment).toBe('supports');
    const stance = p.supports as Array<Record<string, unknown>>;
    expect(stance).toHaveLength(1);
    expect(object(stance[0]!).id).toBe(String(object(payload.generated_assertion_ref).id));
    // Every source carries an exact REV- pin that resolves to the pinned snapshot.
    const sources = p.sources as Array<Record<string, unknown>>;
    expect(sources.length).toBeGreaterThanOrEqual(3);
    for (const source of sources) {
      const rev = object(object(source.ref).revisionRef);
      expect(rev.id).toMatch(/^REV-/);
      const revision = object((await store.get(String(rev.id)))!.payload);
      expect(revision.kind).toBe('record-revision');
      expect(contentHash(revision.snapshot)).toBe(revision.contentHash);
    }
    const sourceIds = sources.map(source => object(source.ref).id).sort();
    // raw-readout sources: MCTX + readout-def + measurement + WRA + CTX/ASN as applicable.
    expect(sourceIds).toContain('MCTX-FLUO');
    expect(sourceIds).toContain('RDEF-FLUO-644-665');
    expect(sourceIds).toContain('MSR-FLUO-1');
    expect(sourceIds).toContain(assignmentId);
    // The context arm of the lint floor is satisfied (CTX or MCTX source).
    expect(sources.some(source => ['context', 'measurement_context'].includes(String(source.type)))).toBe(true);
    expect(object(p.quality).controlEvaluation).toBe(true);
  });

  it('keeps a refutes verdict durable as evidence (never filtered)', async () => {
    await seedMeasurement('MSR-FLUO-2', true); // subject BELOW vehicle → refutes
    await designatePositive('vehicle_control', 'none', ['B1', 'B2']);
    const { assignmentId, payload } = await designatePositive('positive_control', 'increase', ['A1', 'A2']);
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    const result = await service.publish({ requestId: 'publish-refutes', observable: rawObservable(), assignmentId,
      sourceVersions: { [assignmentId]: contentHash(payload) } });
    expect(result.assessment).toBe('refutes');
    const evidence = (await store.get(result.evidenceId))!;
    const p = object(evidence.payload);
    expect(p.refutes).toHaveLength(1);
    expect(p.supports).toBeUndefined();
    expect(p.assessment).toBe('refutes');
    expect(await store.lint(evidence)).toMatchObject({ valid: true });
    // Durable: an inconclusive assessment maps to assesses, and the record survives.
    expect((await store.list({ kind: 'evidence' })).map(record => record.recordId)).toContain(result.evidenceId);
  });

  it('refuses a stale source with 409 and writes nothing', async () => {
    await seedMeasurement();
    await designatePositive('vehicle_control', 'none', ['B1', 'B2']);
    const { assignmentId, payload } = await designatePositive('positive_control', 'increase', ['A1', 'A2']);
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    // Mutate the measurement after the preview hash was taken.
    const before = await store.list();
    const measurement = (await store.get('MSR-FLUO-1'))!;
    const updated = await store.update({ envelope: { ...measurement, payload: { ...object(measurement.payload), title: 'Changed read' } } });
    expect(updated.success).toBe(true);
    await expect(service.publish({ requestId: 'publish-stale', observable: rawObservable(), assignmentId,
      sourceVersions: { 'MSR-FLUO-1': contentHash(measurement.payload), [assignmentId]: contentHash(payload) } }))
      .rejects.toMatchObject({ code: 'STALE_SOURCE', status: 409 });
    expect((await store.list({ kind: 'evidence' }))).toHaveLength(0);
    expect(await store.list()).toHaveLength(before.length);
  });

  it('is idempotent: a duplicate save reconciles by request hash, a changed request 409s', async () => {
    await seedMeasurement();
    await designatePositive('vehicle_control', 'none', ['B1', 'B2']);
    const { assignmentId, payload } = await designatePositive('positive_control', 'increase', ['A1', 'A2']);
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    const request = { requestId: 'publish-once', observable: rawObservable(), assignmentId, sourceVersions: { [assignmentId]: contentHash(payload) } };
    const first = await service.publish(request);
    const count = (await store.list()).length;
    // Same request from a NEW service instance (fresh reconciliation path).
    const second = await new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath }).publish(request);
    expect(second.evidenceId).toBe(first.evidenceId);
    expect(second.created).toBe(false);
    expect((await store.list()).length).toBe(count);
    // Same requestId, different observable → REQUEST_CHANGED.
    await expect(service.publish({ ...request, observable: { kind: 'raw-readout', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'), readoutDefRef: ref('RDEF-OTHER', 'readout-definition') } }))
      .rejects.toMatchObject({ code: 'REQUEST_CHANGED', status: 409 });
  });

  it('enforces actor ACL on the sources and mints owner policies per record', async () => {
    await seedMeasurement();
    const ownershipPolicyService = new OwnershipPolicyService(store);
    const authorizationService = new AuthorizationService(store, ownershipPolicyService);
    // Designate WITH the authorization service so the WRA carries an owner policy.
    const input: RoleDesignation = { requestId: 'req-acl-veh', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      subjectRefs: [ref('PLATE-FLUO#B1', 'well-selection'), ref('PLATE-FLUO#B2', 'well-selection')],
      groupName: 'Vehicle group', roleFamily: 'control', roleType: 'vehicle_control', expectedBehavior: 'none',
      readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') };
    await new RoleAssignmentService({ store, authorizationService }, 'USR-SCIENTIST').accept(input);
    const second: RoleDesignation = { ...input, requestId: 'req-acl-pos', subjectRefs: [ref('PLATE-FLUO#A1', 'well-selection'), ref('PLATE-FLUO#A2', 'well-selection')], groupName: 'Subject group', roleType: 'positive_control', expectedBehavior: 'increase' };
    const posSaved = await new RoleAssignmentService({ store, authorizationService }, 'USR-SCIENTIST').accept(second);
    const assignmentId = posSaved.assignmentId;
    const assignmentRecord = (await store.get(assignmentId))!;
    const payload = object(assignmentRecord.payload);
    // Stamp a creator-private owner policy on the declaration through the
    // ordinary ACL surface (same record shape ensureOwnerPolicy mints), so
    // ACL enforcement has a declared policy to apply.
    const policyId = `ACL-${assignmentId.replace(/[^A-Za-z0-9_-]/g, '-').toUpperCase()}`;
    if (!(await store.get(policyId))) {
      const policy = await store.create({ envelope: { recordId: policyId, schemaId: 'https://computable-lab.com/schema/computable-lab/access-policy.schema.yaml', payload: {
        kind: 'access-policy', recordId: policyId,
        resourceRef: { kind: 'record', id: assignmentId, type: 'well-role-assignment', label: assignmentId },
        visibility: 'private', ownerUserId: 'USR-SCIENTIST', grants: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      } }, message: 'Test owner policy' });
      expect(policy.success, JSON.stringify(policy.validation?.errors ?? policy.error)).toBe(true);
    }
    // The scientist owns everything (createdBy USR-SCIENTIST). A different
    // user with no grants cannot read the private WRA → 403.
    const outsider = new ControlEvidenceService({ store, authorizationService } as never, 'USR-OUTSIDER', { policyPath });
    // ACL is enforced on every source read: the outsider cannot even PREVIEW
    // the privately-owned declaration, let alone publish it.
    await expect(outsider.preview({ observable: rawObservable(), assignmentId }))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
    await expect(outsider.publish({ requestId: 'publish-acl', observable: rawObservable(), assignmentId,
      sourceVersions: { [assignmentId]: contentHash(payload) } }))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED', status: 403 });
    // The owner publishes fine and every written record gets an owner policy.
    const owner = new ControlEvidenceService({ store, authorizationService } as never, 'USR-SCIENTIST', { policyPath });
    const result = await owner.publish({ requestId: 'publish-owner', observable: rawObservable(), assignmentId,
      sourceVersions: { [assignmentId]: contentHash(payload) } });
    const policies = (await store.list({ kind: 'access-policy' })).map(record => object(record.payload));
    expect(policies.some(policy => object(policy.resourceRef).id === result.evidenceId)).toBe(true);
  });

  it('pins exact revisions for an analysis-artifact source (ANR-* + AOA-*)', async () => {
    // The same pluggable boundary the M1 contract test proves: an
    // analysis-artifact evaluator registered through the registry.
    const dispose = registerControlEvaluator('gated-count-fixture', async (input) => {
      const observable = input.observable;
      if (observable.kind !== 'analysis-artifact') throw new Error('analysis-artifact only');
      return {
        observable, channelKey: observable.artifactRef.id, evaluator: 'gated-count-fixture',
        ...(input.assignment ? { assignment: { kind: 'record' as const, id: input.assignment.recordId, type: 'well-role-assignment' } } : {}),
        ...(input.assertionRef ? { assertionRef: input.assertionRef } : {}),
        subjects: [observable.selector?.gateId ?? 'gate'], foldChange: null, delta: null,
        missingWells: [], coverage: null, assessment: 'supports' as const,
        diagnostic: 'fixture gated count within the declared range',
        sourcePins: [observable.analysisRunRef, observable.artifactRef],
      };
    });
    const { assignmentId, payload } = await designatePositive();
    await store.create({ envelope: { recordId: 'ANREV-1', schemaId: BASE + 'analysis-revision.schema.yaml', payload: { kind: 'analysis-revision', id: 'ANREV-1', title: 'Method', status: 'approved' } } });
    await store.create({ envelope: { recordId: 'ANR-1', schemaId: BASE + 'analysis-run.schema.yaml', payload: { kind: 'analysis-run', id: 'ANR-1', title: 'Run', status: 'succeeded', revisionRef: ref('ANREV-1', 'analysis-revision') } } });
    await store.create({ envelope: { recordId: 'AOA-1', schemaId: BASE + 'analysis-output-artifact.schema.yaml', payload: { kind: 'analysis-output-artifact', id: 'AOA-1', title: 'Counts', name: 'gated_counts', runRef: ref('ANR-1', 'analysis-run'), dataKind: 'metric', inlineValue: { gated: { count: 42 }, expectedMinGated: 10 } } } });
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    const observable: Observable = { kind: 'analysis-artifact', analysisRunRef: ref('ANR-1', 'analysis-run'), artifactRef: ref('AOA-1', 'analysis-output-artifact'), selector: { gateId: 'GATE-1' } };
    const result = await service.publish({ requestId: 'publish-artifact', observable, assignmentId,
      sourceVersions: { [assignmentId]: contentHash(payload) } });
    expect(result.success).toBe(true);
    const evidence = (await store.get(result.evidenceId))!;
    expect(await store.validate(evidence)).toMatchObject({ valid: true });
    const sources = object(evidence.payload).sources as Array<Record<string, unknown>>;
    const sourceIds = sources.map(source => object(source.ref).id);
    expect(sourceIds).toContain('ANR-1');
    expect(sourceIds).toContain('AOA-1');
    for (const source of sources) {
      expect(object(object(source.ref).revisionRef).id).toMatch(/^REV-/);
    }
    expect(await revisionsOf('ANR-1')).not.toHaveLength(0);
    expect(await revisionsOf('AOA-1')).not.toHaveLength(0);
    dispose();
  });

  it('preview performs zero writes and reports current source versions', async () => {
    await seedMeasurement();
    await designatePositive('vehicle_control', 'none', ['B1', 'B2']);
    const { assignmentId, payload } = await designatePositive('positive_control', 'increase', ['A1', 'A2']);
    const service = new ControlEvidenceService({ store }, 'USR-SCIENTIST', { policyPath });
    const before = await store.list();
    const preview = await service.preview({ observable: rawObservable(), assignmentId });
    expect(await store.list()).toEqual(before);
    expect(preview.evaluation.assessment).toBe('supports');
    expect(preview.versions[assignmentId]).toBe(contentHash(payload));
    expect(preview.versions['MCTX-FLUO']).toMatch(/^[a-f0-9]{64}$/);
  });
});