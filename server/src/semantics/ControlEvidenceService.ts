/**
 * Controls Plan 2 (M2) — native Evidence publication for evaluated controls.
 *
 * Mirrors RoleAssignmentService's publication pattern exactly (recordDecision
 * + stagingStore + RecordRevisionService pins + identity reconciliation) —
 * there is no second writer or validation authority: every EVD-* is staged
 * through the ordinary validator/linter, written last, and reconciled by
 * request hash on retry.
 *
 *  - preview(): pure evaluateControls run, ZERO writes.
 *  - publish(): explicit save of one EVD-* per evaluated control, pinning
 *    exact revisions (REV-) of WRA-*, CTX-*, ASN-*, MCTX-* and the
 *    measurement (raw-readout) or analysis-run/AOA-* (analysis-artifact)
 *    source. assessment maps cleanly to evidence.schema.yaml:
 *    supports→supports, refutes→refutes, inconclusive→assesses. A refutes
 *    verdict stays durable scientific evidence — nothing is filtered.
 *  - stale sources (sourceVersions mismatch) refuse with STALE_SOURCE/409;
 *    duplicate saves reconcile by request hash; ACL is enforced on every
 *    source read (403) and owner policy minted per record.
 */
import { recordDecision } from '../transactions/recordOperation.js';
import type { AppContext } from '../server.js';
import type { RecordEnvelope } from '../store/types.js';
import { stagingStore } from '../drafts/StagingStore.js';
import { RecordRevisionService, contentHash, controlledContent, object, withRecordLock } from '../revisions/RecordRevisionService.js';
import { currentReadActor } from '../security/SourceReadService.js';
import {
  evaluateControls,
  type ControlEvaluationResult,
  type ControlAssessment,
  type EvaluateControlsDeps,
  type Observable,
  type RecordRef,
} from './evaluateControls.js';

const BASE = 'https://computable-lab.com/schema/computable-lab/';

export interface ControlEvaluationRequest {
  requestId?: string;
  observable: Observable;
  /** Declared WRA-* record id (raw-readout) — pins WRA/CTX/ASN sources. */
  assignmentId?: string;
  /** Optional explicit comparator WRA (defaults to the data-declared chain). */
  comparatorAssignmentId?: string;
  /** Content hashes of the sources the preview was rendered from; a
   * mismatch refuses the save with 409 (stale-source rule). */
  sourceVersions?: Record<string, string>;
  evaluator?: string;
}

export class ControlEvaluationError extends Error {
  constructor(public code: string, message: string, public status = 422) { super(message); }
}

const STANCE_KEY: Record<ControlAssessment, 'supports' | 'refutes' | 'assesses'> = {
  supports: 'supports',
  refutes: 'refutes',
  inconclusive: 'assesses',
};

export class ControlEvidenceService {
  constructor(
    private ctx: Pick<AppContext, 'store'> & Partial<Pick<AppContext, 'authorizationService'>>,
    private actor: string,
    private deps: Pick<EvaluateControlsDeps, 'policyPath'> = {},
  ) {}

  /** The acting user for source ACL checks: the authenticated request actor
   * (the same resolution the ordinary record-read path uses) when present,
   * else the service actor. Never fabricated — an unresolved actor simply
   * carries no ACL grants, exactly like an unauthenticated read. */
  private actingUser(): string {
    return currentReadActor()?.userId ?? this.actor;
  }

  /** Read-only preview: runs the evaluation, writes nothing. */
  async preview(input: ControlEvaluationRequest): Promise<{ evaluation: ControlEvaluationResult; versions: Record<string, string> }> {
    const observable = input.observable;
    if (!observable || typeof observable !== 'object') {
      throw new ControlEvaluationError('BAD_REQUEST', 'Choose an observable to evaluate.');
    }
    const assignment = input.assignmentId ? (await this.ctx.store.get(input.assignmentId)) ?? undefined : undefined;
    if (input.assignmentId && !assignment) {
      throw new ControlEvaluationError('SOURCE_NOT_FOUND', `The declared control is missing: ${input.assignmentId}.`, 404);
    }
    await this.checkReadAccess(assignment);
    const evaluation = await evaluateControls({
      observable,
      ...(assignment ? { assignment } : {}),
      ...(input.evaluator ? { evaluator: input.evaluator } : {}),
      ...(input.comparatorAssignmentId ? { comparatorAssignmentId: input.comparatorAssignmentId } : {}),
    }, { store: this.ctx.store, ...this.deps });
    return { evaluation, versions: await this.currentVersions(evaluation, assignment) };
  }

