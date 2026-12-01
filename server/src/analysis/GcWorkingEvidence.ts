import type { AppContext } from "../server.js";
import {
  contentHash,
  object,
  token,
} from "../revisions/RecordRevisionService.js";
import { gcWorkingResult, gcReviewContext } from "./GcWorkflow.js";
import { gcReviewPolicy } from "./GcReview.js";
import {
  readWorkingStandard,
  WORKING_STANDARD_ID,
} from "./GcWorkingStandard.js";
import {
  gcMatrixPolicy,
  buildGcComparisonMatrix,
  suggestGcMatrixMatches,
} from "./GcComparison.js";
import { readGcAcquisitionTrace } from "../api/handlers/GcPreviewHandlers.js";
import type { WorkingSession } from "./WorkingAnalysis.js";
import type {
  GcWorkingConfiguration,
  GcWorkingEvidence,
  GcWorkingTrace,
  GcWorkingTarget,
  WorkingSample,
  GcWorkingPeak,
} from "./GcWorkingTypes.js";
const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
/** Project validated timed events without guessing a solvent cutoff. Integration
 * resumes at the on-event time, matching the engine's half-open segments. */
export function workingIntegrationOffRegions(parameters: Record<string, unknown>) {
  const regions: NonNullable<GcWorkingTrace["integrationOffRegions"]> = [];
  const events = (parameters.timed_events ?? []) as Array<{
    at_min: number; integration: "off" | "on";
  }>;
  let start: number | null = null;
  for (const event of events) {
    if (event.integration === "off") start ??= event.at_min;
    else if (start !== null) {
      if (event.at_min > start) regions.push({ startMin: start, endMin: event.at_min });
      start = null;
    }
  }
  if (start !== null) regions.push({ startMin: start, endMin: null });
  return regions;
}
/** Preserve extrema, boundaries and actual measured peak apices. Rendering
 * samples never feed integration, matching, areas or percentages. */
