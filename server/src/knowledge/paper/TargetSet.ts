import type { AppContext } from '../../server.js';
import type { WorkingDraft } from './PaperClaimDraft.js';
import { readablePublication } from './PaperPublication.js';
import type { PublishedFinding } from './claimTypes.js';
import type { SourcePin } from '../../provenance/types.js';
import { currentUserDecision } from '../../provenance/ActionContext.js';
import { contentHash, RecordRevisionService } from '../../revisions/RecordRevisionService.js';
import { retryRecordDecision, recoverRecordDecision } from '../../transactions/recordOperation.js';
import { AgentRuntimeError } from '../../agent-runtime/AgentTaskRuntime.js';
import { SourceUnavailable } from '../../retrieval/types.js';
import { validateDomainProfile, type DomainProfileViolation } from '../DomainProfiles.js';

const draftSchema = 'https://computable-lab.com/schema/computable-lab/paper-claim-draft.schema.yaml';
export const targetSetSchema = 'https://computable-lab.com/schema/computable-lab/evidence-backed-set.schema.yaml';

export interface TargetSetSourceSpan {
  page: number;
  firstLine: number;
  startColumn: number;
  lastLine?: number;
  endColumn?: number;
  label?: string;
}
export interface TargetSetMemberRequest {
  /** A reviewed candidate of the bound paper draft, saved through its publication receipt. */
  candidateId: string;
  /** Scientist-declared taxon identity. Never inferred from free text. */
  identity: { id?: string; label: string };
  sourceSpans?: TargetSetSourceSpan[];
}
export interface TargetSetSaveRequest {
  taskId: string;
  actionId: string;
  operation: 'save-target-set';
  /** Binds the deliberate Save to the exact reviewed draft revision (native user decision). */
  review: { draftId: string; revision: number; reviewHash: string };
  /** The publication receipt whose saved findings back the selected members. */
  publicationId: string;
  members: TargetSetMemberRequest[];
  cohort: string;
  prevalence: { meaning: string; basis?: string; value?: number };
  method?: string;
  limitations?: string[];
  title?: string;
  domainProfile?: string;
}
export interface TargetSetTicket {
  review: { draftId: string; revision: number; reviewHash: string };
  sourceRevision: string;
  publicationIds: string[];
}
export interface TargetSetReceipt {
  id: string;
  receipt: SourcePin;
  members: Array<{
    candidateId: string;
    claim: SourcePin;
    evidence: SourcePin;
    identity: { id?: string; label: string };
  }>;
}

/**
 * The server-computed review pin for a target-set Save, mirroring
 * `publicationTicket`: it binds the draft identity, the exact reviewed
 * revision, the pinned paper source and the publication receipts available
 * at that revision. The client echoes it; acceptance recomputes it and
 * refuses a stale review with 409.
 */
export function targetSetTicket(d: WorkingDraft): TargetSetTicket | undefined {
  if (!d.source?.pin || !d.publicationIds?.length) return;
  const reviewHash = contentHash({
    draft: d.id,
    version: d.version,
    source: d.source,
    publicationIds: d.publicationIds,
  });
  return {
    review: { draftId: d.id, revision: d.version, reviewHash },
    sourceRevision: d.source.pin.revisionRef.id,
    publicationIds: [...d.publicationIds],
  };
}

const pin = (type: string, finding: PublishedFinding, which: 'claim' | 'evidence'): SourcePin => {
  const value = finding[which];
  if (value.type !== type) throw new AgentRuntimeError('The saved finding is missing its ' + type + ' pin.', 422);
  return value;
};

/** Resolve a pin's immutable revision and refuse a stale or missing pin.
 * Exported for the actor-isolation coverage in
 * src/agent-runtime/PaperIntakeTargetSet.test.ts (authorization branch). */
export async function resolvePin(ctx: Pick<AppContext, 'store' | 'authorizationService'>, actor: string, p: SourcePin, what: string) {
  const record = await ctx.store.get(p.id);
  if (!record || !(await ctx.authorizationService.canAccess(actor, 'read', record)))
    throw new AgentRuntimeError(`The reviewed ${what} is unavailable. Reopen the paper review.`, 409);
  const revision = await new RecordRevisionService(ctx.store).read(p.revisionRef, p.id);
  if (revision.payload.contentHash !== p.contentHash || contentHash(revision.payload.snapshot) !== p.contentHash)
    throw new AgentRuntimeError(`The reviewed ${what} revision changed. Review the current version before saving.`, 409);
  return record;
}