  /** Content hashes of the sources an evaluation is pinned to, so the UI can
   * render them and the save path can refuse stale sources. */
  private async currentVersions(evaluation: ControlEvaluationResult, assignment?: RecordEnvelope): Promise<Record<string, string>> {
    const versions: Record<string, string> = {};
    const ids = new Set<string>();
    for (const pin of evaluation.sourcePins) ids.add(pin.id);
    if (assignment) ids.add(assignment.recordId);
    const contextRef = evaluation.contextRef;
    if (contextRef) ids.add(contextRef.id);
    const assertionRef = evaluation.assertionRef;
    if (assertionRef) ids.add(assertionRef.id);
    for (const id of ids) {
      const record = await this.ctx.store.get(id);
      if (record) versions[id] = contentHash(record.payload);
    }
    return versions;
  }

  private async checkReadAccess(assignment?: RecordEnvelope): Promise<void> {
    if (!this.ctx.authorizationService || !assignment) return;
    if (!await this.ctx.authorizationService.canAccess(this.actingUser(), 'read', assignment)) {
      throw new ControlEvaluationError('ACCESS_DENIED', 'You do not have access to evaluate this control.', 403);
    }
  }

  /** Explicit save: publishes one EVD-* through the ordinary pipeline. */
  async publish(input: ControlEvaluationRequest) {
    return recordDecision(this.ctx.store, {
      actorId: this.actor,
      input,
      operationId: 'control-evidence/' + (input.requestId ?? contentHash(input)),
      message: 'publish control evaluation evidence',
    }, async () => {
      const requestHash = contentHash(input);
      const evidenceId = `EVD-${contentHash({ actor: this.actor, requestId: input.requestId ?? requestHash }).slice(0, 32)}`;
      return withRecordLock(this.ctx.store, `control-evidence:${evidenceId}`, async () => {
        const prior = await this.ctx.store.get(evidenceId);
        if (prior) {
          if (object(prior.payload).request_hash !== requestHash) {
            throw new ControlEvaluationError('REQUEST_CHANGED', 'This save request already recorded different evaluation input. Review the changed values.', 409);
          }
          await this.ctx.authorizationService?.ensureOwnerPolicy(prior, this.actor);
          return { success: true as const, evidenceId, created: false, assessment: this.assessmentOf(prior) };
        }
        // Stable lock order; re-read/check inside the region before save.
        const preview = await this.preview(input);
        const evaluation = preview.evaluation;
        for (const [id, hash] of Object.entries(preview.versions)) {
          if (input.sourceVersions?.[id] && input.sourceVersions[id] !== hash) {
            throw new ControlEvaluationError('STALE_SOURCE', 'A control source changed since this evaluation was rendered. Reload and review the evaluation again.', 409);
          }
        }
        const assignment = input.assignmentId ? (await this.ctx.store.get(input.assignmentId)) ?? undefined : undefined;
        await this.checkReadAccess(assignment);
        return this.write(evidenceId, input, requestHash, evaluation, assignment);
      });
    });
  }

  private assessmentOf(envelope: RecordEnvelope): ControlAssessment {
    const value = object(envelope.payload).assessment;
    return value === 'supports' || value === 'refutes' || value === 'inconclusive' ? value : 'inconclusive';
  }

