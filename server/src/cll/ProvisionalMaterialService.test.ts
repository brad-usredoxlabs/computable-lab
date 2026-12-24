import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { recordHarness } from '../contracts/recordHarness.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createRecordStore } from '../store/RecordStoreImpl.js';
import { SourceReadService, withReadActor } from '../security/SourceReadService.js';
import { loadOperationConsentPolicy } from '../policy/OperationConsent.js';
import { ProvisionalMaterialService, type MaterialHost } from './ProvisionalMaterialService.js';
import { author, installedContext } from './author.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
const context = installedContext(false);
async function proposal(
  requestKey: string,
  name = 'Conditioned medium',
  source = 'INSERT PROVISIONAL INTO material(name,domain) VALUES (' +
    JSON.stringify(name) +
    ',"media") AS test RETURNING id;',
) {
  const report = await author({ kind: 'source', source }, context, () => {
    throw Error('Unexpected inference');
  });
  return { requestKey, source, revision: report.document.revision };
}
const scope = {
  installationId: 'local',
  projectId: 'project',
  designId: 'design-1',
  userId: 'USR-A',
  agentId: 'assistant',
};
let host: MaterialHost;
let policy: ReturnType<typeof loadOperationConsentPolicy>;
async function reopen() {
  const repoAdapter = createEmbeddedGitRepoAdapter({
    repoId: 'main',
    dataDir: join(h.root, 'git'),
    branch: 'main',
    recordsDir: 'records',
    authorName: 'Test',
    authorEmail: 'test@example.test',
  });
  await repoAdapter.initialize();
  const store = createRecordStore(repoAdapter, h.ctx.validator, h.ctx.lintEngine);
  const service = new ProvisionalMaterialService(
    { ...h.ctx, repoAdapter, store },
    () => host,
    () => policy,
  );
  const sources = new SourceReadService(store, { query: async () => [] });
  const rows = () => service.read(sources, [], (view) => view.search(view.preview(), ''));
  return {
    store,
    repoAdapter,
    service,
    sources,
    rows,
    head: async () => (await repoAdapter.captureSnapshot()).commit,
  };
}
beforeEach(async () => {
  h = await recordHarness(undefined, 'local');
  policy = loadOperationConsentPolicy(h.ctx);
  policy.provisionalRecords!.enabled = true;
  host = {
    ...scope,
    permissionRevision: 'acl-1',
    grant: { ...scope, operation: 'propose-provisional', kind: 'material' },
    now: new Date('2026-12-01T00:00:00Z'),
    consumer: 'design',
    inUse: () => false,
    modelRevision: 'qwen-v1',
    sources: {
      name: { origin: 'scientist', sourceId: 'message', sourceRevision: '1', citations: [] },
      domain: { origin: 'inferred', sourceId: 'draft', sourceRevision: '2', citations: ['reference-id'] },
    },
  };
});
afterEach(async () => h.close());
const asUser = <T>(action: () => Promise<T>) => withReadActor({ userId: scope.userId }, action);

it(
  'publishes one scoped envelope and the same verified receipt across concurrent retries and reload',
  () =>
    asUser(async () => {
      const a = await reopen(),
        b = await reopen(),
        input = await proposal('one');
      const [first, second] = await Promise.all([a.service.create(input), b.service.create(input)]);
      expect(first).toEqual(second);
      expect(first.transactionId).toMatch(/^TXN-/);
      const c = await reopen();
      const before = await c.head();
      expect(await c.service.create(input)).toEqual(first);
      await expect(c.service.create(await proposal('one', 'Changed'))).rejects.toThrow();
      expect(await c.head()).toBe(before);
      const rows = await c.rows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        revision: first.revision,
        record: {
          recordId: first.recordId,
          provisional: { claims: { domain: { standing: 'unverified', citations: ['reference-id'] } } },
        },
      });
      expect(await c.store.get(first.recordId)).toBeNull();
      expect(await c.store.exists(first.recordId)).toBe(false);
      expect(await c.store.list({ kind: 'material' })).toEqual([]);
      expect(
        (
          await c.store.create({
            envelope: {
              recordId: 'DERIVED',
              schemaId: 'x',
              payload: { kind: 'other', source: first.recordId },
            },
            skipValidation: true,
          })
        ).success,
      ).toBe(false);
    }),
  30000,
);

