/**
 * Controls & QMS Plan 5 (M1) — DeviationDrafter.
 *
 * Covers the plan's M1 test matrix:
 *  - Ajv+lint validation of the deviation triplet (a pinned draft stages;
 *    an unpinned evidence ref and a free-text disposition are refused by the
 *    REAL schema/lint loaded from schema/);
 *  - exact REV- pinning of the failed EVD-* / CTX(MCTX)-* sources — preview
 *    pins and accept-time captures agree by construction;
 *  - ZERO writes before Accept (store write-count + record-set assertions);
 *  - gaps stay gaps (§6.2): no fabricated suspected cause / run linkage;
 *    an expired CAL-* drafts unready and only accepts with an explicit
 *    human-supplied context;
 *  - stale sources refuse (409); idempotent retry reconciles (created:false);
 *  - POL-SANDBOX posture (deviationDrafting: deny) produces ZERO proposals
 *    and refuses accept (403) — the gate is bundle data, not a TS branch;
 *  - the deviation-control lifecycle leg (W25 harness pattern): close needs
 *    an independent deviation_closed SIG-; the author cannot self-close;
 *    closure without a signature fails closed; closed content is locked.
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
import type { RecordStore, RecordEnvelope } from '../store/types.js';
import { contentHash, object, revisionRecordId } from '../revisions/RecordRevisionService.js';
import { LifecycleEngine } from '../lifecycle/LifecycleEngine.js';
import { loadLifecyclesFromDir } from '../lifecycle/LifecycleLoader.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { createSignatureHandlers } from '../api/handlers/SignatureHandlers.js';
import { RoleResolver } from '../security/RoleResolver.js';
import { AuditEventService } from '../governance/AuditEventService.js';
import { DEFAULT_CONFIG } from '../config/types.js';
import type { FastifyRequest } from 'fastify';
import type { MintSignatureBody } from '../api/handlers/SignatureHandlers.js';
import { DeviationDrafter } from './DeviationDrafter.js';

vi.mock('../security/CredentialStore.js', () => ({
  verifyPassword: vi.fn((password: string, _stored: string) => password === 'correct-horse'),
  hashPassword: vi.fn((p: string) => `hash:${p}`),
  CredentialStore: class {
    async getVerifier() { return 'hash:salt'; }
  },
}));

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const ref = (id: string, type: string) => ({ kind: 'record' as const, id, type });

let validator: ReturnType<typeof createValidator>;
let lint: ReturnType<typeof createLintEngine>;
let store: RecordStore;
let root: string;
let writeCount: { create: number; update: number };

const MCTX_PAYLOAD = {
  kind: 'measurement-context', id: 'MCTX-FAIL', name: 'ROS fluorescence (failed control)',
  source_ref: ref('PLATE-FLUO', 'labware'), equipment_ref: ref('EQP-1', 'equipment'),
  readout_def_refs: [ref('RDEF-FLUO-644-665', 'readout-definition')],
};

/** A failed-control evidence bundle: refutes stance + context arm + result arm. */
function failedEvidencePayload(id = 'EVD-FAIL-1', refutesId = 'ASN-FAIL-1'): Record<string, unknown> {
  return {
    kind: 'evidence', id,
    refutes: [ref(refutesId, 'assertion')],
    assessment: 'refutes',
    status: 'active',
    sources: [
      { type: 'measurement_context', ref: ref('MCTX-FAIL', 'measurement-context') },
      { type: 'result', ref: ref('MSR-FAIL-1', 'measurement') },
    ],
    quality: { evaluator: 'USR-SCIENTIST', controlEvaluation: true, diagnostic: 'positive-control signal absent below detection limit' },
    evaluated_at: '2026-12-01T00:00:00.000Z',
    createdBy: 'USR-SCIENTIST',
  };
}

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
  // The deviation triplet must be discovered by the REAL loaders.
  expect(registry.getById(BASE + 'deviation.schema.yaml')).toBeTruthy();
  expect(specs.specs.some(s => s.spec.schemaId === BASE + 'deviation.schema.yaml')).toBe(true);
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cl-deviation-drafter-'));
  store = createRecordStore(createLocalRepoAdapter({ basePath: root }), validator, lint);
  writeCount = { create: 0, update: 0 };
  const backing: RecordStore = store;
  // Proxy spy: the store is a class instance (prototype methods), so a spread
  // would drop them. Count create/update; delegate everything else unchanged.
  store = new Proxy(backing, {
    get(target, prop, receiver) {
      if (prop === 'create') return async (options: Parameters<RecordStore['create']>[0]) => { writeCount.create += 1; return target.create(options); };
      if (prop === 'update') return async (options: Parameters<RecordStore['update']>[0]) => { writeCount.update += 1; return target.update(options); };
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as RecordStore;
  await seed('MCTX-FAIL', 'measurement-context', MCTX_PAYLOAD);
  await seed('ASN-FAIL-1', 'assertion', { kind: 'assertion', id: 'ASN-FAIL-1', scope: 'single_context', statement: 'Rotenone produces ROS in viable cells.', context_refs: [ref('MCTX-FAIL', 'measurement-context')] });
  await seed('EVD-FAIL-1', 'evidence', failedEvidencePayload());
  // Fixtures are seeded; the counters now track ONLY what the test body does.
  writeCount = { create: 0, update: 0 };
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });

function drafter(actor: string, settings?: { deviationDrafting?: 'allow' | 'confirm' | 'deny' }, now?: Date): DeviationDrafter {
  return new DeviationDrafter({ store }, actor, {
    ...(settings ? { getPolicySettings: () => settings } : {}),
    ...(now ? { now: () => now } : {}),
  });
}

describe('DeviationDrafter — preview (pure, zero writes)', () => {
  it('compiles a pinned draft from a refutes-assessment EVD-* with zero store writes', async () => {
    const before = (await store.list({})).map(r => r.recordId).sort();
    const result = await drafter('USR-SCIENTIST').preview({ evidenceId: 'EVD-FAIL-1' });
    expect(result.gated).toBe(false);
    expect(result.proposals).toHaveLength(1);
    const proposal = result.proposals[0]!;
    expect(proposal.sourceRecordId).toBe('EVD-FAIL-1');
    expect(proposal.sourceKind).toBe('evidence');
    expect(proposal.ready).toBe(true);
    expect(proposal.draftId).toMatch(/^DEV-[A-F0-9]{32}$/);
    // The draft payload is schema-shaped.
    expect(proposal.payload).toMatchObject({ kind: 'deviation', lifecycleId: 'deviation-control', state: 'open', disposition: 'investigate' });
    // ZERO writes: write counters + unchanged record set (no REV-* captured).
    expect(writeCount).toEqual({ create: 0, update: 0 });
    const after = (await store.list({})).map(r => r.recordId).sort();
    expect(after).toEqual(before);
    expect(after.some(id => id.startsWith('REV-'))).toBe(false);
  });

  it('pins the failed EVD-* and its context source with exact REV- ids (preview pins = accept captures)', async () => {
    const proposal = (await drafter('USR-SCIENTIST').preview({ evidenceId: 'EVD-FAIL-1' })).proposals[0]!;
    const evd = (await store.get('EVD-FAIL-1'))!;
    const mctx = (await store.get('MCTX-FAIL'))!;
    const evidencePin = (proposal.payload.evidence_refs as Array<Record<string, unknown>>)[0]!;
    expect(evidencePin).toMatchObject({ kind: 'record', id: 'EVD-FAIL-1', type: 'evidence' });
    expect(object(evidencePin).revisionRef).toEqual({
      kind: 'record', type: 'record-revision',
      id: revisionRecordId({ sourceRecordId: 'EVD-FAIL-1', contentHash: contentHash(evd.payload), purpose: 'research-use' }),
    });
    const contextRef = proposal.payload.context_ref as Record<string, unknown>;
    expect(contextRef).toMatchObject({ kind: 'record', id: 'MCTX-FAIL', type: 'measurement-context' });
    expect(object(contextRef).revisionRef).toEqual({
      kind: 'record', type: 'record-revision',
      id: revisionRecordId({ sourceRecordId: 'MCTX-FAIL', contentHash: contentHash(mctx.payload), purpose: 'research-use' }),
    });
    // The affected assertion target is pinned too.
    const affected = proposal.payload.affected_record_refs as Array<Record<string, unknown>>;
    expect(affected.map(a => object(a).id)).toContain('ASN-FAIL-1');
    expect(object(affected[0]!).revisionRef).toBeTruthy();
  });

  it('never fabricates: missing suspected cause / run linkage stay explicit gaps (§6.2)', async () => {
    const proposal = (await drafter('USR-SCIENTIST').preview({ evidenceId: 'EVD-FAIL-1' })).proposals[0]!;
    expect(proposal.payload.suspected_cause).toBeUndefined();
    expect(proposal.payload.source_run_ref).toBeUndefined();
    expect(proposal.gaps.join(' | ')).toContain('suspected cause not established');
    expect(proposal.gaps.join(' | ')).toContain('source run linkage unresolved');
    // A human-supplied cause and run are carried, not invented.
    const withFacts = (await drafter('USR-SCIENTIST').preview({ evidenceId: 'EVD-FAIL-1', suspectedCause: 'Reagent lot degradation suspected by the operator.', runId: 'RUN-FAIL-1' })).proposals[0]!;
    expect(withFacts.payload.suspected_cause).toBe('Reagent lot degradation suspected by the operator.');
  });

  it('offers a draft for an EXPIRED CAL-* only as unready (context unresolved — a gap, never fabricated)', async () => {
    await seed('CAL-OLD-1', 'calibration-record', {
      kind: 'calibration-record', id: 'CAL-OLD-1', equipmentRef: ref('EQP-1', 'equipment'),
      performedAt: '2026-01-01T00:00:00.000Z', dueAt: '2026-06-01T00:00:00.000Z', status: 'pass',
    });
    const frozen = new Date('2026-12-01T00:00:00.000Z');
    const proposals = (await drafter('USR-SCIENTIST', undefined, frozen).preview({ calibrationId: 'CAL-OLD-1' })).proposals;
    expect(proposals).toHaveLength(1);
    expect(proposals[0]!.ready).toBe(false);
    expect(proposals[0]!.payload.context_ref).toBeUndefined();
    expect(proposals[0]!.gaps.join(' | ')).toContain('no context-typed source');
    // A CAL still within its due window is NOT eligible.
    await seed('CAL-OK-1', 'calibration-record', {
      kind: 'calibration-record', id: 'CAL-OK-1', equipmentRef: ref('EQP-1', 'equipment'),
      performedAt: '2026-11-01T00:00:00.000Z', dueAt: '2027-01-01T00:00:00.000Z', status: 'pass',
    });
    const scan = await drafter('USR-SCIENTIST', undefined, frozen).preview({});
    expect(scan.proposals.some(p => p.sourceRecordId === 'CAL-OK-1')).toBe(false);
    expect(scan.proposals.some(p => p.sourceRecordId === 'CAL-OLD-1')).toBe(true);
  });

  it('ignores non-failed evidence: supports/inconclusive and retracted bundles are not candidates', async () => {
    const supportsPayload = failedEvidencePayload('EVD-OK-1');
    delete supportsPayload.refutes;
    supportsPayload.assessment = 'supports';
    supportsPayload.supports = [ref('ASN-FAIL-1', 'assertion')];
    await seed('EVD-OK-1', 'evidence', supportsPayload);
    await seed('EVD-RETRACTED-1', 'evidence', { ...failedEvidencePayload('EVD-RETRACTED-1'), status: 'retracted' });
    const scan = await drafter('USR-SCIENTIST').preview({});
    expect(scan.proposals.map(p => p.sourceRecordId)).toEqual(['EVD-FAIL-1']);
  });
});

describe('DeviationDrafter — accept (the governed write)', () => {
  it('stages through the real Ajv+lint authority and writes the DEV-* with exact pins + createdBy', async () => {
    // The caller pins the preview↔accept pair with ONE request id (the UI
    // generates it when the review card opens) — the deterministic DEV- id
    // folds it in, so the card's draftId is the accepted record's id.
    const proposal = (await drafter('USR-ACCEPTOR').preview({ evidenceId: 'EVD-FAIL-1', requestId: 'req-1' })).proposals[0]!;
    const result = await drafter('USR-ACCEPTOR').accept({
      evidenceId: 'EVD-FAIL-1', requestId: 'req-1', sourceVersions: proposal.sourceVersions,
    });
    expect(result.created).toBe(true);
    expect(result.deviationId).toBe(proposal.draftId);
    const record = (await store.get(result.deviationId))!;
    const payload = object(record.payload);
    expect(payload.kind).toBe('deviation');
    expect(payload.state).toBe('open');
    expect(payload.createdBy).toBe('USR-ACCEPTOR');
    // The durable pins are the captured revisions, resolvable as REV- records,
    // and they equal the pins the preview computed (same formula, same content).
    const evidenceRef = (payload.evidence_refs as Array<Record<string, unknown>>)[0]!;
    const pinId = String(object(object(evidenceRef).revisionRef).id);
    expect(pinId).toMatch(/^REV-[A-F0-9]{32}$/);
    const revision = await store.get(pinId);
    expect(revision).toBeTruthy();
    expect(object(revision!.payload).sourceRecordId).toBe('EVD-FAIL-1');
    expect(object(revision!.payload).contentHash).toBe(contentHash((await store.get('EVD-FAIL-1'))!.payload));
    const previewPin = object(object((proposal.payload.evidence_refs as Array<Record<string, unknown>>)[0]!).revisionRef);
    expect(pinId).toBe(String(previewPin.id));
  });

  it('refuses an unpinned evidence ref and a free-text disposition via the REAL lint/schema (triplet validation)', async () => {
    // Unpinned evidence ref → lint dev-evidence-refs-revision-pinned refuses.
    const unpinned = await store.create({ envelope: {
      recordId: 'DEV-BAD-1', schemaId: BASE + 'deviation.schema.yaml',
      payload: {
        kind: 'deviation', id: 'DEV-BAD-1',
        evidence_refs: [{ kind: 'record', id: 'EVD-FAIL-1', type: 'evidence' }],
        context_ref: { kind: 'record', id: 'MCTX-FAIL', type: 'measurement-context' },
        observable_summary: 'observed', summary: 'summary', disposition: 'investigate',
        lifecycleId: 'deviation-control', state: 'open',
      },
    } });
    expect(unpinned.success).toBe(false);
    expect(unpinned.lint?.violations?.some(v => /revision pin/i.test(v.message))).toBe(true);
    // Free-text disposition → Ajv enum refuses.
    const freeText = await store.create({ envelope: {
      recordId: 'DEV-BAD-2', schemaId: BASE + 'deviation.schema.yaml',
      payload: {
        kind: 'deviation', id: 'DEV-BAD-2',
        evidence_refs: [{ kind: 'record', id: 'EVD-FAIL-1', type: 'evidence', revisionRef: { kind: 'record', type: 'record-revision', id: 'REV-00000000000000000000000000000000' } }],
        context_ref: { kind: 'record', id: 'MCTX-FAIL', type: 'measurement-context' },
        observable_summary: 'observed', summary: 'summary', disposition: 'oops-asap',
        lifecycleId: 'deviation-control', state: 'open',
      },
    } });
    expect(freeText.success).toBe(false);
    expect(JSON.stringify(freeText.validation?.errors ?? '')).toMatch(/disposition/);
    // Nothing durable from the refusals.
    expect(await store.get('DEV-BAD-1')).toBeNull();
    expect(await store.get('DEV-BAD-2')).toBeNull();
  });

  it('refuses stale sources (409) and an unready draft (422); accepts an expired-CAL draft only with an explicit context edit', async () => {
    const d = drafter('USR-ACCEPTOR');
    const proposal = (await d.preview({ evidenceId: 'EVD-FAIL-1' })).proposals[0]!;
    // Mutate the source after preview → stale.
    const evd = (await store.get('EVD-FAIL-1'))!;
    await store.update({ envelope: { ...evd, payload: { ...object(evd.payload), description: 'changed after preview' } } });
    await expect(d.accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-stale', sourceVersions: proposal.sourceVersions }))
      .rejects.toMatchObject({ code: 'STALE_SOURCE', status: 409 });
    // Expired CAL: unready draft cannot be accepted without a human-supplied context.
    await seed('CAL-OLD-1', 'calibration-record', {
      kind: 'calibration-record', id: 'CAL-OLD-1', equipmentRef: ref('EQP-1', 'equipment'),
      performedAt: '2026-01-01T00:00:00.000Z', dueAt: '2026-06-01T00:00:00.000Z', status: 'pass',
    });
    const frozen = drafter('USR-ACCEPTOR', undefined, new Date('2026-12-01T00:00:00.000Z'));
    await expect(frozen.accept({ calibrationId: 'CAL-OLD-1', requestId: 'req-cal' }))
      .rejects.toMatchObject({ code: 'DEVIATION_DRAFT_INCOMPLETE', status: 422 });
    const accepted = await frozen.accept({ calibrationId: 'CAL-OLD-1', requestId: 'req-cal', edits: { contextRef: ref('MCTX-FAIL', 'measurement-context') } });
    expect(accepted.created).toBe(true);
    expect(object((await store.get(accepted.deviationId))!.payload).context_ref).toMatchObject({ id: 'MCTX-FAIL' });
  });

  it('is idempotent by request id and refuses changed content under the same id (409)', async () => {
    const d = drafter('USR-ACCEPTOR');
    const first = await d.accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-idem' });
    const retry = await d.accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-idem' });
    expect(retry.created).toBe(false);
    expect(retry.deviationId).toBe(first.deviationId);
    await expect(d.accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-idem', edits: { disposition: 'repeat-run' } }))
      .rejects.toMatchObject({ code: 'REQUEST_CHANGED', status: 409 });
    // A different request id for the same source is a NEW draft (different id).
    const second = await d.accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-other' });
    expect(second.created).toBe(true);
    expect(second.deviationId).not.toBe(first.deviationId);
  });

  it('applies human-judgment edits (summary/disposition/suspectedCause) but never pin edits', async () => {
    const result = await drafter('USR-ACCEPTOR').accept({
      evidenceId: 'EVD-FAIL-1', requestId: 'req-edits',
      edits: { summary: 'Positive control failed to produce the expected ROS signal.', disposition: 'repeat-run', suspectedCause: 'Operator note: lot change.' },
    });
    const payload = object((await store.get(result.deviationId))!.payload);
    expect(payload.summary).toBe('Positive control failed to produce the expected ROS signal.');
    expect(payload.disposition).toBe('repeat-run');
    expect(payload.suspected_cause).toBe('Operator note: lot change.');
    // Pins survive edits unchanged (they are captured, not typed).
    expect((payload.evidence_refs as Array<Record<string, unknown>>)[0]).toMatchObject({ id: 'EVD-FAIL-1' });
    expect(object(object((payload.evidence_refs as Array<Record<string, unknown>>)[0]!).revisionRef).id).toMatch(/^REV-[A-F0-9]+$/);
  });
});

describe('DeviationDrafter — bundle-data gating (POL-SANDBOX posture)', () => {
  it('deviationDrafting: deny → zero proposals and accept refuses (403); allow/absent → offered', async () => {
    const denied = drafter('USR-SCIENTIST', { deviationDrafting: 'deny' });
    const preview = await denied.preview({ evidenceId: 'EVD-FAIL-1' });
    expect(preview.gated).toBe(true);
    expect(preview.proposals).toEqual([]);
    await expect(denied.accept({ evidenceId: 'EVD-FAIL-1' })).rejects.toMatchObject({ code: 'DEVIATION_DRAFTING_DENIED', status: 403 });
    // The full-store scan is gated too — no eligible source leaks through.
    const scan = await denied.preview({});
    expect(scan.proposals).toEqual([]);

    const allowed = drafter('USR-SCIENTIST', { deviationDrafting: 'allow' });
    expect((await allowed.preview({ evidenceId: 'EVD-FAIL-1' })).proposals).toHaveLength(1);
    // Absent setting → offered (the sandbox bundle declares deny explicitly).
    const absent = drafter('USR-SCIENTIST', {});
    expect((await absent.preview({ evidenceId: 'EVD-FAIL-1' })).proposals).toHaveLength(1);
  });
});

describe('DeviationDrafter — deviation-control lifecycle leg (W25 harness pattern)', () => {
  const LIFECYCLES_DIR = fileURLToPath(new URL('../../../schema/core/lifecycles', import.meta.url));

  function replyOf() {
    let statusValue = 200;
    const reply = {
      status: (code: number) => { statusValue = code; return reply; },
      code: (code: number) => { statusValue = code; return reply; },
      send: (body: unknown) => body,
    };
    Object.defineProperty(reply, 'statusValue', { get: () => statusValue });
    return reply as unknown as import('fastify').FastifyReply & { statusValue: number };
  }

  function lifecycleWorld() {
    const engine = new LifecycleEngine();
    loadLifecyclesFromDir(LIFECYCLES_DIR, engine);
    expect(engine.isLoaded('deviation-control')).toBe(true);
    const auditService = new AuditEventService(store);
    const roleResolver = new RoleResolver(store);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, engine, undefined, {
      identityService: { resolveRequestUser: async (request: FastifyRequest) => ({ userId: (request.headers as Record<string, string>)['x-user-id'] ?? null, isSystem: false }) } as never,
      authorizationService: { canAccess: async () => true, ensureOwnerPolicy: async () => {} } as never,
      roleResolver,
      auditService,
      // POL-REGULATED shape: roles enforced.
      getPolicySettings: () => ({ enforceTransitionRoles: 'deny' }),
      getAppendOnlyKinds: () => DEFAULT_CONFIG.server.appendOnlyKinds ?? [],
    });
    const update = async (id: string, payload: Record<string, unknown>, userId: string, signatureRefs?: string[]) => {
      const reply = replyOf();
      const result = await handlers.updateRecord({
        params: { id },
        body: { payload, ...(signatureRefs !== undefined ? { signatureRefs } : {}) },
        headers: { 'x-user-id': userId },
      } as unknown as FastifyRequest, reply);
      return { status: reply.statusValue, result: result as Record<string, unknown> };
    };
    return { engine, handlers, update, roleResolver };
  }

  async function seedQaGrant(userId: string): Promise<void> {
    // Direct seeding (fixtures, not the feature under test).
    const grant: RecordEnvelope = {
      recordId: `GRANT-${userId}`, schemaId: BASE + 'role-grant.schema.yaml',
      payload: { kind: 'role-grant', recordId: `GRANT-${userId}`, userId, lifecycleId: 'deviation-control', roles: ['qa_reviewer'] },
      meta: { createdAt: '', updatedAt: '' },
    };
    const saved = await store.create({ envelope: grant });
    expect(saved.success, JSON.stringify(saved.error)).toBe(true);
  }

  it('close requires an independent deviation_closed SIG-; the author cannot self-close; no-signature fails closed; closed content is locked', async () => {
    // Accept as USR-AUTHOR (createdBy → the lifecycle author role).
    const accepted = await drafter('USR-AUTHOR').accept({ evidenceId: 'EVD-FAIL-1', requestId: 'req-lifecycle' });
    const deviationId = accepted.deviationId;
    const base = object((await store.get(deviationId))!.payload);
    const { update } = lifecycleWorld();
    // Both the QA reviewer AND the author hold the qa_reviewer grant, so the
    // self-close attempt fails on the different-person guard specifically.
    await seedQaGrant('USR-QA');
    await seedQaGrant('USR-AUTHOR');

    // open → under_review by the author: allowed (author role via createdBy).
    const started = await update(deviationId, { ...base, state: 'under_review' }, 'USR-AUTHOR');
    expect(started.status, JSON.stringify(started.result)).toBe(200);

    // under_review → closed WITHOUT a signature: fails closed (requires_signature).
    const unsigned = await update(deviationId, { ...base, state: 'closed' }, 'USR-QA', []);
    expect(unsigned.status).toBe(422);
    expect(unsigned.result.error).toBe('LIFECYCLE_TRANSITION_DENIED');

    // under_review → closed by the AUTHOR (self-close): refused — the author
    // holds the qa_reviewer role here, so the failure is the different-person
    // guard's denialMessage, verbatim.
    const selfClose = await update(deviationId, { ...base, state: 'closed' }, 'USR-AUTHOR');
    expect(selfClose.status).toBe(422);
    expect(selfClose.result.error).toBe('LIFECYCLE_TRANSITION_DENIED');
    expect(String(selfClose.result.message)).toContain('different person than the author');

    // Mint a REAL deviation_closed signature for USR-QA on the current revision.
    const current = (await store.get(deviationId))!;
    const sigHandlers = createSignatureHandlers({
      store,
      credentialStore: { getVerifier: async () => 'hash:salt' } as never,
      identityService: { resolveRequestUser: async (request: FastifyRequest) => ({ userId: (request.headers as Record<string, string>)['x-user-id'] ?? null, isSystem: false }) } as never,
    });
    const sigReply = replyOf();
    const mintBody: MintSignatureBody = {
      subject: { recordId: deviationId, lifecycleId: 'deviation-control', targetState: 'closed' },
      action: 'deviation_closed',
      password: 'correct-horse',
      expectedContentHash: contentHash(current.payload),
    };
    const minted = await sigHandlers.mintSignature({ body: mintBody, headers: { 'x-user-id': 'USR-QA' } } as unknown as FastifyRequest, sigReply);
    expect(sigReply.statusValue, JSON.stringify(minted)).toBeLessThan(300);
    const signatureId = String(object(minted).signatureId ?? '');
    expect(signatureId).toMatch(/^SIG-/);

    // under_review → closed by USR-QA WITH the signature: allowed.
    const closed = await update(deviationId, { ...base, state: 'closed' }, 'USR-QA', [signatureId]);
    expect(closed.status, JSON.stringify(closed.result)).toBe(200);
    expect(object((await store.get(deviationId))!.payload).state).toBe('closed');

    // Closed is content-locked: a content edit is refused.
    const lockedEdit = await update(deviationId, { ...base, state: 'closed', summary: 'tampered after closure' }, 'USR-QA');
    expect(lockedEdit.status).toBe(409);
    expect(lockedEdit.result.error).toBe('CONTROLLED_RECORD_LOCKED');
  }, 60000);
});
