/**
 * Controls & QMS Plan 5 (M2) — AuditorPacketService.
 *
 * Covers the plan's M2 test matrix:
 *  - complete assembly across PASSING + FAILING controls (both verdicts in
 *    the packet), material provenance chains (Concept → Instance → Aliquot,
 *    never collapsed), CAL- pins, TRR-/competency records, SIG- with signer +
 *    timestamp + explicit meaning, append-only EVT- entries, linked DEV-*;
 *  - hash/revision consistency: deterministic re-emission (same content hash,
 *    YAML round-trip stable);
 *  - ACL enforcement: forbidden records are absent with NO id/title leak;
 *  - zero-write proof: a store spy sees no create/update during build +
 *    render (the export path has no write surface at all).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { loadAllSchemas } from '../schema/SchemaLoader.js';
import { createSchemaRegistry } from '../schema/SchemaRegistry.js';
import { createValidator } from '../validation/AjvValidator.js';
import { createLintEngine } from '../lint/LintEngine.js';
import { loadAllLintSpecs } from '../lint/LintSpecLoader.js';
import { createLocalRepoAdapter } from '../repo/LocalRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import type { RecordStore, RecordEnvelope } from '../store/types.js';
import { contentHash, object } from '../revisions/RecordRevisionService.js';
import { AuditorPacketService, type AuditorPacket } from './AuditorPacketService.js';
import { DeviationDrafter } from '../semantics/DeviationDrafter.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
let writeCount: { create: number; update: number };

async function seed(id: string, schema: string, payload: Record<string, unknown>): Promise<void> {
  const saved = await store.create({ envelope: { recordId: id, schemaId: BASE + schema + '.schema.yaml', payload } });
  expect(saved.success, JSON.stringify(saved.validation?.errors ?? saved.lint?.violations ?? saved.error)).toBe(true);
}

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
  root = await mkdtemp(join(tmpdir(), 'cl-auditor-packet-'));
  const backing = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  writeCount = { create: 0, update: 0 };
  store = new Proxy(backing, {
    get(target, prop, receiver) {
      if (prop === 'create') return async (options: Parameters<RecordStore['create']>[0]) => { writeCount.create += 1; return target.create(options); };
      if (prop === 'update') return async (options: Parameters<RecordStore['update']>[0]) => { writeCount.update += 1; return target.update(options); };
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as RecordStore;

  // The run + its scope: measurement context (source = the run), equipment,
  // observable-bound control assignment, assertion, PASSING + FAILING
  // evidence, measurement, material chain (Concept ← Instance ← Aliquot).
  await seed('RUN-PACKET-1', 'run', { kind: 'run', recordId: 'RUN-PACKET-1', status: 'completed', title: 'Packet proof run' });
  await seed('MCTX-PACKET-1', 'measurement-context', {
    kind: 'measurement-context', id: 'MCTX-PACKET-1', name: 'ROS fluorescence',
    source_ref: ref('RUN-PACKET-1', 'run'), equipment_ref: ref('EQP-PACKET-1', 'equipment'),
    readout_def_refs: [ref('RDEF-PACKET-1', 'readout-definition')],
  });
  await seed('WRA-PACKET-1', 'well-role-assignment', {
    kind: 'well-role-assignment', id: 'WRA-PACKET-1',
    measurement_context_ref: ref('MCTX-PACKET-1', 'measurement-context'),
    subject_refs: [ref('PLATE-PACKET#A1', 'well-selection')],
    role_family: 'control', role_type: 'positive_control',
  });
  await seed('ASN-PACKET-1', 'assertion', {
    kind: 'assertion', id: 'ASN-PACKET-1', scope: 'single_context',
    statement: 'Rotenone produces ROS in viable cells under this context.',
    context_refs: [ref('MCTX-PACKET-1', 'measurement-context')],
  });
  const evidenceSources = [
    { type: 'measurement_context', ref: ref('MCTX-PACKET-1', 'measurement-context') },
    { type: 'result', ref: ref('MSR-PACKET-1', 'measurement') },
  ];
  await seed('EVD-PACKET-OK-1', 'evidence', {
    kind: 'evidence', id: 'EVD-PACKET-OK-1', supports: [ref('ASN-PACKET-1', 'assertion')],
    assessment: 'supports', status: 'active', sources: evidenceSources,
    quality: { evaluator: 'USR-SCI-1', controlEvaluation: true }, evaluated_at: '2026-12-01T00:00:00.000Z', createdBy: 'USR-SCI-1',
  });
  await seed('EVD-PACKET-FAIL-1', 'evidence', {
    kind: 'evidence', id: 'EVD-PACKET-FAIL-1', refutes: [ref('ASN-PACKET-1', 'assertion')],
    assessment: 'refutes', status: 'active', sources: evidenceSources,
    quality: { evaluator: 'USR-SCI-1', controlEvaluation: true, diagnostic: 'positive-control signal absent' },
    evaluated_at: '2026-12-01T00:00:00.000Z', createdBy: 'USR-SCI-1',
  });
  await seed('MSR-PACKET-1', 'measurement', {
    kind: 'measurement', recordId: 'MSR-PACKET-1', title: 'Read 1', assayType: 'plate_reader',
    sourceRunRef: ref('RUN-PACKET-1', 'run'), measurementContextRef: ref('MCTX-PACKET-1', 'measurement-context'),
    materialRef: { ...ref('ALIQ-PACKET-1', 'aliquot') },
  });
  await seed('MAT-PACKET-1', 'material', { kind: 'material', id: 'MAT-PACKET-1', name: 'Rotenone', domain: 'chemical' });
  await seed('MATINST-PACKET-1', 'material-instance', { kind: 'material-instance', id: 'MATINST-PACKET-1', name: 'Rotenone stock 10mM', material_ref: ref('MAT-PACKET-1', 'material') });
  await seed('ALIQ-PACKET-1', 'aliquot', { kind: 'aliquot', id: 'ALIQ-PACKET-1', name: 'Aliquot 1', parent_material_instance_ref: ref('MATINST-PACKET-1', 'material-instance') });
  await seed('CAL-PACKET-1', 'calibration-record', {
    kind: 'calibration-record', id: 'CAL-PACKET-1', equipmentRef: ref('EQP-PACKET-1', 'equipment'),
    performedAt: '2026-11-01T00:00:00.000Z', dueAt: '2027-11-01T00:00:00.000Z', status: 'pass',
  });
  await seed('TRR-PACKET-1', 'training-record', {
    kind: 'training-record', id: 'TRR-PACKET-1',
    personRef: ref('USR-SCI-1', 'person'),
    trainingMaterialRef: ref('DOC-PACKET-1', 'controlled-document'),
    status: 'passed', completedAt: '2026-10-01T00:00:00.000Z',
  });
  await seed('AUTH-PACKET-1', 'competency-authorization', {
    kind: 'competency-authorization', id: 'AUTH-PACKET-1',
    personRef: ref('USR-SCI-1', 'person'), effectiveAt: '2026-10-02T00:00:00.000Z', status: 'active',
    basis: { trainingRecordRefs: [ref('TRR-PACKET-1', 'training-record')] },
    scope: { equipmentRefs: [ref('EQP-PACKET-1', 'equipment')] },
  });
  await seed('EVT-PACKET-1', 'audit-event', {
    kind: 'audit-event', recordId: 'EVT-PACKET-1', actor: 'USR-SCI-1', action: 'record_created',
    subjectType: 'run', subjectId: 'RUN-PACKET-1', occurredAt: '2026-12-01T00:00:00.000Z',
  });
  writeCount = { create: 0, update: 0 };
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

/** Allow-list ACL: everything readable except the named ids. */
function aclService(forbidden: string[] = []) {
  const denied = new Set(forbidden);
  return {
    canAccess: async (_userId: string, _action: 'read', record: RecordEnvelope) => !denied.has(record.recordId),
  };
}