it('keeps identical labels distinct across origins and isolates designs', () =>
  asUser(async () => {
    const { service, rows } = await reopen();
    const first = await service.create(await proposal('a'));
    host.sources.name!.sourceRevision = 'another';
    const second = await service.create(await proposal('b'));
    expect(second.recordId).not.toBe(first.recordId);
    expect(second.candidates).toEqual([first.recordId]);
    expect(await rows()).toHaveLength(2);
    host.designId = 'other';
    host.grant!.designId = 'other';
    expect(await rows()).toEqual([]);
    const third = await service.create(await proposal('a'));
    expect(third.candidates).toEqual([]);
    expect(third.recordId).not.toBe(first.recordId);
    await expect(service.discard({ ...pick(first), requestKey: 'discard' })).rejects.toThrow();
    expect(await rows()).toHaveLength(1);
  }));
function pick({ recordId, revision }: { recordId: string; revision: string }) {
  return { recordId, revision };
}
it('checks quota and expiry, protects live dependencies and tombstones a discarded revision', () =>
  asUser(async () => {
    policy.provisionalRecords!.material.maxPerDesign = 1;
    const { service, rows } = await reopen();
    const create = await proposal('first');
    const first = await service.create(create);
    await expect(service.create(await proposal('second'))).rejects.toThrow();
    const discard = { ...pick(first), requestKey: 'discard' };
    await expect(service.discard({ ...discard, revision: '0'.repeat(64) })).rejects.toThrow();
    host.inUse = () => true;
    await expect(service.discard(discard)).rejects.toThrow();
    host.inUse = () => false;
    const receipt = await service.discard(discard);
    expect(await service.discard(discard)).toEqual(receipt);
    expect(await service.create(create)).toEqual(first);
    expect(await rows()).toEqual([]);
    const next = await service.create(await proposal('second'));
    host.now = new Date('2026-12-08T00:00:00Z');
    expect(await rows()).toEqual([]);
    await expect(service.discard({ ...pick(next), requestKey: 'expired' })).rejects.toThrow();
    await service.create(await proposal('third'));
    expect(await rows()).toHaveLength(1);
  }));
it('rejects untrusted or stale requests before publication', async () => {
  const { service, head } = await reopen();
  const input = await proposal('invalid');
  const before = await head();
  await expect(service.create(input)).rejects.toThrow();
  await asUser(async () => {
    await expect(service.create({ ...input, authority: 'approved' })).rejects.toThrow();
    await expect(service.create({ ...input, revision: '0'.repeat(64) })).rejects.toThrow();
    await expect(
      service.create(await proposal('bad', '', 'INSERT INTO material(name,domain) VALUES ("Test","media");')),
    ).rejects.toThrow();
    await expect(
      service.create(await proposal('bad', '', 'INSERT PROVISIONAL INTO material(name) VALUES ("Test");')),
    ).rejects.toThrow();
    policy.provisionalRecords!.enabled = false;
    await expect(service.create(input)).rejects.toThrow();
    policy.provisionalRecords!.enabled = true;
    host.consumer = 'simulation';
    await expect(service.create(input)).rejects.toThrow();
    host.consumer = 'design';
    host.sources.name!.origin = 'reference';
    await expect(service.create(input)).rejects.toThrow();
    delete host.grant;
    await expect(service.create(input)).rejects.toThrow();
  });
  expect(await head()).toBe(before);
});

it('rechecks a revoked scope at publication, including after staging a valid result', () =>
  asUser(async () => {
    const { service, repoAdapter, head } = await reopen();
    const before = await head();
    const publish = repoAdapter.publish.bind(repoAdapter);
    vi.spyOn(repoAdapter, 'publish').mockImplementationOnce((plan, checks) => {
      delete host.grant;
      return publish(plan, checks);
    });
    await expect(service.create(await proposal('revoked'))).rejects.toThrow();
    expect(await head()).toBe(before);
  }));

