/**
 * Controls & QMS Plan 5 (M1) — evidence-pinned deviation drafting.
 *
 * Compiles DEV-* draft payloads from FAILED control evidence (EVD-* with
 * assessment 'refutes') or EXPIRED calibration findings (CAL-* past dueAt),
 * for human review. The drafter is a compiler, never a decider:
 *
 *  - preview(): PURE. Reads the source record + its pinned facts, resolves
 *    context/affected refs, and computes the exact REV- pins a later accept
 *    will capture (revisionRecordId — the same formula capture() uses).
 *    ZERO writes: no staging flush, no revision capture, no store mutation.
 *  - accept(): the explicit human decision. Rebuilds the draft, refuses stale
 *    sources (409), refuses incomplete drafts (422 — gaps stay gaps, §6.2),
 *    stages the DEV-* through the create-only StagingStore (the real Ajv +
 *    lint authority runs at staging; nothing durable before the flush),
 *    captures exact REV- pins via RecordRevisionService, and flushes every
 *    staged record (REVs first, then the DEV-*) through the ordinary
 *    store.create path with owner policy per record — the same publication
 *    pattern ControlEvidenceService (Controls Plan 2) established. There is
 *    NO second writer or validation authority here.
 *  - reject(): a client-side discard. The drafter offers no reject write path
 *    by design — Reject writes nothing, not even an audit row.
 *
 * GATING is bundle data, never a bundle-id branch: the resolved policy
 * settings' `deviationDrafting` key (schema/core/policy-bundles/*.yaml)
 * decides whether proposals are offered at all. POL-SANDBOX declares 'deny'
 * → zero proposals. An undeclared key defaults to offered (drafts still
 * require human Accept + the governed store path).
 *
 * Text discipline (§6.2): observable_summary/summary are derived strictly
 * from observed record facts; suspected_cause is NEVER fabricated (absent
 * unless a person supplies it); unresolved facts become explicit `gaps`
 * entries on the draft, and a draft without a resolved context_ref cannot be
 * accepted.
 */
import { recordDecision } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { stagingStore } from '../drafts/StagingStore.js';
import { RecordRevisionService, contentHash, controlledContent, object, withRecordLock, revisionRecordId } from '../revisions/RecordRevisionService.js';
import { currentReadActor } from '../security/SourceReadService.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';
const DEVIATION_SCHEMA_ID = BASE + 'deviation.schema.yaml';
/** Revision purpose every pin uses (preview computes with the SAME purpose
 *  accept captures with, so the two agree by construction). */
const PIN_PURPOSE = 'research-use' as const;
/** The exact gap text emitted when no context resolves — applyEdits removes
 *  this entry (and only this) when a person supplies an explicit context. */
const GAP_NO_CONTEXT = 'no context-typed source resolved for this deviation — the context it stands on is an open fact (§6.2)';

export type DeviationDisposition = 'investigate' | 'repeat-run' | 'invalidate-result' | 'accept-with-justification';

export class DeviationDrafterError extends Error {
  constructor(public code: string, message: string, public status = 422) { super(message); }
}

export interface DeviationDraftInput {
  /** Draft from this specific EVD-* (assessment must be 'refutes') or CAL-*. */
  evidenceId?: string;
  /** Draft from this specific CAL-* (must be expired). */
  calibrationId?: string;
  /** Optional run scope / explicit run linkage. */
  runId?: string;
  /** Draft starting disposition; the human chooses on the review card. */
  disposition?: DeviationDisposition;
  /** Human-supplied root-cause hypothesis. NEVER fabricated by the drafter. */
  suspectedCause?: string;
  /** Idempotency scope; also folds into the deterministic DEV- id. The caller
   *  passes the SAME requestId to preview and accept (the UI generates it when
   *  the review card opens) so the card's draftId is the accepted record's id. */
  requestId?: string;
}

