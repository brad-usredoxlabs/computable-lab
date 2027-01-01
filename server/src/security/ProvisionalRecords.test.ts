import { afterAll, beforeAll, expect, it } from 'vitest';
import { recordHarness } from '../contracts/recordHarness.js';
import { loadOperationConsentPolicy, type OperationConsentPolicy } from '../policy/OperationConsent.js';
import { AuthorizationService } from './AuthorizationService.js';
import type { ProvisionalHost } from './ProvisionalRecords.js';
import { parseRecord, serializeRecord } from '../store/RecordParser.js';
import { DesignRecordView, withDesignRecords, type DesignAccess } from './DesignRecordView.js';
import { parseCll } from '../cll/index.js';
import { SourceReadService, withReadActor } from './SourceReadService.js';
import { IndexManager } from '../index/IndexManager.js';

let h: Awaited<ReturnType<typeof recordHarness>>, policy: OperationConsentPolicy;
beforeAll(async () => {
  h = await recordHarness();
  policy = loadOperationConsentPolicy(h.ctx);
  policy.provisionalRecords!.enabled = true;
});
afterAll(async () => {
  await h?.close();
});
const scope = {
  installationId: 'lab',
  projectId: 'project',
  designId: 'first',
  userId: 'USR-ADMIN',
  agentId: 'assistant',
};
const host: ProvisionalHost = {
  ...scope,
  grant: { ...scope, kind: 'material', operation: 'propose-provisional' },
  consumer: 'design',
  recordId: 'MAT-TEST',
  now: new Date('2026-12-01T00:00:00Z'),
  countInDesign: 0,
  modelRevision: 'model-v1',
  sources: {
    name: { origin: 'scientist', sourceId: 'prompt', sourceRevision: '1', citations: [] },
    domain: { origin: 'inferred', sourceId: 'draft', sourceRevision: '2', citations: ['citation-id'] },
  },
};
const fields = { name: 'Adipocyte-conditioned medium', domain: 'media' };
const proposal = { kind: 'material', fields };
function check(overrides: Partial<ProvisionalHost> = {}, input: unknown = proposal, config = policy) {
  return AuthorizationService.assessProvisional(h.ctx, config, { ...host, ...overrides }, input);
}
it('produces an ordinary schema-valid material payload and separate unverified claims', async () => {
  const result = check();
  expect(result.status).toBe('eligible');
  if (result.status !== 'eligible') throw Error('missing preview');
  const envelope = result.preview;
  expect(envelope.payload).toEqual({ kind: 'material', id: host.recordId, ...fields });
  expect(h.ctx.validator.validate(envelope.payload, envelope.schemaId).valid).toBe(true);
  expect(envelope.provisional).toMatchObject({
    ...scope,
    version: 1,
    policyRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
    modelRevision: host.modelRevision,
    createdAt: host.now.toISOString(),
    expiresAt: '2026-12-08T00:00:00.000Z',
    claims: {
      name: { ...host.sources.name, standing: 'unverified' },
      domain: { ...host.sources.domain, standing: 'unverified' },
    },
  });
  expect(check({ consumer: 'simulation' }).status).toBe('eligible');
  for (const provisional of [envelope.provisional, null, {}, { ...envelope.provisional, version: 2 }]) {
    const marked = { ...envelope, provisional } as typeof envelope;
    expect(await h.ctx.authorizationService.canAccess(scope.userId, 'admin', marked)).toBe(false);
    expect(await h.ctx.authorizationService.canAccess(scope.userId, 'read', marked)).toBe(false);
    expect(serializeRecord.bind(null, marked)).toThrow();
    expect((await h.ctx.store.create({ envelope: marked, skipValidation: true })).success).toBe(false);
    expect((await h.ctx.store.update({ envelope: marked, skipValidation: true })).success).toBe(false);
  }
  expect(await h.ctx.store.get(host.recordId)).toBeNull();
});
it('keeps hypothetical or incomplete dependencies symbolic', () => {
  expect(check({}, proposal, loadOperationConsentPolicy(h.ctx))).toMatchObject({
    status: 'symbolic',
    reason: 'disabled',
  });
  expect(check({ grant: undefined })).toMatchObject({ status: 'symbolic', reason: 'no-grant' });
  expect(check({ countInDesign: 25 })).toMatchObject({ status: 'symbolic', reason: 'quota' });
  expect(check({}, { kind: 'material', fields: { name: 'Working label' } })).toEqual({
    status: 'symbolic',
    reason: 'incomplete',
    missing: ['domain'],
  });
});
it.each(Object.keys(scope))('rejects mismatched %s', (key) =>
  expect(check({ [key]: 'other' }).status).toBe('denied'),
);
it.each([
  'material_instance',
  'sample_receipt',
  'observation',
  'grant',
  'approval',
  'signature',
  'release',
  'execution_run',
  'unknown',
])('rejects %s', (kind) => expect(check({}, { kind, fields }).status).toBe('denied'));
it('rejects forged authority, missing provenance, invalid payload and operational use', () => {
  for (const key of [
    'id',
    'kind',
    'state',
    'status',
    'provisional',
    'scope',
    'standing',
    'expiresAt',
    'authority',
    'grant',
    'operation',
    'field_evidence',
    '__proto__',
  ]) {
    expect(check({}, { ...proposal, [key]: 'permanent' }).status).toBe('denied');
    expect(check({}, { ...proposal, fields: { ...fields, [key]: 'permanent' } }).status).toBe('denied');
  }
  expect(check({ grant: { ...host.grant!, operation: 'permanent' as never } }).status).toBe('denied');
  expect(
    check({ sources: { ...host.sources, domain: { ...host.sources.domain!, sourceRevision: '' } } }).status,
  ).toBe('denied');
  expect(check({ sources: {} }).status).toBe('denied');
  expect(check({ consumer: 'execution' as never }).status).toBe('denied');
  expect(check({}, { ...proposal, fields: { ...fields, domain: 'bad' } }).status).toBe('denied');
  const forged = structuredClone(policy);
  Object.assign(forged.provisionalRecords!, { approval: forged.provisionalRecords!.material });
  expect(check({}, proposal, forged).status).toBe('denied');
});