  private async write(
    evidenceId: string,
    input: ControlEvaluationRequest,
    requestHash: string,
    evaluation: ControlEvaluationResult,
    assignment?: RecordEnvelope,
  ) {
    const { store } = this.ctx;
    const stage = stagingStore(store);
    const sourceVersions: Record<string, string> = {};
    const revisions = new RecordRevisionService(stage.store);
    const read = async (id: string, kind: string): Promise<RecordEnvelope> => {
      const record = await stage.store.get(id);
      if (!record || object(record.payload).kind !== kind) {
        throw new ControlEvaluationError('SOURCE_NOT_FOUND', `The ${kind} is missing: ${id}.`, 404);
      }
      if (this.ctx.authorizationService && !await this.ctx.authorizationService.canAccess(this.actingUser(), 'read', record)) {
        throw new ControlEvaluationError('ACCESS_DENIED', 'You do not have access to publish this evidence.', 403);
      }
      const hash = contentHash(record.payload);
      if (input.sourceVersions?.[id] && input.sourceVersions[id] !== hash) {
        throw new ControlEvaluationError('STALE_SOURCE', 'A control source changed since this evaluation was rendered. Reload and review the evaluation again.', 409);
      }
      sourceVersions[id] = hash;
      return record;
    };
    const pin = async (record: RecordEnvelope): Promise<RecordRef> => ({
      ...recordRef(record),
      revisionRef: { kind: 'record', type: 'record-revision', id: (await revisions.capture(record, this.actor, 'research-use')).recordId },
    });
    const put = async (envelope: RecordEnvelope) => {
      const existing = await stage.store.get(envelope.recordId);
      if (existing) {
        if (existing.schemaId !== envelope.schemaId || controlledContent(existing.payload) !== controlledContent(envelope.payload)) {
          throw new ControlEvaluationError('PARTIAL_SAVE_CHANGED', 'A previous save used different source data. Reload and review before saving again.', 409);
        }
        return;
      }
      const saved = await stage.store.create({ envelope });
      if (!saved.success) {
        throw new ControlEvaluationError('INVALID_EVIDENCE', [saved.error,
          ...saved.validation?.errors?.map(e => `${e.path}: ${e.message}`) ?? [],
          ...saved.lint?.violations?.map(e => e.message) ?? []].filter(Boolean).join('; '));
      }
    };

    // Pin every source the evaluation stands on. Order is stable (sorted) so
    // concurrent saves reconcile identically.
    const pinIds = [...new Set([
      ...evaluation.sourcePins.map(pin => pin.id),
      ...(evaluation.assignment ? [evaluation.assignment.id] : []),
      ...(evaluation.contextRef ? [evaluation.contextRef.id] : []),
      ...(evaluation.readout ? [evaluation.readout.id] : []),
      ...(evaluation.assertionRef ? [evaluation.assertionRef.id] : []),
      ...(assignment ? [assignment.recordId] : []),
    ])].filter(id => id).sort();

    // Observable source pins with exact revisions:
    //  raw-readout: measurement + MCTX + readout-def (CAL- provenance display)
    //  analysis-artifact: analysis-run + AOA-*
    const evidenceSources: Array<{ type: string; ref: RecordRef }> = [];
    for (const id of pinIds) {
      const head = await store.get(id);
      const record = await read(id, expectedKindOf(head));
      const pinned = await pin(record);
      sourceVersions[id] = contentHash(record.payload);
      evidenceSources.push({ type: evidenceSourceTypeOf(record), ref: pinned });
    }
    // The LintEngine context arm requires a context- or measurement_context-
    // typed source; the raw-readout arm satisfies it through MCTX itself.
    if (!evidenceSources.some(source => source.type === 'context' || source.type === 'measurement_context')) {
      const generated = assignment ? object(object((await store.get(assignment.recordId))?.payload).generated_context_ref) : {};
      const contextId = evaluation.contextRef?.id ?? (typeof generated.id === 'string' ? generated.id : '');
      if (contextId && !pinIds.includes(contextId)) {
        const record = await read(contextId, 'context');
        const pinned = await pin(record);
        evidenceSources.push({ type: 'context', ref: pinned });
      }
    }

    // The assertion this evidence bears on (WRA-generated assertion or an
    // explicitly declared one through the observable).
    const assertionRecord = evaluation.assertionRef ? await stage.store.get(evaluation.assertionRef.id) : undefined;
    if (!assertionRecord) {
      throw new ControlEvaluationError('ASSERTION_REQUIRED', 'The evaluation has no declaration assertion to bear on; designate the control first.', 422);
    }
    const assertionRef = await pin(assertionRecord);
    const stanceKey = STANCE_KEY[evaluation.assessment];

    const envelope: RecordEnvelope = {
      recordId: evidenceId,
      schemaId: BASE + 'evidence.schema.yaml',
      payload: {
        kind: 'evidence',
        id: evidenceId,
        [stanceKey]: [assertionRef],
        assessment: evaluation.assessment,
        sources: evidenceSources,
        quality: {
          evaluator: evaluation.evaluator,
          diagnostic: evaluation.diagnostic,
          ...(evaluation.subject ? { subjectStats: evaluation.subject } : {}),
          ...(evaluation.comparator ? { comparator: evaluation.comparator } : {}),
          ...(evaluation.foldChange !== null ? { foldChange: evaluation.foldChange } : {}),
          ...(evaluation.delta !== null ? { delta: evaluation.delta } : {}),
          ...(evaluation.missingWells.length ? { missingWells: evaluation.missingWells } : {}),
          ...(evaluation.coverage !== null ? { coverage: evaluation.coverage } : {}),
          controlEvaluation: true,
        },
        status: 'active',
        request_hash: requestHash,
        source_versions: sourceVersions,
        createdBy: this.actor,
        evaluated_at: new Date().toISOString(),
      },
    };
    await put(envelope);
    for (const staged of stage.writes.values()) {
      const saved = await store.create({ envelope: staged, message: `Publish control evidence ${evidenceId}` });
      if (!saved.success) {
        const concurrent = await store.get(staged.recordId);
        if (!concurrent || concurrent.schemaId !== staged.schemaId || controlledContent(concurrent.payload) !== controlledContent(staged.payload)) {
          throw new ControlEvaluationError('SAVE_INCOMPLETE', 'The evidence save was not completed. Retry the same save to finish it.', 503);
        }
      }
      await this.ctx.authorizationService?.ensureOwnerPolicy(saved.envelope ?? staged, this.actor);
    }
    // A declared WRA records its evidence back-pointer (idempotent link).
    if (assignment) {
      const head = await store.get(assignment.recordId);
      if (head && !object(object(head.payload).generated_evidence_ref)?.id) {
        await store.update({ envelope: { ...head, payload: { ...object(head.payload), generated_evidence_ref: { kind: 'record', id: evidenceId, type: 'evidence' } } } });
      }
    }
    return { success: true as const, evidenceId, created: true, assessment: evaluation.assessment, evidence: (await store.get(evidenceId))! };
  }
}

