import type { GcRetentionAlignmentRecord } from "./GcRetentionAlignment.js";
import type { WorkingSample } from "./GcWorkingTypes.js";

export const ALIGNMENT_ANCHOR_REASON = "Two-anchor retention alignment anchor";
type Match = NonNullable<WorkingSample["provisionalMatches"]>[number];

export interface AlignmentUndo {
  appliedAt: string;
  previous?: GcRetentionAlignmentRecord;
  changes: { standardPeak: number; before: Match | null; after: Match | null }[];
}

export type AlignmentHistory = Record<string, AlignmentUndo[]>;

function sameMatch(a: Match | null, b: Match | null) {
  return a?.samplePeak === b?.samplePeak && a?.reason === b?.reason;
}

/** Only the match decisions at the old and new landmarks belong to this edit. */
export function captureAlignmentUndo(before: WorkingSample, after: WorkingSample): AlignmentUndo {
  const fit = after.alignment!;
  const peaks = new Set([...(before.alignment?.anchors ?? []), ...fit.anchors].map(a => a.standardPeak));
  const changes: AlignmentUndo["changes"] = [];
  for (const standardPeak of peaks) {
    const oldMatch = before.provisionalMatches?.find(m => m.standardPeak === standardPeak) ?? null;
    const newMatch = after.provisionalMatches?.find(m => m.standardPeak === standardPeak) ?? null;
    if (!sameMatch(oldMatch, newMatch)) changes.push({ standardPeak, before: oldMatch, after: newMatch });
  }
  return { appliedAt: fit.appliedAt, ...(before.alignment && { previous: before.alignment }), changes };
}

export function undoSampleAlignment(sample: WorkingSample, undo?: AlignmentUndo) {
  const fit = sample.alignment;
  if (!fit) return;
  let matches = sample.provisionalMatches ?? [];
  if (undo && undo.appliedAt === fit.appliedAt) {
    for (const change of undo.changes) {
      const current = matches.find(m => m.standardPeak === change.standardPeak) ?? null;
      // An explicit reassignment made since applying the fit wins.
      if (!sameMatch(current, change.after)) continue;
      matches = matches.filter(m => m.standardPeak !== change.standardPeak);
      if (change.before) matches.push(change.before);
    }
    if (undo.previous) sample.alignment = undo.previous;
    else delete sample.alignment;
  } else {
    // Older working sessions have the applied fit and its named anchors only.
    matches = matches.filter(m => !(m.reason === ALIGNMENT_ANCHOR_REASON &&
      fit.anchors.some(a => a.standardPeak === m.standardPeak && a.samplePeak === m.samplePeak)));
    delete sample.alignment;
  }
  if (matches.length) sample.provisionalMatches = matches;
  else delete sample.provisionalMatches;
}