export interface DeviationDraftProposal {
  /** The source record the draft stands on (EVD-* or CAL-*). */
  sourceRecordId: string;
  sourceKind: 'evidence' | 'calibration-record';
  /** Deterministic DEV- id this draft will be accepted under. */
  draftId: string;
  /** False when a required fact is missing (see gaps) — accept refuses. */
  ready: boolean;
  /** Explicit missing facts (§6.2). Never invented. */
  gaps: string[];
  /** Full draft payload (state 'open', pins computed, no timestamps). */
  payload: Record<string, unknown>;
  /** Content hashes of every source the pins stand on (stale-check at accept). */
  sourceVersions: Record<string, string>;
}

export interface DeviationDraftPreview {
  /** True when the active bundle's deviationDrafting setting is 'deny'. */
  gated: boolean;
  gateReason?: string;
  proposals: DeviationDraftProposal[];
}

export interface DeviationAcceptInput extends DeviationDraftInput {
  /** Review-card edits. Human-judgment fields only; pins are not editable. */
  edits?: {
    summary?: string;
    disposition?: DeviationDisposition;
    suspectedCause?: string;
    /** Explicit context resolution (e.g. for an expired-CAL draft). */
    contextRef?: { kind: 'record'; id: string; type: string };
  };
  /** Content hashes the preview was rendered from; mismatch refuses (409). */
  sourceVersions?: Record<string, string>;
  requestId?: string;
}

export interface DeviationAcceptResult {
  success: true;
  deviationId: string;
  created: boolean;
  record: RecordEnvelope;
}

type PinnedRef = { kind: 'record'; id: string; type: string; revisionRef: { kind: 'record'; type: 'record-revision'; id: string } };

export class DeviationDrafter {
  constructor(
    private ctx: Pick<AppContext, 'store'> & Partial<Pick<AppContext, 'authorizationService'>>,
    private actor: string,
    private deps: {
      getPolicySettings?: () => { deviationDrafting?: import('../policy/types.js').PolicyDisposition };
      /** Injectable clock for expiry math (tests); defaults to now. */
      now?: () => Date;
    } = {},
  ) {}

  private now(): Date { return this.deps.now ? this.deps.now() : new Date(); }

  /** The acting user for source ACL checks (same resolution as the record-read path). */
  private actingUser(): string {
    return currentReadActor()?.userId ?? this.actor;
  }

  /** Bundle-data gate: 'deny' → no proposals at all (POL-SANDBOX posture). */
  private gate(): { gated: boolean; gateReason?: string } {
    const setting = this.deps.getPolicySettings?.().deviationDrafting;
    if (setting === 'deny') {
      return { gated: true, gateReason: 'The active policy bundle sets deviationDrafting: deny — no deviation drafts are proposed under this posture.' };
    }
    return { gated: false };
  }

  /** PURE preview: zero writes. Compiles one proposal per eligible source. */
  async preview(input: DeviationDraftInput): Promise<DeviationDraftPreview> {
    const gate = this.gate();
    if (gate.gated) return { gated: true, ...(gate.gateReason !== undefined ? { gateReason: gate.gateReason } : {}), proposals: [] };
    const proposals: DeviationDraftProposal[] = [];
    for (const source of await this.eligibleSources(input)) {
      proposals.push(await this.compile(source, input));
    }
    return { gated: false, proposals };
  }