export function workingTraceEnvelope(
  axis: number[],
  values: number[],
  maxPoints = 4000,
  startMin?: number,
  endMin?: number,
  apices: number[] = [],
) {
  if (axis.length !== values.length || !axis.length)
    throw new Error("The signal has no consistent time/signal axis.");
  const visible: number[] = [];
  for (let i = 0; i < axis.length; i++) {
    if (
      !finite(axis[i]) ||
      !finite(values[i]) ||
      (i > 0 && axis[i]! <= axis[i - 1]!)
    )
      throw new Error("The signal contains invalid or unordered values.");
    if (
      (startMin === undefined || axis[i]! >= startMin) &&
      (endMin === undefined || axis[i]! <= endMin)
    )
      visible.push(i);
  }
  const selected = new Set<number>(),
    size = Math.max(
      1,
      Math.ceil(visible.length / Math.max(1, Math.floor(maxPoints / 2))),
    );
  for (let k = 0; k < visible.length; k += size) {
    let low = visible[k]!,
      high = low;
    for (const i of visible.slice(k, k + size)) {
      if (values[i]! < values[low]!) low = i;
      if (values[i]! > values[high]!) high = i;
    }
    selected.add(low);
    selected.add(high);
  }
  if (visible.length) {
    selected.add(visible[0]!);
    selected.add(visible.at(-1)!);
  }
  for (const apex of apices) {
    let lo = 0,
      hi = axis.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (axis[mid]! < apex) lo = mid + 1;
      else hi = mid;
    }
    if (
      (startMin === undefined || axis[lo]! >= startMin) &&
      (endMin === undefined || axis[lo]! <= endMin)
    )
      selected.add(lo);
  }
  const indices = [...selected].sort((a, b) => a - b);
  return {
    timeMin: indices.map((i) => axis[i]!),
    signalPa: indices.map((i) => values[i]!),
    sourceSampleCount: axis.length,
    t0Min: axis[0]!,
    tEndMin: axis.at(-1)!,
    representation:
      indices.length === axis.length
        ? "full-resolution"
        : "peak-preserving min/max envelope",
  };
}
async function resultTrace(
  ctx: AppContext,
  actor: string,
  result: Record<string, unknown>,
  id: string,
  label: string,
  role: "standard" | "sample",
  window: { startMin?: number; endMin?: number },
) {
  const source = await gcWorkingResult(ctx, actor, {
      measurementId: result.measurementId,
      analysisRunId: result.analysisRunId,
    }),
    signal = object(source.values[source.recipe.outputs.signal]);
  if (signal.axis_units !== "min" || signal.value_units !== "pA")
    throw new Error("The signal must declare minutes and pA.");
  const peaks = source.rows as unknown as GcWorkingPeak[];
  if (
    peaks.some((p) => !finite(p.peak) || !finite(p.rt_min)) ||
    new Set(peaks.map((p) => p.peak)).size !== peaks.length
  )
    throw new Error(
      "The measured peak table has invalid or duplicate peak identities.",
    );
  const trace: GcWorkingTrace = {
    id,
    label,
    role,
    integrationOffRegions: workingIntegrationOffRegions(object(object(source.analysisRun.payload).parameters)),
    ...workingTraceEnvelope(
      signal.axis as number[],
      signal.values as number[],
      4000,
      window.startMin,
      window.endMin,
      peaks.map((p) => p.rt_min),
    ),
    peaks,
    analysisRunId: source.analysisRun.recordId,
    peakArtifactId: source.artifacts[source.recipe.outputs.peaks]!.recordId,
    signalArtifactId: source.artifacts[source.recipe.outputs.signal]!.recordId,
  };
  return {
    trace,
    pins: [source.analysisRun, ...Object.values(source.artifacts)].map((r) => ({
      recordId: r.recordId,
      revision: token(r),
    })),
  };
}
async function rawTrace(
  ctx: AppContext,
  actor: string,
  sample: WorkingSample,
  role: "standard" | "sample",
) {
  const context = sample.source.measurementId
      ? await gcReviewContext(ctx, actor, {
          measurementId: sample.source.measurementId,
        })
      : null,
    pkg = object(context?.pkg.payload),
    folder = sample.source.folder ?? {
      deviceId: String(pkg.storageDeviceId),
      directoryKey: String(pkg.directoryKey),
    };
  const value = await readGcAcquisitionTrace(
    ctx,
    folder.deviceId,
    folder.directoryKey,
    6000,
  );
  return {
    id: sample.id,
    label: sample.label,
    role,
    timeMin: value.timeMin as number[],
    signalPa: value.signalPa as number[],
    t0Min: Number(value.t0Min),
    tEndMin: Number(value.tEndMin),
    sourceSampleCount: Number(value.nPoints),
    representation: "Raw acquisition · peak-preserving display",
    peaks: [],
    raw: true,
    integrationOffRegions: workingIntegrationOffRegions(sample.parameters ?? {}),
  } satisfies GcWorkingTrace;
}
/** Read-only visual projection of the retained session, actual manifests and
 * original acquisitions. No drafts, collection saves or engine execution. */
