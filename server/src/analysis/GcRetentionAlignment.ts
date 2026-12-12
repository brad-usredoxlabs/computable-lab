/** Two-anchor affine retention-time alignment between a GC standard and one
 * sample. Pure mathematics plus record validation: no I/O, no policy. The
 * measured peak tables are never rewritten; an alignment is a reversible
 * display/provisional-matching projection with its anchors, measured RTs and
 * provenance retained on the working sample. */

export const GC_RETENTION_ALIGNMENT_ALGORITHM = {
  id: "gc-retention-affine-two-anchor",
  version: 1,
} as const;

export interface GcRetentionAnchor {
  /** 1-based identity of the measured standard peak used as an anchor. */
  standardPeak: number;
  /** 1-based identity of the measured sample peak paired with it. */
  samplePeak: number;
  /** Measured standard retention time at the anchor, minutes. */
  standardRtMin: number;
  /** Measured sample retention time at the anchor, minutes. */
  sampleRtMin: number;
}

/** f(r) = slope·r + intercept maps standard minutes onto sample minutes. */
export interface GcRetentionTransform {
  slope: number;
  intercept: number;
}

export interface GcRetentionAlignmentRecord {
  algorithm: { id: string; version: number };
  transform: GcRetentionTransform;
  /** Scientific application requires two reviewed pairs; one pair is a
   * preview-only translation and is never retained as a record. */
  anchors: [GcRetentionAnchor, GcRetentionAnchor];
  /** Bracket policy (M4): targets inside the anchor bracket are matched
   * against the alignment expectation; targets outside the bracket keep the
   * ordinary native-RT matching rule and are labelled with that basis. */
  bracketPolicy?: {
    minStandardRtMin: number;
    maxStandardRtMin: number;
    outsideBracket: "native-standard-rt";
  };
  /** ISO timestamp of the scientist's apply step. */
  appliedAt: string;
  /** Pin of the annotated standard the alignment was derived from, when one
   * exists; provisional-standard alignments keep only the config-level source. */
  standardRef?: Record<string, unknown>;
  /** Peak-table provenance the scientist's anchors were drawn from. Provenance
   * only: drift checks revalidate the anchors against the current measured
   * tables on every read; these pins record which tables were authorized. */
  sourcePins?: {
    standardPeakTable: { id: string; revision?: string };
    samplePeakTable: { id: string; revision?: string };
  };
}

export class GcRetentionAlignmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GcRetentionAlignmentError";
  }
}

const finite = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** f maps standard retention time onto sample retention time. */
export const retentionForward = (
  transform: GcRetentionTransform,
  standardRtMin: number,
) => transform.slope * standardRtMin + transform.intercept;

/** The exact inverse: sample minutes back onto the standard axis. */
export const retentionInverse = (
  transform: GcRetentionTransform,
  sampleRtMin: number,
) => (sampleRtMin - transform.intercept) / transform.slope;

export const retentionScalePercent = (transform: GcRetentionTransform) =>
  100 * (transform.slope - 1);

/** Sampling interval implied by a trace's declared axis. This is the finest
 * time separation the measurement can actually distinguish. */
export function retentionResolutionMin(trace: {
  t0Min: number;
  tEndMin: number;
  sourceSampleCount: number;
}): number | null {
  const span = trace.tEndMin - trace.t0Min;
  if (
    !finite(span) ||
    span <= 0 ||
    !finite(trace.sourceSampleCount) ||
    trace.sourceSampleCount < 2
  )
    return null;
  const step = span / (trace.sourceSampleCount - 1);
  return Number.isFinite(step) && step > 0 ? step : null;
}

/** Derive the alignment from one or two measured peak pairs. Input pairs may
 * be given in either order; the later standard anchor is normalised to second.
 * Throws {@link GcRetentionAlignmentError} for anything that cannot define an
 * invertible physical time mapping. */
