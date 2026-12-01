import {gcPin} from "./GcWorkflow.js";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { AppContext } from "../server.js";
import type { WorkingPin, WorkingSession } from "./WorkingAnalysis.js";
import { WorkingAnalysisStore } from "./WorkingAnalysis.js";
import { GcWorkingAnalysis } from "./GcWorkingAnalysis.js";
import type {
  GcStandardDraft,
  GcWorkingConfiguration,
} from "./GcWorkingTypes.js";
import {
  contentHash,
  object,
  token,
} from "../revisions/RecordRevisionService.js";
import { gcWorkingResult } from "./GcWorkflow.js";
import { readWorkingGcEvidence } from "./GcWorkingEvidence.js";
import { WORKING_STANDARD_ID } from "./GcWorkingStandard.js";
import { readAnnotatedStandard } from "./GcAnnotatedStandard.js";
import {
  gcReferenceTable,
  resolveGcFormIntent,
  verifyGcReference,
} from "./GcFormProposal.js";
import { stageGcStandardIdentities, gcReviewPolicy } from "./GcReview.js";
import {
  AgentTaskRuntime,
  AgentRuntimeError,
} from "../agent-runtime/AgentTaskRuntime.js";
import { taskRoot } from "../agent-runtime/WorkspaceTaskEntry.js";
import {scientificSavePolicy,verifyDecisionSignatures} from "./ScientificCommitment.js";
export const STANDARD_WORKING_SCHEMA =
  "https://computable-lab.com/schema/computable-lab/workflow/gc-standard-working.schema.yaml";
