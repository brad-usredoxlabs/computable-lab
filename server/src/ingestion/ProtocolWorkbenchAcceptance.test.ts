import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { create, recordHarness } from '../contracts/recordHarness.js';
import { FormDraftService } from '../drafts/FormDraftService.js';
import { contentHash, object, token, RecordRevisionService } from '../revisions/RecordRevisionService.js';
import { ProtocolSourceWorkbench } from './ProtocolSourceWorkbench.js';
import { ProtocolWorkbenchDrafting } from './ProtocolWorkbenchDrafting.js';
import { ProtocolWorkbenchAcceptance } from './ProtocolWorkbenchAcceptance.js';
import { readRunProtocolView } from '../protocol/RunProtocolView.js';
import { candidate, family, pages } from './__fixtures__/sourceFamily.js';

let h: Awaited<ReturnType<typeof recordHarness>>;
let engine: ProtocolWorkbenchDrafting;
let service: ProtocolWorkbenchAcceptance;
const actor = 'USR-CONTRACT', runId = 'RUN-SAVE';
beforeEach(async () => {
  h = await recordHarness();
  const run = await create(h.ctx, 'run', { kind: 'run', recordId: runId, title: 'Origin run', status: 'planned', methodEventGraphId: 'EVG-KEEP', localProtocolRefs: [{ kind: 'record', type: 'protocol', id: 'PRT-OLD', label: 'Existing method' }] });
  await h.ctx.authorizationService.ensureOwnerPolicy(run, actor);
  const workbench = new ProtocolSourceWorkbench(h.ctx.store);
  await workbench.acquire(actor, runId, { method: 'url', url: 'https://example.test/source.pdf' }, async () => {
    const source = await create(h.ctx, 'vendor-pdf', { kind: 'vendor-pdf', recordId: 'VPDF-TEST', title: 'Source family', state: 'ingested', source: { engine: 'exa', url: 'https://example.test/source.pdf', ingestedAt: '2026-11-18T00:00:00Z' }, extractedText: pages });
    await h.ctx.authorizationService.ensureOwnerPolicy(source, actor);
    return { recordedArtifact: { recordId: source.recordId } };
  });
  await prepareDraft(workbench,runId,false);
});
async function prepareDraft(workbench: ProtocolSourceWorkbench, runId:string, nested:boolean) {
  const documentId = nested ? 'VPDF-NESTED' : 'VPDF-TEST';
  const sections = ['primary','detail'].map(id=>({id,title:id,kind:'protocol' as const,provenance:{documentId,pageStart:1}}));
  engine = new ProtocolWorkbenchDrafting({ extractionVersion: '2', store: h.ctx.store, sourceWorkbench: workbench, validate: h.ctx.validator.validate.bind(h.ctx.validator), visible: async () => true,
    onCreated: async (who, record) => { await h.ctx.authorizationService.ensureOwnerPolicy(record, who); },
    extract: async () => {
      const copy = structuredClone(candidate)
      if (!nested) return copy
      copy.source.documentId = documentId
      for (const row of [...copy.materials,...copy.steps,...copy.steps.flatMap(s=>s.actions)]) row.provenance.documentId=documentId
      return {...copy,sections,steps:copy.steps.map((step,i)=>({...step,sectionId:i===0?'primary':'detail'}))}
    }, semantic: async (candidateId, id) => {
      const draft = structuredClone(family);
      for (const step of draft.steps) step.intent.provenance[0]!.id = candidateId;
      if(nested) draft.steps.forEach((step,i)=>{
        step.intent.provenance=(i===0?sections:sections.slice(1)).map(section=>({...step.intent.provenance[0]!,sectionId:section.id}));
      });
      const saved = await h.ctx.store.create({ envelope: { recordId: id, schemaId: 'https://computable-lab.com/schema/computable-lab/workflow/extraction-draft.schema.yaml', payload: { kind: 'extraction-draft', recordId: id, source_artifact: { kind: 'file', id: documentId }, status: 'pending_review', candidates: [{ target_kind: 'protocol', draft, confidence: 1 }] } } });
      if (!saved.success) throw Error(JSON.stringify(saved));
      return id;
    } });
  for (const operation of ['extract', 'choose', 'draft'] as const) {
    const view = await engine.get(actor, runId);
    await engine.run(actor, runId, { operation, sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, ...(operation === 'choose' ? { choices: { 'cell-type': 'adherent', 'cell-state': 'live' } } : {}) });
  }
  service = new ProtocolWorkbenchAcceptance(h.ctx, actor, runId);
}
afterEach(async () => { vi.restoreAllMocks(); await h.close(); });
async function compile() {
  const view = await engine.get(actor, runId);
  return service.compile(view.token, true);
}
const approval = (draft: { draftId: string; revision: number; reviewHash: string }) => ({ draftId: draft.draftId, revision: draft.revision, reviewHash: draft.reviewHash });