export function retentionTransformFromAnchors(
  pairs: Array<{
    standardPeak: number;
    samplePeak: number;
    standardRtMin: number;
    sampleRtMin: number;
  }>,
  options: { resolutionMin?: number | null } = {},
): Omit<GcRetentionAlignmentRecord, "appliedAt" | "standardRef"> {
  if (!Array.isArray(pairs) || pairs.length < 1 || pairs.length > 2)
    throw new GcRetentionAlignmentError(
      "Select one or two measured peak pairs to align.",
    );
  const anchors = pairs.map((pair, index) => {
    const at = `Anchor ${index + 1}`;
    if (
      !Number.isInteger(pair.standardPeak) ||
      pair.standardPeak < 1 ||
      !Number.isInteger(pair.samplePeak) ||
      pair.samplePeak < 1
    )
      throw new GcRetentionAlignmentError(
        `${at} must reference one measured standard peak and one measured sample peak.`,
      );
    if (!finite(pair.standardRtMin) || !finite(pair.sampleRtMin))
      throw new GcRetentionAlignmentError(
        `${at} has a retention time the measurement does not report.`,
      );
    return { ...pair };
  });
  if (anchors[0]!.samplePeak === anchors[1]?.samplePeak)
    throw new GcRetentionAlignmentError(
      "The two anchors need two distinct measured sample peaks.",
    );
  if (anchors[0]!.standardPeak === anchors[1]?.standardPeak)
    throw new GcRetentionAlignmentError(
      "The two anchors need two distinct measured standard peaks.",
    );
  anchors.sort((a, b) => a.standardRtMin - b.standardRtMin);
  const first = anchors[0]!,
    second = anchors[1];
  let slope: number;
  if (!second) {
    // One pair can only translate; the retention scale stays measured.
    slope = 1;
  } else {
    const span = second.standardRtMin - first.standardRtMin;
    if (span === 0)
      throw new GcRetentionAlignmentError(
        "The two standard anchors share one retention time; a scale needs two separated anchors.",
      );
    const resolution = options.resolutionMin;
    if (finite(resolution) && resolution! > 0 && Math.abs(span) < resolution!)
      throw new GcRetentionAlignmentError(
        `The anchors are closer together (${Math.abs(span)} min) than the measurement's retention-time resolution (${resolution} min); the scale would be noise.`,
      );
    const sampleSpan = second.sampleRtMin - first.sampleRtMin;
    if (sampleSpan === 0)
      throw new GcRetentionAlignmentError(
        "The two sample anchors coincide; retention order cannot invert between standard and sample.",
      );
    if (Math.sign(span) !== Math.sign(sampleSpan))
      throw new GcRetentionAlignmentError(
        "The two anchors cross between the standard and the sample; retention order cannot invert.",
      );
    slope = sampleSpan / span;
  }
  if (!finite(slope) || slope <= 0)
    throw new GcRetentionAlignmentError(
      "The measured anchors do not define an invertible retention-time mapping.",
    );
  const intercept = first.sampleRtMin - slope * first.standardRtMin;
  if (!finite(intercept))
    throw new GcRetentionAlignmentError(
      "The measured anchors do not define a finite retention-time mapping.",
    );
  return {
    algorithm: { ...GC_RETENTION_ALIGNMENT_ALGORITHM },
    transform: { slope, intercept },
    anchors: (anchors.length === 1
      ? [anchors[0]!]
      : [anchors[0]!, anchors[1]!]) as GcRetentionAlignmentRecord["anchors"],
  };
}

/** The anchor bracket on the standard axis: the span between the two reviewed
 * standard anchors. Targets inside it are matched through the alignment;
 * targets outside keep the native-RT rule. Derived from the anchors, so a
 * stored bracket policy can only ever describe the same span. */
export function retentionAlignmentBracket(alignment: {
  anchors: Array<{ standardRtMin: number }>;
}): { minStandardRtMin: number; maxStandardRtMin: number } {
  const rts = alignment.anchors.map((anchor) => anchor.standardRtMin);
  return {
    minStandardRtMin: Math.min(...rts),
    maxStandardRtMin: Math.max(...rts),
  };
}

/** True when a standard retention time falls inside the alignment bracket
 * (inclusive; the tolerance absorbs float noise only). */
export function retentionInAlignmentBracket(
  alignment: { anchors: Array<{ standardRtMin: number }> },
  standardRtMin: number,
): boolean {
  const { minStandardRtMin, maxStandardRtMin } =
    retentionAlignmentBracket(alignment);
  return (
    standardRtMin >= minStandardRtMin - 1e-9 &&
    standardRtMin <= maxStandardRtMin + 1e-9
  );
}

/** Validate an alignment carried by a working configuration. Returns null when
 * the record is structurally sound; otherwise a human-readable reason. */