/**
 * Native target-set Save. Reuses the existing accept machinery: the
 * deliberate user decision installed by the interaction route, the pinned
 * paper draft revision, the publication receipt's saved claim/evidence pins,
 * and the transactional record decision (idempotent re-acceptance). It is
 * the only writer of `evidence-backed-set` records from Paper Intake; no
 * set record exists before this acceptance runs.
 */
export async function saveTargetSet(
  ctx: Pick<AppContext, 'store' | 'authorizationService' | 'validator' | 'actionProvenance'>,
  actor: string,
  request: TargetSetSaveRequest,
): Promise<TargetSetReceipt> {
  const store = ctx.store;
  const user = currentUserDecision();
  if (
    !user ||
    user.actor !== actor ||
    user.draftId !== request.review.draftId ||
    user.revision !== request.review.revision ||
    user.reviewHash !== request.review.reviewHash
  )
    throw new AgentRuntimeError('Use Save target set on the reviewed draft.', 403);
  if (!request.members.length) throw new AgentRuntimeError('Choose the reviewed claims that back the target set.', 422);
  if (!store.transactionRequest || !store.transaction || !store.findTransaction)
    throw new AgentRuntimeError('Saving a target set requires a transactional record repository.', 503);

  const operationId = 'target-set/save/' + request.review.reviewHash;
  const operation = {
    actorId: actor,
    operationId,
    input: { review: request.review, publicationId: request.publicationId, members: request.members },
    message: 'Save evidence-backed target set from reviewed paper claims',
  };
  const committed = await recoverRecordDecision<TargetSetReceipt>(store, operation);
  if (committed.found) return committed.value;

  const build = async (): Promise<TargetSetReceipt> => {
    const draftRecord = await store.get(request.review.draftId);
    const draft = draftRecord?.payload as WorkingDraft | undefined;
    if (
      !draftRecord ||
      draftRecord.schemaId !== draftSchema ||
      !draft ||
      draft.ownerUserId !== actor ||
      !(await ctx.authorizationService.canAccess(actor, 'read', draftRecord))
    )
      throw new SourceUnavailable();
    if (draft.version !== request.review.revision)
      throw new AgentRuntimeError('The reviewed draft changed. Reopen the paper review before saving.', 409);
    const ticket = targetSetTicket(draft);
    if (!ticket || ticket.review.reviewHash !== request.review.reviewHash)
      throw new AgentRuntimeError('The reviewed draft changed. Reopen the paper review before saving.', 409);
    if (!draft.source?.pin || draft.source.pin.revisionRef.id !== ticket.sourceRevision)
      throw new AgentRuntimeError('The reviewed paper source changed. Reopen the paper review.', 409);

    const publication = await readablePublication(ctx, actor, request.publicationId);
    if (publication.draftId !== draft.id || !(draft.publicationIds ?? []).includes(publication.id))
      throw new AgentRuntimeError('The publication receipt does not belong to the reviewed draft.', 409);
    const publicationRevision = (await new RecordRevisionService(store).list(publication.id))[0]?.recordId;

    // Recheck the exact reviewed paper/claim/evidence revisions.
    await resolvePin(ctx, actor, publication.source, 'paper source');
    const findings = new Map(publication.findings.map((f) => [f.candidateId, f]));
    const members = [];
    const pins: Array<{ p: SourcePin; what: string }> = [{ p: publication.source, what: 'paper source' }];
    for (const member of request.members) {
      const finding = findings.get(member.candidateId);
      if (!finding)
        throw new AgentRuntimeError(
          'Each member must be a saved finding of the bound publication. Save the claims first.',
          422,
        );
      const claim = pin('claim', finding, 'claim'),
        evidence = pin('evidence', finding, 'evidence');
      pins.push({ p: claim, what: 'claim' }, { p: evidence, what: 'evidence' });
      members.push({
        identity: { ...(member.identity.id ? { id: member.identity.id } : {}), label: member.identity.label },
        label: member.identity.label,
        evidenceRefs: [
          { recordId: claim.id, revisionId: claim.revisionRef.id, kind: 'claim' as const },
          { recordId: evidence.id, revisionId: evidence.revisionRef.id, kind: 'evidence' as const },
        ],
        ...(member.sourceSpans?.length ? { sourceSpans: member.sourceSpans } : {}),
        candidateId: member.candidateId,
        claim,
        evidence,
      });
    }
    for (const { p, what } of pins) await resolvePin(ctx, actor, p, what);

    const receiptId = 'ETS-' + contentHash([actor, operationId, request.publicationId, request.members, request.cohort, request.prevalence, request.method ?? '', request.limitations ?? [], request.title ?? '', request.domainProfile ?? '']).slice(0, 36);
    const payload = {
      kind: 'evidence-backed-set' as const,
      id: receiptId,
      title: request.title ?? 'Target set from reviewed paper claims',
      ownerUserId: actor,
      ...(request.domainProfile ? { domainProfile: request.domainProfile } : {}),
      cohort: request.cohort,
      prevalence: {
        meaning: request.prevalence.meaning,
        ...(request.prevalence.basis ? { basis: request.prevalence.basis } : {}),
        ...(request.prevalence.value !== undefined ? { value: request.prevalence.value } : {}),
      },
      ...(request.method ? { method: request.method } : {}),
      ...(request.limitations?.length ? { limitations: request.limitations } : {}),
      members: members.map(({ identity, label, evidenceRefs, sourceSpans }) => ({ identity, label, evidenceRefs, ...(sourceSpans ? { sourceSpans } : {}) })),
      sourceRevisions: [
        { recordId: publication.source.id, revisionId: publication.source.revisionRef.id, kind: 'paper-source' as const },
        ...(publicationRevision
          ? [{ recordId: publication.id, revisionId: publicationRevision, kind: 'publication' as const }]
          : []),
      ],
    };
    if (!ctx.validator.validate(payload, targetSetSchema).valid)
      throw new AgentRuntimeError('The target set does not satisfy the evidence-backed-set schema.', 422);
    const violations: DomainProfileViolation[] = await validateDomainProfile(payload);
    if (violations.length)
      throw new AgentRuntimeError('Domain profile violations: ' + violations.map((v) => `${v.path} ${v.message}`).join('; '), 422);

    const created = await store.create({
      envelope: { recordId: receiptId, schemaId: targetSetSchema, payload },
      visibilityLimit: 'creator-private',
    });
    if (!created.success || !created.envelope)
      throw new Error(created.error ?? 'Could not save the target set.');
    if (!(await ctx.authorizationService.ensureOwnerPolicy(created.envelope, actor, undefined, 'creator-private')))
      throw new SourceUnavailable();
    const revision = await new RecordRevisionService(store, undefined, actor).capture(
      created.envelope,
      actor,
      'research-use',
      undefined,
      'creator-private',
    );
    if (!(await ctx.authorizationService.ensureOwnerPolicy(revision, actor, undefined, 'creator-private')))
      throw new SourceUnavailable();
    const result: TargetSetReceipt = {
      id: receiptId,
      receipt: {
        kind: 'record',
        type: 'evidence-backed-set',
        id: receiptId,
        revisionRef: { kind: 'record', type: 'record-revision', id: revision.recordId },
        contentHash: revision.payload.contentHash,
      },
      members: members.map(({ candidateId, claim, evidence, identity }) => ({ candidateId, claim, evidence, identity })),
    };
    if (ctx.actionProvenance) {
      const output = await store.get(receiptId);
      if (!output) throw new Error('Target set receipt unavailable.');
      await ctx.actionProvenance.recordScientificSave(
        draftRecord,
        'paper-intake',
        'save-target-set',
        request.review.reviewHash,
        [output],
        { revision: draft.version, inputs: [draft.source.pin] },
      );
    }
    return result;
  };

  const result = await retryRecordDecision(store, operation, build);
  // Readback proof: the saved set must re-read exactly as accepted.
  const saved = await store.get(result.id);
  if (!saved || !(await ctx.authorizationService.canAccess(actor, 'read', saved)))
    throw new SourceUnavailable();
  return result;
}