export async function readWorkingGcEvidence(
  ctx: AppContext,
  actor: string,
  session: WorkingSession,
  window: { startMin?: number; endMin?: number } = {},
): Promise<GcWorkingEvidence> {
  const policy = gcReviewPolicy();
  const config = session.configuration as GcWorkingConfiguration,
    standard = await readWorkingStandard(ctx, actor, config),
    traces: GcWorkingTrace[] = [],
    diagnostics: Record<string, string> = {},
    artifactPins: Array<{ recordId: string; revision: string | undefined }> =
      [];
  const stdResult =
    session.selectedResults[WORKING_STANDARD_ID] ??
    (standard.source
      ? {
          measurementId: standard.source.target.recordId,
          analysisRunId: standard.source.analysisRun.recordId,
        }
      : undefined);
  const add = async (
    sample: WorkingSample,
    role: "standard" | "sample",
    result?: Record<string, unknown>,
  ) => {
    if (result)
      try {
        const read = await resultTrace(
          ctx,
          actor,
          result,
          sample.id,
          sample.label,
          role,
          {
            ...(window.startMin !== undefined
              ? {
                  startMin:
                    window.startMin -
                    (config.display?.shifts?.[sample.id] ?? 0),
                }
              : {}),
            ...(window.endMin !== undefined
              ? {
                  endMin:
                    window.endMin - (config.display?.shifts?.[sample.id] ?? 0),
                }
              : {}),
          },
        );
        traces.push(read.trace);
        artifactPins.push(...read.pins);
        if (
          !session.selectedResults[sample.id] &&
          session.previousResults?.[sample.id]
        )
          diagnostics[sample.id] =
            "Previous integration shown; current settings have no successful result yet.";
        return;
      } catch (error) {
        diagnostics[sample.id] = (error as Error).message;
      }
    try {
      traces.push(await rawTrace(ctx, actor, {
        ...sample, parameters: sample.parameters ?? standard.parameters,
      }, role));
    } catch (error) {
      diagnostics[sample.id] = (error as Error).message;
      traces.push({
        id: sample.id,
        label: sample.label,
        role,
        timeMin: [],
        signalPa: [],
        t0Min: 0,
        tEndMin: 1,
        sourceSampleCount: 0,
        representation: "unavailable",
        peaks: [],
        diagnostic: diagnostics[sample.id]!,
      });
    }
  };
  const stdSample: WorkingSample = {
    id: WORKING_STANDARD_ID,
    label: "Standard · " + standard.label,
    parameters: standard.parameters,
    source: config.standardSource?.source ?? {
      measurementId: standard.source!.target.recordId,
      analysisRunId: standard.source!.analysisRun.recordId,
    },
  };
  await add(
    stdSample,
    "standard",
    stdResult ?? session.previousResults?.[WORKING_STANDARD_ID],
  );
  // Bound decoding and storage pressure independently of the compute pool.
  for (let offset = 0; offset < config.samples.length; offset += 2)
    await Promise.all(
      config.samples.slice(offset, offset + 2).map((sample) =>
        add(
          sample,
          "sample",
          session.selectedResults[sample.id] ??
            session.previousResults?.[sample.id] ??
            (sample.source.analysisRunId
              ? {
                  measurementId: sample.source.measurementId,
                  analysisRunId: sample.source.analysisRunId,
                }
              : undefined),
        ),
      ),
    );
  const order = [WORKING_STANDARD_ID, ...config.samples.map((s) => s.id)];
  traces.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const standardRows = traces[0]!.peaks as unknown as Record<string, unknown>[],
    targets: GcWorkingTarget[] = [];
  const assignments = standard.assignments;
  for (const peak of traces[0]!.peaks) {
    const named = assignments.filter(
        (a) => Number(object(a.provenance).source_peak_label) === peak.peak,
      ),
      a = named.length === 1 ? named[0] : undefined;
    const compound = object(a?.compound_ref),
      group = object(a?.group),
      duplicate =
        a &&
        assignments.some(
          (other) =>
            other !== a &&
            ((compound.id && object(other.compound_ref).id === compound.id) ||
              (group.id && object(other.group).id === group.id)),
        );
    targets.push({
      standardPeak: peak.peak,
      label: String(a?.label ?? `Reference peak ${peak.peak}`),
      rtMin: peak.rt_min,
      rtWindowMin: finite(a?.rt_window_min)
        ? a.rt_window_min
        : Number(policy.schema.$defs.assignment.properties.rtWindowMin.default),
      supported: !duplicate,
      diagnostic: duplicate
        ? "This reference identity is duplicated."
        : a
          ? "Provisional measured retention-time correspondence."
          : "Unassigned reference peak; no compound identity asserted.",
      ...(group.id ? { group } : compound.id ? {compoundRef:compound} : {}),
    });
  }
  const samples = config.samples.map((sample) => ({
    id: sample.id,
    label: sample.label,
    state: traces.find((t) => t.id === sample.id)?.analysisRunId
      ? "ready"
      : "awaiting-integration",
    rows: (traces.find((t) => t.id === sample.id)?.peaks ??
      []) as unknown as Record<string, unknown>[],
    diagnostic: traces.find((t) => t.id === sample.id)?.analysisRunId
      ? ""
      : (diagnostics[sample.id] ?? ""),
  }));
  const context = { targets, standardRows, samples },
    selection = targets.map((t) => t.standardPeak),
    matches = suggestGcMatrixMatches(context, selection);
  for (const sample of config.samples)
    for (const override of sample.provisionalMatches ?? []) {
      const match = matches.find(
        (m) =>
          m.sampleId === sample.id && m.standardPeak === override.standardPeak,
      );
      if (match) Object.assign(match, override);
    }
  const matchDiagnostics = new Map<string, string>();
  for (const match of matches) {
    const sample = samples.find((s) => s.id === match.sampleId)!,
      target = targets.find((t) => t.standardPeak === match.standardPeak)!,
      peak = sample.rows.find((p) => p.peak === match.samplePeak);
    if (
      match.samplePeak !== null &&
      (!peak ||
        !target.supported ||
        !finite(peak.rt_min) ||
        target.rtMin === null ||
        (Math.abs(peak.rt_min - target.rtMin) > target.rtWindowMin + 1e-9 &&
          !match.reason?.trim()))
    ) {
      matchDiagnostics.set(
        match.sampleId + ":" + match.standardPeak,
        "The proposed match needs a valid measured peak and a reason outside the RT window.",
      );
      match.samplePeak = null;
    }
  }
  const duplicates = matches.filter(
    (m) =>
      m.samplePeak !== null &&
      matches.filter(
        (other) =>
          other.sampleId === m.sampleId && other.samplePeak === m.samplePeak,
      ).length > 1,
  );
  for (const match of duplicates) {
    matchDiagnostics.set(
      match.sampleId + ":" + match.standardPeak,
      "This sample peak is proposed for more than one reference peak. Resolve the overlap.",
    );
    match.samplePeak = null;
  }
  let matrix: GcWorkingEvidence["matrix"] = {
    columns: [
      {
        id: "standard-reference",
        label: "Standard",
        role: "standard-reference",
        denominator: null,
        diagnostic: "",
      },
      ...samples.map((s) => ({
        id: s.id,
        label: s.label,
        role: "sample",
        denominator: null,
        diagnostic: s.diagnostic,
      })),
    ],
    rows: [],
  };
  if (selection.length) {
    matrix = buildGcComparisonMatrix(context, selection, matches);
    for (const column of matrix.columns) {
      for (const row of matrix.rows) {
        const sample = config.samples.find((s) => s.id === column.id),
          cell = row.cells[column.id]!;
        const matchDiagnostic = matchDiagnostics.get(
          column.id + ":" + row.standardPeak,
        );
        if (matchDiagnostic) cell.diagnostic = matchDiagnostic;
        if (
          config.excludedStandardPeaks?.includes(row.standardPeak) ||
          (cell.peak !== null && sample?.excludedPeaks?.includes(cell.peak))
        ) {
          cell.state = "excluded";
          cell.diagnostic =
            "Excluded from this calculation; raw evidence is retained.";
          cell.selected_area_percent = null;
        }
      }
      const included = matrix.rows.filter(
          (r) => r.cells[column.id]!.state !== "excluded",
        ),
        sum =
          included.length &&
          included.every(
            (r) =>
              r.cells[column.id]!.state === "matched" &&
              r.cells[column.id]!.area_pa_min !== null,
          )
            ? included.reduce((n, r) => n + r.cells[column.id]!.area_pa_min!, 0)
            : null;
      column.denominator = sum !== null && sum > 0 ? sum : null;
      for (const row of matrix.rows) {
        const cell = row.cells[column.id]!;
        cell.selected_area_percent =
          cell.state !== "excluded" &&
          column.denominator !== null &&
          cell.area_pa_min !== null
            ? (100 * cell.area_pa_min) / column.denominator
            : null;
      }
    }
  }
  // Parallel readers may finish in either order. Evidence identity must not
  // change merely because an artifact was quicker to read on this request.
  artifactPins.sort(
    (a, b) =>
      a.recordId.localeCompare(b.recordId) ||
      String(a.revision).localeCompare(String(b.revision)),
  );
  const matrixPolicy = gcMatrixPolicy(),
    presentation = {
      defaultMetric: matrixPolicy.workingDefaultMetric,
      metrics: matrixPolicy.metrics,
    };
  const evidenceHash = contentHash({
    presentation,
    version: session.version,
    configuration: config,
    selectedResults: session.selectedResults,
    previousResults: session.previousResults ?? {},
    artifactPins,
    matrix,
    matches,
  });
  return {
    presentation,
    sessionId: session.id,
    version: session.version,
    checkpoint: session.checkpoint,
    evidenceHash,
    artifactPins,
    standardStatus: standard.status,
    traces,
    targets,
    matches,
    matrix,
    diagnostics,
    unavailable: standard.unavailable.map((v) => ({
      label: String(v.label),
      reason: String(v.reason),
    })),
    parameterSchema: policy.schema.$defs.parameters,
  };
}
