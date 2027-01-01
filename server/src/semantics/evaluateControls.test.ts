/**
 * Controls Plan 2 (M1) — the modality-agnostic Observable evaluation
 * boundary: typed Observable union, evaluator registry, scalar-comparator
 * policy-from-data law, null-CV law, per-channel isolation, and the
 * fixture-only analysis-artifact contract test.
 *
 * Coverage (approved plan):
 *  (a) passing ROS positive control on Fluo 644/665 → supports
 *  (b) failing enzymatic control on Abs 620 nm → refutes
 *  (c) missing comparator/channel → inconclusive (never supports)
 *  (d) two channels on the same wells evaluate independently
 *  (e) an analysis-artifact fixture emits a valid EVD-* through the same
 *      interface (the publication half is proven in ControlEvidenceService)
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
import { contentHash } from '../revisions/RecordRevisionService.js';
import {
  computeStats,
  defaultScalarComparatorPolicyPath,
  evaluateControls,
  loadScalarComparatorPolicy,
  registerControlEvaluator,
  registeredEvaluatorKinds,
  type Observable,
} from './evaluateControls.js';
import { ControlEvidenceService } from './ControlEvidenceService.js';
import type { RoleDesignation } from './RoleAssignmentService.js';
import { RoleAssignmentService } from './RoleAssignmentService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
let policyPath: string;

const FLUO_CONTEXT = { kind: 'measurement-context', id: 'MCTX-FLUO', name: 'ROS fluorescence',
  source_ref: ref('PLATE-FLUO', 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
  readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition'), ref('RDEF-FLUO-350-461', 'readout-definition')] };
const ABS_CONTEXT = { kind: 'measurement-context', id: 'MCTX-ABS', name: 'Enzyme absorbance',
  source_ref: ref('PLATE-ABS', 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
  readout_def_refs: [ref('RDEF-ABS-620', 'readout-definition')] };

const rawObservable = (contextId: string, readoutId: string): Observable => ({
  kind: 'raw-readout', measurementContextRef: ref(contextId, 'measurement-context'), readoutDefRef: ref(readoutId, 'readout-definition'),
});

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

async function seedMeasurement(payload: Record<string, unknown>) {
  const created = await store.create({ envelope: { recordId: String(payload.recordId), schemaId: BASE + 'measurement.schema.yaml', payload } });
  expect(created.success, JSON.stringify(created.validation?.errors ?? created.lint?.violations ?? created.error)).toBe(true);
}

async function designate(input: RoleDesignation & { actor?: string }) {
  const { actor, ...designation } = input;
  return new RoleAssignmentService({ store }, actor ?? 'USR-scientist').accept(designation);
}

async function resetStore() {
  root = await mkdtemp(join(tmpdir(), 'cl-evaluate-controls-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  for (const context of [FLUO_CONTEXT, ABS_CONTEXT]) {
    const saved = await store.create({ envelope: { recordId: context.id, schemaId: BASE + 'measurement-context.schema.yaml', payload: context } });
    expect(saved.success).toBe(true);
  }
}

const designation = (over: Partial<RoleDesignation> = {}): RoleDesignation => ({
  requestId: 'req-pos', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
  subjectRefs: [ref('PLATE-FLUO#A1', 'well-selection'), ref('PLATE-FLUO#A2', 'well-selection')],
  groupName: 'ROS positive', roleFamily: 'control', roleType: 'positive_control', expectedBehavior: 'increase',
  readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition'),
  ...over,
});

describe('scalar-comparator evaluation boundary (raw-readout)', () => {
  it('(a) a passing ROS positive control on Fluo 644/665 evaluates supports', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    const pos = await designate(designation());
    const veh = await designate(designation({ requestId: 'req-veh', subjectRefs: [ref('PLATE-FLUO#B1', 'well-selection'), ref('PLATE-FLUO#B2', 'well-selection')], groupName: 'Vehicle', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') }));
    const rows = [
      { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3200 },
      { well: 'A2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3400 },
      { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1000 },
      { well: 'B2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1050 },
      // Channel 2 noise on the SAME wells must never leak into this verdict.
      { well: 'A1', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 999999 },
    ];
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-1', title: 'ROS read', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'), data: rows });
    const result = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: pos.assignmentId }, { store, policyPath });
    expect(result.assessment).toBe('supports');
    expect(result.evaluator).toBe('scalar-comparator');
    expect(result.subject?.n).toBe(2);
    expect(result.comparator?.roleType).toBe('vehicle_control');
    expect(result.comparator?.assignmentId).toBe(veh.assignmentId);
    expect(result.foldChange).toBeCloseTo(3.3 / 1.025, 5);
    expect(result.delta).toBeCloseTo(3300 - 1025, 5);
    expect(result.channelKey).toBe('RDEF-FLUO-644-665');
  });

  it('(b) a failing enzymatic control on Abs 620 nm evaluates refutes', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    const control = await designate({ requestId: 'req-enz', measurementContextRef: ref('MCTX-ABS', 'measurement-context'),
      subjectRefs: [ref('PLATE-ABS#B1', 'well-selection'), ref('PLATE-ABS#B2', 'well-selection')],
      groupName: 'Enzyme positive', roleFamily: 'control', roleType: 'positive_control', expectedBehavior: 'increase' });
    await designate({ requestId: 'req-enz-veh', measurementContextRef: ref('MCTX-ABS', 'measurement-context'),
      subjectRefs: [ref('PLATE-ABS#C1', 'well-selection')], groupName: 'Vehicle', roleFamily: 'control', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-ABS-620', 'readout-definition') });
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-ABS-1', title: 'Abs read', assayType: 'plate_reader', measurementContextRef: ref('MCTX-ABS', 'measurement-context'),
      data: [
        { well: 'B1', channelId: 'RDEF-ABS-620', metric: 'OD', value: 0.10 },
        { well: 'B2', channelId: 'RDEF-ABS-620', metric: 'OD', value: 0.11 },
        { well: 'C1', channelId: 'RDEF-ABS-620', metric: 'OD', value: 0.90 },
      ] });
    const result = await evaluateControls({ observable: rawObservable('MCTX-ABS', 'RDEF-ABS-620'), assignment: control.assignmentId }, { store, policyPath });
    expect(result.assessment).toBe('refutes');
    expect(result.foldChange).toBeLessThan(1);
    expect(result.diagnostic).toContain('expected increase');
  });

  it('(c) missing comparator, missing channel values, and missing expected_behavior are inconclusive — never supports', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    // (c1) no comparator declaration and no measurement → inconclusive.
    const lonely = await designate(designation({ requestId: 'req-lonely' }));
    const noMeasurement = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: lonely.assignmentId }, { store, policyPath });
    expect(noMeasurement.assessment).toBe('inconclusive');
    expect(noMeasurement.diagnostic).toMatch(/measurement/i);
    // (c2) measurement exists but the control's channel carries no values.
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-2', title: 'Wrong channel', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [{ well: 'A1', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 500 }, { well: 'B1', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 100 }] });
    const noChannel = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: lonely.assignmentId }, { store, policyPath });
    expect(noChannel.assessment).toBe('inconclusive');
    expect(noChannel.subject?.n ?? 0).toBe(0);
    // (c3) no expected_behavior recorded → inconclusive with explicit reason.
    const vague = await designate(designation({ requestId: 'req-vague', expectedBehavior: undefined }));
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-3', title: 'With data', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [{ well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 5000 }] });
    const noExpectation = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: vague.assignmentId }, { store, policyPath });
    expect(noExpectation.assessment).toBe('inconclusive');
    expect(noExpectation.diagnostic).toMatch(/expected response/i);
  });

  it('(c4) coverage below the declared minimum is inconclusive, never supports', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    const group = await designate(designation({ requestId: 'req-cov',
      subjectRefs: [ref('PLATE-FLUO#A1', 'well-selection'), ref('PLATE-FLUO#A2', 'well-selection'), ref('PLATE-FLUO#A3', 'well-selection'), ref('PLATE-FLUO#A4', 'well-selection')] }));
    await designate(designation({ requestId: 'req-cov-veh', subjectRefs: [ref('PLATE-FLUO#B1', 'well-selection')], groupName: 'Vehicle', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') }));
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-4', title: 'Partial read', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [
        { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 9000 },
        { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 100 },
      ] });
    const result = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: group.assignmentId }, { store, policyPath });
    expect(result.assessment).toBe('inconclusive');
    expect(result.coverage).toBe(0.25);
    expect(result.missingWells).toEqual(['A2', 'A3', 'A4']);
    expect(result.diagnostic).toMatch(/wells carry values/i);
  });

  it('(d) two channels on the same wells evaluate independently', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    // Same wells A1/A2 designated on BOTH channels with different roles.
    const ch1 = await designate(designation({ requestId: 'req-ch1' }));
    const ch2 = await designate(designation({ requestId: 'req-ch2', readoutDefRef: ref('RDEF-FLUO-350-461', 'readout-definition'),
      roleType: 'positive_control', expectedBehavior: 'increase' }));
    await designate(designation({ requestId: 'req-ch1-veh', subjectRefs: [ref('PLATE-FLUO#B1', 'well-selection')], groupName: 'Vehicle ch1', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') }));
    await designate(designation({ requestId: 'req-ch2-veh', readoutDefRef: ref('RDEF-FLUO-350-461', 'readout-definition'),
      subjectRefs: [ref('PLATE-FLUO#C1', 'well-selection')], groupName: 'Vehicle ch2', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-350-461', 'readout-definition') }));
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-5', title: 'Two channels', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [
        // Channel 1: subject high over its vehicle → supports.
        { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 4000 },
        { well: 'A2', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 4200 },
        { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1000 },
        // Channel 2: same wells, subject BELOW its vehicle → refutes.
        { well: 'A1', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 50 },
        { well: 'A2', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 60 },
        { well: 'C1', channelId: 'RDEF-FLUO-350-461', metric: 'RFU', value: 2000 },
      ] });
    const first = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: ch1.assignmentId }, { store, policyPath });
    const second = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-350-461'), assignment: ch2.assignmentId }, { store, policyPath });
    expect(first.assessment).toBe('supports');
    expect(second.assessment).toBe('refutes');
    expect(first.channelKey).toBe('RDEF-FLUO-644-665');
    expect(second.channelKey).toBe('RDEF-FLUO-350-461');
    // Channel isolation: no comparator or value ever crossed channels.
    expect(first.comparator?.channelKey).toBe('RDEF-FLUO-644-665');
    expect(second.comparator?.channelKey).toBe('RDEF-FLUO-350-461');
    expect(first.comparator?.stats.n).toBe(1);
    expect(second.comparator?.stats.n).toBe(1);
  });

  it('(d2) an explicit comparator overrides the data-declared preference chain', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    const subject = await designate(designation({ requestId: 'req-x-subj' }));
    await designate(designation({ requestId: 'req-x-veh', subjectRefs: [ref('PLATE-FLUO#B1', 'well-selection')], groupName: 'Vehicle', roleType: 'vehicle_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') }));
    const negative = await designate(designation({ requestId: 'req-x-neg', subjectRefs: [ref('PLATE-FLUO#C1', 'well-selection')], groupName: 'Negative', roleType: 'negative_control', expectedBehavior: 'none', readoutDefRef: ref('RDEF-FLUO-644-665', 'readout-definition') }));
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-6', title: 'Chain', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [
        { well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 3000 },
        { well: 'B1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 1000 },
        { well: 'C1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 250 },
      ] });
    const withVehicle = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: subject.assignmentId }, { store, policyPath });
    const withNegative = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: subject.assignmentId, comparatorAssignmentId: negative.assignmentId }, { store, policyPath });
    expect(withVehicle.comparator?.roleType).toBe('vehicle_control');
    expect(withNegative.comparator?.roleType).toBe('negative_control');
    expect(withNegative.foldChange).toBeCloseTo(12, 5);
  });
});

describe('statistics and policy laws', () => {
  it('never fabricates CV: null when n < 2 or the mean is 0', () => {
    expect(computeStats([])).toMatchObject({ n: 0, sd: null, cvPercent: null, min: null, max: null });
    expect(computeStats([5])).toMatchObject({ n: 1, sd: null, cvPercent: null });
    expect(computeStats([0, 0])).toMatchObject({ n: 2, mean: 0, sd: 0, cvPercent: null });
    const stats = computeStats([100, 110, 90]);
    expect(stats.cvPercent).not.toBeNull();
    expect(stats.cvPercent!).toBeCloseTo(10 / 100 * 100, 5);
  });

  it('loads the declared policy from DATA and refuses malformed data', async () => {
    await resetStore();
    const policy = loadScalarComparatorPolicy(defaultScalarComparatorPolicyPath());
    expect(policy?.comparatorPreference).toEqual(['vehicle_control', 'negative_control', 'blank']);
    expect(policy?.minChannelCoverage).toBeGreaterThan(0);
    expect(Object.keys(policy?.rules ?? {})).toContain('increase');
    const broken = join(root, 'broken-policy.yaml');
    await writeFile(broken, 'policyVersion: 1\ncomparatorPreference: not-a-list\nminChannelCoverage: 0.5\n');
    expect(() => loadScalarComparatorPolicy(broken)).toThrow(/comparatorPreference/);
  });

  it('an absent policy file is LOUD off — every evaluation inconclusive', async () => {
    await resetStore();
    const pos = await designate(designation());
    await seedMeasurement({ kind: 'measurement', recordId: 'MSR-FLUO-7', title: 'Data', assayType: 'plate_reader', measurementContextRef: ref('MCTX-FLUO', 'measurement-context'),
      data: [{ well: 'A1', channelId: 'RDEF-FLUO-644-665', metric: 'RFU', value: 9000 }] });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await evaluateControls({ observable: rawObservable('MCTX-FLUO', 'RDEF-FLUO-644-665'), assignment: pos.assignmentId }, { store, policyPath: join(root, 'absent.yaml') });
    expect(result.assessment).toBe('inconclusive');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('(e) analysis-artifact fixture through the same interface', () => {
  it('registers a fixture evaluator and publishes a valid EVD-* through ControlEvidenceService', async () => {
    await resetStore();
    policyPath = defaultScalarComparatorPolicyPath();
    expect(registeredEvaluatorKinds()).toContain('scalar-comparator');
    const dispose = registerControlEvaluator('gated-count-fixture', async (input, deps) => {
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
    // Declared control + generated CTX/ASN to pin.
    const saved = await designate(designation({ requestId: 'req-artifact' }));
    const assignmentId = saved.assignmentId;
    const assignment = (await store.get(assignmentId))!;
    const assertionRef = object(object(assignment.payload).generated_assertion_ref);
    await store.create({ envelope: { recordId: 'ANREV-1', schemaId: BASE + 'analysis-revision.schema.yaml', payload: { kind: 'analysis-revision', id: 'ANREV-1', title: 'Gated count method', status: 'approved' } } });
    const anr = await store.create({ envelope: { recordId: 'ANR-1', schemaId: BASE + 'analysis-run.schema.yaml', payload: { kind: 'analysis-run', id: 'ANR-1', title: 'Gated count run', status: 'succeeded', revisionRef: ref('ANREV-1', 'analysis-revision') } } });
    expect(anr.success, JSON.stringify(anr.validation?.errors ?? anr.error)).toBe(true);
    const aoa = await store.create({ envelope: { recordId: 'AOA-1', schemaId: BASE + 'analysis-output-artifact.schema.yaml', payload: { kind: 'analysis-output-artifact', id: 'AOA-1', title: 'Gated counts', name: 'gated_counts', runRef: ref('ANR-1', 'analysis-run'), dataKind: 'metric', inlineValue: { gated: { count: 42 }, expectedMinGated: 10 } } } });
    expect(aoa.success, JSON.stringify(aoa.validation?.errors ?? aoa.error)).toBe(true);
    const observable: Observable = { kind: 'analysis-artifact', analysisRunRef: ref('ANR-1', 'analysis-run'), artifactRef: ref('AOA-1', 'analysis-output-artifact'), selector: { gateId: 'GATE-LYM' } };
    const service = new ControlEvidenceService({ store }, 'USR-scientist', { policyPath });
    const result = await service.publish({ requestId: 'publish-artifact', observable, assignmentId, sourceVersions: { [assignmentId]: contentHash(assignment.payload) } });
    expect(result.success).toBe(true);
    const evidence = (await store.get(result.evidenceId))!;
    // Saved through the ordinary Ajv + lint authority (store.create inside
    // publish already enforced both; assert the record itself).
    expect(await store.validate(evidence)).toMatchObject({ valid: true });
    expect(await store.lint(evidence)).toMatchObject({ valid: true });
    expect(object(evidence.payload).assessment).toBe('supports');
    expect(object(object(evidence.payload).quality).evaluator).toBe('gated-count-fixture');
    dispose();
  });
});

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}


afterEach(async () => { vi.restoreAllMocks(); if (root) await rm(root, { recursive: true, force: true }); });