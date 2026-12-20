/**
 * RunStartControlGate.test.ts — endpoint proof of the controlled-use run-start
 * gate (spec paragraphs 17-20) on POST /api/runs/:runId/start.
 *
 * Harness style copied from protocol-steps.test.ts / workspace-session.test.ts:
 * in-memory store fake + Fastify.inject, routes mounted under /api. The policy
 * bundles are REAL (loaded from schema/core/policy-bundles via
 * PolicyBundleService.loadFromDir, same as governanceStrictness.test.ts); the
 * active bundle is selected via fake ctx.appConfig.lab.policyBundleId exactly
 * like server.ts's live accessor.
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RecordEnvelope } from '../../types/RecordEnvelope.js';
import type { AppContext } from '../../server.js';
import { PolicyBundleService } from '../../policy/PolicyBundleService.js';
import type { AuditEventInput } from '../../governance/AuditEventService.js';
import { registerRunExecutionRoutes } from './run-execution.js';

const here = dirname(fileURLToPath(import.meta.url));
const BUNDLES_DIR = join(here, '../../../../schema/core/policy-bundles');

function loadPolicyService(): PolicyBundleService {
  const service = new PolicyBundleService();
  const count = service.loadFromDir(BUNDLES_DIR);
  // Non-vacuity guard: the real YAMLs must actually be loaded.
  expect(count).toBeGreaterThanOrEqual(3);
  expect(service.getBundle('POL-SANDBOX')).toBeDefined();
  expect(service.getBundle('POL-TRACKED')).toBeDefined();
  expect(service.getBundle('POL-REGULATED')).toBeDefined();
  return service;
}

const day = 86_400_000;
function iso(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * day).toISOString();
}

interface WorldOpts {
  bundleId: 'POL-SANDBOX' | 'POL-TRACKED' | 'POL-REGULATED';
  /** Calibration due date relative to now (negative = overdue). */
  calDueOffsetDays?: number;
  /** Authorization expiry relative to now (negative = expired). */
  authExpiresOffsetDays?: number;
  /** When true, plannedRunRef points at a nonexistent record. */
  missingPlannedRun?: boolean;
}

async function makeWorld(opts: WorldOpts) {
  const byId = new Map<string, RecordEnvelope>();

  const env = (recordId: string, payload: Record<string, unknown>): RecordEnvelope => ({
    recordId,
    schemaId: 'https://computable-lab.com/schema/computable-lab/record.schema.yaml',
    payload: { recordId, ...payload },
    meta: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  } as unknown as RecordEnvelope);

  // Run record: planned, referencing the planned run.
  byId.set('R-1', env('R-1', {
    kind: 'run',
    status: 'planned',
    plannedRunRef: opts.missingPlannedRun
      ? { kind: 'record', type: 'planned-run', id: 'PLR-MISSING' }
      : { kind: 'record', type: 'planned-run', id: 'PLR-1' },
  }));

  // Planned run: instrument binding EQ-1, operator P-1.
  if (!opts.missingPlannedRun) {
    byId.set('PLR-1', env('PLR-1', {
      kind: 'planned-run',
      bindings: { instruments: [{ instrumentRef: { id: 'EQ-1' } }] },
      operatorRef: { id: 'P-1' },
    }));
  }

  // Equipment EQ-1 requires calibration.
  byId.set('EQ-1', env('EQ-1', {
    kind: 'equipment',
    name: 'Test Instrument',
    readiness: { calibrationRequired: true },
  }));

  // Calibration record (overdue vs current per calDueOffsetDays).
  byId.set('CAL-1', env('CAL-1', {
    kind: 'calibration-record',
    equipmentRef: { id: 'EQ-1' },
    performedAt: iso(-100),
    dueAt: iso(opts.calDueOffsetDays ?? 100),
    status: 'passed',
  }));

  // Competency authorization AUTH-1 for P-1 scoped to EQ-1.
  byId.set('AUTH-1', env('AUTH-1', {
    kind: 'competency-authorization',
    personRef: { id: 'P-1' },
    status: 'active',
    effectiveAt: iso(-365),
    expiresAt: iso(opts.authExpiresOffsetDays ?? 365),
    supervisedOnly: false,
    scope: { equipmentRefs: [{ id: 'EQ-1' }] },
  }));

  const store = {
    async get(recordId: string) { return byId.get(recordId) ?? null; },
    async list(opts: { kind: string }) {
      return [...byId.values()].filter(
        (r) => (r.payload as Record<string, unknown>)?.kind === opts.kind,
      );
    },
    async update(options: { envelope: RecordEnvelope }) {
      byId.set(options.envelope.recordId, options.envelope);
      return { success: true, envelope: options.envelope };
    },
  };

  const auditAppend = vi.fn<[AuditEventInput], Promise<void>>(async () => {});
  const auditService = { append: auditAppend };

  const app = Fastify();
  const fakeCtx = {
    store,
    policyBundleService: loadPolicyService(),
    appConfig: { lab: { policyBundleId: opts.bundleId } },
    auditService,
    // Session identity: every request resolves to USR-OP (the id the harness
    // posts as body.executedBy). See RunStartIdentity.test.ts for the
    // identity-binding-specific proofs.
    localIdentityService: {
      resolveRequestUser: async () => ({ userId: 'USR-OP', isSystem: false }),
    },
  } as unknown as AppContext;

  await app.register(async (instance) => {
    registerRunExecutionRoutes(instance, fakeCtx);
  }, { prefix: '/api' });
  await app.ready();

  return {
    app,
    byId,
    auditAppend,
    runStatus: () => (byId.get('R-1')!.payload as Record<string, unknown>).status,
    start: (body?: Record<string, unknown>) => app.inject({
      method: 'POST',
      url: '/api/runs/R-1/start',
      payload: { executedBy: 'USR-OP', ...(body ?? {}) },
    }),
    complete: (body?: Record<string, unknown>) => app.inject({
      method: 'POST',
      url: '/api/runs/R-1/complete',
      payload: { ...(body ?? {}) },
    }),
  };
}

