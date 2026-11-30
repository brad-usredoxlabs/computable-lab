export type {
  GcWorkingConfiguration,
  WorkingSample,
  GcWorkingSource,
  GcWorkingEvidence,
  GcWorkingTrace,
  GcWorkingCell,
  GcWorkingPeak,
} from "../../../../../server/src/analysis/GcWorkingTypes";
import type { WorkingAnalysisView } from "../../../types/agentTask";
import type { GcWorkingConfiguration } from "../../../../../server/src/analysis/GcWorkingTypes";
export type WorkingGcSession = Omit<WorkingAnalysisView, "configuration"> & {
  configuration: GcWorkingConfiguration;
  previousResults?: Record<string, Record<string, unknown>>;
  frozenViews?: Array<{
    id: string;
    version: number;
    evidence?: Record<string, unknown>;
  }>;
};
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
