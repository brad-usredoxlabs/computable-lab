import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import type { FastifyReply } from 'fastify';
import type { CompletionRequest } from '../ai/types.js';
import { MemoryRecordStore } from '../test-support/MemoryRecordStore.js';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { LocalIdentityService } from '../security/LocalIdentityService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { LOCAL_SCHEMA } from './ProtocolDesign.js';

const schema = (path: string) => parse(readFileSync(new URL('../../../schema/' + path + '.schema.yaml', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
for (const name of ['core/datatypes/quantity-ratio','workflow/aspiration-conditions','workflow/event-graph','workflow/incubation-conditions','workflow/local-method-review','workflow/run-execution','core/datatypes/quantity','registry/constraint-vocabulary/constraint','core/datatypes/condition','workflow/protocol-library','workflow/protocol','workflow/protocol-edit-op','workflow/setting','core/datatypes/revision-ref','core/datatypes/concentration','core/datatypes/reference-ratio']) ajv.addSchema(schema(name));
const valid = ajv.addSchema(schema('core/common')).addSchema(schema('core/datatypes/file-ref'))
  .addSchema(schema('core/datatypes/ref')).compile(schema('workflow/local-protocol'));
const scope = { studyId: 'STU-sites', expectedSha: 'v1', experimentId: 'EXP-a', experimentSha: 'v1' };
const modelDraft = { title: 'Review site reports', overview: 'Compare eligible observations only.', choices: [
  { id: 'PRT-site', reason: 'Compares records with known origins.' },
  { id: 'CLM-time', reason: 'Alternative explanation for the difference.' },
] };
const record = (recordId: string, kind: string, extra: object) => ({ recordId, schemaId: kind,
  payload: { kind, recordId, ...extra }, meta: { contentSha: 'v1' } });

function setup() {
  const store = new MemoryRecordStore([
    record('USR-a', 'user', { status: 'active' }),
    record('STU-sites', 'study', { inquiry: [
      { type: 'question', id: 'q', text: 'Why do the reports differ?' },
      { type: 'gap', id: 'g', questionId: 'q', text: 'Some origins are unclear.' },
      { type: 'intent', id: 'i', questionId: 'q', basis: ['g'], text: 'Compare reports with verified origins.' },
      { type: 'question', id: 'other', text: 'Separate inquiry' },
    ] }),
    record('EXP-a', 'experiment', { state: 'draft', studyId: 'STU-sites',
      inquiryIntent: { questionId: 'q', gapId: 'g', intentId: 'i', studySha: 'prior', decisionImpact: 'Retain the site explanation?' } }),
    record('PRT-site', 'protocol', { title: 'Site comparison', state: 'effective', purpose: 'Compare origins', steps: [{ label: 'Unsent detail' }] }),
    record('CLM-time', 'claim', { statement: 'Time may explain differences.' }),
    record('PRT-private', 'protocol', { title: 'Private notes', state: 'accepted' }),
    record('PRT-old', 'protocol', { title: 'Old method', state: 'archived' }),
    record('PRT-other', 'protocol', { title: 'Other project', state: 'approved', links: { studyId: 'STU-elsewhere' } }),
    record('LPR-old', 'local-protocol', { title: 'Withdrawn practice', status: 'retracted' }),
  ]);
  const identityService = new LocalIdentityService(store);
  vi.spyOn(identityService, 'resolveRequestUser').mockResolvedValue({ userId: 'USR-a', isSystem: false });
  const authorizationService = new AuthorizationService(store);
  const denied = new Set(['PRT-private']);
  vi.spyOn(authorizationService, 'canAccess').mockImplementation(async (_, action, r) =>
    !denied.has(r.recordId) && !denied.has(action + ':' + r.recordId));
  const complete = vi.fn(async (_request: CompletionRequest) => ({ id: 'test', choices: [{ index: 0, finish_reason: 'stop' as const,
    message: { role: 'assistant' as const, content: JSON.stringify(modelDraft) } }] }));
  const h = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined, {
    identityService, authorizationService, inquiryModel: () => ({ client: { complete }, model: 'test' }),
  });
  const reply = { status: vi.fn(), header: vi.fn() } as unknown as FastifyReply;
  const review = (extra = {}) => h.readInquiry({ params: { id: 'STU-sites' }, headers: {}, body: {
    ...scope, action: 'design', suggest: true, ...extra } } as unknown as Parameters<typeof h.readInquiry>[0], reply);
  const save = (data: object, extra = {}) => h.createRecord({ headers: {}, body: { schemaId: LOCAL_SCHEMA,
    payload: { kind: 'local-protocol', recordId: 'LPR-a', ...extra }, protocolDesign: { ...scope, ...data } } } as unknown as Parameters<typeof h.createRecord>[0], reply);
  const update = (payload: unknown) => h.updateRecord({ params: { id: 'LPR-a' }, headers: {}, body: { payload } } as unknown as Parameters<typeof h.updateRecord>[0], reply);
  return { store, complete, review, save, update, denied };
}

describe('Protocol design from reviewed intent', () => {
  it('uses authorized summaries only and writes nothing on a suggestion', async () => {
    const { review, store, complete } = setup();
    const before = structuredClone(store.records);
    const result = await review();
    expect(result).toMatchObject({ draft: modelDraft, suggestionId: expect.any(String) });
    expect(store.records).toEqual(before);
    const request = complete.mock.calls[0]![0];
    expect(request.tools).toBeUndefined();
    expect(JSON.stringify(request)).toContain('Compare reports with verified origins.');
    expect(JSON.stringify([result, request])).not.toMatch(/Separate inquiry|Private notes|Unsent detail|Old method|Other project|Withdrawn practice/);
  });

  it('rejects invented citations and saves a manually reviewed design without model attribution', async () => {
    const { review, store, complete, save } = setup();
    complete.mockResolvedValueOnce({ id: 'test', choices: [{ index: 0, finish_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify({ ...modelDraft, choices: [{ id: 'PRT-invented', reason: 'Unknown' }] }) } }] });
    expect(await review()).toMatchObject({ error: 'INVALID_DESIGN' });
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(0);
    const draft = { ...modelDraft, choices: modelDraft.choices.map(c => ({ ...c, sha: 'v1' })) };
    expect(await save({ draft })).toMatchObject({ success: true });
    expect((await store.get('LPR-a'))!.payload).not.toHaveProperty('designBasis.model');
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('pins reviewed sources and the experiment, saves edited wording once and preserves provenance', async () => {
    const { review, store, save, update } = setup();
    const result = await review();
    if (!('sources' in result && 'suggestionId' in result)) throw Error('Expected a draft');
    const data = { suggestionId: result.suggestionId, draft: { ...result.draft, title: 'Reviewed comparison' } };
    const res = await save(data);
    expect(res).toMatchObject({ success: true });
    const payload = (await store.get('LPR-a'))!.payload as Record<string, unknown>;
    expect(valid(payload), JSON.stringify(valid.errors)).toBe(true);
    expect(payload).toMatchObject({ title: 'Reviewed comparison', status: 'draft', links: { studyId: 'STU-sites', experimentId: 'EXP-a' },
      designBasis: { model: 'test', edited: true, intentId: 'i', sources: [
        { id: 'PRT-site', field: 'purpose' }, { id: 'CLM-time', field: 'statement' }] } });
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(3);
    expect(await store.list({ kind: 'event-graph' })).toHaveLength(0);
    expect(await store.list({ kind: 'run' })).toHaveLength(0);
    expect(await save(data)).toMatchObject({ error: 'DUPLICATE_DESIGN' });
    expect(await update({ ...payload, designBasis: undefined })).toMatchObject({ error: 'DESIGN_IMMUTABLE' });
    expect(await review({ suggest: false })).toMatchObject({ designs: [{ id: 'LPR-a', title: 'Reviewed comparison' }] });
  });

  it('rejects stale, unauthorized and withdrawn choices before creating any snapshots', async () => {
    const { review, store, save, denied } = setup();
    const data = await review();
    expect(await save(data, { status: 'active' })).toMatchObject({ error: 'INVALID_DESIGN' });
    denied.add('write:EXP-a');
    expect(await save(data)).toMatchObject({ error: 'DESIGN_FORBIDDEN' });
    denied.delete('write:EXP-a');
    denied.add('CLM-time');
    expect(await save(data)).toMatchObject({ error: 'STALE_SOURCE' });
    denied.delete('CLM-time');
    store.records.get('CLM-time')!.meta!.contentSha = 'v2';
    expect(await save(data)).toMatchObject({ error: 'STALE_SOURCE' });
    store.records.set('CLM-time', record('CLM-time', 'claim', { statement: 'Withdrawn', status: 'retracted' }));
    expect(await save(data)).toMatchObject({ error: 'STALE_SOURCE' });
    store.records.get('EXP-a')!.meta!.contentSha = 'v2';
    expect(await save(data)).toMatchObject({ error: 'STALE_RECORD' });
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(0);
  });
});
