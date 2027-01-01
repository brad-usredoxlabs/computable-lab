import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import { createRecordHandlers } from '../api/handlers/RecordHandlers.js';
import { LocalIdentityService } from '../security/LocalIdentityService.js';
import { AuthorizationService } from '../security/AuthorizationService.js';
import { MemoryRecordStore } from '../test-support/MemoryRecordStore.js';
import type { CompletionRequest } from '../ai/types.js';

const ref = (id: string) => ({ kind: 'record', id });
const record = (recordId: string, kind: string, data: object) => ({
  recordId, schemaId: kind, payload: { kind, recordId, ...data }, meta: { contentSha: 'v1' },
});
const scope = { action: 'ask', focus: 'changes', questionId: 'q', through: '', prompt: 'Why did our view change?' };

function fixture() {
  const store = new MemoryRecordStore([
    record('STU-a', 'study', { claimRelationships: [{ verb: 'assumes', claimId: 'CLM-a' }], inquiry: [
      { id: 'q', type: 'question', text: 'Why the difference?' },
      { id: 'h', type: 'hypothesis', text: 'Site alone', questionId: 'q' },
      { id: 'b', type: 'interpretation', text: 'Short comparison', questionId: 'q',
        assessment: { hypothesisId: 'h', bearing: 'challenges' }, source: { recordId: 'EXP-private', sha: 'v1' } },
      { id: 'c', type: 'observation', text: 'Late arrival', occurredOn: '2001-01-01', questionId: 'q' },
      { id: 'rev', type: 'hypothesis', text: 'New explanation', revises: 'h', rationale: 'A discrepancy', basis: ['c'], questionId: 'q' },
      { id: 'other', type: 'question', text: 'Separate thread' },
    ] }),
    record('EXP-private', 'experiment', { studyId: 'STU-a', title: 'Secret title', claimIds: ['CLM-secret'] }),
    record('CLM-secret', 'claim', { statement: 'Confidential inference' }),
    record('EXP-a', 'experiment', { studyId: 'STU-a' }),
    record('NAR-a', 'experiment-narrative', { experimentId: 'EXP-a', entries: [{ role: 'run', ref: 'usrl:run/RUN-a' }] }),
    record('RUN-a', 'run', { projectIds: ['STU-z', 'STU-a'] }),
    record('REL-a', 'relationship', { sourceId: 'STU-a', sourceType: 'project', targetType: 'claim', targetId: 'CLM-a', verb: 'assumes', provenance: 'ai_suggested_unreviewed' }),
    record('CLM-a', 'claim', { statement: 'Original' }),
    record('ASR-a', 'assertion', { claim_ref: ref('CLM-a'), evidence_refs: [ref('EVD-b'), ref('EVD-lost')] }),
    record('EVD-a', 'evidence', { supports: [ref('ASR-a')], sources: [{ ref: ref('RES-a') }] }),
    record('EVD-b', 'evidence', { refutes: [ref('ASR-a')], sources: [{ ref: ref('RES-a') }], status: 'retracted' }),
    record('RES-a', 'result', { title: 'Original export' }),
  ]);
  const identityService = new LocalIdentityService(store);
  vi.spyOn(identityService, 'resolveRequestUser').mockImplementation(async req =>
    ({ userId: String(req.headers.reader), isSystem: false }));
  const authorizationService = new AuthorizationService(store);
  vi.spyOn(authorizationService, 'canAccess').mockImplementation(async (actor, _, r) =>
    actor === 'owner' || (actor === 'reader' && !['EXP-private', 'RES-a'].includes(r.recordId)));
  const complete = vi.fn(async (_request: CompletionRequest) => ({ id: '1', choices: [{ index: 0,
    message: { role: 'assistant' as const, content: '{"citations":["rev"],"extra":"fabricated"}' }, finish_reason: 'stop' as const }] }));
  const handlers = createRecordHandlers(store, undefined, undefined, undefined, undefined, undefined,
    { identityService, authorizationService, inquiryModel: () => ({ model: 'test', client: { complete } }) });
  const reply = { header: vi.fn(), status: vi.fn() } as unknown as FastifyReply;
  const read = (reader: string, body: object) => handlers.readInquiry({ params: { id: 'STU-a' },
    headers: { reader }, body: { expectedSha: 'v1', ...body } } as unknown as Parameters<typeof handlers.readInquiry>[0], reply);
  const accept = async (reader: string, draft: Record<string, unknown>) => {
    const before = store.records.get('STU-a')!.payload as { inquiry: unknown[] };
    return handlers.updateRecord({ params: { id: 'STU-a' }, headers: { reader }, body: {
      expectedSha: 'v1', inquiryProposalId: draft.outcome ? undefined : draft.id, payload: { ...before, inquiry: [...before.inquiry, draft] },
    } } as unknown as Parameters<typeof handlers.updateRecord>[0], reply);
  };
  const suggest = (value: object) => complete.mockResolvedValueOnce({ id: 'test', choices: [{ index: 0,
    finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) } }] });
  return { store, read, complete, accept, suggest };
}