  /** Explicit human accept: stage (real Ajv+lint) → capture exact REV pins →
   *  flush through the ordinary governed store path. */
  async accept(input: DeviationAcceptInput): Promise<DeviationAcceptResult> {
    const gate = this.gate();
    if (gate.gated) {
      throw new DeviationDrafterError('DEVIATION_DRAFTING_DENIED', gate.gateReason ?? 'Deviation drafting is not offered under the active policy bundle.', 403);
    }
    const sourceId = input.evidenceId ?? input.calibrationId;
    if (!sourceId) throw new DeviationDrafterError('SOURCE_REQUIRED', 'Name the failed control evidence (EVD-*) or expired calibration (CAL-*) the deviation records.', 400);
    return recordDecision(this.ctx.store, {
      actorId: this.actor,
      input,
      operationId: 'deviation-draft/' + (input.requestId ?? contentHash(input)),
      message: 'accept deviation draft',
    }, async () => {
      const candidates = await this.eligibleSources(input);
      const found = candidates.find(s => s.envelope.recordId === sourceId);
      if (!found) throw new DeviationDrafterError('SOURCE_NOT_ELIGIBLE', `${sourceId} is not an eligible deviation source (needs a refutes-assessment EVD-* or an expired CAL-*).`, 422);
      const draft = await this.compile(found, input);
      for (const [id, hash] of Object.entries(draft.sourceVersions)) {
        if (input.sourceVersions?.[id] && input.sourceVersions[id] !== hash) {
          throw new DeviationDrafterError('STALE_SOURCE', 'A deviation source changed since this draft was rendered. Reload and review the draft again.', 409);
        }
      }
      const payload = this.applyEdits(draft.payload, draft.gaps, input.edits);
      // Readiness is judged AFTER edits: a supplied context resolves the gap.
      if (!object(payload).context_ref) {
        const gaps = Array.isArray(payload.gaps) ? (payload.gaps as string[]) : draft.gaps;
        throw new DeviationDrafterError('DEVIATION_DRAFT_INCOMPLETE', `The draft has unresolved facts and cannot be accepted: ${gaps.join('; ')}.`, 422);
      }
      return withRecordLock(this.ctx.store, `deviation-draft:${draft.draftId}`, () =>
        this.write(draft.draftId, payload));
    });
  }

  /** Human-judgment edits only. Pins/source facts are NOT editable — a card
   *  edit that tried to change them is dropped here and fails Ajv at staging. */
  private applyEdits(
    payload: Record<string, unknown>,
    gaps: string[],
    edits: DeviationAcceptInput['edits'],
  ): Record<string, unknown> {
    if (!edits) return payload;
    const next = { ...payload };
    if (typeof edits.summary === 'string' && edits.summary.trim().length > 0) next.summary = edits.summary.trim();
    if (typeof edits.disposition === 'string') next.disposition = edits.disposition;
    if (typeof edits.suspectedCause === 'string' && edits.suspectedCause.trim().length > 0) next.suspected_cause = edits.suspectedCause.trim();
    if (edits.contextRef && typeof edits.contextRef.id === 'string' && edits.contextRef.id) {
      next.context_ref = edits.contextRef;
      // The explicit context resolves the no-context gap; drop that entry only.
      const remaining = gaps.filter(g => g !== GAP_NO_CONTEXT);
      if (remaining.length === 0) delete next.gaps; else next.gaps = remaining;
    }
    return next;
  }

  /** Sources eligible for deviation drafting under this input. */
  private async eligibleSources(input: DeviationDraftInput): Promise<Array<{ envelope: RecordEnvelope; kind: 'evidence' | 'calibration-record' }>> {
    const out: Array<{ envelope: RecordEnvelope; kind: 'evidence' | 'calibration-record' }> = [];
    const consider = async (id: string, kind: 'evidence' | 'calibration-record') => {
      const envelope = await this.ctx.store.get(id);
      if (!envelope || object(envelope.payload).kind !== kind) {
        throw new DeviationDrafterError('SOURCE_NOT_FOUND', `The ${kind} is missing: ${id}.`, 404);
      }
      await this.checkReadAccess(envelope);
      if ((kind === 'evidence' && this.evidenceEligible(envelope)) || (kind === 'calibration-record' && this.calibrationEligible(envelope))) {
        out.push({ envelope, kind });
      }
    };
    if (input.evidenceId) await consider(input.evidenceId, 'evidence');
    if (input.calibrationId) await consider(input.calibrationId, 'calibration-record');
    if (input.evidenceId || input.calibrationId) return out;
    // No explicit source: scan the eligible sets (bounded, kind-scoped).
    for (const envelope of await this.ctx.store.list({ kind: 'evidence', limit: 1000 })) {
      if (this.evidenceEligible(envelope) && this.inRunScope(envelope, input.runId)) {
        await this.checkReadAccess(envelope);
        out.push({ envelope, kind: 'evidence' });
      }
    }
    for (const envelope of await this.ctx.store.list({ kind: 'calibration-record', limit: 1000 })) {
      if (this.calibrationEligible(envelope)) {
        await this.checkReadAccess(envelope);
        out.push({ envelope, kind: 'calibration-record' });
      }
    }
    return out;
  }

