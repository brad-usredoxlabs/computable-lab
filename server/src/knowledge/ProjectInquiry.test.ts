import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { FastifyReply } from 'fastify';
import { MemoryRecordStore } from '../test-support/MemoryRecordStore.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { LocalIdentityService } from '../security/LocalIdentityService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { prepareInquiry } from './ProjectInquiry.js';

function schema(name: string) {
  return parse(readFileSync(new URL('../../../schema/' + name + '.schema.yaml', import.meta.url), 'utf8'));
}
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const studySchema = schema('studies/study');
const valid = ajv.addSchema(schema('studies/datatypes/experimental-notes')).addSchema(schema('core/common')).addSchema(schema('core/datatypes/file-ref')).compile(studySchema);
const initial = { kind: 'study', recordId: 'STU-sites', shortSlug: 'two-sites', title: 'Two sites' };
const question = { type: 'question', id: 'q', text: 'Why the difference?' };
const hypothesis = { type: 'hypothesis', id: 'h', questionId: 'q', text: 'Site alone' };
const prior = [question, hypothesis].map(e => ({ ...e, recordedAt: '2026-03-01T12:00:00Z', recordedBy: 'USR-a' }));
const study = { schemaId: studySchema.$id, recordId: initial.recordId, payload: { ...initial, inquiry: prior }, meta: { contentSha: 'abc' } };