it(
  'validates live record references and refuses stale source revisions',
  () =>
    asUser(async () => {
      const { store, service, head } = await reopen();
      const base = 'https://computable-lab.com/schema/computable-lab/';
      const user = await store.create({
        envelope: {
          recordId: 'USR-A',
          schemaId: base + 'user.schema.yaml',
          payload: {
            kind: 'user',
            recordId: 'USR-A',
            username: 'user-a',
            displayName: 'Test user',
            status: 'active',
            email: 'user-a@example.test',
          },
        },
      });
      expect(user.success).toBe(true);
      const source = await store.create({
        actor: 'USR-A',
        envelope: {
          recordId: 'MAT-REF',
          schemaId: base + 'material.schema.yaml',
          payload: { kind: 'material', id: 'MAT-REF', domain: 'media', name: 'Existing' },
        },
      });
      expect(source.success, source.error).toBe(true);
      host.sources.name = {
        origin: 'reference',
        sourceId: 'MAT-REF',
        sourceRevision: (await store.get('MAT-REF'))!.meta!.contentSha!,
        citations: [],
      };
      await service.create(await proposal('reference'));
      const variation =
        'UPDATE PROVISIONAL material @"MAT-REF" EXPECT REVISION "' +
        host.sources.name.sourceRevision +
        '" SET domain = "other";';
      const variant = await service.change(await proposal('variant', '', variation));
      expect(variant.recordId).not.toBe('MAT-REF');
      expect(
        (await service.history(variant.recordId)).current?.record.provisional.variationOf?.recordId,
      ).toBe('MAT-REF');
      expect((await store.get('MAT-REF'))!.payload).toMatchObject({ domain: 'media' });
      const before = await head();
      host.sources.name.sourceRevision = 'stale';
      await expect(service.create(await proposal('stale'))).rejects.toThrow();
      expect(await head()).toBe(before);
    }),
  30000,
);

it(
  'does not let independent transactions overrun a single remaining place',
  () =>
    asUser(async () => {
      policy.provisionalRecords!.material.maxPerDesign = 1;
      const a = await reopen(),
        b = await reopen();
      const first = await proposal('one'),
        second = await proposal('two');
      const outcomes = await Promise.allSettled([a.service.create(first), b.service.create(second)]);
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(await a.rows()).toHaveLength(1);
    }),
  30000,
);

it('keeps the ordinary repository read-only from inside a design read and invalidates outstanding previews', () =>
  asUser(async () => {
    const { service, sources } = await reopen();
    const input = await proposal('live');
    const stored = await service.create(input);
    const second = await proposal('nested');
    const revision = await service.read(sources, [], async (view) => {
      await expect(service.create(second)).rejects.toThrow();
      return view.preview();
    });
    await service.discard({ requestKey: 'remove', ...pick(stored) });
    await expect(service.read(sources, [], (view) => view.get(revision, stored.recordId))).rejects.toThrow();
  }));

it('keeps the operation unavailable without transactional durability', () =>
  asUser(async () => {
    const service = new ProvisionalMaterialService(
      h.ctx,
      () => host,
      () => policy,
    );
    await expect(service.create(await proposal('non-atomic'))).rejects.toThrow();
  }));