  /** A failed control: EVD-* with assessment 'refutes', not retracted. */
  private evidenceEligible(envelope: RecordEnvelope): boolean {
    const payload = object(envelope.payload);
    return payload.assessment === 'refutes' && payload.status !== 'retracted';
  }

  /** An expired calibration finding: CAL-* past its declared dueAt. */
  private calibrationEligible(envelope: RecordEnvelope): boolean {
    const payload = object(envelope.payload);
    const dueAt = typeof payload.dueAt === 'string' ? payload.dueAt : undefined;
    if (!dueAt) return false;
    const due = Date.parse(dueAt);
    return !Number.isNaN(due) && due < this.now().getTime();
  }

  /** Run scope: an explicit runId matches a source ref pointing at that run. */
  private inRunScope(envelope: RecordEnvelope, runId: string | undefined): boolean {
    if (!runId) return true;
    const sources = Array.isArray(object(envelope.payload).sources) ? (object(envelope.payload).sources as Array<Record<string, unknown>>) : [];
    return sources.some(source => object(object(source).ref).id === runId);
  }

  private async checkReadAccess(envelope: RecordEnvelope): Promise<void> {
    if (!this.ctx.authorizationService) return;
    if (!await this.ctx.authorizationService.canAccess(this.actingUser(), 'read', envelope)) {
      throw new DeviationDrafterError('ACCESS_DENIED', 'You do not have access to read the source of this deviation draft.', 403);
    }
  }

  /** Compile one source into a draft proposal. PURE — no writes; pins are
   *  computed with the same formula the accept-time capture uses. */
  private async compile(source: { envelope: RecordEnvelope; kind: 'evidence' | 'calibration-record' }, input: DeviationDraftInput): Promise<DeviationDraftProposal> {
    const { envelope, kind } = source;
    const payload = object(envelope.payload);
    const sourceVersions: Record<string, string> = {};
    const gaps: string[] = [];
    const pinFor = async (record: RecordEnvelope): Promise<PinnedRef> => {
      const hash = contentHash(record.payload);
      sourceVersions[record.recordId] = hash;
      const recordPayload = object(record.payload);
      return {
        kind: 'record',
        id: typeof recordPayload.id === 'string' && recordPayload.id ? recordPayload.id : record.recordId,
        type: typeof recordPayload.kind === 'string' && recordPayload.kind ? recordPayload.kind : 'record',
        revisionRef: { kind: 'record', type: 'record-revision', id: revisionRecordId({ sourceRecordId: record.recordId, contentHash: hash, purpose: PIN_PURPOSE }) },
      };
    };
    /** Secondary reads fail SOFT (an unreadable/forbidden record becomes a
     *  gap, never a leak and never a fabricated pin); the primary source was
     *  already ACL-checked by eligibleSources. */
    const softRead = async (id: string): Promise<RecordEnvelope | null> => {
      try {
        const record = await this.ctx.store.get(id);
        if (!record) return null;
        if (this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actingUser(), 'read', record)) return null;
        return record;
      } catch {
        return null;
      }
    };

    // The evidence/calibration itself — always pinned.
    const evidenceRef = await pinFor(envelope);

    // Context arm: the context-typed (or measurement_context-typed) source the
    // stance stands on. An EVD published by ControlEvidenceService carries one;
    // an expired CAL does not → explicit gap, never fabricated.
    let contextRef: PinnedRef | undefined;
    if (kind === 'evidence') {
      const sources = Array.isArray(payload.sources) ? (payload.sources as Array<Record<string, unknown>>) : [];
      const contextSource = sources.find(s => {
        const type = String(object(s).type ?? '');
        return type === 'context' || type === 'measurement_context';
      });
      const contextId = object(object(contextSource)?.ref).id;
      if (typeof contextId === 'string' && contextId) {
        const contextRecord = await softRead(contextId);
        if (contextRecord) contextRef = await pinFor(contextRecord);
      }
    }
    if (!contextRef) gaps.push(GAP_NO_CONTEXT);