export function standardWorkingPolicy(ctx: Pick<AppContext, "validator">) {
  const value = parse(
    readFileSync(
      new URL(
        "../../../config/analysis/gc-standard-working.yaml",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!ctx.validator.validate(value, STANDARD_WORKING_SCHEMA).valid)
    throw new AgentRuntimeError(
      "The standard working contract is invalid.",
      503,
    );
  return value as {
    component: string;
    editOperation: string;
    saveOperation: string;
    calculationMetadata: Record<string, string[]>;
  };
}

export async function standardCalculationFingerprint(
  ctx: AppContext,
  pins: WorkingPin[],
) {
  const policy = standardWorkingPolicy(ctx),
    values = [];
  for (const pin of pins) {
    const record = await ctx.store.get(pin.recordId);
    if (!record)
      throw new AgentRuntimeError("A standard input is unavailable.", 403);
    const payload = structuredClone(object(record.payload));
    for (const ignored of policy.calculationMetadata[String(payload.kind)] ??
      []) {
      const keys = ignored.split("."),
        last = keys.pop()!;
      const parent = keys.reduce<any>((v, k) => v?.[k], payload);
      if (parent) delete parent[last];
    }
    // Removing identity metadata can leave an otherwise absent analysis object.
    if (payload.analysis && Object.keys(object(payload.analysis)).length === 0)
      delete payload.analysis;
    values.push({ recordId: pin.recordId, fingerprint: contentHash(payload) });
  }
  return contentHash(values);
}
function domain(session: WorkingSession) {
  return object(session.domainState);
}
async function ownerSession(ctx: AppContext, actor: string, id: string) {
  const session = await new GcWorkingAnalysis(ctx, actor, async () => {}).get(
      id,
    ),
    policy = standardWorkingPolicy(ctx),
    config = session.configuration as GcWorkingConfiguration;
  if (
    session.component !== policy.component ||
    !config.standardSource ||
    config.samples.length
  )
    throw new AgentRuntimeError(
      "Choose a standard in its own working review.",
      400,
    );
  return session;
}
async function draftFor(
  ctx: AppContext,
  actor: string,
  session: WorkingSession,
  trace: { analysisRunId?: string; peakArtifactId?: string },
) {
  if (!trace.analysisRunId || !trace.peakArtifactId) return null;
  const saved = object(
    object(domain(session).standardDrafts)[trace.analysisRunId],
  );
  const config = session.configuration as GcWorkingConfiguration,
    result = await gcWorkingResult(ctx, actor, {
      analysisRunId: trace.analysisRunId,
      measurementId:
        session.selectedResults[WORKING_STANDARD_ID]?.measurementId ??
        config.standardSource?.source.measurementId,
    });
  if (Object.keys(saved).length) {
    if (
      !ctx.validator.validate(saved, STANDARD_WORKING_SCHEMA + "#/$defs/draft")
        .valid
    )
      throw new AgentRuntimeError(
        "The retained identity draft is invalid.",
        503,
      );
    if (
      saved.analysisRunId !== trace.analysisRunId ||
      saved.peakArtifactId !== trace.peakArtifactId ||
      saved.peakArtifactRevision !==
        token(result.artifacts[result.recipe.outputs.peaks]!)
    )
      throw new AgentRuntimeError(
        "The working identities cite a different measured peak table.",
        409,
      );
    for (const assignment of saved.assignments as Record<string, any>[]) {
      const provenance = object(assignment.provenance),
        row = result.rows.find(
          (p) =>
            Number(p[result.recipe.peakFields.id!]) ===
            Number(provenance.source_peak_label),
        );
      if (
        !row ||
        object(provenance.source_run_ref).id !== trace.analysisRunId ||
        object(provenance.source_peak_artifact_ref).id !==
          trace.peakArtifactId ||
        assignment.expected_rt_min !== row[result.recipe.peakFields.rt]
      )
        throw new AgentRuntimeError(
          "The working identity does not match its measured source peak.",
          409,
        );
    }
    return saved as unknown as GcStandardDraft;
  }
  let method = result.method.payload as Record<string, unknown>,
    unassignedReason = object(
      object(result.target.payload).gcReview,
    ).unassignedReason;
  if (config.review?.baseStandardRef) {
    const standard = await readAnnotatedStandard(
      ctx,
      actor,
      config.review.baseStandardRef,
    );
    if (standard.payload.sources.integration.id === trace.analysisRunId) {
      method = object(standard.source.method.payload);
      unassignedReason = standard.payload.unassignedReason;
    }
  }
  const analysis = object(method.analysis);
  return {
    analysisRunId: trace.analysisRunId,
    peakArtifactId: trace.peakArtifactId,
    peakArtifactRevision: token(
      result.artifacts[result.recipe.outputs.peaks]!,
    )!,
    assignments: (Array.isArray(analysis.compound_assignments)
      ? analysis.compound_assignments
      : []
    )
      .map(object)
      .filter(
        (a) =>
          object(object(a.provenance).source_run_ref).id ===
          trace.analysisRunId,
      ),
    standard: object(analysis.standard),
    ...(typeof unassignedReason === "string" ? { unassignedReason } : {}),
  } satisfies GcStandardDraft;
}
export async function standardSavePolicy(
  ctx: AppContext,
  actor: string,
  session: WorkingSession,
) {
  const policy=standardWorkingPolicy(ctx);
  return scientificSavePolicy(ctx,actor,session.runId,{component:policy.component,operation:policy.saveOperation});
}
/** Standard trials must finish before Save. Its whole working record is frozen
 * into a record-revision by the existing signature owner; acceptance verifies
 * that exact original payload before applying the publication checkpoint. */
export async function guardWorkingStandardSave(ctx:AppContext,actor:string,intent:Record<string,unknown>){
 const store=new WorkingAnalysisStore(ctx,actor),session=await ownerSession(ctx,actor,String(intent.workingSessionId)),record=(await store.read(session.id)).record,policy=await standardSavePolicy(ctx,actor,session);
 if(!policy.canSave)throw new AgentRuntimeError(policy.diagnostic,403);
 if(policy.additionalReview&&object(intent.acknowledgement).decisionHash!==contentHash(record.payload))throw new AgentRuntimeError('Confirm the exact scientific standard in the final review before saving.',403);
 await verifyDecisionSignatures(ctx,actor,record,policy.signatureRequirements,Array.isArray(intent.signatureRefs)?intent.signatureRefs as string[]:[]);
}

export async function readWorkingStandardEvidence(
  ctx: AppContext,
  actor: string,
  session: WorkingSession,
  window: { startMin?: number; endMin?: number } = {},
) {
  const evidence = await readWorkingGcEvidence(ctx, actor, session, window),
    trace = evidence.traces[0]!,
    draft = await draftFor(ctx, actor, session, trace),
    config = session.configuration as GcWorkingConfiguration;
  const libraryId = config.review?.libraryId ?? draft?.standard.libraryId,
    referenceTable = libraryId
      ? gcReferenceTable(String(libraryId))
      : undefined;
  if (
    config.review?.referenceRevision &&
    referenceTable?.revision !== config.review.referenceRevision
  )
    throw new AgentRuntimeError(
      "The selected reference library changed. Choose its current version.",
      409,
    );
  const review = {
    identitySearch: gcReviewPolicy().recipe.identitySearch,
    draft,
    editable:
      !!session.selectedResults[WORKING_STANDARD_ID] &&
      trace.analysisRunId ===
        session.selectedResults[WORKING_STANDARD_ID]!.analysisRunId,
    ...(referenceTable ? { referenceTable } : {}),
    identificationSchema: parse(
      readFileSync(
        new URL(
          "../../../schema/workflow/gc-review.schema.yaml",
          import.meta.url,
        ),
        "utf8",
      ),
    ).$defs,
    savePolicy: await standardSavePolicy(ctx, actor, session),
    saved: Array.isArray(domain(session).savedStandards)
      ? domain(session).savedStandards
      : [],
  };
  return {
    ...evidence,
    evidenceHash: contentHash({
      visual: evidence.evidenceHash,
      draft,
      reference: referenceTable?.revision,
    }),
    standardReview: review,
  };
}
export class GcStandardWorking {
  readonly sessions: WorkingAnalysisStore;
  constructor(
    readonly ctx: AppContext,
    readonly actor: string,
  ) {
    this.sessions = new WorkingAnalysisStore(ctx, actor);
  }
  async identify(
    id: string,
    intent: {
      expectedVersion: number;
      identification: Record<string, unknown>;
    },
    requestId: string,
  ) {
    if (
      !this.ctx.validator.validate(
        { ...intent, operation: standardWorkingPolicy(this.ctx).editOperation },
        STANDARD_WORKING_SCHEMA + "#/$defs/edit",
      ).valid
    )
      throw new AgentRuntimeError("Invalid working identity edit.", 400);
    const session = await ownerSession(this.ctx, this.actor, id),
      hash = contentHash({
        ...intent,
        operation: standardWorkingPolicy(this.ctx).editOperation,
      }),
      prior = session.requests[requestId];
    if (prior) {
      if (prior.fingerprint !== hash)
        throw new AgentRuntimeError(
          "This request ID has different input.",
          409,
        );
      return session;
    }
    if (session.version !== intent.expectedVersion)
      throw new AgentRuntimeError(
        "The standard working inputs changed. Reload its current version.",
        409,
      );
    const evidence = await readWorkingStandardEvidence(
        this.ctx,
        this.actor,
        session,
      ),
      draft = evidence.standardReview.draft,
      selected = session.selectedResults[WORKING_STANDARD_ID];
    if (!evidence.standardReview.editable || !draft || !selected)
      throw new AgentRuntimeError(
        "Integrate the current settings before naming their measured peaks.",
        409,
      );
    const result = await gcWorkingResult(this.ctx, this.actor, selected),
      config = session.configuration as GcWorkingConfiguration;
    const plan = await this.ctx.store.withActor(this.actor, () =>
      this.ctx.store.prepareRecords!(async (store) => {
        const current = (await store.get(result.method.recordId))!,
          p = object(current.payload),
          analysis = object(p.analysis);
        const reset = await store.update({
          envelope: {
            ...current,
            payload: {
              ...p,
              analysis: {
                ...analysis,
                compound_assignments: draft.assignments,
                standard: draft.standard,
              },
            },
          },
          expectedSha: token(current)!,
          actor: this.actor,
        });
        if (!reset.success)
          throw new Error("Could not project the working identities.");
        const { unassignedReason: _reason, ...specified } =
            intent.identification,
          changes: Record<string, unknown> = Object.keys(specified).length
            ? specified
            : { unavailable: draft.standard.unavailable ?? [] },
          libraryId =
            changes.libraryId ??
            config.review?.libraryId ??
            draft.standard.libraryId;
        let native = {
          ...changes,
          operation: "identify-gc-standard",
          measurementId: result.target.recordId,
          methodId: result.method.recordId,
          analysisRunId: result.analysisRun.recordId,
          ...(libraryId ? { libraryId } : {}),
          ...(libraryId && changes.referenceRevision === undefined
            ? {
                referenceRevision:
                  config.review?.referenceRevision ??
                  gcReferenceTable(String(libraryId)).revision,
              }
            : {}),
          requestId,
        };
        const projected = { ...this.ctx, store } as AppContext;
        if (
          !this.ctx.validator.validate(
            native,
            "https://computable-lab.com/schema/computable-lab/workflow/gc-review.schema.yaml#/$defs/identification",
          ).valid
        )
          throw new AgentRuntimeError(
            "The requested identity fields are incomplete.",
            400,
          );
        verifyGcReference(native);
        native = (await resolveGcFormIntent(
          projected,
          this.actor,
          native,
        )) as typeof native;
        await stageGcStandardIdentities(projected, this.actor, native, () =>
          new Date().toISOString(),
        );
        const updated = object(
          object((await store.get(result.method.recordId))!.payload).analysis,
        );
        return {
          ...draft,
          assignments: (
            updated.compound_assignments as Record<string, any>[]
          ).filter(
            (a) =>
              object(object(a.provenance).source_run_ref).id ===
              draft.analysisRunId,
          ),
          standard: object(updated.standard),
          ...(intent.identification.unassignedReason !== undefined
            ? {
                unassignedReason: String(
                  intent.identification.unassignedReason,
                ),
              }
            : {}),
        };
      }),
    ); // Deliberately discard the native projection's writes.
    if (
      !this.ctx.validator.validate(
        plan.value,
        STANDARD_WORKING_SCHEMA + "#/$defs/draft",
      ).valid
    )
      throw new AgentRuntimeError(
        "The projected identity draft is invalid.",
        422,
      );
    await this.sessions.change(
      id,
      "standard-identities/" + requestId,
      intent,
      (current) => {
        if (
          current.version !== intent.expectedVersion ||
          contentHash(current.selectedResults) !==
            contentHash(session.selectedResults)
        )
          throw new AgentRuntimeError(
            "The selected measured peaks changed while naming.",
            409,
          );
        current.domainState = {
          ...domain(current),
          standardDrafts: {
            ...object(domain(current).standardDrafts),
            [draft.analysisRunId]: plan.value,
          },
        };
        current.version++;
        current.dirty = true;
        current.requests[requestId] = {
          fingerprint: hash,
          version: current.version,
          jobIds: [],
          phase: "complete",
        };
        return null;
      },
    );
    return (await this.sessions.read(id)).session;
  }
}
/** Deliberate scientific adoption only, invoked by the existing native compiler.
 * It never executes an engine or relabels the origin of a computed artifact. */
export async function stageWorkingStandardSave(
  ctx: AppContext,
  actor: string,
  intent: Record<string, unknown>,
  now: () => string,
) {
  if (
    !ctx.validator.validate(intent, STANDARD_WORKING_SCHEMA + "#/$defs/save")
      .valid
  )
    throw new AgentRuntimeError("Invalid standard Save.", 400);
  const session = await ownerSession(
      ctx,
      actor,
      String(intent.workingSessionId),
    ),
    state = await new AgentTaskRuntime(ctx, taskRoot(ctx), actor).get(
      session.taskOwner.conversationId,
    ),
    task = state.tasks.find((t) => t.taskId === state.activeTaskId),
    action = task?.actions.find((a) => a.actionId === task.currentActionId);
  if (
    task?.taskId !== session.taskOwner.taskId ||
    action?.actionId !== session.taskOwner.actionId ||
    !["pending", "saving"].includes(action.status)
  )
    throw new AgentRuntimeError(
      "This standard Save belongs to another active task.",
      409,
    );
  const evidence = await readWorkingStandardEvidence(ctx, actor, session),
    review = evidence.standardReview,
    draft = review.draft,
    selected = session.selectedResults[WORKING_STANDARD_ID];
  if (
    session.version !== intent.expectedVersion ||
    evidence.evidenceHash !== intent.evidenceHash
  )
    throw new AgentRuntimeError(
      "The standard changed. Review its current values before saving.",
      409,
    );
  if (
    !review.editable ||
    !draft ||
    !selected ||
    Object.values(session.jobs).some(
      (j) =>
        session.desiredJobs[j.sampleId] === j.id &&
        ["queued", "running", "interrupted"].includes(j.status),
    )
  )
    throw new AgentRuntimeError(
      "Finish the current integration before saving the standard.",
      409,
    );
  if (!review.savePolicy.canSave)
    throw new AgentRuntimeError(
      review.savePolicy.diagnostic || "Standard Save is blocked by policy.",
      403,
    );
  const decisionHash=contentHash(session),workingRecord=(await new WorkingAnalysisStore(ctx,actor).read(session.id)).record,workingRevisionRef=await gcPin(ctx,actor,workingRecord,now);
  const result = await gcWorkingResult(ctx, actor, selected),
    nativeAssignments = draft.assignments.map((a) => {
      const group = object(a.group);
      return {
        peak: Number(object(a.provenance).source_peak_label),
        ...(a.group
          ? {
              group: {
                id: group.id,
                basis: group.basis,
                members: (group.members as Record<string, unknown>[]).map(
                  (m) => ({
                    compoundRef: m.compound_ref,
                    ...(m.declared_fraction !== undefined
                      ? { declaredFraction: m.declared_fraction }
                      : {}),
                  }),
                ),
              },
            }
          : { compoundRef: a.compound_ref }),
        assignmentState: a.assignment_state,
        rtWindowMin: a.rt_window_min,
        ...(object(a.reporting_basis_ref).label
          ? { evidence: object(a.reporting_basis_ref).label }
          : {}),
      };
    });
  const measured = new Set(
    draft.assignments.map((a) =>
      Number(object(a.provenance).source_peak_label),
    ),
  );
  const adoption = {
    workingSessionId: session.id,
    workingVersion: session.version,
    evidenceHash: evidence.evidenceHash,
    actorId: actor,
    meaning: "save-standard",
    decisionHash,workingRevisionRef,signatureRefs:Array.isArray(intent.signatureRefs)?intent.signatureRefs:[],...(intent.acknowledgement?{acknowledgement:intent.acknowledgement}:{}),
    policy: review.savePolicy,
  };
  const identified = await stageGcStandardIdentities(
    ctx,
    actor,
    {
      operation: "identify-gc-standard",
      methodId: result.method.recordId,
      measurementId: result.target.recordId,
      analysisRunId: result.analysisRun.recordId,
      assignments: nativeAssignments,
      unassignedPeaks: result.rows
        .map((p) => Number(p[result.recipe.peakFields.id]))
        .filter((p) => !measured.has(p)),
      unavailable: draft.standard.unavailable ?? [],
      ...(draft.standard.libraryId
        ? { libraryId: draft.standard.libraryId }
        : {}),
      ...(draft.standard.elutionOrderAssumption
        ? { elutionOrderAssumption: draft.standard.elutionOrderAssumption }
        : {}),
      requestId: intent.requestId,
      complete: { unassignedReason: draft.unassignedReason ?? "" },
    },
    now,
    adoption,
  );
  const completion = object(object(identified).completion),
    store = new WorkingAnalysisStore(ctx, actor),
    before = (await store.read(session.id)).record;
  session.sources = await Promise.all(
    session.sources.map(async (pin) => {
      const record = (await ctx.store.get(pin.recordId))!;
      // Staging intentionally strips transport SHAs from changed records. Cite
      // their actual newly captured source revisions, never a fabricated SHA.
      const revision =
        token(record) ??
        (pin.recordId === result.method.recordId
          ? completion.methodRevisionId
          : pin.recordId === result.target.recordId
            ? completion.measurementRevisionId
            : undefined);
      if (typeof revision !== "string")
        throw new AgentRuntimeError(
          "The saved source has no exact revision.",
          409,
        );
      return {
        recordId: pin.recordId,
        revision,
        fingerprint: contentHash(record.payload),
      };
    }),
  );
  session.domainState = {
    ...domain(session),
    savedStandards: [
      ...(Array.isArray(review.saved) ? review.saved : []),
      {
        ref: completion.annotatedStandardRef,
        version: session.version,
        evidenceHash: evidence.evidenceHash,
      },
    ],
  };
  session.dirty = false;
  session.checkpoint++;
  if (!(await ctx.authorizationService.canAccess(actor, "write", before)))
    throw new AgentRuntimeError("Working standard ownership changed.", 403);
  const checkpoint = await ctx.store.update({
    envelope: { ...before, payload: session },
    expectedSha: token(before)!,
    actor,
  });
  if (!checkpoint.success)
    throw new AgentRuntimeError(
      "Could not retain the standard publication receipt: " +
        JSON.stringify(
          checkpoint.error ?? checkpoint.validation ?? checkpoint.lint,
        ),
      409,
    );
  return {
    ...completion,
    scientificReview: {
      decisionHash,signatureSubjectId:session.id,workingRevisionRef,
      evidenceHash: evidence.evidenceHash,
      version: session.version,
      assignments: draft.assignments,
      peaks: result.rows,
      orderingAssumption: draft.standard.elutionOrderAssumption ?? null,
      parameters: object(result.analysisRun.payload).parameters,
      unavailable: draft.standard.unavailable ?? [],
      unassignedReason: draft.unassignedReason ?? "",
      policy: review.savePolicy,
    },
    summary:
      "Save the selected GC standard identities and integration as a versioned reference.",
  };
}