describe('Read-only project inquiry', () => {
  it('resolves current evidence, shared origins, provenance and coverage per reader', async () => {
    const { read } = fixture();
    const data = await read('owner', { action: 'links' });
    if (!('links' in data)) throw Error('missing links');
    expect(data.sharedOrigins).toEqual(['RES-a']);
    expect(data.links.filter(l => l.verb === 'assumes')).toEqual([{ from: 'STU-a', verb: 'assumes', to: 'CLM-a', via: ['REL-a'] }]);
    expect(data.links).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'NAR-a', to: 'RUN-a' }),
      expect.objectContaining({ from: 'STU-a', to: 'RUN-a' }), expect.objectContaining({ verb: 'refutes' })]));
    expect(data.records).toContainEqual(expect.objectContaining({ id: 'EVD-b', retracted: true, sha: 'v1' }));
    expect(data.warnings.length).toBeGreaterThan(0);
    const limited = await read('reader', { action: 'links' });
    expect(limited).toMatchObject({ sharedOrigins: [] });
    expect(JSON.stringify(limited)).not.toMatch(/EXP-private|Secret title|Confidential inference|Original export|RES-a/);
    expect(await read('stranger', scope)).toMatchObject({ error: 'NOT_FOUND' });
  });

  it('keeps immutable source revisions distinct and rejects mismatched revision parents', async () => {
    const { store, read } = fixture();
    store.records.set('REV-AB', record('REV-AB', 'record-revision',
      { sourceRecordId: 'RES-a', snapshot: { title: 'Archived export' } }));
    const pinned = (id: string) => ({ ref: { ...ref(id), revisionRef: ref('REV-AB') } });
    store.records.set('EVD-a', record('EVD-a', 'evidence', { supports: [ref('ASR-a')], sources: [pinned('RES-a')] }));
    store.records.set('EVD-b', record('EVD-b', 'evidence', { refutes: [ref('ASR-a')], sources: [pinned('EXP-a')] }));
    const data = await read('owner', { action: 'links' });
    expect(data).toMatchObject({ sharedOrigins: [] });
    expect(JSON.stringify(data)).toContain('Archived export');
    expect(JSON.stringify(data)).not.toContain('Original export');
    expect(JSON.stringify(await read('reader', { action: 'links' }))).not.toContain('Archived export');
  });

  it('rechecks pins on each question and returns entry IDs only, including conflicts', async () => {
    const { read, complete, store } = fixture();
    expect(await read('owner', scope)).toEqual({ citations: ['h', 'c', 'rev'], cautions: ['b'] });
    expect(JSON.stringify(complete.mock.calls[0])).toContain('Secret title');
    await read('reader', { ...scope, history: ['Secret title'] });
    expect(JSON.stringify(complete.mock.calls[1])).not.toMatch(/Secret title|EXP-private|Separate thread/);
    store.records.get('EXP-private')!.meta!.contentSha = 'v2';
    await read('owner', scope);
    expect(JSON.stringify(complete.mock.calls[2])).not.toContain('Secret title');
    expect(complete.mock.calls[2]![0].tools).toBeUndefined();
  });

  it('grounds discussion follow-ups afresh and refuses invalid citations and uncited commentary', async () => {
    const { read, complete } = fixture();
    const chat = { ...scope, discussion: true, focus: 'all' };
    const output = (points: object[]) => complete.mockResolvedValueOnce({ id: 'test', choices: [{ index: 0,
      finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ points }) } }] });
    const point = { text: 'The explanation changed.', citations: ['rev'] };
    output([point]);
    expect(await read('owner', chat)).toMatchObject({ points: [point], citations: ['h', 'c', 'rev'], cautions: ['b'] });
    const previous = [{ prompt: chat.prompt, citations: ['rev'], text: 'Secret title', source: 'EXP-private' }];
    output([point]);
    await read('reader', { ...chat, previous, prompt: 'What was the objection?' });
    const input = JSON.parse(String(complete.mock.calls[1]![0].messages[1]!.content).split('\n\n').at(-1)!);
    expect(input.previous).toEqual([{ prompt: chat.prompt, citations: ['rev'] }]);
    expect(JSON.stringify(input)).not.toMatch(/Secret title|EXP-private/);
    expect(await read('reader', { ...chat, through: 'b', previous })).toMatchObject({ error: 'INVALID_SCOPE' });
    expect(complete).toHaveBeenCalledTimes(2);
    for (const invalid of [{ text: 'Uncited' }, { text: 'Future', citations: ['rev'] }]) {
      output([invalid]);
      expect(await read('reader', { ...chat, through: 'b' })).toEqual({ citations: [], cautions: [], invalidAnswer: true });
    }
  });

  it('rejects stale or invalid scopes and abstains on a future citation', async () => {
    const { read, complete } = fixture();
    expect(await read('owner', { ...scope, expectedSha: 'old' })).toMatchObject({ error: 'STALE_RECORD' });
    expect(await read('owner', { ...scope, through: 'other' })).toMatchObject({ error: 'INVALID_SCOPE' });
    expect(await read('owner', { ...scope, through: 'q' })).toMatchObject({ citations: [] });
    expect(complete).not.toHaveBeenCalled();
    expect(await read('owner', { ...scope, through: 'b' })).toMatchObject({ citations: [] });
    expect(complete).not.toHaveBeenCalled();
    expect(await read('owner', { ...scope, focus: 'all', prompt: 'What comparison?', through: 'b' })).toMatchObject({ citations: [] });
    expect(JSON.stringify(complete.mock.calls[0])).not.toMatch(/Late arrival|New explanation/);
  });
});