it('reuses the scoped material across design edits and rejects stale or expired links', () =>
  asUser(async () => {
    const { service, sources, rows } = await reopen();
    let source = 'DESIGN screen USING serial_dilution WITH medium = material("RPMI");';
    const request = async () => ({
      revision: (await author({ kind: 'source', source }, context, () => undefined)).document.revision,
      objective: 'screen',
      field: 'medium.label',
    });
    const link = await request();
    const bind = (l: typeof link) => service.bindDependency(sources, () => source, l);
    delete policy.provisionalRecords!.writesPaused;
    const first = await bind(link);
    policy.provisionalRecords!.writesPaused = false;
    expect(first).toMatchObject({
      objective: link.objective,
      field: link.field,
      name: 'RPMI',
      domain: 'media',
      permanentUse: false,
      expiresAt: expect.any(String),
    });
    expect(await bind(link)).toEqual(first);
    expect(await service.dependencyCurrent(sources, () => source, first)).toBe(true);
    source += ' BIND screen.factor = 3;';
    expect(await service.dependencyCurrent(sources, () => source, first)).toBe(false);
    await expect(bind(link)).rejects.toThrow();
    const next = await request();
    expect((await bind(next)).recordId).toBe(first.recordId);
    await expect(bind({ ...next, field: 'source' })).rejects.toThrow();
    expect(await rows()).toHaveLength(1);
    host.now = new Date(first.expiresAt);
    await expect(bind(next)).rejects.toThrow();
    expect(await rows()).toHaveLength(0);
  }));

it('promotes only a current scoped dependency and preserves the historical design', () =>
  asUser(async () => {
    const { InsertReviewService } = await import('../agent-runtime/InsertReviewService.js');
    const { AuthorizationService } = await import('../security/AuthorizationService.js');
    const { create } = await import('../contracts/recordHarness.js');
    const { randomUUID } = await import('node:crypto');
    const { store, repoAdapter, service, sources, rows } = await reopen();
    const ctx = { ...h.ctx, store, repoAdapter, authorizationService: new AuthorizationService(store) };
    await create(ctx, 'user', {
      kind: 'user',
      recordId: scope.userId,
      username: 'user-a',
      displayName: 'User A',
      email: 'a@example.test',
      status: 'active',
    });
    let design = 'DESIGN screen USING serial_dilution WITH medium = material("RPMI");';
    const revision = (await author({ kind: 'source', source: design }, context, () => undefined)).document
      .revision;
    const link = await service.bindDependency(sources, () => design, {
      revision,
      objective: 'screen',
      field: 'medium.label',
    });
    const review = new InsertReviewService(
      ctx,
      scope.userId,
      async () => scope.userId,
      () => service.promotionOrigin(sources, () => design, link),
    );
    host.designId = host.grant!.designId = 'another-design';
    const crossDesignLeaks = (await rows()).length;
    expect(crossDesignLeaks).toBe(0);
    host.designId = host.grant!.designId = scope.designId;
    policy.provisionalRecords!.writesPaused = true;
    const pending = await review.preparePromotion(randomUUID());
    policy.provisionalRecords!.writesPaused = false;
    expect(pending.graph.rebind).toEqual([
      {
        objective: 'screen',
        field: 'medium.label',
        from: link.recordId,
        revision: link.recordRevision,
        to: pending.writes[0]!.recordId,
      },
    ]);
    const decision = { ...pending.review, decision: 'approve' };
    const original = design;
    design += ' BIND screen.factor = 3;';
    await expect(review.decide(decision)).rejects.toThrow();
    expect(await store.list({ kind: 'material' })).toHaveLength(0);
    design = original;
    const accepted = await review.decide(decision);
    expect(accepted).toMatchObject({
      status: 'committed',
      origin: { recordRevision: link.recordRevision },
      recordId: pending.writes[0]!.recordId,
    });
    expect(await rows()).toHaveLength(1);
    design = original.replace('RPMI', 'DMEM');
    const second = await service.bindDependency(sources, () => design, {
      revision: (await author({ kind: 'source', source: design }, context, () => undefined)).document
        .revision,
      objective: 'screen',
      field: 'medium.label',
    });
    const another = new InsertReviewService(
      ctx,
      scope.userId,
      async () => scope.userId,
      () => service.promotionOrigin(sources, () => design, second),
    );
    const expired = await another.preparePromotion(randomUUID());
    host.now = new Date(second.expiresAt);
    host.retention = () => ({
      open: false,
      pinned: false,
      held: false,
      mayRenew: false,
      archiveAfterHours: 0,
    });
    const [promotion, cleanup] = await Promise.allSettled([
      another.decide({ ...expired.review, decision: 'approve' }),
      service.cleanup(),
    ]);
    expect(promotion.status).toBe('rejected');
    expect(cleanup.status).toBe('fulfilled');
    expect(await store.list({ kind: 'material' })).toHaveLength(1);
    expect((await service.history(second.recordId)).history.at(-1)?.operation).toBe('archive');
    const { evidence } = await import('./qualificationEvidence.js');
    evidence('scope', {
      crossDesignLeaks,
      promoted: (await store.list({ kind: 'material' })).length,
      expired: cleanup.status === 'fulfilled' ? cleanup.value.archived.length : 0,
      blocked: Number(promotion.status === 'rejected'),
    });
  }));