describe('POST /runs/:runId/start controlled-use gate (§17-20)', () => {
  it('(a) POL-REGULATED + overdue calibration → 403 CONTROLLED_USE_BLOCKED, run stays planned', async () => {
    const w = await makeWorld({ bundleId: 'POL-REGULATED', calDueOffsetDays: -10, authExpiresOffsetDays: 365 });
    const res = await w.start();
    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body.error).toBe('CONTROLLED_USE_BLOCKED');
    expect(JSON.stringify(body.details)).toContain('CAL_OVERDUE');
    expect(w.runStatus()).toBe('planned');
    await w.app.close();
  });

  it('(b) POL-REGULATED + all valid → 200 and run_started audit with policyBundleId', async () => {
    const w = await makeWorld({ bundleId: 'POL-REGULATED', calDueOffsetDays: 100, authExpiresOffsetDays: 365 });
    const res = await w.start();
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    expect(w.runStatus()).toBe('in_progress');
    await new Promise((r) => setImmediate(r));
    expect(w.auditAppend).toHaveBeenCalledTimes(1);
    const call = w.auditAppend.mock.calls[0][0];
    expect(call.action).toBe('run_started');
    expect(call.subjectType).toBe('run');
    expect(call.subjectId).toBe('R-1');
    expect(call.data?.policyBundleId).toBe('POL-REGULATED');
    await w.app.close();
  });

  it('(c) POL-TRACKED + expired auth → 409 CONFIRMATION_REQUIRED, then 200 with acknowledgement', async () => {
    const w = await makeWorld({ bundleId: 'POL-TRACKED', calDueOffsetDays: 100, authExpiresOffsetDays: -10 });
    const first = await w.start();
    expect(first.statusCode).toBe(409);
    const denied = first.json();
    expect(denied.error).toBe('CONFIRMATION_REQUIRED');
    expect(denied.details.confirmationRequired).toContain('AUTH_EXPIRED');
    expect(w.runStatus()).toBe('planned');

    const second = await w.start({ acknowledgements: ['AUTH_EXPIRED'] });
    expect(second.statusCode).toBe(200);
    expect(second.json().success).toBe(true);
    expect(w.runStatus()).toBe('in_progress');
    await w.app.close();
  });

  it('(d) POL-SANDBOX + expired auth → 200 without acknowledgements', async () => {
    const w = await makeWorld({ bundleId: 'POL-SANDBOX', calDueOffsetDays: 100, authExpiresOffsetDays: -10 });
    const res = await w.start();
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    await w.app.close();
  });

  it('(e) plannedRunRef points at a nonexistent record → 422 CONTROLLED_USE_UNEVALUABLE (fail closed)', async () => {
    const w = await makeWorld({ bundleId: 'POL-SANDBOX', missingPlannedRun: true });
    const res = await w.start();
    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body.error).toBe('CONTROLLED_USE_UNEVALUABLE');
    expect(String(body.message)).toContain('Planned run not found');
    expect(w.runStatus()).toBe('planned');
    await w.app.close();
  });
});

describe('run completion audit', () => {
  it('(i) start then complete → 200 and run_completed audit with from in_progress / to completed', async () => {
    const w = await makeWorld({ bundleId: 'POL-SANDBOX', calDueOffsetDays: 100, authExpiresOffsetDays: 365 });
    const started = await w.start();
    expect(started.statusCode).toBe(200);
    expect(w.runStatus()).toBe('in_progress');

    const completed = await w.complete({ completedAt: iso(0) });
    expect(completed.statusCode).toBe(200);
    expect(completed.json().success).toBe(true);
    expect(w.runStatus()).toBe('completed');

    // Audit appends are fire-and-forget (void ... .catch) — flush microtasks.
    await new Promise((r) => setImmediate(r));

    const completionCalls = w.auditAppend.mock.calls
      .map((c) => c[0])
      .filter((call) => call.action === 'run_completed');
    expect(completionCalls).toHaveLength(1);
    const call = completionCalls[0];
    expect(call.subjectType).toBe('run');
    expect(call.subjectId).toBe('R-1');
    expect(call.actor).toBe('USR-OP');
    expect(call.data?.from).toBe('in_progress');
    expect(call.data?.to).toBe('completed');
    await w.app.close();
  });

  it('(ii) complete on a planned run → 4xx and NO run_completed audit', async () => {
    const w = await makeWorld({ bundleId: 'POL-SANDBOX', calDueOffsetDays: 100, authExpiresOffsetDays: 365 });
    const completed = await w.complete({ completedAt: iso(0) });
    expect(completed.statusCode).toBeGreaterThanOrEqual(400);
    expect(completed.statusCode).toBeLessThan(500);
    expect(w.runStatus()).toBe('planned');

    await new Promise((r) => setImmediate(r));
    expect(w.auditAppend.mock.calls.filter((c) => c[0].action === 'run_completed')).toHaveLength(0);
    await w.app.close();
  });
});