it('blocks publication of edited lab methods while preserving their native drafts', async () => {
  const view = await engine.get(actor, runId), draft = structuredClone(view.preview!.draft);
  draft.title = 'Native edited procedure';
  await engine.run(actor, runId, { operation: 'edit', sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, draft });
  const before = (await h.ctx.store.get(runId))!.payload;
  const compiled = await compile();
  expect(compiled.canAccept, JSON.stringify(compiled.diagnostics)).toBe(false);
  expect(JSON.stringify(compiled.diagnostics)).toMatch(/local protocols/);
  expect((await engine.get(actor, runId)).preview!.draft.title).toBe('Native edited procedure');
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toEqual([]);
  expect((await h.ctx.store.get(runId))!.payload).toEqual(before);
  expect((await service.get()).status).toBe('review');
});
it('accepts once without inference, pins the family, and attaches without replacing the method', async () => {
  const before = (await h.ctx.store.get(runId))!;
  const compiled = await compile();
  const [saved, replayed] = await Promise.all([service.accept(approval(compiled)), service.accept(approval(compiled))]);
  expect(replayed).toEqual(saved);
  const result = object(saved);
  const familyRecord = (await h.ctx.store.get(String(result.familyId)))!;
  const procedure = (await h.ctx.store.get(String(result.procedureId)))!;
  expect(object(familyRecord.payload).steps).toHaveLength(4);
  expect(object(procedure.payload).steps).toHaveLength(2);
  expect(object(procedure.payload).state).toBe('draft');
  expect(object(object(procedure.payload).source).ref).toMatchObject({ id: familyRecord.recordId, revisionRef: result.familyRevisionRef });
  expect(await h.ctx.store.list({ kind: 'protocol' })).toHaveLength(2);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toHaveLength(2);
  expect(await h.ctx.store.list({ kind: 'extraction-promotion' })).toHaveLength(2);
  expect((await h.ctx.store.get(runId))!.payload).toEqual(before.payload);
  await Promise.all([service.attach(approval(compiled), token(before)!), service.attach(approval(compiled), token(before)!)]);
  const after = object((await h.ctx.store.get(runId))!.payload);
  expect(after.methodEventGraphId).toBe('EVG-KEEP');
  expect(after.localProtocolRefs).toEqual([...object(before.payload).localProtocolRefs as unknown[], { kind: 'record', type: 'protocol', id: result.procedureId, label: result.procedureTitle, revisionRef: result.procedureRevisionRef }]);
  expect((await service.get()).attached).toBe(true);
  const revision = await new RecordRevisionService(h.ctx.store).read(result.procedureRevisionRef as { id: string }, procedure.recordId);
  expect(revision.payload.snapshot).toEqual(procedure.payload);
});
it('rejects save without changing the working draft and cannot accept a rejected review', async () => {
  const compiled = await compile(), before = (await engine.get(actor, runId)).preview!.draft;
  await service.reject(approval(compiled));
  await expect(new FormDraftService(h.ctx, actor).accept(approval(compiled))).rejects.toThrow(/reject/i);
  expect((await engine.get(actor, runId)).preview!.draft).toEqual(before);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toEqual([]);
  expect((await service.get()).status).toBe('rejected');
});
it('requires source context review and blocks stale native drafts and invisible actors', async () => {
  const view = await engine.get(actor, runId);
  expect((await service.compile(view.token, false)).canAccept).toBe(false);
  const compiled = await compile();
  const edited = { ...view.preview!.draft, title: 'Changed after review' };
  await engine.run(actor, runId, { operation: 'edit', sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, draft: edited });
  await expect(service.accept(approval(compiled))).rejects.toThrow(/changed/i);
  await expect(new ProtocolWorkbenchAcceptance(h.ctx, 'USR-OTHER', runId).get()).rejects.toThrow();
  await expect(new FormDraftService(h.ctx, 'USR-OTHER').accept(approval(compiled))).rejects.toThrow(/actor/i);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
it('rolls back an interrupted write and allows retry of the original review', async () => {
  const compiled = await compile(), original = h.ctx.store.create.bind(h.ctx.store);
  let failed = false;
  vi.spyOn(h.ctx.store, 'create').mockImplementation(async args => {
    if (!failed && args.envelope.schemaId.includes('record-revision')) { failed = true; return { success: false, error: 'Interrupted revision write' }; }
    return original(args);
  });
  await expect(service.accept(approval(compiled))).rejects.toThrow(/incomplete/i);
  expect((await service.get()).status).toBe('review');
  expect(await h.ctx.store.list({ kind: 'protocol' })).toHaveLength(0);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toHaveLength(0);
  await expect(service.attach(approval(compiled), token((await h.ctx.store.get(runId))!)!)).rejects.toThrow(/sav/i);
  await service.accept(approval(compiled));
  expect((await service.get()).status).toBe('accepted');
});
it('recovers a partial save through the same review and refuses attachment before it completes', async () => {
  const compiled = await compile();
  // Only a post-write owner-policy failure commits an incomplete receipt.
  vi.spyOn(h.ctx.authorizationService, 'ensureOwnerPolicy').mockResolvedValueOnce(null);
  await expect(service.accept(approval(compiled))).rejects.toThrow(/incomplete/i);
  expect((await service.get()).status).toBe('incomplete');
  expect(await service.hasIncompleteSave()).toBe(true);
  await expect(compile()).rejects.toThrow(/incomplete/i);
  await expect(service.reject(approval(compiled))).rejects.toThrow(/incomplete/i);
  const oldInput = object(object((await h.ctx.store.get(compiled.draftId))!.payload).input);
  const competing = await new FormDraftService(h.ctx, actor).compile(oldInput);
  expect((await service.get()).compiled?.draftId).toBe(compiled.draftId);
  await expect(service.accept(approval(competing))).rejects.toThrow(/incomplete/i);
  await expect(service.attach(approval(compiled), token((await h.ctx.store.get(runId))!)!)).rejects.toThrow(/sav/i);
  await service.accept(approval(compiled));
  expect(await h.ctx.store.list({ kind: 'protocol' })).toHaveLength(2);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toHaveLength(2);
  expect((await service.get()).status).toBe('accepted');
});
it('requires a current run version and a matching immutable revision before attachment', async () => {
  const compiled = await compile(); await service.accept(approval(compiled));
  const run = (await h.ctx.store.get(runId))!, oldToken = token(run)!;
  await h.ctx.store.update({ envelope: { ...run, payload: { ...object(run.payload), title: 'Concurrent edit' } }, expectedSha: oldToken, actor });
  await expect(service.attach(approval(compiled), oldToken)).rejects.toThrow(/changed/i);
  const revision = (await h.ctx.store.get(String(object(compiled.result.procedureRevisionRef).id)))!;
  expect(contentHash(object(revision.payload).snapshot)).toBe(object(revision.payload).contentHash);
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(1);
});
it('preserves the accepted source family and rejects publishing a later lab edit', async () => {
  const first = await compile(); await service.accept(approval(first));
  const view = await engine.get(actor, runId);
  await engine.run(actor, runId, { operation: 'edit', sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, draft: { ...view.preview!.draft, title: 'A revised procedure' } });
  const second = await compile();
  expect(second.canAccept, JSON.stringify(second.diagnostics)).toBe(false);
  await expect(service.accept(approval(second))).rejects.toThrow();
  expect(await h.ctx.store.list({ kind: 'protocol' })).toHaveLength(2);
  expect(await h.ctx.store.list({ kind: 'record-revision' })).toHaveLength(2);
  expect(object((await h.ctx.store.get(String(first.result.familyId)))!.payload).steps).toHaveLength(4);
});
it('rechecks policy at acceptance and cannot promote a controlled state through saving', async () => {
  const compiled = await compile();
  const bundle = vi.spyOn(h.ctx.policyBundleService, 'getBundle').mockReturnValue(undefined);
  await expect(service.accept(approval(compiled))).rejects.toThrow(/policy|changed/i);
  bundle.mockRestore();
  const view = await engine.get(actor, runId);
  await engine.run(actor, runId, { operation: 'edit', sourceId: view.source.id, sourceToken: view.sourceToken, expectedToken: view.token, draft: { ...view.preview!.draft, lifecycleId: 'document-control', state: 'effective' } });
  const escalation = await compile();
  expect(escalation.canAccept).toBe(false);
  expect(JSON.stringify(escalation.diagnostics)).toMatch(/local protocols|PROMOTION_CONTROLLED_ESCALATION/);
  expect(await h.ctx.store.list({ kind: 'protocol' })).toEqual([]);
});
it('requires write permission for attachment and preserves private protocol ownership', async () => {
  const compiled = await compile(); await service.accept(approval(compiled));
  const procedure = (await h.ctx.store.get(String(compiled.result.procedureId)))!;
  expect(await h.ctx.authorizationService.canAccess('USR-OTHER', 'read', procedure)).toBe(false);
  const original = h.ctx.authorizationService.canAccess.bind(h.ctx.authorizationService);
  vi.spyOn(h.ctx.authorizationService, 'canAccess').mockImplementation((who, action, record) => action === 'write' && record.recordId === runId ? Promise.resolve(false) : original(who, action, record));
  await expect(service.attach(approval(compiled), token((await h.ctx.store.get(runId))!)!)).rejects.toThrow(/unavailable/i);
  expect(object((await h.ctx.store.get(runId))!.payload).localProtocolRefs).toHaveLength(1);
});
it('timestamps promotion at acceptance rather than when review was compiled', async () => {
  const compiled = await compile(), acceptedAt = '2026-11-18T23:00:00.000Z';
  await new FormDraftService(h.ctx, actor, () => acceptedAt).accept(approval(compiled));
  const receipts = await h.ctx.store.list({ kind: 'extraction-promotion' });
  expect(receipts).toHaveLength(2);
  expect(receipts.map(record => object(record.payload).promoted_at)).toEqual([acceptedAt, acceptedAt]);
});

it('promotes linked procedures independently and resolves only their pinned instructions',async()=>{
  const id='RUN-NESTED'
  const run=await create(h.ctx,'run',{kind:'run',recordId:id,title:'Nested',status:'planned'})
  await h.ctx.authorizationService.ensureOwnerPolicy(run,actor)
  const workbench=new ProtocolSourceWorkbench(h.ctx.store)
  const source=await create(h.ctx,'vendor-pdf',{...object((await h.ctx.store.get('VPDF-TEST'))!.payload),recordId:'VPDF-NESTED'})
  await h.ctx.authorizationService.ensureOwnerPolicy(source,actor)
  await workbench.acquire(actor,id,{method:'url',url:'https://example.test/detail.pdf'},async()=>({recordedArtifact:{recordId:source.recordId}}))
  await prepareDraft(workbench,id,true)
  const view=await engine.get(actor,id)
  const compiled=await service.compile(view.token,true)
  expect(compiled.canAccept,JSON.stringify(compiled.diagnostics)).toBe(true)
  const result=object(await service.accept(approval(compiled)))
  await service.attach(approval(compiled),token(run)!)
  const pinned=await readRunProtocolView(h.ctx,actor,id,String(result.procedureId))
  expect(object(pinned.protocol.payload).steps).toHaveLength(1)
  expect(pinned.procedures).toMatchObject([{parentStepId:'step-1',title:'detail',steps:[{ordinal:1,stepId:'step-2'}]}])
  expect(result.relatedProtocols).toMatchObject([{id:pinned.procedures![0]!.recordId,revisionRef:pinned.procedures![0]!.revisionRef}])

  const nextId = 'RUN-NEXT';
  const next = await create(h.ctx, 'run', { kind: 'run', recordId: nextId, title: 'Another run', status: 'planned' });
  await h.ctx.authorizationService.ensureOwnerPolicy(next, actor);
  const target = new ProtocolWorkbenchAcceptance(h.ctx, actor, nextId);
  await expect(service.prepareFamily(String(result.familyId))).resolves.toMatchObject({ runId: id });
  await expect(new ProtocolWorkbenchAcceptance(h.ctx, actor, runId).prepareFamily(String(result.familyId))).rejects.toThrow(/another workbench/);
  await target.prepareFamily(String(result.familyId));
  const pending = await target.compile((await engine.get(actor, nextId)).token, true);
  expect(pending.canAccept, JSON.stringify(pending.diagnostics)).toBe(true);
  expect(pending.result.relatedProtocols).toEqual(result.relatedProtocols);
  await target.accept(approval(pending));
  await target.attach(approval(pending), token(next)!);
  const loaded = await readRunProtocolView(h.ctx, actor, nextId, String(result.procedureId));
  expect(loaded.procedures).toEqual(pinned.procedures);
  expect(object((await h.ctx.store.get(nextId))!.payload).localProtocolRefs).toHaveLength(1);

})

it('reopens approved inputs on another run without copying approval or replacing drafts', async () => {
  const compiled = await compile();
  const result = object(await service.accept(approval(compiled)));
  const id = 'RUN-SECOND';
  const run = await create(h.ctx, 'run', { kind: 'run', recordId: id, title: 'Second', status: 'planned' });
  await h.ctx.authorizationService.ensureOwnerPolicy(run, actor);
  const second = new ProtocolWorkbenchAcceptance(h.ctx, actor, id);
  await expect(second.prepareFamily(String(result.procedureId))).rejects.toThrow();
  const saved = await second.prepareFamily(String(result.familyId));
  expect(await second.prepareFamily(String(result.familyId))).toEqual(saved);
  expect((await second.get()).status).toBe('none');
  expect((await h.ctx.store.get(id))!.payload).toEqual(run.payload);
  const review = await second.compile((await engine.get(actor,id)).token, true);
  expect(review.canAccept, JSON.stringify(review.diagnostics)).toBe(true);
  expect(review.result.familyId).toBe(result.familyId);
});
