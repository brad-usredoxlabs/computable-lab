import type {ReadContext} from "../readContext.js";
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
  type GcExpectedTimes,
  type GcNativeBasis,
} from "./GcComparison.js";
import {
  retentionAlignmentDrift,
  retentionAlignmentProblem,
  retentionForward,
  retentionInAlignmentBracket,
} from "./GcRetentionAlignment.js";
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
  ctx: ReadContext,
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
    source, trace,
    pins: [source.analysisRun, ...Object.values(source.artifacts)].map((r) => ({
      recordId: r.recordId,
      revision: token(r),
    })),
  };
}
async function rawTrace(
  ctx: ReadContext,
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
  ctx: ReadContext,
  actor: string,
  session: WorkingSession,
  window: {
    startMin?: number;
    endMin?: number;
    refStartMin?: number;
    refEndMin?: number;
  } = {},
): Promise<GcWorkingEvidence> {
  return (await inspectWorkingGcEvidence(ctx, actor, session, window)).evidence;
}

export async function inspectWorkingGcEvidence(
  ctx: ReadContext,
  actor: string,
  session: WorkingSession,
  window: {
    startMin?: number;
    endMin?: number;
    refStartMin?: number;
    refEndMin?: number;
  } = {},
) {
  const measured: { standard?: Awaited<ReturnType<typeof gcWorkingResult>> } = {};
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
        // The reference overlay draws the standard through the alignment of
        // the focused sample. The analyzer sends that trace's native window
        // as refStartMin/refEndMin (already inverse-mapped through the
        // alignment and its display shift) so a zoomed read stays aligned.
        // Sample traces keep the shift-only inversion below.
        const reference =
            role === "standard" &&
            (window.refStartMin !== undefined ||
              window.refEndMin !== undefined),
          startMin = reference
            ? window.refStartMin
            : window.startMin !== undefined
              ? window.startMin - (config.display?.shifts?.[sample.id] ?? 0)
              : undefined,
          endMin = reference
            ? window.refEndMin
            : window.endMin !== undefined
              ? window.endMin - (config.display?.shifts?.[sample.id] ?? 0)
              : undefined;
        const read = await resultTrace(
          ctx,
          actor,
          result,
          sample.id,
          sample.label,
          role,
          {
            ...(startMin !== undefined ? { startMin } : {}),
            ...(endMin !== undefined ? { endMin } : {}),
          },
        );
        if (role === "standard") measured.standard = read.source;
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
  // Validate fits against their own measured landmarks before using one as
  // the adjusted standard for the other samples in this comparison.
  const alignmentDiagnostics: Record<string, string> = {},
    alignmentSources: Record<string, string> = {},
    expectedRts: GcExpectedTimes = {},
    nativeBasis: GcNativeBasis = {};
  let sharedSource: WorkingSample | undefined;
  for (const sample of config.samples) {
    const alignment = sample.alignment;
    if (!alignment) continue;
    const trace = traces.find((t) => t.id === sample.id),
      standardTrace = traces[0]!,
      ready = Boolean(trace?.analysisRunId),
      revisionOf = (artifactId: string | undefined) =>
        artifactId === undefined
          ? undefined
          : artifactPins.find((p) => p.recordId === artifactId)?.revision;
    const differentStandard = alignment.standardRef &&
      (alignment.standardRef.id !== config.standardRef?.id ||
       object(alignment.standardRef.revisionRef).id !== object(config.standardRef?.revisionRef).id);
    const problem = !ready ? "This sample has no successful integration." :
      diagnostics[WORKING_STANDARD_ID] || diagnostics[sample.id] ||
      (differentStandard ? "The annotated standard has changed." : retentionAlignmentProblem(alignment)) ||
      retentionAlignmentDrift(alignment, standardTrace.peaks, trace!.peaks, {
        standardArtifactId: standardTrace.peakArtifactId ?? null,
        sampleArtifactId: trace!.peakArtifactId ?? null,
        standardRevision: revisionOf(standardTrace.peakArtifactId),
        sampleRevision: revisionOf(trace!.peakArtifactId),
      });
    if (problem) {
      alignmentDiagnostics[sample.id] = problem;
      continue;
    }
    if (!sharedSource || alignment.appliedAt > sharedSource.alignment!.appliedAt)
      sharedSource = sample;
  }
  for (const sample of config.samples) {
    if (alignmentDiagnostics[sample.id] || diagnostics[sample.id] ||
        !traces.find(t => t.id === sample.id)?.analysisRunId) continue;
    const source = sample.alignment ? sample : sharedSource;
    const alignment = source?.alignment;
    if (!source || !alignment) continue;
    alignmentSources[sample.id] = source.id;
    for (const target of targets) {
      if (target.rtMin === null) continue;
      if (retentionInAlignmentBracket(alignment, target.rtMin))
        expectedRts[sample.id + ":" + target.standardPeak] = retentionForward(
          alignment.transform,
          target.rtMin,
        );
      else nativeBasis[sample.id + ":" + target.standardPeak] = true;
    }
  }
  const context = { targets, standardRows, samples },
    selection = targets.map((t) => t.standardPeak),
    matches = suggestGcMatrixMatches(context, selection, expectedRts),
    reviewed = new Set<(typeof matches)[number]>();
  for (const sample of config.samples)
    for (const override of sample.provisionalMatches ?? []) {
      const match = matches.find(
        (m) =>
          m.sampleId === sample.id && m.standardPeak === override.standardPeak,
      );
      if (!match) continue;
      // An unreasoned blank in an older working table can be reconsidered
      // against the adjusted standard. A reviewed decision to hold it stays.
      if (override.samplePeak === null && !override.reason?.trim() &&
          expectedRts[sample.id + ":" + override.standardPeak] !== undefined) continue;
      Object.assign(match, override);
      reviewed.add(match);
    }
  const matchDiagnostics = new Map<string, string>();
  for (const match of matches) {
    const sample = samples.find((s) => s.id === match.sampleId)!,
      target = targets.find((t) => t.standardPeak === match.standardPeak)!,
      peak = sample.rows.find((p) => p.peak === match.samplePeak),
      key = match.sampleId + ":" + match.standardPeak;
    // A valid reviewed native-RT assignment in a sibling sample keeps its
    // original basis when the shared standard moves away from it.
    if (reviewed.has(match) && !match.reason?.trim() && finite(peak?.rt_min) &&
        target.rtMin !== null && expectedRts[key] !== undefined &&
        alignmentSources[sample.id] !== sample.id &&
        Math.abs(peak.rt_min - expectedRts[key]!) > target.rtWindowMin + 1e-9 &&
        Math.abs(peak.rt_min - target.rtMin) <= target.rtWindowMin + 1e-9) {
      delete expectedRts[key];
      nativeBasis[key] = true;
      matchDiagnostics.set(key, "Retained the reviewed peak within its native standard RT window.");
    }
    const expected = expectedRts[key] ?? target.rtMin;
    if (
      match.samplePeak !== null &&
      (!peak ||
        !target.supported ||
        !finite(peak.rt_min) ||
        expected === null ||
        (Math.abs(peak.rt_min - expected) > target.rtWindowMin + 1e-9 &&
          !match.reason?.trim()))
    ) {
      matchDiagnostics.set(
        match.sampleId + ":" + match.standardPeak,
        "The proposed match needs a valid measured peak and a reason outside the RT window.",
      );
      match.samplePeak = null;
    }
  }
  const reviewedPeaks = new Set([...reviewed].filter(m => m.samplePeak !== null).map(m => m.sampleId + ":" + m.samplePeak));
  // A suggestion must not displace a reviewed assignment to the same peak.
  for (const match of matches) {
    if (match.samplePeak === null || reviewed.has(match) || !reviewedPeaks.has(match.sampleId + ":" + match.samplePeak)) continue;
    matchDiagnostics.set(match.sampleId + ":" + match.standardPeak, "The candidate peak already has a reviewed assignment.");
    match.samplePeak = null;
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
    matrix = buildGcComparisonMatrix(
      context,
      selection,
      matches,
      expectedRts,
      nativeBasis,
    );
    for (const column of matrix.columns) {
      for (const row of matrix.rows) {
        const sample = config.samples.find((s) => s.id === column.id),
          cell = row.cells[column.id]!;
        const matchDiagnostic = matchDiagnostics.get(
          column.id + ":" + row.standardPeak,
        );
        if (matchDiagnostic) cell.diagnostic = matchDiagnostic;
        const source = alignmentSources[column.id];
        if (source && source !== column.id && expectedRts[column.id + ":" + row.standardPeak] !== undefined) {
          cell.alignmentSourceSampleId = source;
          const label = config.samples.find(s => s.id === source)!.label;
          cell.diagnostic = [cell.diagnostic, `Standard alignment from ${label}.`].filter(Boolean).join(" ");
        }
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
      const cells = matrix.rows.map(row => row.cells[column.id]!);
      const included = cells.filter(cell => cell.state !== "excluded");
      const matched = included.filter(cell => cell.state === "matched" && cell.area_pa_min !== null);
      const total = matched.reduce((sum, cell) => sum + cell.area_pa_min!, 0);
      column.matchedAreaTotal = Number.isFinite(total) && total > 0 ? total : null;
      column.denominator = matched.length === included.length ? column.matchedAreaTotal : null;
      for (const cell of cells) {
        cell.matched_area_percent = cell.state === "matched" && cell.area_pa_min !== null && column.matchedAreaTotal !== null
          ? 100 * (cell.area_pa_min / column.matchedAreaTotal) : null;
        cell.selected_area_percent = column.denominator !== null && cell.state === "matched" && cell.area_pa_min !== null
          ? (100 * cell.area_pa_min) / column.denominator : null;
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
  const matrixPolicy = gcMatrixPolicy('working'),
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
  const evidence: GcWorkingEvidence = {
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
    alignmentSources,
    ...(Object.keys(alignmentDiagnostics).length
      ? { alignmentDiagnostics }
      : {}),
    unavailable: standard.unavailable.map((v) => ({
      label: String(v.label),
      reason: String(v.reason),
    })),
    parameterSchema: policy.schema.$defs.parameters,
  };
  return {evidence, standard, result: measured.standard};
}