describe('Reviewed inquiry proposals', () => {
  const request = { action: 'propose', questionId: 'q', through: '', prompt: 'Refine the explanation', reviseId: 'rev' };
  const suggestion = { type: 'hypothesis', text: 'Possibly both factors', basis: ['c', 'b'], revises: 'rev', rationale: 'Disagreement' };
  it.each([false, true])('saves exactly the reviewed entry once, edited=%s', async edited => {
    const { store, read, complete, accept, suggest } = fixture();
    const before = structuredClone(store.records.get('STU-a'));
    suggest(suggestion);
    const result = await read('owner', request);
    if (!('draft' in result)) throw Error(JSON.stringify(result));
    expect(store.records.get('STU-a')).toEqual(before);
    expect(JSON.stringify(complete.mock.calls[0])).not.toMatch(/Secret title|EXP-private|Separate thread/);
    expect(complete.mock.calls[0]![0].tools).toBeUndefined();
    expect(result.draft.basis).toEqual(['b', 'c']);
    const final = { ...result.draft, ...(edited ? { text: 'Human revision' } : {}) };
    expect(await accept('reader', final)).toMatchObject({ error: 'STALE_PROPOSAL' });
    expect(await accept('owner', final)).toMatchObject({ success: true });
    const saved = store.records.get('STU-a')!.payload as { inquiry: object[] };
    expect(saved.inquiry.at(-1)).toMatchObject({ ...final, recordedBy: 'owner',
      aiReview: { model: 'test', edited, projectSha: 'v1' } });
    expect(await accept('owner', final)).toMatchObject({ error: expect.any(String) });
    expect(saved.inquiry).toHaveLength(7);
  });

  it('refuses historical drafts, invalid targets, forged stamps and unsupported evidence', async () => {
    const { read, complete, suggest } = fixture();
    for (const extra of [{ through: 'b' }, { reviseId: 'h' }]) {
      expect(await read('owner', { ...request, ...extra })).toMatchObject({ error: 'INVALID_PROPOSAL' });
    }
    expect(complete).not.toHaveBeenCalled();
    for (const extra of [{ recordedBy: 'fake' }, { type: 'observation' }, { basis: ['other'] },
      { basis: [] }, { revises: 'h' }, { rationale: '' }, { source: { recordId: 'EXP-private' } }]) {
      suggest({ ...suggestion, ...extra });
      expect(await read('owner', request)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    }
    suggest({ type: 'interpretation', text: 'Wrong draft', basis: ['c'] });
    expect(await read('owner', request)).toMatchObject({ error: 'INVALID_PROPOSAL' });
  });

  it('requires the selected gap in both an AI suggestion and the reviewed investigation', async () => {
    const { store, read, accept, suggest } = fixture();
    const project = store.records.get('STU-a')!.payload as { inquiry: object[] };
    project.inquiry.push({ id: 'g', type: 'gap', questionId: 'q', text: 'Unknown origin' });
    const body = { ...request, reviseId: '', gapId: 'g' };
    const proposal = { type: 'intent', text: 'Clarify reporting differences.', basis: ['g', 'c'] };
    suggest({ ...proposal, basis: ['c'] });
    expect(await read('owner', body)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    suggest(proposal);
    const result = await read('owner', body);
    if (!('draft' in result)) throw Error(JSON.stringify(result));
    expect(await accept('owner', { ...result.draft, basis: ['c'] })).toMatchObject({ error: 'INVALID_PROPOSAL' });
    expect(await accept('owner', result.draft)).toMatchObject({ success: true });
    expect(await store.list({ kind: 'experiment' })).toHaveLength(2);
  });

  it('rechecks evidence pins and the project revision before accepting an interpretation', async () => {
    const { store, read, accept, suggest } = fixture();
    suggest({ type: 'interpretation', text: 'Discrepancy', basis: ['b'], assessment: { hypothesisId: 'rev', bearing: 'qualifies' } });
    const result = await read('owner', { ...request, reviseId: '' });
    if (!('draft' in result)) throw Error(JSON.stringify(result));
    store.records.get('EXP-private')!.meta!.contentSha = 'v2';
    expect(await accept('owner', result.draft)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    store.records.get('STU-a')!.meta!.contentSha = 'v2';
    expect(await accept('owner', result.draft)).toMatchObject({ error: 'STALE_PROPOSAL' });
  });
});

describe('Reviewed outcomes', () => {
  const query = { action: 'outcomes', intentId: 'intent' };
  const observation = { id: 'obs', type: 'observation', text: 'Three dated reports.', questionId: 'q', basis: ['intent'] };
  const interpret = { ...scope, action: 'propose', observationId: 'obs', hypothesisId: 'rev', prompt: 'Assess the observation' };
  const judgment = { type: 'interpretation', text: 'Too few reports.', basis: ['obs'],
    assessment: { hypothesisId: 'rev', bearing: 'inconclusive' } };
  function setup() {
    const f = fixture();
    const { store } = f;
    const inquiry = (store.records.get('STU-a')!.payload as { inquiry: unknown[] }).inquiry;
    inquiry.push({ type: 'gap', id: 'gap', questionId: 'q', text: 'Missing dates' },
      { type: 'intent', id: 'intent', questionId: 'q', text: 'Compare dated reports', basis: ['gap'] });
    const purpose = { questionId: 'q', intentId: 'intent', gapId: 'gap' };
    for (const item of [
      record('EXP-a', 'experiment', { studyId: 'STU-a', inquiryIntent: purpose }),
      record('LPR-a', 'local-protocol', { designBasis: purpose, links: { experimentId: 'EXP-a', studyId: 'STU-a' } }),
      record('RUN-a', 'run', { studyId: 'STU-a', status: 'completed', experimentId: 'EXP-a',
        localProtocolRef: ref('LPR-a'), plannedEventGraphId: 'EG-plan', executedEventGraphId: 'EG-result' }),
      record('EG-result', 'event-graph', { runId: 'RUN-a', events: [{ label: 'Private event detail' }] }),
      record('RES-a', 'analysis-output-artifact', { runRef: ref('ANR-a') }),
      record('ANR-a', 'analysis-run', { status: 'succeeded', inputs: { reports: ref('DAT-a') }, outputArtifactRefs: [ref('RES-a')] }),
      record('DAT-a', 'data-reference', { sourceRunRef: ref('RUN-a') }),
    ]) store.records.set(item.recordId, item);
    const pins = async (artifactId = '') => {
      const data = await f.read('owner', { ...query, artifactId });
      if (!('results' in data)) throw Error('No outcome response');
      return data.results[0]?.pins;
    };
    const change = (key: string, patch: object) => Object.assign(store.records.get(key)!.payload as object, patch);
    return { ...f, pins, change };
  }

  it('excludes planned, empty, misfiled and unfinished work', async () => {
    const { pins, change, store } = setup();
    expect(await pins()).toHaveLength(4);
    change('EG-result', { events: [] });
    expect(await pins()).toBeUndefined();
    change('EG-result', { events: [{}], runId: 'RUN-other' });
    expect(await pins()).toBeUndefined();
    change('EG-result', { runId: 'RUN-a' });
    change('RUN-a', { plannedEventGraphId: 'EG-result' });
    expect(await pins()).toBeUndefined();
    change('RUN-a', { plannedEventGraphId: 'EG-plan', status: 'planned' });
    expect(await pins()).toBeUndefined();
    change('RUN-a', { status: 'completed', projectIds: ['STU-other'] });
    expect(await pins()).toBeUndefined();
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(0);
  });

  it('requires a readable successful analysis and explicit input and output lineage', async () => {
    const { pins, change, read, accept, store } = setup();
    const outcome = await pins('RES-a');
    expect(outcome?.map(p => p.recordId)).toEqual(['RUN-a', 'EXP-a', 'LPR-a', 'RES-a', 'ANR-a', 'DAT-a']);
    expect(await read('reader', { ...query, artifactId: 'RES-a' })).toEqual({ results: [] });
    expect(await accept('owner', { ...observation, outcome })).toMatchObject({ success: true });
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(6);
    change('DAT-a', { sourceRunRef: ref('RUN-other') });
    expect(await pins('RES-a')).toBeUndefined();
    change('DAT-a', { sourceRunRef: ref('RUN-a') });
    change('ANR-a', { status: 'failed' });
    expect(await pins('RES-a')).toBeUndefined();
    change('ANR-a', { status: 'succeeded', outputArtifactRefs: [] });
    expect(await pins('RES-a')).toBeUndefined();
  });

  it('rejects forged or stale trails before snapshotting', async () => {
    const { pins, accept, store } = setup();
    const outcome = (await pins())!;
    expect(await accept('owner', { ...observation, outcome: outcome.slice(1) })).toMatchObject({ error: 'OUTCOME_UNAVAILABLE' });
    store.records.get('LPR-a')!.meta!.contentSha = 'v2';
    expect(await accept('owner', { ...observation, outcome })).toMatchObject({ error: 'OUTCOME_UNAVAILABLE' });
    expect(await store.list({ kind: 'record-revision' })).toHaveLength(0);
  });

  it('binds the suggested assessment to the observation and rechecks the chain at acceptance', async () => {
    const { pins, accept, store, read, complete, suggest } = setup();
    expect(await accept('owner', { ...observation, outcome: await pins() })).toMatchObject({ success: true });
    suggest({ ...judgment, basis: ['c'] });
    expect(await read('owner', interpret)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    suggest(judgment);
    const result = await read('owner', interpret);
    if (!('draft' in result) || !result.draft) throw Error('Expected proposal');
    expect(JSON.stringify(complete.mock.calls)).not.toMatch(/Private event detail|EG-result|LPR-a/);
    expect(await accept('owner', { ...result.draft, basis: ['c'] })).toMatchObject({ error: 'INVALID_PROPOSAL' });
    store.records.get('RUN-a')!.meta!.contentSha = 'changed';
    expect(await accept('owner', result.draft)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    expect(await read('owner', interpret)).toMatchObject({ error: 'INVALID_PROPOSAL' });
    expect(complete).toHaveBeenCalledTimes(2);
  });
});

it('lets discussion cite the question itself even before later entries are visible',async()=>{
 const {read,complete}=fixture();
 const point={text:'Why the difference?',citations:['q']};
 complete.mockResolvedValueOnce({id:'question',choices:[{index:0,finish_reason:'stop',message:{role:'assistant',content:JSON.stringify({points:[point]})}}]});
 expect(await read('owner',{...scope,through:'q',discussion:true,focus:'all',prompt:'What is our research question?'}))
   .toMatchObject({points:[point],citations:['q']});
});
