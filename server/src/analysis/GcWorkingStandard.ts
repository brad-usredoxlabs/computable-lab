import type {ReadContext} from "../readContext.js";
import { object } from "../revisions/RecordRevisionService.js";
import {
  readAnnotatedStandard,
  readAnnotatedStandardRecord,
} from "./GcAnnotatedStandard.js";
import {
  gcReviewContext,
  gcWorkingResult,
  gcHistoricalResult,
  readGcRecord,
} from "./GcWorkflow.js";
import { gcReviewPolicy } from "./GcReview.js";
import { workingPin } from "./WorkingAnalysis.js";
import type {
  GcWorkingConfiguration,
  WorkingSample,
} from "./GcWorkingTypes.js";
export const WORKING_STANDARD_ID = "__standard";
export function workingSamples(
  config: GcWorkingConfiguration,
): WorkingSample[] {
  return [
    ...(config.standardSource
      ? [
          {
            id: WORKING_STANDARD_ID,
            label: "Standard",
            source: config.standardSource.source,
            ...(config.standardSource.parameters
              ? { parameters: config.standardSource.parameters }
              : {}),
          },
        ]
      : []),
    ...config.samples,
  ];
}
export const defaultGcWorkingParameters = () =>
  Object.fromEntries(
    Object.entries(gcReviewPolicy().schema.$defs.parameters.properties)
      .filter(([, v]) => object(v).default !== undefined)
      .map(([k, v]) => [k, structuredClone(object(v).default)]),
  );
/** A provisional reference permits looking and matching by measured RT. It does
 * not acquire the scientific status of a reviewed annotated standard. */
export async function readWorkingStandard(
  ctx: ReadContext,
  actor: string,
  config: GcWorkingConfiguration,
  full = false,
  peaksOnly = false,
) {
  if (config.standardRef) {
    const saved = full
      ? await readAnnotatedStandard(ctx, actor, config.standardRef)
      : await readAnnotatedStandardRecord(ctx, actor, config.standardRef);
    const source =
      "source" in saved
        ? saved.source
        : await gcHistoricalResult(ctx, actor, {
            measurementId: saved.payload.sources.measurement.id,
            analysisRunId: saved.payload.sources.integration.id,
          });
    return {
      method: "snapshots" in saved ? saved.snapshots.method! : source.method,
      parameters: saved.payload.parameters,
      assignments: saved.payload.assignments,
      unavailable: saved.payload.unavailable,
      label: saved.payload.title,
      status: "reviewed" as const,
      source,
      pins: [
        workingPin(saved.record),
        workingPin(
          await readGcRecord(
            ctx,
            actor,
            saved.ref.revisionRef.id,
            "record-revision",
          ),
        ),
      ],
    };
  }
  const selected = config.standardSource;
  if (!selected) throw new Error("Choose a standard acquisition.");
  if (config.review?.baseStandardRef) {
    const saved = await readAnnotatedStandard(
      ctx,
      actor,
      config.review.baseStandardRef,
      peaksOnly,
    );
    if (
      selected.source.measurementId !== saved.payload.sources.measurement.id ||
      selected.source.analysisRunId !== saved.payload.sources.integration.id ||
      selected.source.folder
    )
      throw new Error(
        "Choose the exact acquisition and integration of this saved standard version.",
      );
    return {
      method: saved.source.method,
      unassignedReason: saved.payload.unassignedReason,
      parameters: selected.parameters ?? saved.payload.parameters,
      assignments: saved.payload.assignments,
      unavailable: saved.payload.unavailable,
      label: saved.payload.title,
      status: "provisional" as const,
      source: saved.source,
      pins: [
        workingPin(saved.record),
        workingPin(
          await readGcRecord(
            ctx,
            actor,
            saved.ref.revisionRef.id,
            "record-revision",
          ),
        ),
        ...(await Promise.all(
          [
            saved.source.method.recordId,
            saved.source.target.recordId,
            saved.source.pkg.recordId,
            saved.source.analysisRun.recordId,
            ...Object.values(saved.source.artifacts).map((a) => a.recordId),
          ].map(async (id) => workingPin((await ctx.store.get(id))!)),
        )),
      ],
    };
  }
  const source = selected.source.measurementId
    ? await gcReviewContext(ctx, actor, {
        measurementId: selected.source.measurementId,
      })
    : null;
  const method =
    source?.method ??
    (selected.methodId
      ? await readGcRecord(ctx, actor, selected.methodId, "gc-method")
      : undefined);
  if (object(method?.payload).workingAnalysis)
    throw new Error("Choose an original reference acquisition or method.");
  const measured =
    source && selected.source.analysisRunId
      ? await gcWorkingResult(ctx, actor, {
          measurementId: source.target.recordId,
          analysisRunId: selected.source.analysisRunId,
        })
      : null;
  const assignments = (object(object(method?.payload).analysis)
    .compound_assignments ?? []) as Record<string, any>[];
  return {
    method,
    parameters:
      selected.parameters ??
      (measured
        ? (object(measured.analysisRun.payload).parameters as Record<
            string,
            unknown
          >)
        : defaultGcWorkingParameters()),
    assignments: measured
      ? assignments.filter(
          (a) =>
            object(object(a.provenance).source_run_ref).id ===
            measured.analysisRun.recordId,
        )
      : [],
    unavailable: [],
    label:
      selected.source.folder?.directoryKey
        .replace(/\/$/, "")
        .split("/")
        .at(-1) ??
      String(
        object(source?.target.payload).title ??
          source?.target.recordId ??
          "Reference acquisition",
      ),
    status: "provisional" as const,
    source: measured,
    pins: [
      ...(method ? [workingPin(method)] : []),
      ...(source ? [workingPin(source.target), workingPin(source.pkg)] : []),
      ...(measured
        ? [
            workingPin(measured.analysisRun),
            ...Object.values(measured.artifacts).map(workingPin),
          ]
        : []),
    ],
  };
}