export function retentionAlignmentProblem(alignment: unknown): string | null {
  if (typeof alignment !== "object" || alignment === null)
    return "The retained alignment is not a record.";
  const value = alignment as Record<string, unknown>;
  const algorithm = value.algorithm as Record<string, unknown> | undefined;
  if (
    !algorithm ||
    algorithm.id !== GC_RETENTION_ALIGNMENT_ALGORITHM.id ||
    algorithm.version !== GC_RETENTION_ALIGNMENT_ALGORITHM.version
  )
    return "The retained alignment uses an unsupported algorithm.";
  const transform = value.transform as Record<string, unknown> | undefined;
  if (
    !transform ||
    !finite(transform.slope) ||
    transform.slope <= 0 ||
    !finite(transform.intercept)
  )
    return "The retained alignment does not define an invertible mapping.";
  const anchors = value.anchors;
  if (!Array.isArray(anchors) || anchors.length !== 2)
    return "The retained alignment requires two reviewed peak pairs; one pair is a preview-only translation.";
  const pairs: Array<{
    standardPeak: number;
    samplePeak: number;
    standardRtMin: number;
    sampleRtMin: number;
  }> = anchors.map((anchor) => {
    const a = anchor as Record<string, unknown>;
    return {
      standardPeak: a.standardPeak as number,
      samplePeak: a.samplePeak as number,
      standardRtMin: a.standardRtMin as number,
      sampleRtMin: a.sampleRtMin as number,
    };
  });
  if (
    pairs.some(
      (p) =>
        !Number.isInteger(p.standardPeak) ||
        p.standardPeak < 1 ||
        !Number.isInteger(p.samplePeak) ||
        p.samplePeak < 1 ||
        !finite(p.standardRtMin) ||
        !finite(p.sampleRtMin),
    )
  )
    return "The retained alignment references peaks or times the measurement does not report.";
  if (typeof value.appliedAt !== "string" || !value.appliedAt)
    return "The retained alignment has no apply timestamp.";
  const pins = value.sourcePins as Record<string, unknown> | undefined;
  if (pins !== undefined)
    for (const key of ["standardPeakTable", "samplePeakTable"]) {
      const pin = pins[key] as Record<string, unknown> | undefined;
      if (!pin || typeof pin.id !== "string" || !pin.id)
        return "The retained alignment does not pin its source peak tables.";
    }
  const bracket = value.bracketPolicy as Record<string, unknown> | undefined;
  if (bracket !== undefined) {
    if (
      !finite(bracket.minStandardRtMin) ||
      !finite(bracket.maxStandardRtMin) ||
      bracket.outsideBracket !== "native-standard-rt"
    )
      return "The retained alignment carries an invalid bracket policy.";
    const derived = retentionAlignmentBracket({
      anchors: anchors as GcRetentionAnchor[],
    });
    if (
      Math.abs(bracket.minStandardRtMin - derived.minStandardRtMin) > 1e-9 ||
      Math.abs(bracket.maxStandardRtMin - derived.maxStandardRtMin) > 1e-9
    )
      return "The retained alignment's bracket policy does not match its anchors.";
  }
  try {
    const derived = retentionTransformFromAnchors(pairs);
    if (
      derived.transform.slope !== transform.slope ||
      derived.transform.intercept !== transform.intercept
    )
      return "The retained alignment does not match its own measured anchors.";
  } catch (error) {
    return (error as Error).message;
  }
  return null;
}

/** Drift check: every anchor must still match the measured peak tables, and a
 * pinned peak table must still be the current one (id and, when both are
 * known, revision). The alignment is disabled (never silently re-derived) when
 * the source moved or was replaced, even if the anchor RTs coincidentally
 * landed on the same times. */
export function retentionAlignmentDrift(
  alignment: GcRetentionAlignmentRecord,
  standardPeaks: Array<{ peak: number; rt_min: number }>,
  samplePeaks: Array<{ peak: number; rt_min: number }>,
  current?: {
    standardArtifactId?: string | null | undefined;
    sampleArtifactId?: string | null | undefined;
    standardRevision?: string | undefined;
    sampleRevision?: string | undefined;
  },
): string | null {
  const pins = alignment.sourcePins;
  if (pins && current) {
    if (current.standardArtifactId == null || current.sampleArtifactId == null)
      return "The alignment's source peak tables are no longer readable.";
    if (pins.standardPeakTable.id !== current.standardArtifactId)
      return `The standard peak table was replaced (${pins.standardPeakTable.id} → ${current.standardArtifactId}); the alignment pairing is no longer valid.`;
    if (pins.samplePeakTable.id !== current.sampleArtifactId)
      return `The sample peak table was replaced (${pins.samplePeakTable.id} → ${current.sampleArtifactId}); the alignment pairing is no longer valid.`;
    if (
      pins.standardPeakTable.revision !== undefined &&
      current.standardRevision !== undefined &&
      pins.standardPeakTable.revision !== current.standardRevision
    )
      return `The standard peak table revision changed (${pins.standardPeakTable.revision} → ${current.standardRevision}); the alignment pairing is no longer valid.`;
    if (
      pins.samplePeakTable.revision !== undefined &&
      current.sampleRevision !== undefined &&
      pins.samplePeakTable.revision !== current.sampleRevision
    )
      return `The sample peak table revision changed (${pins.samplePeakTable.revision} → ${current.sampleRevision}); the alignment pairing is no longer valid.`;
  }
  for (const anchor of alignment.anchors) {
    const standard = standardPeaks.find((p) => p.peak === anchor.standardPeak),
      sample = samplePeaks.find((p) => p.peak === anchor.samplePeak);
    if (!standard || !finite(standard.rt_min))
      return `Standard peak ${anchor.standardPeak} is no longer a measured peak of the standard integration.`;
    if (Math.abs(standard.rt_min - anchor.standardRtMin) > 1e-9)
      return `Standard peak ${anchor.standardPeak} moved from ${anchor.standardRtMin} to ${standard.rt_min} min.`;
    if (!sample || !finite(sample.rt_min))
      return `Sample peak ${anchor.samplePeak} is no longer a measured peak of this sample.`;
    if (Math.abs(sample.rt_min - anchor.sampleRtMin) > 1e-9)
      return `Sample peak ${anchor.samplePeak} moved from ${anchor.sampleRtMin} to ${sample.rt_min} min.`;
  }
  return null;
}