describe('Project inquiry', () => {
  it('requires a complete revision trail on a stored outcome', () => {
    const outcome = ['run', 'experiment', 'local-protocol', 'event-graph'].map((kind, i) =>
      ({ kind, recordId: 'record-' + i, sha: 'v1', revisionId: 'REV-' + i }));
    const observation = { ...prior[1], type: 'observation', id: 'obs', text: 'Three reports', outcome };
    const payload = { ...initial, inquiry: [...prior, observation] };
    expect(valid(payload), JSON.stringify(valid.errors)).toBe(true);
    outcome.pop();
    expect(valid(payload)).toBe(false);
  });

  it('accepts existing studies, requires provenance on stored entries and rejects unsupported types', () => {
    expect(valid(initial)).toBe(true);
    expect(valid(study.payload)).toBe(true);
    expect(valid({ ...initial, inquiry: [question] })).toBe(false);
    expect(valid({ ...initial, inquiry: [{ ...prior[0], type: 'unsupported' }] })).toBe(false);
  });

  it('validates reviewer provenance and prevents a client from stamping it', async () => {
    const draft = { type: 'interpretation', id: 'i', questionId: 'q', text: 'A qualification', basis: ['h'] };
    const review = { model: 'test', projectSha: 'abc', edited: true };
    const proposed = { ...initial, inquiry: [...prior, draft] };
    await prepareInquiry(study, proposed, 'abc', 'USR-b', async () => null, review);
    expect(valid(proposed), JSON.stringify(valid.errors)).toBe(true);
    expect(proposed.inquiry.at(-1)).toMatchObject({ recordedBy: 'USR-b', aiReview: review });
    await expect(prepareInquiry(study, { inquiry: [...prior, { ...draft, aiReview: review }] },
      'abc', 'USR-b', async () => null)).rejects.toThrow(/server/);
  });

  it('round-trips a revision through the authenticated handler, preserving earlier hypotheses', async () => {
    const store = new MemoryRecordStore([structuredClone(study)]);
    const identityService = new LocalIdentityService(store);
    vi.spyOn(identityService, 'resolveRequestUser').mockResolvedValue({ userId: 'USR-b', isSystem: false });
    const authorizationService = new AuthorizationService(store);
    vi.spyOn(authorizationService, 'canAccess').mockResolvedValue(true);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined,
      { identityService, authorizationService });
    const reply = { status: vi.fn() } as unknown as FastifyReply;
    const request = { params: { id: study.recordId }, headers: {}, body: {
      expectedSha: 'abc', payload: { ...initial, inquiry: [...prior, { ...hypothesis, id: 'h2',
        text: 'Possibly a residual site effect', revises: 'h', rationale: 'Conflicting exports' }] },
    } };
    await handlers.updateRecord(request as unknown as Parameters<typeof handlers.updateRecord>[0], reply);
    const saved = await store.get(study.recordId);
    const payload = saved!.payload as typeof study.payload;
    expect(payload.inquiry.slice(0, 2)).toEqual(prior);
    expect(payload.inquiry[2]).toMatchObject({ recordedBy: 'USR-b', revises: 'h', recordedAt: expect.any(String) });
    expect(valid(payload), JSON.stringify(valid.errors)).toBe(true);
  });

  it('rejects changes to the past, stale clients, forged stamps, broken edges and cross-question links', async () => {
    const add = (item: object, sha = 'abc') => prepareInquiry(study, { inquiry: [...prior, item] }, sha, 'USR-a', async () => null);
    await expect(prepareInquiry(study, { inquiry: [] }, 'abc', 'USR-a', async () => null)).rejects.toThrow(/Append/);
    await expect(add({ ...hypothesis, id: 'new' }, 'old')).rejects.toThrow(/Reload/);
    for (const extra of [{ id: 'h' }, { recordedBy: 'USR-c' }, { questionId: 'unknown' },
      { basis: ['new'] }, { revises: 'h' }, { text: ' ' }]) {
      await expect(add({ ...hypothesis, id: 'new', ...extra })).rejects.toThrow();
    }
    const other = { ...prior[0], id: 'q2' };
    const mixed = [...prior, other];
    await expect(prepareInquiry({ ...study, payload: { ...initial, inquiry: mixed } },
      { inquiry: [...mixed, { ...hypothesis, id: 'h3', questionId: 'q2', basis: ['h'] }] },
      'abc', 'USR-a', async () => null)).rejects.toThrow(/this question/);
  });

  it('refuses missing and stale sources and requires an attributed actor', async () => {
    const item = { type: 'interpretation', id: 'i', text: 'Uncertain', questionId: 'q',
      assessment: { hypothesisId: 'h', bearing: 'inconclusive' }, source: { recordId: 'EXP-a', sha: 'v1' } };
    const proposal = () => ({ inquiry: [...prior, item] });
    await expect(prepareInquiry(study, proposal(), 'abc', null, async () => null)).rejects.toThrow(/Choose a user/);
    await expect(prepareInquiry(study, proposal(), 'abc', 'USR-b', async () => null)).rejects.toThrow(/unavailable/);
    const record = { ...study, recordId: 'EXP-a' };
    await expect(prepareInquiry(study, proposal(), 'abc', 'USR-b', async () => record)).rejects.toThrow(/changed/);
    const next = proposal();
    await prepareInquiry(study, next, 'abc', 'USR-b', async () => ({ ...record, meta: { contentSha: 'v1' } }));
    expect(valid({ ...initial, ...next })).toBe(true);
  });
});