function service(forbidden: string[] = []): AuditorPacketService {
  return new AuditorPacketService({ store, authorizationService: aclService(forbidden), actor: 'USR-SCI-1' });
}

describe('AuditorPacketService — assembly', () => {
  it('assembles the complete packet across passing + failing controls, materials, CAL, TRR/AUTH, SIG, EVT and linked DEV', async () => {
    // The linked deviation is created through the REAL drafter (integration).
    const accepted = await new DeviationDrafter({ store }, 'USR-SCI-1', { getPolicySettings: () => ({ deviationDrafting: 'allow' }) })
      .accept({ evidenceId: 'EVD-PACKET-FAIL-1', requestId: 'req-packet' });
    // A signature bound to the deviation (signer + timestamp + explicit meaning).
    const deviation = (await store.get(accepted.deviationId))!;
    await seed('SIG-PACKET-1', 'signature', {
      kind: 'signature', recordId: 'SIG-PACKET-1', signedBy: 'USR-QA-1', action: 'deviation_closed',
      meaning: { code: 'deviation_closed', statement: 'Deviation closed — independent disposition.' },
      subject: { recordId: accepted.deviationId, revisionRef: { kind: 'record', type: 'record-revision', id: 'REV-00000000000000000000000000000000' }, contentHash: contentHash(deviation.payload) },
      signedAt: '2026-12-02T00:00:00.000Z', authentication: { method: 'password_reauthentication' },
    });

    const packet = await service().build('RUN-PACKET-1');
    expect(packet).toBeTruthy();
    const s = packet!.sections;
    expect(packet!.runId).toBe('RUN-PACKET-1');
    expect(packet!.kind).toBe('auditor-packet');
    expect(packet!.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(packet!.packetId).toMatch(/^PKT-[A-F0-9]{16}$/);

    // Run + event-graph slots; existing revision pins are LISTED for the run.
    expect(s.run?.recordId).toBe('RUN-PACKET-1');
    // Both verdicts — passing AND failing.
    expect(s.evidence.map(e => e.recordId)).toEqual(['EVD-PACKET-FAIL-1', 'EVD-PACKET-OK-1']);
    expect(s.evidence[0]!.payload?.assessment).toBe('refutes');
    expect(s.evidence[1]!.payload?.assessment).toBe('supports');
    // Observable-bound control assignment + the assertion it stands on.
    expect(s.controlAssignments.map(a => a.recordId)).toContain('WRA-PACKET-1');
    expect(s.assertions.map(a => a.recordId)).toContain('ASN-PACKET-1');
    // Material provenance: every layer present, never collapsed.
    expect(s.materials.map(m => m.recordId)).toEqual(['ALIQ-PACKET-1', 'MAT-PACKET-1', 'MATINST-PACKET-1']);
    expect(s.materials.find(m => m.recordId === 'ALIQ-PACKET-1')!.kind).toBe('aliquot');
    expect(s.materials.find(m => m.recordId === 'MATINST-PACKET-1')!.kind).toBe('material-instance');
    expect(s.materials.find(m => m.recordId === 'MAT-PACKET-1')!.kind).toBe('material');
    // Calibration pin + training/competency (AUTH via equipment scope, TRR via basis expansion).
    expect(s.calibration.map(c => c.recordId)).toContain('CAL-PACKET-1');
    expect(s.training.map(t => t.recordId)).toEqual(['AUTH-PACKET-1', 'TRR-PACKET-1']);
    // Signature with signer + timestamp + explicit meaning.
    expect(s.signatures.map(g => g.recordId)).toEqual(['SIG-PACKET-1']);
    expect(object(s.signatures[0]!.payload).signedBy).toBe('USR-QA-1');
    expect(object(object(s.signatures[0]!.payload).meaning).code).toBe('deviation_closed');
    // Append-only audit event.
    expect(s.auditEvents.map(e => e.recordId)).toEqual(['EVT-PACKET-1']);
    // The linked DEV-* (created through the real drafter).
    expect(s.deviations.map(d => d.recordId)).toEqual([accepted.deviationId]);
    expect(object(s.deviations[0]!.payload).disposition).toBe('investigate');

    // Markdown renders the judgment content.
    const md = AuditorPacketService.toMarkdown(packet!);
    expect(md).toContain('assessment: **refutes**');
    expect(md).toContain('USR-QA-1');
    expect(md).toContain('deviation_closed');
    expect(md).toContain(accepted.deviationId);
    expect(md).toContain('CAL-PACKET-1');
    // YAML renders deterministically and round-trips.
    const yamlText = AuditorPacketService.toYaml(packet!);
    const reparsed = parseYaml(yamlText) as { kind: string; contentHash: string };
    expect(reparsed.kind).toBe('auditor-packet');
    expect(reparsed.contentHash).toBe(packet!.contentHash);
  }, 60000);

  it('re-emission is deterministic: same scope → same content hash + packet id, YAML stable', async () => {
    const first = await service().build('RUN-PACKET-1');
    const second = await service().build('RUN-PACKET-1');
    expect(first).toBeTruthy();
    expect(second!.contentHash).toBe(first!.contentHash);
    expect(second!.packetId).toBe(first!.packetId);
    // The content hash covers the sections; generatedAt is stamped after the
    // hash, so YAML stability is compared modulo the generation stamp.
    const strip = (p: AuditorPacket): Record<string, unknown> => { const { generatedAt: _drop, ...rest } = p as unknown as Record<string, unknown>; return rest; };
    expect(strip(second as unknown as AuditorPacket)).toEqual(strip(first as unknown as AuditorPacket));
    expect(first!.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('returns null for a missing run or a non-run record', async () => {
    expect(await service().build('RUN-MISSING')).toBeNull();
    expect(await service().build('MCTX-PACKET-1')).toBeNull();
  });
});

describe('AuditorPacketService — ACL fail-closed', () => {
  it('omits forbidden records entirely — no id, title, or payload leak', async () => {
    const packet = await service(['EVD-PACKET-OK-1', 'MAT-PACKET-1', 'CAL-PACKET-1']).build('RUN-PACKET-1');
    expect(packet).toBeTruthy();
    const s = packet!.sections;
    expect(s.evidence.map(e => e.recordId)).toEqual(['EVD-PACKET-FAIL-1']);
    expect(s.materials.map(m => m.recordId)).not.toContain('MAT-PACKET-1');
    expect(s.calibration).toEqual([]);
    // No leak anywhere in the serialized packet: the forbidden ids appear nowhere.
    const serialized = AuditorPacketService.toYaml(packet!) + AuditorPacketService.toMarkdown(packet!);
    expect(serialized).not.toContain('EVD-PACKET-OK-1');
    expect(serialized).not.toContain('MAT-PACKET-1');
    expect(serialized).not.toContain('CAL-PACKET-1');
  });

  it('a run the actor may not read yields NO packet at all', async () => {
    expect(await service(['RUN-PACKET-1']).build('RUN-PACKET-1')).toBeNull();
  });

  it('with no ACL surface wired, nothing is readable (fail closed)', async () => {
    const bare = new AuditorPacketService({ store });
    const packet = await bare.build('RUN-PACKET-1');
    // The run itself is unreadable without an ACL surface → no packet.
    expect(packet).toBeNull();
  });
});

describe('AuditorPacketService — zero writes', () => {
  it('build + render perform no store writes and capture no revisions', async () => {
    const before = (await store.list({})).map(r => r.recordId).sort();
    const packet = await service().build('RUN-PACKET-1');
    expect(packet).toBeTruthy();
    AuditorPacketService.toYaml(packet!);
    AuditorPacketService.toMarkdown(packet!);
    expect(writeCount).toEqual({ create: 0, update: 0 });
    const after = (await store.list({})).map(r => r.recordId).sort();
    expect(after).toEqual(before);
    expect(after.some(id => id.startsWith('REV-'))).toBe(false);
  });
});