    // Affected set: for evidence, the assertion targets the stance bears on
    // (refutes[]) — each pinned; unreadable targets become gaps. For an
    // expired calibration the impact set is unresolved by construction.
    const affectedRefs: PinnedRef[] = [];
    if (kind === 'evidence') {
      const refutes = Array.isArray(payload.refutes) ? (payload.refutes as Array<Record<string, unknown>>) : [];
      for (const target of refutes) {
        const targetId = object(target).id;
        if (typeof targetId !== 'string' || !targetId) continue;
        const targetRecord = await softRead(targetId);
        if (targetRecord) affectedRefs.push(await pinFor(targetRecord));
        else gaps.push(`affected record ${targetId} could not be read — the impact set is incomplete`);
      }
    } else {
      gaps.push('affected records for an expired calibration finding are unresolved — the impact set is an open fact (§6.2)');
    }

    // Run linkage: explicit input wins; otherwise a run-typed source ref.
    let runRef: PinnedRef | undefined;
    const runId = typeof input.runId === 'string' && input.runId ? input.runId : undefined;
    if (runId) {
      const runRecord = await softRead(runId);
      if (runRecord) runRef = await pinFor(runRecord);
    } else {
      const sources = Array.isArray(payload.sources) ? (payload.sources as Array<Record<string, unknown>>) : [];
      const runSource = sources.find(s => String(object(s).type ?? '') === 'run');
      const runSourceId = object(object(runSource)?.ref).id;
      if (typeof runSourceId === 'string' && runSourceId) {
        const runRecord = await softRead(runSourceId);
        if (runRecord) runRef = await pinFor(runRecord);
      }
    }
    if (!runRef) gaps.push('source run linkage unresolved — the deviation records no run until one is resolved (§6.2)');

    // Suspected cause is NEVER fabricated; its absence is an open fact.
    const suspectedCause = typeof input.suspectedCause === 'string' && input.suspectedCause.trim() ? input.suspectedCause.trim() : undefined;
    if (suspectedCause === undefined) gaps.push('suspected cause not established — recorded as an open question, never inferred');

    const disposition: DeviationDisposition = input.disposition ?? 'investigate';
    const diagnostic = object(payload.quality).diagnostic;
    const observableSummary = kind === 'evidence'
      ? `Control evaluation ${envelope.recordId} recorded assessment 'refutes' over ${Array.isArray(payload.sources) ? (payload.sources as unknown[]).length : 0} pinned source(s)${typeof diagnostic === 'string' && diagnostic ? `; diagnostic: ${diagnostic}` : ''}.`
      : `Calibration ${envelope.recordId} for equipment ${String(object(object(payload.equipmentRef).id).id ?? 'unresolved')} (status '${String(payload.status ?? 'unknown')}') passed its due date ${String(payload.dueAt)}; it is expired as of ${this.now().toISOString()}.`;

