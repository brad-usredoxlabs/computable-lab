import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { recordHarness, BASE } from '../contracts/recordHarness.js';
import { createEmbeddedGitRepoAdapter } from '../repo/EmbeddedGitRepoAdapter.js';
import { createRecordStore, RecordStoreImpl } from './RecordStoreImpl.js';
import type { RecordEnvelope, RecordStore, RecordStoreConfig } from './types.js';
import { contentHash, object, RecordRevisionService, token } from '../revisions/RecordRevisionService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { transactionId, type TransactionRequest } from '../transactions/contract.js';
import { JsonLdIndex } from '../jsonld-index/JsonLdIndex.js';
import { JsonLdProjector } from '../jsonld/JsonLdProjector.js';
import { AuditEventService } from '../governance/AuditEventService.js';
import { LifecycleEngine } from '../lifecycle/LifecycleEngine.js';
import { loadLifecyclesFromDir } from '../lifecycle/LifecycleLoader.js';
import { OwnershipPolicyService } from '../security/OwnershipPolicyService.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';

const study = (id: string): RecordEnvelope => ({ recordId: id, schemaId: BASE + 'study.schema.yaml', payload: { kind: 'study', recordId: id, title: id, shortSlug: id.toLowerCase() } });
const user = (id: string): RecordEnvelope => ({ recordId: id, schemaId: BASE + 'user.schema.yaml', payload: { kind: 'user', recordId: id, username: id.toLowerCase(), displayName: id, email: id.toLowerCase() + '@example.test', status: 'active' } });
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };

