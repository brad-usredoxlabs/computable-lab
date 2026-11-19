import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { reviewedSource } from '../ingestion/__fixtures__/reviewedSource.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { object, token } from '../revisions/RecordRevisionService.js';
import { readRunProtocolView } from './RunProtocolView.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
let source: Awaited<ReturnType<typeof reviewedSource>>;
const actor = 'USR-CONTRACT', runId = 'RUN-HANDOFF';
beforeEach(async () => {
  h = await recordHarness();
  const run = await create(h.ctx, 'run', { kind: 'run', recordId: runId, title: 'Origin run', status: 'planned', methodEventGraphId: 'EVG-preserved', localProtocolRefs: [{ kind: 'record', type: 'protocol', id: 'PRT-lead', label: 'Lead method' }] });
  await h.ctx.authorizationService.ensureOwnerPolicy(run, actor);
  source = await reviewedSource(h.ctx, actor, runId);
});
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });
const tuple = (draft: { draftId: string; revision: number; reviewHash: string }) => ({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });
async function compile(protocol: Record<string, unknown> = { savedReviewId: source.compiled.draftId, attach: true }) {
  return new FormDraftService(h.ctx, actor).compile({ adapter: 'workstate', intent: { operation: 'compose-workstate', tabs: [{ surface: 'run-plan', target: { recordId: runId }, protocol }], activeTab: { index: 0 } } });
}
it('reviews attachment and selection without a backing write, then applies only the reviewed ref', async () => {
  const before = (await h.ctx.store.get(runId))!.payload;
  const draft = await compile();
  expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
  expect((await h.ctx.store.get(runId))!.payload).toEqual(before);
  expect(object(draft.result.sessionDocument).tabs).toMatchObject([{ kind: 'run', runId, activeProtocolId: source.saved.procedureId }]);
  expect(draft.result.preserveTabs).toBe(true);
  expect(draft.result.summary).toContain('Source family');
  const service = new FormDraftService(h.ctx, actor);
  const [saved, replay] = await Promise.all([service.accept(tuple(draft)), service.accept(tuple(draft))]);
  expect(saved).toEqual(replay);
  const after = object((await h.ctx.store.get(runId))!.payload);
  expect(after.methodEventGraphId).toBe('EVG-preserved');
  expect(after.localProtocolRefs).toMatchObject([{ id: 'PRT-lead' }, { id: source.saved.procedureId, revisionRef: source.saved.procedureRevisionRef }]);
  expect({ ...after, localProtocolRefs: object(before).localProtocolRefs }).toEqual(before);
});
it('rejects without attachment and refuses a stale run or invalid source review', async () => {
  const draft = await compile(), service = new FormDraftService(h.ctx, actor);
  await service.reject(tuple(draft));
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(1);
  const stale = await compile(), run = (await h.ctx.store.get(runId))!;
  await h.ctx.store.update({ envelope: { ...run, payload: { ...object(run.payload), title: 'Concurrent edit' } }, expectedSha: token(run)!, actor });
  await expect(service.accept(tuple(stale))).rejects.toThrow(/changed/i);
  expect((await compile({ savedReviewId: 'DRAFT-invented', attach: true })).canAccept).toBe(false);
});
it('recovers an interrupted update without duplicate refs or accepting unrelated edits', async () => {
  const draft = await compile(), service = new FormDraftService(h.ctx, actor);
  const ensure = h.ctx.authorizationService.ensureOwnerPolicy.bind(h.ctx.authorizationService);
  let fail = true;
  vi.spyOn(h.ctx.authorizationService, 'ensureOwnerPolicy').mockImplementation(async (record, who) => {
    if (record.recordId === runId && fail) { fail = false; return null; }
    return ensure(record, who);
  });
  await expect(service.accept(tuple(draft))).rejects.toThrow(/incomplete/i);
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(2);
  await service.accept(tuple(draft));
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(2);
});
it('reads the pinned snapshot after the head changes and refuses unattached or invisible targets', async () => {
  const draft = await compile(); await new FormDraftService(h.ctx, actor).accept(tuple(draft));
  const id = String(source.saved.procedureId), head = (await h.ctx.store.get(id))!;
  await h.ctx.store.update({ envelope: { ...head, payload: { ...object(head.payload), title: 'Newer head', steps: [{ stepId: 'newer', ordinal: 1, label: 'Newer instructions', kind: 'other', description: 'Different instructions' }] } }, actor });
  const view = await readRunProtocolView(h.ctx, actor, runId, id);
  expect(object(view.protocol.payload).steps).toHaveLength(2);
  expect(object(view.protocol.payload).title).toBe('Source family');
  expect(view.revisionRef).toEqual(source.saved.procedureRevisionRef);
  await expect(readRunProtocolView(h.ctx, actor, runId, 'PRT-not-attached')).rejects.toThrow(/attached/i);
  await expect(readRunProtocolView(h.ctx, 'USR-OTHER', runId, id)).rejects.toThrow();
});
it('requires write access to attach but lets an existing attachment be selected read-only', async () => {
  const draft = await compile(); await new FormDraftService(h.ctx, actor).accept(tuple(draft));
  const can = h.ctx.authorizationService.canAccess.bind(h.ctx.authorizationService);
  vi.spyOn(h.ctx.authorizationService, 'canAccess').mockImplementation((who, action, record) => action === 'write' && record.recordId === runId ? Promise.resolve(false) : can(who, action, record));
  const selection = await compile({ recordId: source.saved.procedureId });
  expect(selection.canAccept, JSON.stringify(selection.diagnostics)).toBe(true);
  expect(selection.writes).toEqual([]);
});
it('carries the pinned family source text without borrowing a changed head or hidden source', async () => {
  const draft = await compile(); await new FormDraftService(h.ctx, actor).accept(tuple(draft));
  const procedureId = String(source.saved.procedureId);
  const procedure = object((await h.ctx.store.get(procedureId))!.payload);
  const familyRef = object(object(procedure.source).ref);
  const family = (await h.ctx.store.get(String(familyRef.id)))!;
  const originalText = object(family.payload).humanStepsText;
  expect(typeof originalText).toBe('string');
  await h.ctx.store.update({envelope:{...family,payload:{...object(family.payload),humanStepsText:'Unreviewed replacement instructions'}},actor});
  const view = await readRunProtocolView(h.ctx,actor,runId,procedureId);
  expect(object(view).sourceContext).toEqual({recordId:family.recordId,revisionRef:familyRef.revisionRef,text:originalText});
  const can = h.ctx.authorizationService.canAccess.bind(h.ctx.authorizationService);
  vi.spyOn(h.ctx.authorizationService,'canAccess').mockImplementation((who,action,record)=> record.recordId===family.recordId ? Promise.resolve(false) : can(who,action,record));
  await expect(readRunProtocolView(h.ctx,actor,runId,procedureId)).rejects.toThrow(/unavailable/i);
});
it('cannot stage an attachment when the run is read-only', async () => {
  const can = h.ctx.authorizationService.canAccess.bind(h.ctx.authorizationService);
  vi.spyOn(h.ctx.authorizationService, 'canAccess').mockImplementation((who, action, record) => action === 'write' && record.recordId === runId ? Promise.resolve(false) : can(who, action, record));
  const draft = await compile();
  expect(draft.canAccept).toBe(false);
  expect(draft.writes).toEqual([]);
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(1);
});
it('binds a missing tab selection from the accepted native workbench scope', async () => {
  const draft = await new FormDraftService(h.ctx, actor).compile({ adapter: 'workstate', intent: { operation: 'compose-workstate',
    protocolHandoff: { runId, savedReviewId: source.compiled.draftId, attach: true },
    tabs: [{ surface: 'run-design', target: { recordId: runId } }], activeTab: { index: 0 },
  } });
  expect(draft.canAccept, JSON.stringify(draft.diagnostics)).toBe(true);
  expect(object(draft.result.sessionDocument).tabs).toMatchObject([{ activeProtocolId: source.saved.procedureId }]);
  expect(draft.writes).toHaveLength(1);
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(1);
});
it('refuses to overwrite a new edit after a partial attachment', async () => {
  const draft = await compile(), service = new FormDraftService(h.ctx, actor);
  const ensure = h.ctx.authorizationService.ensureOwnerPolicy.bind(h.ctx.authorizationService);
  vi.spyOn(h.ctx.authorizationService, 'ensureOwnerPolicy').mockImplementation((record, who) => record.recordId === runId ? Promise.resolve(null) : ensure(record, who));
  await expect(service.accept(tuple(draft))).rejects.toThrow(/incomplete/i);
  const run = (await h.ctx.store.get(runId))!;
  await h.ctx.store.update({ envelope: { ...run, payload: { ...object(run.payload), title: 'Unrelated edit' } }, expectedSha: token(run)!, actor });
  await expect(service.accept(tuple(draft))).rejects.toThrow(/changed/i);
  expect(object((await h.ctx.store.get(runId))!.payload).title).toBe('Unrelated edit');
});
