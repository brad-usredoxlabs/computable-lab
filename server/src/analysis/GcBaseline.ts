/**
 * GcBaseline — pure, I/O-free baseline inspection and apply/undo domain math
 * for working GC analyses (same pattern as GcRetentionAlignment: no schema
 * I/O, no engine calls, no record access).
 *
 * Principles honoured here:
 *  - A missing saved baseline is EXPLAINED, never synthesised as zeros
 *    (principle 9; surface design: never manufacture values).
 *  - Signed residuals are computed at the shared native sample points, so
 *    display downsampling can never invent or hide residual structure.
 *  - Apply candidates are keyed by everything that determines their meaning
 *    (sample, source revision, engine, library versions, method, effective
 *    settings, masks); a candidate whose key no longer matches is stale and
 *    is rejected — never silently applied over newer inputs.
 *  - Apply planning is deterministic and idempotent per candidate: retries
 *    cannot duplicate or partially apply a reviewed correction.
 *  - Undo restores the exact prior integration state; nothing is destroyed
 *    by an apply.
 */
export type GcBaselineViewMode =
  | "original"
  | "original-plus-baseline"
  | "corrected";

/** A trace carries an explicit availability marker instead of a fabricated
 * baseline when no saved estimate exists. */
export interface BaselineAvailability {
  available: boolean;
  /** Named reason the baseline is unavailable. Always present when
   * `available` is false — never a silent empty array. */
  reason?: string;
}

export interface BaselineTraceLike {
  baseline?: number[];
  baselineUnavailable?: string;
  raw?: boolean;
}

export function baselineAvailability(
  trace: BaselineTraceLike | undefined,
): BaselineAvailability {
  if (!trace)
    return { available: false, reason: "The trace is unavailable." };
  if (trace.baseline && trace.baseline.length)
    return { available: true };
  return {
    available: false,
    reason:
      trace.baselineUnavailable ??
      (trace.raw
        ? "Raw acquisitions carry no saved integration baseline."
        : "The saved integration's signal artifact does not carry a baseline estimate."),
  };
}

/**
 * Signed residual at the shared sample points: values − baseline, in signal
 * units. Both series are measured on the SAME native envelope grid (the
 * server emits baseline at exactly the selected signal indices), so the
 * residual is exact at those points and never resampled or invented.
 */
export function baselineResidual(
  values: number[],
  baseline: number[],
): number[] {
  if (values.length !== baseline.length)
    throw new Error(
      "The baseline does not share the signal's sample grid — a residual over mismatched grids would be fabricated.",
    );
  return values.map((value, i) => value - baseline[i]!);
}

export interface BaselineViewSeries {
  mode: GcBaselineViewMode;
  /** Primary drawn series (signal units). */
  primary: number[];
  /** Secondary series when the view declares one (the baseline itself). */
  secondary?: number[];
  /** Signed residual when the view declares one. */
  residual?: number[];
  available: boolean;
  reason?: string;
}

/**
 * Build the view series for one trace. `original` is always available;
 * baseline views degrade to the original plus an explicit reason when no
 * saved baseline exists — they never draw a zero line.
 */
export function baselineViewSeries(
  trace: { timeMin: number[]; signalPa: number[]; baseline?: number[]; baselineUnavailable?: string; raw?: boolean },
  mode: GcBaselineViewMode,
): BaselineViewSeries {
  const availability = baselineAvailability(trace);
  if (mode === "original" || !availability.available)
    return {
      mode: "original",
      primary: trace.signalPa,
      available: availability.available,
      ...(availability.reason ? { reason: availability.reason } : {}),
    };
  const baseline = trace.baseline!;
  const residual = baselineResidual(trace.signalPa, baseline);
  if (mode === "original-plus-baseline")
    return {
      mode,
      primary: trace.signalPa,
      secondary: baseline,
      residual,
      available: true,
    };
  return { mode, primary: residual, secondary: baseline, residual, available: true };
}

/**
 * Trapezoid of max(signal − baseline, 0) over the declared window — the
 * same area semantics the engine declares for integrated area, used here
 * only for the preview's quantitative comparison. Null in/out is never
 * fabricated: a mismatched grid throws.
 */
export function integratedAreaAbove(
  timeMin: number[],
  values: number[],
  baseline: number[] | null,
): number | null {
  if (values.length !== timeMin.length)
    throw new Error("The signal grid is inconsistent.");
  if (baseline && baseline.length !== values.length)
    throw new Error("The baseline does not share the signal's sample grid.");
  let total = 0;
  for (let i = 0; i < values.length - 1; i++) {
    const lo = Math.max(values[i]! - (baseline?.[i] ?? 0), 0),
      hi = Math.max(values[i + 1]! - (baseline?.[i + 1] ?? 0), 0);
    total += (0.5 * (lo + hi) * (timeMin[i + 1]! - timeMin[i]!)) as number;
  }
  return Number.isFinite(total) ? total : null;
}