    const draftId = `DEV-${contentHash({ actor: this.actor, source: envelope.recordId, requestId: input.requestId ?? '' }).slice(0, 32).toUpperCase()}`;
    const payloadDraft: Record<string, unknown> = {
      kind: 'deviation',
      id: draftId,
      evidence_refs: [evidenceRef],
      observable_summary: observableSummary,
      summary: `Deviation from the planned control result recorded by ${envelope.recordId}.`,
      disposition,
      lifecycleId: 'deviation-control',
      state: 'open',
      ...(runRef !== undefined ? { source_run_ref: runRef } : {}),
      ...(contextRef !== undefined ? { context_ref: contextRef } : {}),
      ...(affectedRefs.length > 0 ? { affected_record_refs: affectedRefs } : {}),
      ...(suspectedCause !== undefined ? { suspected_cause: suspectedCause } : {}),
      ...(gaps.length > 0 ? { gaps } : {}),
    };
    // context_ref is schema-required: an unready draft is honestly incomplete
    // (accept refuses it) rather than a fabricated-context record.
    return {
      sourceRecordId: envelope.recordId,
      sourceKind: kind,
      draftId,
      ready: contextRef !== undefined,
      gaps,
      payload: payloadDraft,
      sourceVersions,
    };
  }

  /** The accept write: capture exact REV pins into staging, stage the DEV-*
   *  (real Ajv+lint runs on the EXACT flushed payload), then flush every
   *  staged record (REVs first, insertion order) through the ordinary store. */
  private async write(draftId: string, payload: Record<string, unknown>): Promise<DeviationAcceptResult> {
    const { store } = this.ctx;
    const prior = await store.get(draftId);
    if (prior) {
      if (controlledContent(prior.payload) !== controlledContent(payload)) {
        throw new DeviationDrafterError('REQUEST_CHANGED', 'This accept request would record a different deviation under the same id. Review the changed values or use a new request id.', 409);
      }
      await this.ctx.authorizationService?.ensureOwnerPolicy(prior, this.actor);
      return { success: true, deviationId: draftId, created: false, record: prior };
    }
    const stage = stagingStore(store);
    const revisions = new RecordRevisionService(stage.store);
    /** Re-pin with a freshly captured revision (idempotent by content: the
     *  captured REV id equals the preview-computed pin for unchanged sources). */
    const rePin = async (ref: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const id = String(object(ref).id ?? '');
      if (!id) return ref;
      const record = await stage.store.get(id);
      if (!record) throw new DeviationDrafterError('SOURCE_NOT_FOUND', `A deviation source is missing: ${id}.`, 404);
      if (this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actingUser(), 'read', record)) {
        throw new DeviationDrafterError('ACCESS_DENIED', 'A deviation source became unreadable at accept time.', 403);
      }
      const captured = await revisions.capture(record, this.actor, PIN_PURPOSE);
      return { ...object(ref), revisionRef: { kind: 'record', type: 'record-revision', id: captured.recordId } };
    };
    const stagedPayload: Record<string, unknown> = {
      ...payload,
      ...(Array.isArray(payload.evidence_refs) ? { evidence_refs: await Promise.all((payload.evidence_refs as Array<Record<string, unknown>>).map(rePin)) } : {}),
      ...(payload.context_ref ? { context_ref: await rePin(payload.context_ref as Record<string, unknown>) } : {}),
      ...(Array.isArray(payload.affected_record_refs) ? { affected_record_refs: await Promise.all((payload.affected_record_refs as Array<Record<string, unknown>>).map(rePin)) } : {}),
      ...(payload.source_run_ref ? { source_run_ref: await rePin(payload.source_run_ref as Record<string, unknown>) } : {}),
    };
    // createdBy is the ACCEPTING person (the deviation's author for the
    // lifecycle's requires_different_person guard) — handler-identical
    // provenance, same as ControlEvidenceService's EVD payloads.
    const envelope: RecordEnvelope = { recordId: draftId, schemaId: DEVIATION_SCHEMA_ID, payload: { ...stagedPayload, createdBy: this.actor } };
    const staged = await stage.store.create({ envelope });
    if (!staged.success) {
      throw new DeviationDrafterError('INVALID_DEVIATION', [staged.error,
        ...staged.validation?.errors?.map(e => `${e.path}: ${e.message}`) ?? [],
        ...staged.lint?.violations?.map(e => e.message) ?? []].filter(Boolean).join('; '));
    }
    // Flush every staged record — captured REVs first (insertion order), then
    // the DEV-* — through the ordinary governed store path.
    for (const write of stage.writes.values()) {
      const saved = await store.create({ envelope: write, message: write.recordId === draftId ? `Record deviation ${draftId}` : `Snapshot ${write.recordId}` });
      if (!saved.success) {
        const concurrent = write.recordId === draftId ? await store.get(draftId) : undefined;
        if (write.recordId === draftId && concurrent && concurrent.schemaId === DEVIATION_SCHEMA_ID && controlledContent(concurrent.payload) === controlledContent(stagedPayload)) {
          await this.ctx.authorizationService?.ensureOwnerPolicy(concurrent, this.actor);
          return { success: true, deviationId: draftId, created: false, record: concurrent };
        }
        if (write.recordId !== draftId && (await store.get(write.recordId))) continue; // idempotent re-run
        throw new DeviationDrafterError('SAVE_INCOMPLETE', 'The deviation save was not completed. Retry the same accept to finish it.', 503);
      }
      await this.ctx.authorizationService?.ensureOwnerPolicy(saved.envelope ?? write, this.actor);
    }
    return { success: true, deviationId: draftId, created: true, record: (await store.get(draftId)) ?? envelope };
  }
}