describe('Experimental purpose', () => {
  const experimentSchema = schema('studies/experiment');
  const validate = ajv.compile(experimentSchema);
  const purpose = { questionId: 'q', gapId: 'gap', intentId: 'next', studySha: 'abc', decisionImpact: 'Decide whether to keep the explanation.' };
  const draft = { kind: 'experiment', recordId: 'EXP-sites', shortSlug: 'sites', studyId: initial.recordId,
    state: 'draft', title: 'Review reporting', inquiryIntent: purpose };
  function setup() {
    const inquiry = [...prior,
      { id: 'gap', type: 'gap', text: 'Missing history', questionId: 'q' },
      { id: 'other', type: 'gap', text: 'Another gap', questionId: 'q' },
      { id: 'next', type: 'intent', text: 'Check reporting', questionId: 'q', basis: ['gap'] },
      { id: 'second', type: 'question', text: 'Another problem' },
    ];
    const store = new MemoryRecordStore([{ ...study, payload: { ...initial, inquiry } },
      { recordId: 'USR-a', schemaId: 'user', payload: { kind: 'user', status: 'active' } }]);
    const identityService = new LocalIdentityService(store);
    vi.spyOn(identityService, 'resolveRequestUser').mockResolvedValue({ userId: 'USR-a', isSystem: false });
    const authorizationService = new AuthorizationService(store);
    const access = vi.spyOn(authorizationService, 'canAccess').mockResolvedValue(true);
    const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined,
      { identityService, authorizationService });
    const reply = { status: vi.fn(), header: vi.fn() } as unknown as FastifyReply;
    const create = (payload: object) => handlers.createRecord({ headers: {}, body: { schemaId: experimentSchema.$id, payload } } as unknown as Parameters<typeof handlers.createRecord>[0], reply);
    const update = (payload: object) => handlers.updateRecord({ headers: {}, params: { id: draft.recordId }, body: { payload } } as unknown as Parameters<typeof handlers.updateRecord>[0], reply);
    const linked = (entryId: string) => handlers.readInquiry({ headers: {}, params: { id: study.recordId },
      body: { action: 'experiments', expectedSha: 'abc', entryId } } as unknown as Parameters<typeof handlers.readInquiry>[0], reply);
    return { create, update, linked, store, access };
  }

  it('uses the normal experiment schema, preserves the study and keeps purpose across edits', async () => {
    const { create, update, store } = setup();
    const before = structuredClone(await store.get(study.recordId));
    expect(validate(draft), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...draft, inquiryIntent: undefined })).toBe(true);
    expect(await create(draft)).toMatchObject({ success: true });
    expect(await store.get(study.recordId)).toEqual(before);
    expect(await store.list({ kind: 'run' })).toHaveLength(0);
    expect(await update({ ...draft, title: 'Updated name' })).toMatchObject({ success: true });
    for (const patch of [{ inquiryIntent: undefined }, { studyId: 'STU-elsewhere' },
      { inquiryIntent: { ...purpose, decisionImpact: 'Rewritten after the fact' } }]) {
      expect(await update({ ...draft, ...patch })).toMatchObject({ error: 'INTENT_IMMUTABLE' });
    }
    expect((await store.get(draft.recordId))?.payload).toMatchObject({ inquiryIntent: purpose, title: 'Updated name' });
  });

  it('returns a readable experiment from its gap and intent and hides it when access changes', async () => {
    const { create, linked, access } = setup();
    await create(draft);
    for (const id of ['gap', 'next']) {
      expect(await linked(id)).toEqual({ experiments: [{ id: draft.recordId, title: draft.title, state: 'draft' }] });
    }
    expect(await linked('other')).toEqual({ experiments: [] });
    access.mockImplementation(async (_, __, record) => record.recordId !== draft.recordId);
    expect(await linked('gap')).toEqual({ experiments: [] });
  });

  it('rejects a different question, unrelated gap, wrong type, stale revision or unauthorized project', async () => {
    const { create, access, store } = setup();
    for (const patch of [{ questionId: 'second' }, { gapId: 'other' }, { intentId: 'h' }, { decisionImpact: ' ' }]) {
      expect(await create({ ...draft, inquiryIntent: { ...purpose, ...patch } })).toMatchObject({ error: 'INVALID_INQUIRY' });
    }
    expect(await create({ ...draft, state: 'accepted' })).toMatchObject({ error: 'INVALID_INQUIRY' });
    expect(await create({ ...draft, inquiryIntent: { ...purpose, studySha: 'stale' } })).toMatchObject({ error: 'STALE_RECORD' });
    access.mockImplementation(async (_, action) => action === 'read');
    expect(await create(draft)).toMatchObject({ error: 'PROJECT_UNAVAILABLE' });
    expect(await store.get(draft.recordId)).toBeNull();
  });
});
