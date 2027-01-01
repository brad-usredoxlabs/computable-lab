import { afterEach, expect, it, vi } from 'vitest';
import { create, recordHarness, revision } from './recordHarness.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { RecordRevisionService, token } from '../revisions/RecordRevisionService.js';
import { recordContextFacets } from '../ai/RecordContextFacets.js';
import { buildVolatileContextMessage } from '../ai/systemPrompt.js';
import type { EditorContext } from '../ai/types.js';

const fixtures: Awaited<ReturnType<typeof recordHarness>>[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(fixtures.splice(0).map(f => f.close())); });
async function setup() {
  const f = await recordHarness(); fixtures.push(f);
  const project = await create(f.ctx, 'study', { kind: 'study', recordId: 'STU-NOTES', title: 'Notes project', shortSlug: 'notes', description: 'Existing project description', createdBy: 'USR-CONTRACT' });
  const run = await create(f.ctx, 'run', { kind: 'run', recordId: 'RUN-NOTES', title: 'Notes run', studyId: project.recordId, status: 'planned', notes: 'Existing general notes', createdBy: 'USR-CONTRACT' });
  await f.ctx.authorizationService.ensureOwnerPolicy(project, 'USR-CONTRACT');
  await f.ctx.authorizationService.ensureOwnerPolicy(run, 'USR-CONTRACT');
  const make = () => new FormDraftService(f.ctx, 'USR-CONTRACT');
  const compile = async (id: string, fields: Record<string, unknown>) => make().compile({ adapter: 'record-drafting', intent: { operation: 'edit-record-fields', fields }, target: { recordId: id, expectedSha: await revision(f.ctx, id) } });
  return { ...f, project, run, make, compile };
}

it.each(['STU-NOTES', 'RUN-NOTES'])('saves, clears and reopens all optional sections on %s through reviewed native writes', async id => {
  const f = await setup(), before = (await f.ctx.store.get(id))!;
  const pinned = await new RecordRevisionService(f.ctx.store).capture(before, 'USR-CONTRACT', 'derivation');
  const fields = { design: '# Design\nCompare A and B. [Evidence](/record/SEQ-1)', conclusion: 'Possible effect, needs replication.', deviations: 'See the linked structured deviation.', openQuestions: 'Which target?' };
  const abandoned = await f.compile(id, { design: 'Never accepted' });
  expect(abandoned.canAccept).toBe(true);
  expect((await f.ctx.store.get(id))!.payload).toEqual(before.payload);
  const draft = await f.compile(id, fields);
  expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
  const accepted = await f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
  expect(accepted).toMatchObject({ operation: 'edit-record-fields', recordId: id });
  await f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash }); // cold service, idempotent accept
  const reopened = (await f.ctx.store.get(id))!;
  expect(reopened.payload).toMatchObject({ ...before.payload, experimentalNotes: fields });
  expect((await f.ctx.store.get(id === 'STU-NOTES' ? 'RUN-NOTES' : 'STU-NOTES'))!.payload.experimentalNotes).toBeUndefined();
  const history = await new RecordRevisionService(f.ctx.store).list(id);
  expect(history.filter(r => r.payload.purpose === 'edit')).toHaveLength(2);
  expect(history.find(r => r.payload.snapshot.experimentalNotes)?.payload).toMatchObject({ createdBy: 'USR-CONTRACT', snapshot: { experimentalNotes: fields } });
  const cleared = await f.compile(id, Object.fromEntries(Object.keys(fields).map(key => [key, ''])));
  await f.make().accept({ draftId: cleared.draftId, revision: cleared.revision, reviewHash: cleared.reviewHash });
  expect((await f.ctx.store.get(id))!.payload.experimentalNotes).toEqual({ design: '', conclusion: '', deviations: '', openQuestions: '' });
  expect((await new RecordRevisionService(f.ctx.store).read({ id: pinned.recordId })).payload.snapshot).toEqual(before.payload);
});

it('rejects stale sources, unauthorized targets and fields outside the declared notes object', async () => {
  const f = await setup(), draft = await f.compile('RUN-NOTES', { conclusion: 'Proposed conclusion' });
  const before = (await f.ctx.store.get('RUN-NOTES'))!;
  await f.ctx.store.update({ envelope: { ...before, payload: { ...before.payload, title: 'Concurrent title', experimentalNotes: { openQuestions: 'Concurrent question' } } }, expectedSha: token(before) });
  await expect(f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash })).rejects.toThrow(/source changed/i);
  const merged = await f.compile('RUN-NOTES', { conclusion: 'Reviewed again' });
  await f.make().accept({ draftId: merged.draftId, revision: merged.revision, reviewHash: merged.reviewHash });
  expect((await f.ctx.store.get('RUN-NOTES'))!.payload).toMatchObject({ title: 'Concurrent title', notes: 'Existing general notes', status: 'planned', experimentalNotes: { openQuestions: 'Concurrent question', conclusion: 'Reviewed again' } });
  for (const fields of [{ status: 'completed' }, { conclusion: { claim: 'approved' } }, { design: null }, { 'experimentalNotes.design': 'escaped' }]) {
    const blocked = await f.compile('RUN-NOTES', fields);
    expect(blocked.canAccept).toBe(false);
    await expect(f.make().accept({ draftId: blocked.draftId, revision: blocked.revision, reviewHash: blocked.reviewHash })).rejects.toThrow();
  }
  const unauthorized = await new FormDraftService(f.ctx, 'USR-OUTSIDER').compile({ adapter: 'record-drafting', intent: { operation: 'edit-record-fields', fields: { design: 'forbidden' } }, target: { recordId: 'RUN-NOTES' } });
  expect(unauthorized.canAccept).toBe(false);
  expect(unauthorized.writes).toEqual([]);
});