it('protects answers, pins edits, renews under policy and archives only abandoned revisions', () =>
  asUser(async () => {
    const { service, rows } = await reopen();
    const created = await service.create(await proposal('make'));
    const { recordId } = created;
    const change = async (key: string, field: string, value: string) => {
      const source =
        'UPDATE PROVISIONAL material @"' +
        recordId +
        '" EXPECT REVISION "' +
        created.revision +
        '" SET ' +
        field +
        ' = "' +
        value +
        '";';
      return service.change(await proposal(key, '', source));
    };
    await expect(change('name', 'name', 'Replaced')).rejects.toThrow();
    host.protectedFields = () => ['domain'];
    await expect(change('held', 'domain', 'other')).rejects.toThrow();
    host.protectedFields = () => [];
    const edited = await change('edit', 'domain', 'other');
    expect(edited.revision).not.toBe(created.revision);
    expect(await change('edit', 'domain', 'other')).toEqual(edited);
    await expect(change('stale', 'domain', 'cell_line')).rejects.toThrow();
    const r = { mayRenew: false, held: false, open: false, pinned: false, archiveAfterHours: 1 };
    host.retention = () => r;
    host.now = new Date('2026-12-02T00:00:00Z');
    const renewal = { recordId, revision: edited.revision, requestKey: 'renew' };
    await expect(service.renew(renewal)).rejects.toThrow();
    r.mayRenew = true;
    const renewed = await service.renew(renewal);
    host.now = new Date('2026-12-08T01:00:00Z');
    expect(await rows()).toHaveLength(1);
    host.now = new Date('2026-12-09T00:00:00Z');
    expect(await rows()).toHaveLength(0);
    expect((await service.cleanup()).preserved).toEqual([recordId]);
    host.now = new Date('2026-12-10T00:00:00Z');
    for (const key of ['held', 'open', 'pinned'] as const) {
      r[key] = true;
      expect((await service.cleanup()).preserved).toEqual([recordId]);
      r[key] = false;
    }
    host.inUse = () => true;
    expect((await service.cleanup()).preserved).toEqual([recordId]);
    host.inUse = () => false;
    expect((await service.cleanup()).archived[0]).toMatchObject({ recordId, revision: renewed.revision });
    expect((await service.cleanup()).archived).toEqual([]);
    const audit = await service.history(recordId);
    expect(audit.history.map((h) => h.operation)).toEqual(['edit', 'renew', 'archive']);
    expect(audit.history[0]!.record.payload.domain).toBe('media');
    delete host.grant;
    await expect(service.history(recordId)).rejects.toThrow();
  }));

it('pauses automatic mutations while preserving scoped reads and review', () =>
  asUser(async () => {
    const { service, rows, head } = await reopen();
    const first = await service.create(await proposal('one'));
    const baseline = await head();
    policy.provisionalRecords!.writesPaused = true;
    expect(await rows()).toHaveLength(1);
    expect((await service.history(first.recordId)).current?.revision).toBe(first.revision);
    await expect(service.create(await proposal('two'))).rejects.toThrow();
    await expect(service.discard({ ...pick(first), requestKey: 'discard' })).rejects.toThrow();
    expect(await head()).toBe(baseline);
    policy.provisionalRecords!.writesPaused = false;
    await service.discard({ ...pick(first), requestKey: 'discard' });
    expect(await rows()).toHaveLength(0);
  }));