function fixture() {
  const admitted = check();
  if (admitted.status !== 'eligible') throw Error('missing preview');
  const record = admitted.preview;
  const normal = {
    recordId: 'MAT-NORMAL',
    schemaId: record.schemaId,
    payload: { kind: 'material', id: 'MAT-NORMAL', domain: 'media', name: 'Shared' },
  };
  const derived = (id: string, parent: string) => ({
    record: {
      recordId: id,
      schemaId: 'urn:derived',
      payload: { name: 'Private result', input: { kind: 'record', id: parent } },
    },
    revision: 'v1',
  });
  const access: DesignAccess = {
    ...scope,
    policy,
    grant: host.grant!,
    purpose: 'design',
    permissionRevision: 'acl-1',
    now: host.now,
    permanent: [{ record: normal, revision: 'permanent' }],
    working: [
      { record, revision: 'first', aliases: ['trial'] },
      derived('RESULT', record.recordId),
      derived('REPORT', 'RESULT'),
    ],
  };
  const view = new DesignRecordView(h.ctx, () => access);
  return { view, access, record, normal };
}
const join = parseCll('SELECT a.id, b.name FROM material AS a JOIN material AS b ON a.id = b.id;');
it('isolates keys, aliases, ranking, joins, cache contents and derived results across designs', () => {
  const { view, access, record } = fixture();
  const revision = view.preview();
  expect(view.resolve(revision, 'trial')?.record).toEqual(record);
  expect(view.get(revision, 'REPORT')?.provenance).toEqual([record.provisional]);
  expect(view.search(revision, 'conditioned', 1)).toHaveLength(1);
  const cached = view.query(revision, join);
  expect(cached.results[0]?.rows).toHaveLength(2);
  cached.results.length = 0;
  expect(view.query(revision, join).results[0]?.rows).toHaveLength(2);
  access.designId = 'other';
  access.grant = { ...access.grant!, designId: 'other' };
  expect(() => view.query(revision, join)).toThrow();
  const other = view.preview();
  expect(view.get(other, record.recordId)).toBeUndefined();
  expect(view.resolve(other, 'trial')).toBeUndefined();
  expect(view.get(other, 'REPORT')).toBeUndefined();
  expect(view.search(other, '')).toHaveLength(1);
  expect(view.query(other, join).results[0]?.rows).toHaveLength(1);
  access.working = [];
  expect(view.preview()).toBe(other);
});
it('rechecks access before returning cached results and invalidates changed revisions', () => {
  const { view, access } = fixture();
  const revision = view.preview();
  view.query(revision, join);
  access.working[0]!.revision = 'changed';
  expect(() => view.query(revision, join)).toThrow();
  const next = view.preview();
  access.permissionRevision = 'acl-2';
  expect(() => view.get(next, 'REPORT')).toThrow();
  const final = view.preview();
  delete access.grant;
  expect(() => view.query(final, join)).toThrow();
  expect(() => view.preview()).toThrow();
});
it.each([
  'execution',
  'report',
  'export',
  'ai-retrieval',
  'index',
  'instrument',
  'autocomplete',
  'duplicate-detection',
])('cannot open a working view for %s', (purpose) => {
  const { view, access } = fixture();
  access.purpose = purpose as never;
  expect(() => view.preview()).toThrow();
});
it('blocks direct and inherited scientific dependencies and hides malformed or expired sources', () => {
  const { view, record, normal, access } = fixture();
  const revision = view.preview();
  const output = { ...normal, recordId: 'MAT-OUT' };
  expect(view.canUsePermanently(revision, output, [normal.recordId])).toBe(true);
  expect(view.canUsePermanently(revision, output, ['REPORT'])).toBe(false);
  expect(view.canUsePermanently(revision, { ...output, payload: { source: record.recordId } }, [])).toBe(
    false,
  );
  expect(view.canUsePermanently(revision, record, [])).toBe(false);
  access.now = new Date(record.provisional.expiresAt);
  expect(() => view.get(revision, record.recordId)).toThrow();
  expect(view.search(view.preview(), '')).toHaveLength(1);
  access.now = host.now;
  Object.assign(record.provisional, { authority: 'admin' });
  expect(view.search(view.preview(), '')).toHaveLength(1);
});
it('refuses restricted data before ordinary metadata projection, parsing or writing', async () => {
  const { record } = fixture();
  const index = new IndexManager(h.ctx.repoAdapter);
  const staged = { ...record, meta: { path: 'records/private.yaml', contentSha: 'cached' } };
  expect(() => index.applySourceChanges([staged], [])).toThrow();
  const payload = { ...(record.payload as object), provisional: null };
  expect(parseRecord(JSON.stringify({ ...payload, $schema: record.schemaId }), 'private.yaml').success).toBe(
    false,
  );
  expect(
    (
      await h.ctx.store.create({
        envelope: { recordId: record.recordId, schemaId: record.schemaId, payload },
        skipValidation: true,
      })
    ).success,
  ).toBe(false);
});

it('requires a live actor, closes borrowed views, and blocks ambient writes during reads', async () => {
  const { access, normal } = fixture();
  const service = new SourceReadService(h.ctx.store, { query: async () => [] });
  const current = () => ({ ...access, permanentIds: [normal.recordId] });
  await expect(withDesignRecords(h.ctx, service, current, () => true)).rejects.toThrow();
  await withReadActor({ userId: 'unrelated' }, async () => {
    await expect(withDesignRecords(h.ctx, service, current, () => true)).rejects.toThrow();
  });
  await withReadActor({ userId: access.userId }, async () => {
    const borrowed = await withDesignRecords(h.ctx, service, current, async (view) => {
      const token = view.preview();
      expect(view.get(token, normal.recordId)).toBeUndefined();
      const derived = view.get(token, 'REPORT')!;
      expect(() => serializeRecord(derived.record)).toThrow();
      expect((await h.ctx.store.create({ envelope: normal, skipValidation: true })).success).toBe(false);
      return view;
    });
    expect(() => borrowed.preview()).toThrow();
    await expect(
      withDesignRecords(h.ctx, service, current, async (view) => {
        const rows = view.search(view.preview(), '');
        delete access.grant;
        return rows;
      }),
    ).rejects.toThrow();
  });
});
