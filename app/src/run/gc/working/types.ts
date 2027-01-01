export type {
  GcWorkingConfiguration,
  WorkingSample,
  GcWorkingSource,
  GcWorkingEvidence,
  GcWorkingTrace,
  GcWorkingCell,
  GcWorkingPeak,
} from "../../../../../server/src/analysis/GcWorkingTypes";
// The baseline inspection/view/apply-undo domain math is a pure, I/O-free
// module shared by the native owner and the visual analyzer (same pattern as
// the retention alignment above). No engine calls, no record access.
export {
  baselineAvailability,
  baselineCandidateKey,
  baselineCandidateStaleness,
  baselineResidual,
  baselineViewSeries,
  integratedAreaAbove,
  planGcBaselineApply,
  restoreGcBaselineUndo,
} from "../../../../../server/src/analysis/GcBaseline";
export type {
  BaselineAvailability,
  BaselineViewSeries,
  GcBaselineApplyPlanEntry,
  GcBaselineCandidate,
  GcBaselineCandidateKeyInput,
  GcBaselineUndoRecord,
  GcBaselineViewMode,
} from "../../../../../server/src/analysis/GcBaseline";
// The alignment math is a pure, I/O-free module shared by the native owner and
// the visual analyzer (same pattern as ProtocolEditCore).
export {
  GC_RETENTION_ALIGNMENT_ALGORITHM,
  GcRetentionAlignmentError,
  retentionAlignmentBracket,
  retentionAlignmentDrift,
  retentionAlignmentProblem,
  retentionForward,
  retentionInAlignmentBracket,
  retentionInverse,
  retentionResolutionMin,
  retentionScalePercent,
  retentionTransformFromAnchors,
} from "../../../../../server/src/analysis/GcRetentionAlignment";
export type {
  GcRetentionAlignmentRecord,
  GcRetentionAnchor,
  GcRetentionTransform,
} from "../../../../../server/src/analysis/GcRetentionAlignment";
import type { WorkingAnalysisView } from "../../../types/agentTask";
import type { GcWorkingConfiguration, GcWorkingEvidence } from "../../../../../server/src/analysis/GcWorkingTypes";
import type { GcRetentionAlignmentRecord } from "../../../../../server/src/analysis/GcRetentionAlignment";

/** The effective retention-alignment source for one sample: the fit the
 * evidence pass elected for it (`alignmentSources`), falling back to the
 * sample's own declared fit. Mirrors the source election in
 * server/src/analysis/GcWorkingEvidence.ts so the visual analyzer and the
 * server agree on which alignment drives a sample's expected retention. */
export function alignmentSource(
  configuration: GcWorkingConfiguration,
  evidence: GcWorkingEvidence | null | undefined,
  sampleId: string | undefined,
): { id: string; alignment?: GcRetentionAlignmentRecord } | undefined {
  if (!sampleId) return undefined;
  const sourceId = evidence?.alignmentSources?.[sampleId];
  const source =
    configuration.samples.find((s) => s.id === sourceId) ??
    configuration.samples.find((s) => s.id === sampleId);
  return source ? { id: source.id, alignment: source.alignment } : undefined;
}
export type WorkingGcSession = Omit<WorkingAnalysisView, "configuration"> & {
  configuration: GcWorkingConfiguration;
  domainState?: {standardDrafts?: Record<string, import("../../../../../server/src/analysis/GcWorkingTypes").GcStandardDraft>};
  previousResults?: Record<string, Record<string, unknown>>;
  frozenViews?: Array<{
    id: string;
    version: number;
    evidence?: Record<string, unknown>;
  }>;
  /** Applied per-sample baseline corrections (M3), keyed by sample id. The
   * server session is authoritative; the entry records the exact reviewed
   * candidate and pinned library versions. Absent = nothing applied. */
  baselineChanges?: Record<
    string,
    {
      sampleId: string;
      candidateKey: string;
      method: string;
      library?: string;
      libraryVersion: string;
      parameters?: Record<string, unknown>;
      appliedAt: string;
    }
  >;
};
/** Display-space evidence read window. `startMin`/`endMin` are the displayed
 * minutes of the zoom; the server inverts each sample's display shift. When
 * the reference overlay is drawn through a retention alignment, the
 * `ref*` fields carry the standard trace's native window (already inverse
 * mapped through the alignment and its display shift) so the zoomed read
 * stays aligned. */
export interface GcEvidenceWindow {
  startMin: number;
  endMin: number;
  refStartMin?: number;
  refEndMin?: number;
}

export const STANDARD_ID = "__standard";
export const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
export const numberText = (value: unknown, digits = 3) =>
  finite(value)
    ? value.toLocaleString(undefined, { maximumFractionDigits: digits })
    : "—";
export function sampleColor(id: string) {
  let hash = 2166136261;
  for (const char of id) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `hsl(${Math.abs(hash) % 360} 68% 43%)`;
}

/** Resolve rare hash collisions while keeping existing colors when files append. */
export function sampleColors(ids: string[]) {
  const colors: Record<string, string> = {},
    used = new Set<number>();
  for (const id of ids) {
    let hash = 2166136261;
    for (const char of id) {
      hash ^= char.charCodeAt(0);
      hash = Math.imul(hash, 16777619);
    }
    let hue = Math.abs(hash) % 360;
    // Separate nearby hues for ordinary comparisons; degrade gracefully for
    // very large batches without recoloring traces when samples append.
    const origin = hue;
    let found = false;
    for (let gap = 24; gap >= 0 && !found; gap--) {
      for (let step = 0; step < 360; step++) {
        const candidate = (origin + step * 47) % 360;
        if (
          !used.has(candidate) &&
          [...used].every((other) => {
            const distance = Math.abs(other - candidate);
            return Math.min(distance, 360 - distance) >= gap;
          })
        ) {
          hue = candidate;
          found = true;
          break;
        }
      }
    }
    used.add(hue);
    colors[id] = `hsl(${hue} 68% 43%)`;
  }
  return colors;
}