function recordRef(record: RecordEnvelope): RecordRef {
  const payload = object(record.payload);
  const id = typeof payload.id === 'string' && payload.id ? payload.id : record.recordId;
  return { kind: 'record', id, type: recordKindType(record) };
}

function recordKindType(record: RecordEnvelope): string {
  const kind = object(record.payload).kind;
  return typeof kind === 'string' && kind ? kind : 'record';
}

/** Best-effort expected kind for the read() gate: the store's own kind for
 * the id (measurement / context / assertion / well-role-assignment /
 * analysis-run / analysis-output-artifact / readout-definition). */
function expectedKindOf(record: RecordEnvelope | null): string {
  if (!record) return 'unknown';
  const kind = object(record.payload).kind;
  return typeof kind === 'string' && kind ? kind : 'unknown';
}

/** EvidenceSource.type per the declared OQ-1 mapping (evidence.lint.yaml
 * header): measurement-context → measurement_context, context → context,
 * event-graph → event_graph; everything result-shaped (measurement,
 * analysis-run, analysis-output-artifact) → result. The mapping table is
 * DATA-shaped here (a pure function of the record's declared kind); it
 * mirrors app/src/run/gc/gcEvidenceSources.ts. */
function evidenceSourceTypeOf(record: RecordEnvelope): string {
  const kind = String(object(record.payload).kind ?? '');
  if (kind === 'measurement-context') return 'measurement_context';
  if (kind === 'context') return 'context';
  if (kind === 'event-graph') return 'event_graph';
  return 'result';
}