// ---------------------------------------------------------------------------
// Apply / undo domain (M3): candidate identity, staleness, idempotent
// planning and undo restoration. Pure functions over declared inputs.
// ---------------------------------------------------------------------------
export interface GcBaselineCandidateKeyInput {
  sampleId: string;
  /** Source/analysis revision the candidate was fitted against. */
  sourceRevision: string;
  engine: string;
  /** The engine version that ACTUALLY produced the peak table, as reported
   * by the executor from the engine's own diagnostics. The candidate key
   * must never claim an engine identity the result does not carry. */
  engineVersion?: string;
  libraryVersions: Record<string, string>;
  method: string;
  /** Effective (declared + translated) fit settings. */
  settings: Record<string, unknown>;
  /** Declared integration-off masks in minutes. */
  masks: Array<{ startMin: number; endMin: number | null }>;
}

/** Deterministic candidate identity: two candidates share a key only when
 * every scientifically meaningful input is identical. */
export function baselineCandidateKey(input: GcBaselineCandidateKeyInput): string {
  const stable = JSON.stringify([
    input.sampleId,
    input.sourceRevision,
    input.engine,
    input.engineVersion ?? null,
    Object.entries(input.libraryVersions).sort(),
    input.method,
    input.settings,
    input.masks,
  ]);
  // FNV-1a over the canonical JSON — identity, not cryptography.
  let hash = 2166136261;
  for (let i = 0; i < stable.length; i++) {
    hash ^= stable.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return "GCBASE-" + (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

export interface GcBaselineCandidate extends GcBaselineCandidateKeyInput {
  key: string;
  createdAt: string;
}

/** A candidate is stale when the source it was fitted against is no longer
 * the current source revision. Stale candidates are rejected by name; they
 * are never applied over newer inputs. */
export function baselineCandidateStaleness(
  candidate: GcBaselineCandidate,
  currentSourceRevision: string | undefined,
): string | null {
  if (currentSourceRevision === undefined)
    return "The current source revision is unknown; the candidate cannot be verified.";
  if (candidate.sourceRevision !== currentSourceRevision)
    return "This preview was fitted against an older source revision. Re-run the preview before applying.";
  return null;
}

export interface GcBaselineApplyPlanEntry {
  sampleId: string;
  candidateKey: string;
}

/**
 * Deterministic, idempotent apply plan: one entry per sample, duplicates
 * (same sample applied twice in one batch) collapse to the last reviewed
 * candidate, and a sample without a candidate is rejected by name rather
 * than silently skipped or half-applied.
 */
export function planGcBaselineApply(
  candidates: GcBaselineCandidate[],
  requestedSampleIds: string[],
  currentRevisions: Record<string, string | undefined>,
): { plan: GcBaselineApplyPlanEntry[]; rejections: Array<{ sampleId: string; reason: string }> } {
  const plan: GcBaselineApplyPlanEntry[] = [];
  const rejections: Array<{ sampleId: string; reason: string }> = [];
  const bySample = new Map<string, GcBaselineCandidate>();
  for (const candidate of candidates) bySample.set(candidate.sampleId, candidate);
  for (const sampleId of requestedSampleIds) {
    const candidate = bySample.get(sampleId);
    if (!candidate) {
      rejections.push({ sampleId, reason: "No reviewed baseline candidate exists for this sample." });
      continue;
    }
    const stale = baselineCandidateStaleness(candidate, currentRevisions[sampleId]);
    if (stale) {
      rejections.push({ sampleId, reason: stale });
      continue;
    }
    // Idempotent: a repeated request for the same sample replaces the entry
    // with the same reviewed candidate — never appends a duplicate.
    const existing = plan.findIndex((entry) => entry.sampleId === sampleId);
    const entry: GcBaselineApplyPlanEntry = { sampleId, candidateKey: candidate.key };
    if (existing >= 0) plan[existing] = entry;
    else plan.push(entry);
  }
  return { plan, rejections };
}

/**
 * Undo record: the exact prior integration state for the affected samples.
 * Restore is total for the fields it declares — the prior selected results
 * are put back verbatim, and the baseline provenance is removed only for
 * samples in the undo set. Compatibility with manual decisions: exclusions,
 * provisional matches and alignment live on the working configuration, which
 * an undo never rewrites — they survive an apply and an undo untouched.
 */
export interface GcBaselineUndoRecord {
  appliedAt: string;
  samples: Array<{
    sampleId: string;
    candidateKey: string;
    priorResult: Record<string, unknown> | null;
    baselineMethod: Record<string, unknown>;
  }>;
}

export function restoreGcBaselineUndo(
  undo: GcBaselineUndoRecord,
  current: {
    selectedResults: Record<string, Record<string, unknown>>;
    baselineMethods?: Record<string, Record<string, unknown>>;
  },
): {
  selectedResults: Record<string, Record<string, unknown>>;
  baselineMethods?: Record<string, Record<string, unknown>>;
} {
  const selectedResults = { ...current.selectedResults };
  const baselineMethods = current.baselineMethods
    ? { ...current.baselineMethods }
    : undefined;
  for (const entry of undo.samples) {
    if (entry.priorResult === null) delete selectedResults[entry.sampleId];
    else selectedResults[entry.sampleId] = entry.priorResult;
    if (baselineMethods) delete baselineMethods[entry.sampleId];
  }
  return {
    selectedResults,
    ...(baselineMethods ? { baselineMethods } : {}),
  };
}