import { ProtocolSourceWorkbench } from './ProtocolSourceWorkbench.js';
import { recordDecision } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import { DraftError, FormDraftService, type CompiledDraft } from '../drafts/FormDraftService.js';
import { object, token, withRecordLock, RecordRevisionService, type RevisionRef } from '../revisions/RecordRevisionService.js';
import { withAttachedProtocol, protocolRefsOf } from '../protocol/runProtocolList.js';
import { reviewedWorkbench, workbenchSavePolicy, protocolAttachmentPolicy } from './ProtocolWorkbenchSave.js';

interface Review { draftId: string; revision: number; reviewHash: string }
export class ProtocolWorkbenchAcceptance {
  constructor(private ctx: AppContext, private actor: string, private runId: string) {}
  private async incompleteSaveId() {
    const adapter = workbenchSavePolicy().adapter;
    return (await this.ctx.store.list({ kind: 'form-draft' })).find(record => {
      const draft = object(record.payload), input = object(draft.input);
      return draft.actor === this.actor && draft.status === 'incomplete' && input.adapter === adapter && object(input.intent).runId === this.runId;
    })?.recordId;
  }
  async hasIncompleteSave() { return !!await this.incompleteSaveId(); }
  private async run(action: 'read' | 'write' = 'read') {
    const run = await this.ctx.store.get(this.runId);
    const policy = protocolAttachmentPolicy();
    if (!run || !policy.runKinds.includes(String(object(run.payload).kind)) || !(await this.ctx.authorizationService.canAccess(this.actor, action, run))) throw new DraftError('Originating run is unavailable.', 404);
    return run;
  }
  private async review(id: string) {
    await this.run();
    const record = await this.ctx.store.get(id), draft = object(record?.payload), input = object(draft.input);
    if (!record || draft.kind !== 'form-draft' || draft.actor !== this.actor || input.adapter !== workbenchSavePolicy().adapter || object(input.intent).runId !== this.runId
      || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', record))) throw new DraftError('Save review is unavailable.', 404);
    return { record, draft, compiled: draft.compiled as CompiledDraft };
  }
  async get() {
    const run = await this.run(), view = await reviewedWorkbench(this.ctx, this.actor, this.runId);
    const adapter = workbenchSavePolicy().adapter;
    const drafts = (await this.ctx.store.list({ kind: 'form-draft' })).filter(record => {
      const draft = object(record.payload), input = object(draft.input), intent = object(input.intent);
      return draft.actor === this.actor && input.adapter === adapter && intent.runId === this.runId && (intent.workbenchToken === view.token || draft.status === 'incomplete');
    }).sort((a, b) => {
      const priority = (value: unknown) => value === 'incomplete' ? 2 : value === 'accepted' ? 1 : 0;
      return priority(object(b.payload).status) - priority(object(a.payload).status) || String(object(b.payload).createdAt).localeCompare(String(object(a.payload).createdAt));
    });
    const latest = drafts[0];
    if (!latest) return { status: 'none', runToken: token(run), attached: false };
    const { draft, compiled } = await this.review(latest.recordId);
    // A prior single-procedure acceptance cannot approve a new split review.
    if (draft.status !== 'incomplete' && view.preview?.related.length && !compiled.result.relatedProtocols)
      return { status: 'none', runToken: token(run), attached: false };
    const ref = protocolRefsOf(object(run.payload)).find(ref => ref.id === (compiled.result.localProtocolId ?? compiled.result.procedureId));
    return { status: draft.status, compiled, runToken: token(run), attached: draft.status === 'accepted' && object(ref?.revisionRef).id === object(compiled.result.localProtocolRevisionRef ?? compiled.result.procedureRevisionRef).id };
  }
  // Reuse the approved family inputs only. A legacy flat acceptance must
  // never authorize the current projection or carry edits into another run.
  async prepareFamily(familyId: string) {
    const { ctx, actor, runId } = this;
    return recordDecision(ctx.store, { actorId: actor, input: { runId, familyId }, message: 'Prepare family review' }, async () => {
      await this.run('write');
      const family = await ctx.store.get(familyId);
      if (!family || object(family.payload).kind !== 'protocol' || !(await ctx.authorizationService.canAccess(actor, 'read', family)))
        throw new DraftError('Saved family is unavailable.', 404);
      const workbench = new ProtocolSourceWorkbench(ctx.store, (who, record) => ctx.authorizationService.canAccess(who, 'read', record));
      const current = await workbench.get(actor, runId);
      const matches = new Map<string, Awaited<ReturnType<typeof reviewedWorkbench>>>();
      for (const record of await ctx.store.list({ kind: 'form-draft' })) {
        const draft = object(record.payload), input = object(draft.input), intent = object(input.intent);
        if (draft.actor !== actor || draft.status !== 'accepted' || input.adapter !== workbenchSavePolicy().adapter ||
            object(object(draft.compiled).result).familyId !== familyId || typeof intent.runId !== 'string' ||
            !(await ctx.authorizationService.canAccess(actor, 'read', record))) continue;
        const origin = new ProtocolWorkbenchAcceptance(ctx, actor, intent.runId);
        const view = await origin.run().then(() => reviewedWorkbench(ctx, actor, origin.runId)).catch(() => null);
        if (!view?.preview || view.stale || view.token !== intent.workbenchToken || view.authoring?.phase !== 'review') continue;
        matches.set(JSON.stringify([view.authoring.familyDraftId, view.choices]), view);
      }
      if (matches.size !== 1) throw new DraftError('Choose a single current, reviewed source branch in the workbench.', 409);
      const [view] = [...matches.values()];
      const state = view!.authoring!;
      if (current) {
        const active = await reviewedWorkbench(ctx, actor, runId);
        if (!active.stale && active.authoring?.phase === 'review' && active.authoring.familyDraftId === state.familyDraftId &&
            active.authoring.candidateId === state.candidateId && active.source.id === state.sourceId &&
            JSON.stringify(active.choices) === JSON.stringify(state.choices)) return current;
        throw new DraftError('This run has another workbench draft. Review it first.', 409);
      }
      if (await this.hasIncompleteSave()) throw new DraftError('Finish the incomplete save first.', 409);
      const selected = await workbench.acquire(actor, runId, { method: 'existing', existingId: state.sourceId },
        async () => { throw new Error('Expected a saved source'); }, { onlyIfEmpty: true });
      if (selected.authoring) throw new DraftError('Workbench changed. Reload before continuing.', 409);
      const envelope = (await ctx.store.get(selected.recordId))!;
      const payload = { ...selected, authoring: {
        sourceId: state.sourceId, sourceToken: state.sourceToken, extractionVersion: state.extractionVersion,
        candidateId: state.candidateId, candidateToken: state.candidateToken, familyDraftId: state.familyDraftId,
        familyDraftToken: state.familyDraftToken, choices: state.choices, phase: 'review' as const,
      } };
      const saved = await ctx.store.update({ envelope: { ...envelope, payload }, actor, expectedSha: token(envelope)! });
      if (!saved.success) throw new DraftError('Unable to prepare the family review.', 409);
      return payload;
    });
  }
  async compile(workbenchToken: string, reviewedSourceContext: boolean, localMethod?: Record<string,unknown>) {
    await this.run();
    if (await this.hasIncompleteSave()) throw new DraftError('Finish the incomplete save before creating another review.', 409);
    const policy = workbenchSavePolicy();
    return new FormDraftService(this.ctx, this.actor).compile({ adapter: policy.adapter,
      intent: { operation: policy.operation, runId: this.runId, workbenchToken, reviewedSourceContext, ...(localMethod?{localMethod}:{}) },
    });
  }
  async accept(input: Review) {
    await this.review(input.draftId);
    const incomplete = await this.incompleteSaveId();
    if (incomplete && incomplete !== input.draftId) throw new DraftError('Finish the incomplete save before accepting another review.', 409);
    return new FormDraftService(this.ctx, this.actor).accept(input);
  }
  async reject(input: Review) {
    await this.review(input.draftId);
    return new FormDraftService(this.ctx, this.actor).reject(input);
  }
  async attach(input: Review, expectedRunToken: string) {
    // The decision must run AS the reviewing scientist: without an explicit
    // actorId the transaction identity falls back to the service actor and the
    // run update staged below (actor: this.actor) trips the nested-mutation
    // guard ("A nested mutation cannot change the transaction actor.").
    // Serialize snapshot acquisition through publication, so a second click
    // sees the first receipt and can verify the existing revision.
    return withRecordLock(this.ctx.store, `write:${this.runId}`, async () => {
    return recordDecision(this.ctx.store,{actorId:this.actor,input:{input,expectedRunToken},message:'ProtocolWorkbenchAcceptance.attach'},async()=>{
      const { draft, compiled } = await this.review(input.draftId);
      if (draft.status !== 'accepted') throw new DraftError('Finish saving this procedure before attaching it.', 409);
      if (draft.revision !== input.revision || compiled.reviewHash !== input.reviewHash) throw new DraftError('Save review changed.', 409);
      const run = await this.run('write');
      const current = await reviewedWorkbench(this.ctx, this.actor, this.runId);
      if (current.stale || object(object(draft.input).intent).workbenchToken !== current.token) throw new DraftError('Workbench changed. Reload the saved procedure before attaching.', 409);
      const id = String(compiled.result.localProtocolId ?? compiled.result.procedureId), pin = (compiled.result.localProtocolRevisionRef ?? compiled.result.procedureRevisionRef) as RevisionRef;
      const protocol = await this.ctx.store.get(id), revision = await new RecordRevisionService(this.ctx.store).read(pin, id);
      if (!protocol || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', protocol)) || !(await this.ctx.authorizationService.canAccess(this.actor, 'read', revision))) throw new DraftError('Saved procedure or revision is unavailable.', 404);
      const policy = protocolAttachmentPolicy();
      if (!policy.protocolKinds.includes(String(object(protocol.payload).kind))) throw new DraftError('The saved record cannot be attached as a protocol.');
      const payload = object(run.payload), existing = protocolRefsOf(payload).find(ref => ref.id === id);
      if (existing) {
        if (object(existing.revisionRef).id !== pin.id) throw new DraftError('This procedure is already attached with another revision. Review the run first.', 409);
        return this.get();
      }
      if (token(run) !== expectedRunToken) throw new DraftError('Run changed. Reload and review before attaching.', 409);
      const next = withAttachedProtocol(payload, { kind: 'record', type: String(object(protocol.payload).kind), id, label: String(compiled.result.localProtocolTitle ?? compiled.result.procedureTitle), revisionRef: pin });
      const validation = await this.ctx.store.validate({ ...run, payload: next });
      const lint = await this.ctx.store.lint({ ...run, payload: next });
      if (!validation.valid || !lint.valid) throw new DraftError(`Run attachment refused: ${JSON.stringify(validation.errors ?? lint)}`);
      const saved = await this.ctx.store.update({ envelope: { ...run, payload: next }, expectedSha: expectedRunToken, actor: this.actor, message: `Attach reviewed procedure ${id} to ${this.runId}` });
      if (!saved.success) throw new DraftError(saved.error ?? 'Attachment failed. Reload and retry.', 409);
      return this.get();
    });

    });
  }
}