it('retries a lost native update acknowledgment with the original source and exactly one saved edit', async () => {
  const f = await setup(), draft = await f.compile('RUN-NOTES', { design: 'Recoverable design' });
  const update = f.ctx.store.update.bind(f.ctx.store); let lost = false;
  vi.spyOn(f.ctx.store, 'update').mockImplementation(async options => {
    const result = await update(options);
    if (options.envelope.recordId === 'RUN-NOTES' && !lost) { lost = true; throw new Error('Lost acknowledgment'); }
    return result;
  });
  await expect(f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash })).rejects.toThrow(/lost acknowledgment/i);
  await f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
  expect((await f.ctx.store.get('RUN-NOTES'))!.payload.experimentalNotes).toEqual({ design: 'Recoverable design' });
  expect((await new RecordRevisionService(f.ctx.store).list('RUN-NOTES')).filter(r => r.payload.purpose === 'edit')).toHaveLength(2);
});

it('AI context reads independent current notes from authorized sources, renders the revision, and detects drift', async () => {
  const f = await setup();
  for (const [id, design] of [['STU-NOTES', 'Project interpretation'], ['RUN-NOTES', 'Run design']]) {
    const draft = await f.compile(id!, { design }); await f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
  }
  const context = { runId: 'RUN-NOTES', studyId: 'STU-NOTES', labwares: [], availableVerbs: [], eventSummary: '' } as EditorContext;
  const result = await recordContextFacets(f.ctx, 'USR-CONTRACT', context);
  expect(result.facets).toEqual(expect.arrayContaining([
    expect.objectContaining({ recordId: 'STU-NOTES', fields: expect.objectContaining({ design: 'Project interpretation' }), revision: await revision(f.ctx, 'STU-NOTES') }),
    expect.objectContaining({ recordId: 'RUN-NOTES', fields: expect.objectContaining({ design: 'Run design' }), revision: await revision(f.ctx, 'RUN-NOTES') }),
  ]));
  expect(buildVolatileContextMessage({ ...context, recordFacets: result.facets })).toContain('Run design');
  await result.verifyCurrent();
  const draft = await f.compile('RUN-NOTES', { openQuestions: 'New question' }); await f.make().accept({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
  await expect(result.verifyCurrent()).rejects.toThrow(/changed/i);
  await expect(recordContextFacets(f.ctx, 'USR-OUTSIDER', context)).rejects.toThrow(/denied/i);
});

it('ordinary record-editor saves use the same author-attributed record history and optimistic revision checks', async () => {
  const { createRecordHandlers } = await import('../api/handlers/RecordHandlers.js');
  const { AuditEventService } = await import('../governance/AuditEventService.js');
  const { DEFAULT_CONFIG } = await import('../config/types.js');
  const f = await setup();
  const handlers = createRecordHandlers(f.ctx.store, undefined, undefined, undefined, undefined, undefined, {
    identityService: { resolveRequestUser: async () => ({ userId: 'USR-CONTRACT', isSystem: false }) } as never,
    authorizationService: f.ctx.authorizationService,
    auditService: new AuditEventService(f.ctx.store),
    getRevisionOnEditKinds: () => DEFAULT_CONFIG.server.revisionOnEditKinds!,
    getRevisionAfterEditKinds: () => DEFAULT_CONFIG.server.revisionAfterEditKinds!,
  });
  for (const source of [f.project, f.run]) {
    let status = 200;
    const reply = { status: (code: number) => { status = code; return reply; }, code: (code: number) => { status = code; return reply; } };
    const payload = { ...source.payload, experimentalNotes: { design: 'Direct editor design' } };
    const response = await handlers.updateRecord({ params: { id: source.recordId }, body: { payload, expectedSha: token(source) }, headers: { 'x-user-id': 'USR-CONTRACT' } } as never, reply as never);
    expect(status, JSON.stringify(response)).toBe(200);
    expect((await f.ctx.store.get(source.recordId))!.payload).toMatchObject(payload);
    const history = (await new RecordRevisionService(f.ctx.store).list(source.recordId)).filter(r => r.payload.purpose === 'edit');
    expect(history).toHaveLength(2);
    expect(history.find(r => r.payload.snapshot.experimentalNotes)?.payload.createdBy).toBe('USR-CONTRACT');
    await handlers.updateRecord({ params: { id: source.recordId }, body: { payload: { ...payload, title: 'Stale overwrite' }, expectedSha: token(source) }, headers: { 'x-user-id': 'USR-CONTRACT' } } as never, reply as never);
    expect(status).toBe(409);
    expect((await f.ctx.store.get(source.recordId))!.payload.title).toBe(source.payload.title);
  }
});
