import { it, expect, afterEach, vi } from 'vitest';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { author, installedContext } from './author.js';
import { InsertReviewService } from '../agent-runtime/InsertReviewService.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { randomUUID } from 'node:crypto';
let h: Awaited<ReturnType<typeof recordHarness>>;
const actor = 'USR-CONTRACT';
afterEach(async () => {
  vi.restoreAllMocks();
  await h?.close();
});
async function input(equipment = false) {
  const source = equipment
    ? 'INSERT INTO equipment(name, manufacturer, model, serialNumber) VALUES ("Reader 1","BioTek","Synergy H1","DEMO-001") AS reader RETURNING id,name;'
    : 'INSERT INTO material(name,domain) VALUES ("Test","media") AS sample RETURNING id,name;';
  const report = await author({ kind: 'source', source }, installedContext(false), () => undefined);
  return { source, revision: report.document.revision, requestKey: randomUUID(), attested: equipment };
}
it.each([true, false])(
  'commits one native review and recovers its receipt, equipment=%s',
  async (equipment) => {
    h = await recordHarness();
    const service = new InsertReviewService(h.ctx, actor, async () => actor);
    const req = await input(equipment);
    if (equipment) await expect(service.prepare({ ...req, attested: false })).rejects.toThrow();
    const review = await service.prepare(req);
    expect(review.canApprove).toBe(true);
    const decision = { ...review.review, decision: 'approve' };
    const check = () => service.status({ requestKey: req.requestKey });
    expect(await check()).toEqual({ status: 'pending' });
    const first = await service.decide(decision);
    expect(await check()).toMatchObject({
      status: 'committed',
      recordId: review.writes[0]!.recordId,
      kind: equipment ? 'equipment' : 'material',
    });
    await create(h.ctx, 'user', {
      kind: 'user',
      recordId: 'USR-OTHER',
      username: 'another-user',
      displayName: 'Other reviewer',
      email: 'other@example.test',
      status: 'active',
    });
    await expect(
      new InsertReviewService(h.ctx, 'USR-OTHER', async () => 'USR-OTHER').status({
        requestKey: req.requestKey,
      }),
    ).rejects.toThrow();
    expect(first).toMatchObject({
      status: 'committed',
      returning: { name: equipment ? 'Reader 1' : 'Test', id: review.writes[0]!.recordId },
    });
    expect(await service.decide(decision)).toEqual(first);
    expect(await h.ctx.store.list({ kind: equipment ? 'equipment' : 'material' })).toHaveLength(1);
  },
);

it('rejects altered approvals, changed actors and generic draft acceptance', async () => {
  h = await recordHarness();
  let user = actor;
  const service = new InsertReviewService(h.ctx, actor, async () => user);
  const req = await input();
  const { review } = await service.prepare(req);
  const decision = { ...review, decision: 'approve' };
  expect((await service.prepare(req)).review).toEqual(review);
  await expect(service.decide({ ...decision, requestKey: randomUUID() })).rejects.toThrow();
  await expect(service.decide({ ...decision, revision: 2 })).rejects.toThrow();
  const { requestKey, ...bare } = review;
  await expect(new FormDraftService(h.ctx, actor).accept(bare)).rejects.toThrow();
  user = 'USR-OTHER';
  await expect(service.decide(decision)).rejects.toThrow();
  user = actor;
  await service.decide({ ...review, decision: 'discard' });
  expect(await service.status({ requestKey })).toEqual({ status: 'discarded' });
  await expect(service.decide(decision)).rejects.toThrow();
  expect(await h.ctx.store.list({ kind: 'material' })).toHaveLength(0);
});
it('rolls back scientific creation on ownership failure and permits retry', async () => {
  h = await recordHarness();
  const service = new InsertReviewService(h.ctx, actor, async () => actor);
  const { review } = await service.prepare(await input());
  const decide = () => service.decide({ ...review, decision: 'approve' });
  const fail = vi.spyOn(h.ctx.authorizationService, 'ensureOwnerPolicy').mockResolvedValueOnce(null);
  await expect(decide()).rejects.toThrow();
  expect(fail).toHaveBeenCalled();
  expect(await h.ctx.store.list({ kind: 'material' })).toHaveLength(0);
  expect((await decide()).status).toBe('committed');
});
it('allows one competing approval and explicit reuse of an unchanged readable match', async () => {
  h = await recordHarness();
  const service = new InsertReviewService(h.ctx, actor, async () => actor);
  const a = await service.prepare(await input());
  const b = await service.prepare(await input());
  const results = await Promise.allSettled(
    [a, b].map((x) => service.decide({ ...x.review, decision: 'approve' })),
  );
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const duplicate = await service.prepare(await input());
  expect(duplicate.canApprove).toBe(false);
  const { recordId, revision } = duplicate.duplicates[0]!;
  expect(
    (await service.decide({ ...duplicate.review, decision: 'reuse', reuse: { recordId, revision } })).status,
  ).toBe('reused');
  const saved = await new FormDraftService(h.ctx, actor).get(duplicate.review.draftId);
  expect(await service.status({ requestKey: duplicate.review.requestKey })).toMatchObject({
    status: 'reused',
    recordId,
    revision,
  });
  expect(saved.input.reuse).toEqual({ recordId, revision });
  await expect(service.decide({ ...duplicate.review, decision: 'discard' })).rejects.toThrow();
  expect(await h.ctx.store.list({ kind: 'material' })).toHaveLength(1);
});