describe('record transaction unit of work (real Git and schema corpus)', () => {
  let harness: Awaited<ReturnType<typeof recordHarness>>;
  let repo: ReturnType<typeof createEmbeddedGitRepoAdapter>;
  let store: RecordStoreImpl;
  let ordinal: number;
  let indexes: JsonLdIndex[];
  const makeStore = (config: Partial<RecordStoreConfig> = {}) => createRecordStore(repo, harness.ctx.validator, harness.ctx.lintEngine, {
    cascadePolicyPath: fileURLToPath(new URL('../../../schema/store/reference-cascade.yaml', import.meta.url)), ...config,
  });
  const request = (overrides: Partial<TransactionRequest> = {}): TransactionRequest => ({ version: 1, repositoryId: 'main', actorId: 'USR-A', operationId: 'test-' + ++ordinal, requestFingerprint: contentHash({ test: ordinal }), message: 'Save bounded record transaction', durability: 'embedded-bare', nesting: 'join', limits: { maxRecords: 100, maxFiles: 100, maxBytes: 1000000, maxDurationMs: 30000 }, ...overrides });
  const head = async () => (await repo.captureSnapshot()).commit;
  const create = async (record: RecordEnvelope, actor?: string) => {
    const result = await store.create({ envelope: record, ...(actor ? { actor } : {}) });
    expect(result.success, JSON.stringify(result)).toBe(true);
    return (await store.get(record.recordId))!;
  };
  beforeEach(async () => {
    harness = await recordHarness(undefined, 'local');
    repo = createEmbeddedGitRepoAdapter({ repoId: 'main', dataDir: join(harness.root, 'git'), branch: 'main', recordsDir: 'records', authorName: 'Test', authorEmail: 'test@example.test' });
    await repo.initialize();
    store = makeStore(); ordinal = 0; indexes = [];
    await create(user('USR-A')); await create(user('USR-B'));
  }, 30000);
  afterEach(async () => { for (const index of indexes) index.close(); await harness.close(); });

  it('standalone creator-owned create commits resource, policy and durable notification together', async () => {
    const before = await head(), hook = vi.fn(async notification => { const batch = await notification.loadCurrent(); expect(batch.upserts).toHaveLength(2); });
    store.setWriteHook({ onUpsert() {}, onDelete() {}, onCommit: hook });
    const result = await store.create({ envelope: { ...study('STU-ONE'), meta: { createdBy: 'USR-A' } } });
    expect(result.success, result.error).toBe(true);
    expect(result.transaction?.status).toBe('committed');
    if (result.transaction?.status !== 'committed') throw new Error(JSON.stringify(result));
    const receipt = result.transaction.receipt;
    expect(receipt.document.baseCommit).toBe(before);
    expect(receipt.document.writes.map(write => write.category).sort()).toEqual(['access-policy', 'record', 'repository-file']);
    expect(hook).toHaveBeenCalledTimes(1);
    expect((await store.get('ACL-STU-ONE'))?.payload).toMatchObject({ ownerUserId: 'USR-A', resourceRef: { id: 'STU-ONE' } });
    expect(result.envelope?.meta?.gitCommit).toBe(receipt.commit);
    expect(receipt.indexState).toBe('complete');
  });

  it('preserves response-level refusals when atomic policy planning strips an unresolved grant', async () => {
    await create({ recordId: 'OWN-LAB-DEFAULT', schemaId: BASE + 'ownership-policy.schema.yaml', payload: {
      kind: 'ownership-policy', recordId: 'OWN-LAB-DEFAULT', title: 'Lab defaults', scope: { type: 'lab', id: 'lab' }, labOwnerUserId: 'USR-A',
      fallback: { owner: 'creator', visibility: 'private', filedTo: 'none', editRoles: ['owner'], shareTargets: ['group'] },
      kindRules: [{ kind: 'study', owner: 'creator', visibility: 'private', filedTo: 'none', editRoles: ['owner'], shareTargets: ['group'], defaultGrants: [{ principalType: 'group', principalId: 'GRP-MISSING', role: 'editor' }] }],
    } });
    const authorizationService = new AuthorizationService(store, new OwnershipPolicyService(store));
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined, {
      identityService: { resolveRequestUser: async () => ({ userId: 'USR-A', isSystem: false }) },
      authorizationService, ownershipPolicyService: new OwnershipPolicyService(store),
    } as any);
    const reply: any = { status: () => reply, code: () => reply, send: (body: unknown) => body };
    const record = study('STU-REFUSAL');
    const response = await handlers.createRecord({ body: { schemaId: record.schemaId, recordId: record.recordId, payload: record.payload }, headers: {} } as any, reply);
    expect(response, JSON.stringify(response)).toMatchObject({ success: true, mintRefusals: [{ kind: 'unresolvable-principal', principalId: 'GRP-MISSING' }] });
    expect((response as any).mintRefusals).toHaveLength(1);
    const createdId = (response as any).record.recordId;
    expect((await store.get('ACL-' + createdId))?.payload).toMatchObject({ ownerUserId: 'USR-A', grants: [] });
    expect(JSON.stringify((response as any).record.payload)).not.toContain('mintRefusals');
  });

  it('nested helpers join one publication; staged revisions never invent a containing commit', async () => {
    const req = request(), before = await head(); let stagedRevision!: RecordEnvelope;
    const outcome = await store.transaction(req, async scoped => {
      const result = await store.create({ envelope: study('STU-NEW') });
      expect(result.success).toBe(true);
      expect(await scoped.get('STU-NEW')).toBeTruthy();
      expect(await scoped.withCommittedSnapshot!(committed => committed.get('STU-NEW'))).toBeNull();
      stagedRevision = await new RecordRevisionService(store).capture((await store.get('STU-NEW'))!, 'USR-A', 'edit');
      const nested = await scoped.transaction!(req, async () => store.create({ envelope: study('STU-SECOND') }));
      expect(nested.status).toBe('staged');
      expect(await head()).toBe(before);
      return 'done';
    });
    expect(outcome.status, JSON.stringify(outcome)).toBe('committed');
    if (outcome.status !== 'committed') throw new Error(JSON.stringify(outcome));
    expect(outcome.receipt.document.baseCommit).toBe(before);
    expect(outcome.value).toBe('done');
    expect(outcome.receipt.document.writes.filter(write => write.category !== 'repository-file')).toHaveLength(6);
    expect(object(stagedRevision.payload).gitCommit).toBeUndefined();
    expect((await store.get(stagedRevision.recordId))?.meta?.gitCommit).toBe(outcome.receipt.commit);
    expect(await new RecordRevisionService(store).capture((await store.get('STU-NEW'))!, 'USR-A', 'edit')).toMatchObject({ recordId: stagedRevision.recordId });
    expect(await head()).toBe(outcome.receipt.commit);
  });

  it('rolls back records and policies even when a caller ignores a validation failure', async () => {
    const before = await head();
    const outcome = await store.transaction(request(), async () => {
      await store.create({ envelope: study('STU-GOOD') });
      const bad = study('STU-BAD'); delete object(bad.payload).title;
      expect((await store.create({ envelope: bad })).success).toBe(false);
    });
    expect(outcome).toMatchObject({ status: 'not-committed', error: { code: 'validation' } });
    expect(await head()).toBe(before);
    expect(await store.get('STU-GOOD')).toBeNull();
    expect(await store.get('ACL-STU-GOOD')).toBeNull();
  });

  it('does no physical write or index notification for a content-equal update', async () => {
    const record = await create(study('STU-SAME'), 'USR-A'), before = await head();
    const hook = vi.fn(); store.setWriteHook({ onUpsert() {}, onDelete() {}, onCommit: hook });
    const result = await store.update({ envelope: record, expectedSha: token(record)!, actor: 'USR-A' });
    expect(result).toMatchObject({ success: true, unchanged: true });
    expect(await head()).toBe(before); expect(hook).not.toHaveBeenCalled();
  });

  it('preserves append-only and declared content-lock walls for the complete staged unit', async () => {
    const source = await create(study('STU-SNAPSHOT'), 'USR-A');
    const revision = await new RecordRevisionService(store).capture(source, 'USR-A', 'edit');
    const protocol = await create({ recordId: 'PRO-LOCKED', schemaId: BASE + 'protocol.schema.yaml', payload: { kind: 'protocol', recordId: 'PRO-LOCKED', title: 'Locked protocol', steps: [{ stepId: 'observe', label: 'Observe', ordinal: 1, kind: 'other', intent: { semanticVerb: { canonical: 'observe' } }, description: 'Observe the sample' }], lifecycleId: 'document-control', state: 'effective' } }, 'USR-A');
    const before = await head();
    const immutable = await store.transaction(request(), async () => {
      await store.create({ envelope: study('STU-ROLLBACK') });
      const result = await store.update({ envelope: revision, expectedSha: token(revision)! });
      expect(result).toMatchObject({ success: false, error: expect.stringContaining('APPEND_ONLY') });
    });
    expect(immutable.status).toBe('not-committed'); expect(await head()).toBe(before);
    const locked = await store.update({ envelope: { ...protocol, payload: { ...object(protocol.payload), title: 'Forbidden content edit' } }, expectedSha: token(protocol)!, actor: 'USR-A' });
    expect(locked).toMatchObject({ success: false, error: expect.stringContaining('CONTROLLED_RECORD_LOCKED') }); expect(await head()).toBe(before);
    expect(await store.get('STU-ROLLBACK')).toBeNull();
  });

  it('stages lifecycle bypass audit and its policy alongside the state change', async () => {
    const engine = new LifecycleEngine();
    loadLifecyclesFromDir(fileURLToPath(new URL('../../../schema/core/lifecycles', import.meta.url)), engine);
    store.setLifecycleBypassAudit({ engine, audit: new AuditEventService(store) });
    const protocol = await create({ recordId: 'PRO-AUDIT', schemaId: BASE + 'protocol.schema.yaml', payload: { kind: 'protocol', recordId: 'PRO-AUDIT', title: 'Audited protocol', steps: [{ stepId: 'observe', label: 'Observe', ordinal: 1, kind: 'other', intent: { semanticVerb: { canonical: 'observe' } }, description: 'Observe the sample' }], lifecycleId: 'document-control', state: 'draft' } }, 'USR-A');
    const before = await head();
    const result = await store.update({ envelope: { ...protocol, payload: { ...object(protocol.payload), state: 'in_review' } }, expectedSha: token(protocol)!, actor: 'USR-A' });
    expect(result.success, JSON.stringify(result)).toBe(true);
    expect(result.transaction).toMatchObject({ status: 'committed', receipt: { document: { baseCommit: before } } });
    const events = await store.list({ kind: 'audit-event' }); expect(events).toHaveLength(1);
    expect(events[0]?.payload).toMatchObject({ action: 'lifecycle_state_bypass', subjectId: protocol.recordId });
    expect(events[0]?.meta?.gitCommit).toBe(result.commit?.sha);
    expect((await store.get('ACL-' + events[0]!.recordId))?.meta?.gitCommit).toBe(result.commit?.sha);
    const saved = (await store.get(protocol.recordId))!;
    const createOriginal = store.create.bind(store);
    vi.spyOn(store, 'create').mockImplementation(async options => {
      if (object(options.envelope.payload).kind === 'audit-event') {
        // A real invalid store result, swallowed by the best-effort audit helper,
        // must still poison its enclosing record unit of work.
        return createOriginal({ ...options, envelope: { ...options.envelope, payload: { kind: 'audit-event' } } });
      }
      return createOriginal(options);
    });
    const unchangedHead = await head();
    const failed = await store.update({ envelope: { ...saved, payload: { ...object(saved.payload), state: 'draft' } }, expectedSha: token(saved)!, actor: 'USR-A' });
    expect(failed.success).toBe(false); expect(await head()).toBe(unchangedHead); expect(await store.list({ kind: 'audit-event' })).toHaveLength(1);
  });

  it('keeps concurrent actors isolated and publishes only the winner of a stale-base race', async () => {
    const stagedA = deferred(), stagedB = deferred(), publishA = deferred();
    const a = store.transaction(request(), async () => { await store.create({ envelope: study('STU-A') }); stagedA.resolve(); await publishA.promise; });
    const b = store.transaction(request({ actorId: 'USR-B' }), async () => { await stagedA.promise; expect(await store.get('STU-A')).toBeNull(); await store.create({ envelope: study('STU-B') }); stagedB.resolve(); await publishA.promise; });
    await stagedB.promise; publishA.resolve();
    const results = await Promise.all([a, b]);
    expect(results.filter(result => result.status === 'committed')).toHaveLength(1);
    expect(results.filter(result => result.status === 'not-committed')).toHaveLength(1);
    for (const [id, actor] of [['STU-A', 'USR-A'], ['STU-B', 'USR-B']]) {
      const record = await store.get(id!); const policy = await store.get('ACL-' + id);
      if (record) expect(policy?.payload).toMatchObject({ ownerUserId: actor }); else expect(policy).toBeNull();
    }
  });

  it('keeps a published save successful when its committed record cannot be reloaded', async () => {
    const getFile = repo.getFile.bind(repo); let failReload = false;
    const publish = repo.publish.bind(repo);
    vi.spyOn(repo, 'publish').mockImplementation(async (plan, checks) => { const result = await publish(plan, checks); failReload = result.status === 'committed'; return result; });
    vi.spyOn(repo, 'getFile').mockImplementation(async (path, snapshot) => { if (failReload) throw new Error('Committed read unavailable'); return getFile(path, snapshot); });
    const result = await store.create({ envelope: study('STU-SAVED'), actor: 'USR-A' });
    expect(result).toMatchObject({ success: true, transaction: { status: 'committed', postCommitError: expect.stringContaining('reload failed') } });
    failReload = false; expect(await store.get('STU-SAVED')).toBeTruthy();
  });

  it('returns a retryable pre-publication storage failure instead of losing the store result', async () => {
    const before = await head();
    vi.spyOn(repo, 'captureSnapshot').mockRejectedValueOnce(new Error('Snapshot read unavailable'));
    expect(await store.create({ envelope: study('STU-NOT-SAVED'), actor: 'USR-A' })).toMatchObject({ success: false, transaction: { status: 'not-committed', error: { code: 'storage' }, recovery: 'retry-same-operation' } });
    expect(await head()).toBe(before); expect(await store.get('STU-NOT-SAVED')).toBeNull();
  });

  it('does not let a staged policy grant authorize a write against committed private data', async () => {
    await create(study('STU-PRIVATE'), 'USR-A');
    const before = await head();
    const outcome = await store.transaction(request({ actorId: 'USR-B' }), async scoped => {
      const policy = (await scoped.get('ACL-STU-PRIVATE'))!;
      const changed = { ...policy, payload: { ...object(policy.payload), ownerUserId: 'USR-B' } };
      expect((await scoped.update({ envelope: changed, expectedSha: token(policy)! })).success).toBe(false);
      const auth = new AuthorizationService(scoped);
      expect(await auth.canAccess('USR-B', 'write', (await scoped.get('STU-PRIVATE'))!)).toBe(false);
    });
    expect(outcome).toMatchObject({ status: 'not-committed', error: { code: 'forbidden' } });
    expect(await head()).toBe(before);
  });

  it('collapses repeated updates and a new record deleted before publication', async () => {
    const original = await create(study('STU-EDIT'), 'USR-A');
    const result = await store.transaction(request(), async scoped => {
      for (const title of ['First edit', 'Final edit']) {
        const record = (await scoped.get(original.recordId))!;
        const update = await scoped.update({ envelope: { ...record, payload: { ...object(record.payload), title } }, expectedSha: token(record)! });
        expect(update.success).toBe(true); expect(update.envelope?.meta?.gitCommit).toBeUndefined();
      }
      await scoped.create({ envelope: study('STU-TEMP') });
      expect((await scoped.delete({ recordId: 'STU-TEMP' })).success).toBe(true);
    });
    expect(result.status, JSON.stringify(result)).toBe('committed');
    if (result.status !== 'committed') throw new Error(JSON.stringify(result));
    expect(result.receipt.document.writes.filter(write => write.category !== 'repository-file')).toHaveLength(1);
    expect((await store.get(original.recordId))?.payload).toMatchObject({ title: 'Final edit' });
    expect(await store.get('STU-TEMP')).toBeNull(); expect(await store.get('ACL-STU-TEMP')).toBeNull();
  });

  it('fails closed for an explicit transaction on the weaker filesystem store', async () => {
    const callback = vi.fn(async () => {});
    expect(await harness.ctx.store.transaction!(request(), callback)).toMatchObject({ status: 'not-committed', error: { code: 'unsupported' } });
    expect(callback).not.toHaveBeenCalled();
  });

  it('preserves a disabled standalone autoCommit policy while allowing an explicit transaction', async () => {
    Object.defineProperty(repo, 'standaloneWritesEnabled', { value: false });
    const before = await head();
    expect(await store.create({ envelope: study('STU-IMPLICIT'), actor: 'USR-A' })).toMatchObject({ success: false, transaction: { status: 'not-committed', error: { code: 'unsupported' } } });
    expect(await head()).toBe(before);
    expect(await store.transaction(request(), async () => store.create({ envelope: study('STU-EXPLICIT') }))).toMatchObject({ status: 'committed' });
  });

  it('prevents legacy file writers from rewriting durable record notifications', async () => {
    const req = request(), saved = await store.transaction(req, async () => store.create({ envelope: study('STU-OUTBOX') }));
    expect(saved.status).toBe('committed');
    const path = '.computable/record-transactions/' + transactionId(req) + '.json', original = (await repo.getFile(path))!, before = await head();
    const changed = await repo.updateFile({ path, sha: original.sha, content: '{}', message: 'Rewrite notification' });
    expect(changed.success).toBe(false); expect(await head()).toBe(before); expect((await repo.getFile(path))?.content).toBe(original.content);
  });

  it('evaluates group membership from committed records, even if a legacy-open group is staged', async () => {
    await create({ recordId: 'GRP-EDIT', schemaId: BASE + 'group.schema.yaml', payload: { kind: 'group', recordId: 'GRP-EDIT', name: 'Editors', displayName: 'Editors', status: 'active', memberUserIds: ['USR-A'], memberGroupIds: [] } });
    await create(study('STU-PRIVATE'), 'USR-A');
    const policy = (await store.get('ACL-STU-PRIVATE'))!;
    expect((await store.update({ envelope: { ...policy, payload: { ...object(policy.payload), grants: [{ principalType: 'group', principalId: 'GRP-EDIT', role: 'editor' }] } }, expectedSha: token(policy)!, actor: 'USR-A' })).success).toBe(true);
    const before = await head();
    const outcome = await store.transaction(request({ actorId: 'USR-B' }), async scoped => {
      const group = (await scoped.get('GRP-EDIT'))!;
      expect((await scoped.update({ envelope: { ...group, payload: { ...object(group.payload), memberUserIds: ['USR-A', 'USR-B'] } }, expectedSha: token(group)! })).success).toBe(true);
      const record = (await scoped.get('STU-PRIVATE'))!;
      expect(await new AuthorizationService(scoped).canAccess('USR-B', 'write', record)).toBe(false);
      expect((await scoped.update({ envelope: { ...record, payload: { ...object(record.payload), title: 'Escalated' } }, expectedSha: token(record)! })).success).toBe(false);
    });
    expect(outcome.status).toBe('not-committed'); expect(await head()).toBe(before);
  });

  it('keeps foreign actor/nested operation failures fatal if caught by the callback', async () => {
    const req = request(), before = await head();
    const result = await store.transaction(req, async scoped => {
      await store.create({ envelope: study('STU-BEFORE') });
      await expect(scoped.transaction!({ ...req, actorId: 'USR-B' }, async () => {})).rejects.toThrow(/retain/);
      await expect(store.create({ envelope: study('STU-FOREIGN'), actor: 'USR-B' })).rejects.toThrow(/actor/);
    });
    expect(result).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } }); expect(await head()).toBe(before);
  });

  it('drains unawaited mutations and rejects delayed continuations and retained scoped stores', async () => {
    const later = deferred(); let detached!: Promise<unknown>, retained!: RecordStore;
    const result = await store.transaction(request(), async scoped => {
      retained = scoped;
      void store.create({ envelope: study('STU-PENDING') });
      detached = later.promise.then(() => store.create({ envelope: study('STU-LATE') }));
    });
    expect(result.status, JSON.stringify(result)).toBe('committed');
    const before = await head(); later.resolve();
    await expect(detached).rejects.toThrow(/staging/);
    await expect(retained.create({ envelope: study('STU-RETAINED') })).rejects.toThrow(/closed/);
    await expect(retained.get('STU-PENDING')).rejects.toThrow(/closed/);
    expect(await store.get('STU-PENDING')).toBeTruthy(); expect(await store.get('STU-LATE')).toBeNull(); expect(await head()).toBe(before);
  });

  it('conflicts on concurrent base movement without returning a false successful standalone result', async () => {
    const publish = repo.publish.bind(repo); let interfere = true;
    vi.spyOn(repo, 'publish').mockImplementation(async (plan, checks) => {
      if (interfere) { interfere = false; expect((await repo.createFile({ path: 'unrelated.txt', content: 'concurrent writer', message: 'Concurrent write' })).success).toBe(true); }
      return publish(plan, checks);
    });
    const result = await store.create({ envelope: study('STU-CONFLICT'), actor: 'USR-A' });
    expect(result).toMatchObject({ success: false, transaction: { status: 'not-committed', error: { code: 'conflict' } } });
    expect(await store.get('STU-CONFLICT')).toBeNull(); expect(await store.get('ACL-STU-CONFLICT')).toBeNull();
  });

  it('replays the durable receipt without rerunning helpers or creating a scientific commit', async () => {
    const req = request(), callback = vi.fn(async () => store.create({ envelope: study('STU-REPLAY') }));
    const original = await store.transaction(req, callback), before = await head();
    expect(original.status).toBe('committed');
    const replay = await store.transaction(req, callback);
    expect(replay).toMatchObject({ status: 'committed', replayed: true });
    expect(callback).toHaveBeenCalledTimes(1); expect(await head()).toBe(before);
    const conflict = await store.transaction({ ...req, requestFingerprint: contentHash('different intent') }, callback);
    expect(conflict).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } });
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('deletes a record and its declared cascade policy in one publication', async () => {
    const record = await create(study('STU-DELETE'), 'USR-A'), before = await head();
    const result = await store.delete({ recordId: record.recordId, expectedSha: token(record)!, actor: 'USR-A' });
    expect(result.success, JSON.stringify(result)).toBe(true);
    expect(result.transaction).toMatchObject({ status: 'committed', receipt: { document: { baseCommit: before } } });
    expect(await store.get(record.recordId)).toBeNull(); expect(await store.get('ACL-STU-DELETE')).toBeNull();
  });

  it('rolls back a deletion if a new staged referrer appears afterwards', async () => {
    const record = await create(study('STU-DELETE'), 'USR-A'), before = await head();
    const result = await store.transaction(request(), async () => {
      expect((await store.delete({ recordId: record.recordId, expectedSha: token(record)! })).success).toBe(true);
      const referrer = await store.create({ envelope: { recordId: 'ACL-NEW-REF', schemaId: BASE + 'access-policy.schema.yaml', payload: { kind: 'access-policy', recordId: 'ACL-NEW-REF', visibility: 'private', ownerUserId: 'USR-A', grants: [], resourceRef: { kind: 'record', type: 'study', id: record.recordId } } } });
      expect(referrer.success, referrer.error).toBe(true);
    });
    expect(result.status).toBe('not-committed'); expect(await head()).toBe(before); expect(await store.get(record.recordId)).toBeTruthy();
  });

  it('rejects budget overruns and nested deadline extensions before publication', async () => {
    const req = request(), before = await head();
    const result = await store.transaction(req, async scoped => {
      await scoped.create({ envelope: study('STU-BUDGET') });
      await scoped.transaction!({ ...req, limits: { ...req.limits, maxFiles: 2 } }, async () => {});
    });
    expect(result).toMatchObject({ status: 'not-committed', error: { code: 'limit' } }); expect(await head()).toBe(before);
    const expired = await store.transaction(request({ limits: { ...req.limits, maxDurationMs: 1 } }), async () => {});
    expect(expired).toMatchObject({ status: 'not-committed', error: { code: 'limit' } }); expect(await head()).toBe(before);
  });

  it('keeps failed SQLite batches pending and replays them after restart using current committed data', async () => {
    const path = join(harness.root, 'projection.sqlite'); let index = new JsonLdIndex({ dbPath: path }); indexes.push(index);
    const projector = new JsonLdProjector({ getUiSpec: id => harness.ctx.uiSpecLoader.get(id) });
    const project = (record: RecordEnvelope) => projector.project(record);
    const upsert = index.upsert.bind(index); let calls = 0;
    vi.spyOn(index, 'upsert').mockImplementation(doc => { if (++calls === 2) throw new Error('Injected mid-batch failure'); upsert(doc); });
    store.setWriteHook({ onUpsert() {}, onDelete() {}, onCommit: notification => index.applyRecordTransaction(notification, project) });
    const req = request();
    const result = await store.transaction(req, async () => store.create({ envelope: study('STU-INDEX') }));
    expect(result).toMatchObject({ status: 'committed', receipt: { indexState: 'failed' }, postCommitError: expect.stringContaining('mid-batch') });
    expect(await new AuthorizationService(store).canAccess('USR-B', 'write', (await store.get('STU-INDEX'))!)).toBe(false);
    expect(index.size()).toBe(0); expect(index.hasRecordTransaction('main', transactionId(req))).toBe(false);
    store.setWriteHook({ onUpsert() {}, onDelete() {}, onCommit: async () => { throw new Error('Index offline'); } });
    await expect(store.replayPendingIndexes()).rejects.toThrow(/notifications remain pending/);
    store.setWriteHook(null);
    const record = (await store.get('STU-INDEX'))!;
    expect((await store.update({ envelope: { ...record, payload: { ...object(record.payload), title: 'Newest committed title' } }, expectedSha: token(record)!, actor: 'USR-A' })).success).toBe(true);
    index.close(); indexes = []; index = new JsonLdIndex({ dbPath: path }); indexes.push(index);
    const reopened = makeStore(); reopened.setWriteHook({ onUpsert() {}, onDelete() {}, onCommit: notification => index.applyRecordTransaction(notification, project) });
    const before = await head();
    expect(await reopened.replayPendingIndexes()).toBeGreaterThan(0);
    expect(index.query({ q: 'Newest' }).hits.map(hit => hit.recordId)).toContain('STU-INDEX');
    expect(index.hasRecordTransaction('main', transactionId(req))).toBe(true);
    await reopened.recoverTransaction(req);
    expect(index.query({ q: 'Newest' }).hits.map(hit => hit.recordId)).toContain('STU-INDEX'); expect(await head()).toBe(before);
  });

  it('promotes seeds atomically and refuses a seed changed after it was read', async () => {
    const seeds = join(harness.root, 'seeds'); await mkdir(seeds);
    const seed = study('STU-SEED'), path = join(seeds, 'seed.yaml');
    const { serializeRecord } = await import('./RecordParser.js'); await writeFile(path, serializeRecord(seed));
    store = makeStore({ seedDir: seeds });
    const before = await head(), req = request();
    const failed = await store.transaction(req, async () => {
      const original = (await store.get(seed.recordId))!;
      expect((await store.update({ envelope: original, expectedSha: token(original)! })).success).toBe(true);
      await writeFile(path, (await readFile(path, 'utf8')).replace('title: STU-SEED', 'title: changed'));
    });
    expect(failed).toMatchObject({ status: 'not-committed', error: { code: 'conflict' } }); expect(await head()).toBe(before);
    const promoted = await store.transaction(request(), async () => {
      const current = (await store.get(seed.recordId))!;
      return store.update({ envelope: current, expectedSha: token(current)! });
    });
    expect(promoted.status, JSON.stringify(promoted)).toBe('committed'); expect((await store.get(seed.recordId))?.meta?.gitCommit).toBe(await head());
  });
});
