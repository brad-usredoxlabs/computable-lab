import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PolicyBundleService } from '../../policy/PolicyBundleService.js';
/**
 * RunStartIdentity.test.ts — endpoint proof that POST /api/runs/:runId/start
 * binds the audit actor and the run payload's executedBy to the AUTHENTICATED
 * SESSION IDENTITY, not to the client-supplied body.executedBy.
 *
 * Harness copied from RunStartControlGate.test.ts (in-memory store fake +
 * Fastify.inject, routes mounted under /api) with an added
 * localIdentityService stub on the fake ctx.
 */
import { describe, it, expect, vi } from 'vitest';
import Fastify from 'fastify';
import type { RecordEnvelope } from '../../types/RecordEnvelope.js';
import type { AppContext } from '../../server.js';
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

interface IdentityStub {
  userId: string | null;
  isSystem: boolean;
  reason?: string;
}

interface WorldOpts {
  /** What the fake localIdentityService resolves for every request. */
  identity: IdentityStub;
  /** When true, plannedRunRef points at a nonexistent record (gate would 422). */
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

  // Run record: planned. With missingPlannedRun the controlled-use gate would
  // 422 — used to pin that identity resolution happens BEFORE gate evaluation.
  byId.set('R-1', env('R-1', {
    kind: 'run',
    status: 'planned',
    ...(opts.missingPlannedRun
      ? { plannedRunRef: { kind: 'record', type: 'planned-run', id: 'PLR-MISSING' } }
      : {}),
  }));

  const store = {
    async get(recordId: string) { return byId.get(recordId) ?? null; },
    async list(listOpts: { kind: string }) {
      return [...byId.values()].filter(
        (r) => (r.payload as Record<string, unknown>)?.kind === listOpts.kind,
      );
    },
    async update(options: { envelope: RecordEnvelope }) {
      byId.set(options.envelope.recordId, options.envelope);
      return { success: true, envelope: options.envelope };
    },
  };

  const auditAppend = vi.fn<[AuditEventInput], Promise<void>>(async () => {});
  const auditService = { append: auditAppend };

  const resolveRequestUser = vi.fn(async () => opts.identity);

  const app = Fastify();
  const fakeCtx = {
    store,
    appConfig: { lab: { policyBundleId: 'POL-SANDBOX' } },
    policyBundleService: loadPolicyService(),
    auditService,
    localIdentityService: { resolveRequestUser },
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
    runPayload: () => byId.get('R-1')!.payload as Record<string, unknown>,
    start: (body?: Record<string, unknown>) => app.inject({
      method: 'POST',
      url: '/api/runs/R-1/start',
      payload: { ...(body ?? {}) },
    }),
    complete: (body?: Record<string, unknown>) => app.inject({
      method: 'POST',
      url: '/api/runs/R-1/complete',
      payload: { ...(body ?? {}) },
    }),
  };
}

describe('POST /runs/:runId/start session-identity binding', () => {
  it('(a) no session identity → 401 IDENTITY_REQUIRED, run payload NOT mutated', async () => {
    const w = await makeWorld({
      identity: { userId: null, isSystem: false, reason: 'no session token' },
    });
    const res = await w.start({ executedBy: 'USR-OP' });
    expect(res.statusCode).toBe(401);
    const body = res.json();
    expect(body.error).toBe('IDENTITY_REQUIRED');
    expect(String(body.message)).toContain('no session token');
    expect(w.runStatus()).toBe('planned');
    expect(w.runPayload().executedBy).toBeUndefined();
    await w.app.close();
  });

  it('(b) session USR-OP + body.executedBy USR-EVIL → 403 OPERATOR_MISMATCH', async () => {
    const w = await makeWorld({ identity: { userId: 'USR-OP', isSystem: false } });
    const res = await w.start({ executedBy: 'USR-EVIL' });
    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body.error).toBe('OPERATOR_MISMATCH');
    expect(w.runStatus()).toBe('planned');
    await w.app.close();
  });

  it('(c) accepted start, NO executedBy in body → audit actor and payload.executedBy are the session user', async () => {
    const w = await makeWorld({ identity: { userId: 'USR-OP', isSystem: false } });
    const res = await w.start(); // no executedBy in body — session user is authoritative
    expect(res.statusCode).toBe(200);
    expect(res.json().success).toBe(true);
    expect(w.runStatus()).toBe('in_progress');
    expect(w.runPayload().executedBy).toBe('USR-OP');

    // Audit appends are fire-and-forget (void ... .catch) — flush microtasks.
    await new Promise((r) => setImmediate(r));
    const startCalls = w.auditAppend.mock.calls
      .map((c) => c[0])
      .filter((call) => call.action === 'run_started');
    expect(startCalls).toHaveLength(1);
    expect(startCalls[0].actor).toBe('USR-OP');
    await w.app.close();
  });

  it('(d) identity is resolved BEFORE the controlled-use gate: anonymous caller on an unevaluatable gated run gets 401, not 422', async () => {
    const w = await makeWorld({
      identity: { userId: null, isSystem: false, reason: 'no session token' },
      missingPlannedRun: true,
    });
    const res = await w.start({ executedBy: 'USR-OP' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe('IDENTITY_REQUIRED');
    expect(w.runStatus()).toBe('planned');
    await w.app.close();
  });
});

describe('POST /runs/:runId/complete session-identity binding', () => {
  it('(e) no session identity → 401 IDENTITY_REQUIRED, run stays in_progress, no run_completed audit', async () => {
    const w = await makeWorld({ identity: { userId: 'USR-OP', isSystem: false } });
    const started = await w.start();
    expect(started.statusCode).toBe(200);

    // Swap to an anonymous identity for the complete call.
    await w.app.close();
    const anon = await makeWorld({
      identity: { userId: null, isSystem: false, reason: 'no session token' },
    });
    // Put the run into in_progress directly in the anon world.
    anon.byId.set('R-1', {
      ...anon.byId.get('R-1')!,
      payload: { ...(anon.byId.get('R-1')!.payload as Record<string, unknown>), status: 'in_progress' },
    } as RecordEnvelope);
    const completed = await anon.complete({ completedAt: iso(0) });
    expect(completed.statusCode).toBe(401);
    expect(completed.json().error).toBe('IDENTITY_REQUIRED');
    expect(anon.runStatus()).toBe('in_progress');
    await new Promise((r) => setImmediate(r));
    expect(anon.auditAppend.mock.calls.filter((c) => c[0].action === 'run_completed')).toHaveLength(0);
    await anon.app.close();
  });

  it('(f) complete with session USR-OP → audit actor is the session user, not payload-executedBy from body', async () => {
    const w = await makeWorld({ identity: { userId: 'USR-OP', isSystem: false } });
    const started = await w.start({ executedBy: 'USR-OP' });
    expect(started.statusCode).toBe(200);
    const completed = await w.complete({ completedAt: iso(0) });
    expect(completed.statusCode).toBe(200);
    await new Promise((r) => setImmediate(r));
    const completionCalls = w.auditAppend.mock.calls
      .map((c) => c[0])
      .filter((call) => call.action === 'run_completed');
    expect(completionCalls).toHaveLength(1);
    expect(completionCalls[0].actor).toBe('USR-OP');
    await w.app.close();
  });
});