it('requires a host identity and explicit review, then recovers the same receipt over HTTP', async () => {
  const { default: Fastify } = await import('fastify');
  const { registerCllRoutes } = await import('../api/routes/cll.js');
  h = await recordHarness();
  let current: string | null = null;
  const app = Fastify();
  registerCllRoutes(
    app,
    async () => current,
    () => {
      throw new Error('unexpected inference');
    },
    h.ctx,
  );
  const post = (action: string, payload: object) =>
    app.inject({ method: 'POST', url: '/cll/review/' + action, payload });
  const req = await input();
  expect((await post('prepare', req)).statusCode).toBe(401);
  current = actor;
  expect((await post('prepare', { ...req, profile: 'fixture' })).statusCode).toBe(409);
  const pending = await post('prepare', req);
  expect(pending.statusCode).toBe(200);
  expect(await h.ctx.store.list({ kind: 'material' })).toHaveLength(0);
  const decision = { ...pending.json().review, decision: 'approve' };
  const accepted = await post('decide', decision);
  expect(accepted.json().status).toBe('committed');
  expect((await post('decide', decision)).json()).toEqual(accepted.json());
  await app.close();
});

it('reviews one exact revision, captures history, rejects stale approvals and retires equipment', async () => {
  const { LifecycleEngine } = await import('../lifecycle/LifecycleEngine.js');
  const { loadLifecyclesFromDir } = await import('../lifecycle/LifecycleLoader.js');
  h = await recordHarness();
  const engine = new LifecycleEngine();
  loadLifecyclesFromDir(h.ctx.schemaDir + '/core/lifecycles', engine);
  h.ctx.lifecycleEngine = engine;
  const service = new InsertReviewService(h.ctx, actor, async () => actor);
  const approve = async (r: Awaited<ReturnType<typeof service.prepare>>) =>
    service.decide({ ...r.review, decision: 'approve' });
  const initial = await service.prepare(await input(true));
  await approve(initial);
  const id = initial.writes[0]!.recordId;
  const history = () => service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
  const before = await history();
  const change = async (source: string) => {
    const report = await author({ kind: 'source', source }, installedContext(false), () => undefined);
    return service.prepare({
      source,
      requestKey: randomUUID(),
      revision: report.document.revision,
      attested: false,
    });
  };
  const target = 'equipment @"' + id + '" EXPECT REVISION "' + before.revision + '"';
  const first = await change('UPDATE ' + target + ' SET name = "Reader B";');
  expect(first.diff).toEqual([{ field: 'name', before: 'Reader 1', after: 'Reader B' }]);
  const stale = await change('UPDATE ' + target + ' SET name = "Reader C";');
  expect((await history()).revision).toBe(before.revision);
  const saved = await approve(first);
  expect(await approve(first)).toEqual(saved);
  await expect(approve(stale)).rejects.toThrow();
  const after = await history();
  expect(after.history.map((r) => r.snapshot.name)).toEqual(expect.arrayContaining(['Reader 1', 'Reader B']));
  await approve(await change('RETIRE equipment @"' + id + '" EXPECT REVISION "' + after.revision + '";'));
  const retired = await history();
  expect(retired.current).toMatchObject({ name: 'Reader B', state: 'archived' });
  await expect(
    change('UPDATE equipment @"' + id + '" EXPECT REVISION "' + retired.revision + '" SET name = "X";'),
  ).rejects.toThrow();
});

