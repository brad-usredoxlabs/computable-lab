import { afterAll, beforeAll, expect, it } from 'vitest';
import { recordHarness } from '../contracts/recordHarness.js';
import { loadOperationConsentPolicy, type OperationConsentPolicy } from '../policy/OperationConsent.js';
import { AuthorizationService } from './AuthorizationService.js';
import type { ProvisionalHost } from './ProvisionalRecords.js';
import { serializeRecord } from '../store/RecordParser.js';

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