it.each(['material', 'equipment'] as const)(
  'qualifies native parity and controlled acceptance of %s',
  async (kind) => {
    h = await recordHarness();
    const { LocalCreationTaskService } = await import('../agent-runtime/LocalCreationTaskService.js');
    const { EquipmentCreationTaskService } = await import('../agent-runtime/EquipmentCreationTaskService.js');
    const { evidence } = await import('./qualificationEvidence.js');
    const physical = kind === 'equipment';
    const owner = physical
      ? new EquipmentCreationTaskService(h.ctx, h.ctx.workspaceRoot, actor)
      : new LocalCreationTaskService(h.ctx, h.ctx.workspaceRoot, actor);
    const req = await input(physical);
    const report = await author({ kind: 'source', source: req.source }, installedContext(false), () => {
      throw Error('Inference attempted');
    });
    const plan = report.results[0]!.entries.plan;
    if (!('supplied' in plan)) throw Error('Missing insert plan');
    const native = await owner.prepareInsert(kind, plan.supplied, physical, 'qualification', randomUUID());
    const counts = async () => (await h.ctx.store.list({ kind })).length;
    let current = actor;
    const service = new InsertReviewService(h.ctx, actor, async () => current);
    const review = await service.prepare(req);
    const { id: _, ...payload } = review.writes[0]!.payload as Record<string, unknown>;
    const { id: __, ...expected } = native.writes[0]!.payload as Record<string, unknown>;
    expect(payload).toEqual(expected);
    expect(native.writes.length).toBe(review.graph.creates.length);
    expect(review.graph.updates).toEqual([]);
    const decision = { ...review.review, decision: 'approve' };
    current = 'USR-REVOKED';
    const denied = await Promise.allSettled([service.decide(decision)]);
    current = actor;
    const unauthorizedPermanentWrites = await counts();
    expect(denied[0]!.status).toBe('rejected');
    expect(unauthorizedPermanentWrites).toBe(0);
    const receipt = await service.decide(decision);
    expect(receipt.status).toBe('committed');
    const retry = await service.decide(decision);
    expect(retry).toEqual(receipt);
    const id = review.writes[0]!.recordId;
    const read = await service.history({ source: 'SHOW HISTORY OF @"' + id + '";' });
    expect(read.current).toEqual(review.writes[0]!.payload);
    expect(receipt).toMatchObject({ recordId: id, returning: { id, name: payload.name } });
    const duplicate = await service.prepare(await input(physical));
    expect(duplicate.canApprove).toBe(false);
    const { recordId, revision } = duplicate.duplicates[0]!;
    const reuse = await service.decide({
      ...duplicate.review,
      decision: 'reuse',
      reuse: { recordId, revision },
    });
    expect(reuse.status).toBe('reused');
    expect(await counts()).toBe(1);
    evidence(kind, {
      parity: Number(native.writes.length === review.graph.creates.length),
      created: await counts(),
      reused: Number(reuse.status === 'reused'),
      blocked: denied.filter((d) => d.status === 'rejected').length,
      duplicateRetries: Number(retry.status === 'committed'),
      unauthorizedPermanentWrites,
    });
  },
  30000,
);
