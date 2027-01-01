import { useEffect, useMemo, useRef, useState } from "react";
import { STANDARD_ID, alignmentSource, numberText, retentionForward, retentionInAlignmentBracket } from "./types";
import type { GcWorkingConfiguration, GcWorkingEvidence } from "./types";
import type { LandmarkPair, PeakFocus } from "./GcOverlayPlot";
import type { useWorkingGc } from "./useWorkingGc";

const emptyPair: LandmarkPair = { standardPeak: null, samplePeak: null };
type CellReview = { standardPeak: number; origin: HTMLButtonElement };

function peakTables(evidence: GcWorkingEvidence | null, sampleId: string) {
  return JSON.stringify([evidence?.sessionId, ...[STANDARD_ID, sampleId].map(id => {
    const trace = evidence?.traces.find(t => t.id === id);
    const revision = evidence?.artifactPins.find(pin => pin.recordId === trace?.peakArtifactId)?.revision;
    return [trace?.analysisRunId, trace?.peakArtifactId, revision];
  })]);
}

/** Both the graph and the table edit this sample's explicit working matches. */
export function setProvisionalMatch(config: GcWorkingConfiguration, sampleId: string, standardPeak: number,
  samplePeak: number | null, reason?: string) {
  const sample = config.samples.find(s => s.id === sampleId);
  if (!sample) throw new Error("The selected sample is no longer in this analysis.");
  const decisionReason = reason?.trim() || (samplePeak === null ? "Kept unresolved in peak review." : undefined);
  sample.provisionalMatches = [
    ...(sample.provisionalMatches ?? []).filter(m => m.standardPeak !== standardPeak),
    { standardPeak, samplePeak, ...(decisionReason && { reason: decisionReason }) },
  ];
  return config;
}

export function useGcPeakMatch(model: ReturnType<typeof useWorkingGc>) {
  const { configuration, evidence } = model;
  const [draft, setDraft] = useState<{
    sampleId: string; tables: string; pair: LandmarkPair; reason: string; review: CellReview | null;
  } | null>(null);
  const [saved, setSaved] = useState<{
    sampleId: string; standardPeak: number; samplePeak: number; label: string; version: number;
  } | null>(null);
  const sample = configuration.samples.find(s => s.id === draft?.sampleId);
  const tables = sample ? peakTables(evidence, sample.id) : "";
  const current = draft?.tables === tables ? draft : null;
  const review = current?.review ?? null;
  const panelRef = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (review) {
      panelRef.current?.focus({preventScroll: true});
      panelRef.current?.scrollIntoView?.({block: "start"});
    }
  }, [review]);
  useEffect(() => {
    if (draft || !returnTo.current) return;
    const origin = returnTo.current;
    returnTo.current = null;
    if (origin.isConnected) {
      origin.focus({preventScroll: true});
      origin.scrollIntoView?.({block: "center"});
    }
  }, [draft]);
  const pair = current?.pair ?? emptyPair;
  const reason = current?.reason ?? "";
  const target = evidence?.targets.find(t => t.standardPeak === pair.standardPeak);
  const trace = evidence?.traces.find(t => t.id === sample?.id);
  const peak = trace?.peaks.find(p => p.peak === pair.samplePeak);
  const applying = model.editPending > 0;
  const selected = !!(target && peak && sample);
  const diagnostic = evidence?.diagnostics[STANDARD_ID] || (sample && evidence?.diagnostics[sample.id]);
  const start = (sampleId: string, review: CellReview | null = null) => {
    setSaved(null);
    setDraft({ sampleId, tables: peakTables(evidence, sampleId), review,
      pair: {standardPeak: review?.standardPeak ?? null, samplePeak: null}, reason: "" });
  };
  const close = () => {
    returnTo.current = draft?.review?.origin ?? null;
    setDraft(null);
  };
  const pick = (hit: PeakFocus | null) => {
    if (!sample || !hit || applying) return;
    if (pair.standardPeak === null && hit.sampleId === STANDARD_ID) {
      setDraft({ sampleId: sample.id, tables, review, pair: {standardPeak: hit.peak, samplePeak: null}, reason: "" });
    } else if (pair.standardPeak !== null && pair.samplePeak === null && hit.sampleId === sample.id) {
      setDraft({ sampleId: sample.id, tables, review, pair: {...pair, samplePeak: hit.peak}, reason: "" });
    }
  };

  const alignment = alignmentSource(configuration, evidence, sample?.id)?.alignment;
  const nativeRt = target?.rtMin;
  const usesAlignment = nativeRt != null && sample && alignment && !evidence?.alignmentDiagnostics?.[sample.id] &&
    retentionInAlignmentBracket(alignment, nativeRt);
  const expected = usesAlignment ? retentionForward(alignment.transform, nativeRt) : nativeRt;
  const sampleId = sample?.id, tolerance = target?.rtWindowMin;
  const matchWindow = useMemo(() => review && sampleId && nativeRt != null && expected != null && tolerance != null
    ? {sampleId, standardRt: nativeRt, expectedRt: expected, tolerance} : null,
    [review, sampleId, nativeRt, expected, tolerance]);
  const inWindow = matchWindow && trace?.peaks.filter(p => Math.abs(p.rt_min - matchWindow.expectedRt) <= matchWindow.tolerance + 1e-9);
  const savedUnresolved = sample?.provisionalMatches?.some(m => m.standardPeak === pair.standardPeak &&
    m.samplePeak === null && (!usesAlignment || !!m.reason?.trim()));
  const outside = expected != null && target && peak && Math.abs(peak.rt_min - expected) > target.rtWindowMin + 1e-9;
  const conflicts = new Set<number>();
  if (sample && peak) {
    const decisions = [...(evidence?.matches.filter(m => m.sampleId === sample.id) ?? []), ...(sample.provisionalMatches ?? [])];
    for (const match of decisions) {
      if (match.samplePeak === peak.peak && match.standardPeak !== pair.standardPeak) conflicts.add(match.standardPeak);
    }
  }
  const currentMatch = evidence?.matches.find(m => m.sampleId === sample?.id && m.standardPeak === pair.standardPeak);
  const canSave = selected && target?.supported && expected != null && !diagnostic && !applying &&
    !model.evidencePending && (!outside || !!reason.trim());
  const save = async () => {
    if (!canSave || !sample || !target || !peak) return;
    try {
      const result = await model.edit(config => {
        for (const other of conflicts) setProvisionalMatch(config, sample.id, other, null);
        return setProvisionalMatch(config, sample.id, target.standardPeak, peak.peak, reason.trim());
      });
      close();
      setSaved({sampleId: sample.id, standardPeak: target.standardPeak, samplePeak: peak.peak,
        label: `${target.label} to peak ${peak.peak} in ${sample.label}`, version: result.version});
    } catch {
      return; // The working model displays the failure. Keep the picks for retry.
    }

  };

  let notice = "";
  if (saved && model.session?.version === saved.version) {
    if (evidence?.version !== saved.version || model.evidencePending) {
      notice = "Saved peak choice. Refreshing compound matches…";
    } else {
      const chosen = evidence.matches.find(m => m.sampleId === saved.sampleId && m.standardPeak === saved.standardPeak);
      const cell = evidence.matrix.rows.find(r => r.standardPeak === saved.standardPeak)?.cells[saved.sampleId];
      notice = chosen?.samplePeak === saved.samplePeak ? `Matched ${saved.label}.` :
        `Peak choice saved. ${cell?.diagnostic || "Review the unresolved correspondence in the compound table."}`;
    }
  }

  const panel = sample && draft && (
    <div ref={panelRef} tabIndex={-1} className="gc-overlay__match-panel" aria-label="Graphical peak matching" role="group">
      <label>Match in sample{" "}
        <select value={sample.id} disabled={applying} onChange={e => start(e.target.value, review)}>
          {configuration.samples.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <span role="status">
        {!trace?.peaks.length ? "This sample needs integrated peaks." :
          !target ? "Select a standard peak on the plot." :
          !peak ? `${target.label} selected. Select its sample peak.` :
          `${target.label} → sample peak ${peak.peak} (${numberText(peak.rt_min)} min).`}
      </span>
      {matchWindow && <span className="gc-overlay__match-window-note">
        {usesAlignment ? "Aligned" : "Native standard"} RT window · {numberText(expected)} ± {numberText(tolerance)} min.
        {inWindow && ` ${inWindow.length} integrated ${inWindow.length === 1 ? "peak" : "peaks"} inside.`}
        {savedUnresolved && " Saved as unresolved."}
      </span>}
      {diagnostic && <span role="status">{diagnostic}</span>}
      {selected && model.evidencePending && <span role="status">Refreshing peak matches…</span>}
      {target && !target.supported && <span role="alert">{target.diagnostic}</span>}
      {selected && currentMatch?.samplePeak != null && currentMatch.samplePeak !== pair.samplePeak &&
        <span>Replaces sample peak {currentMatch.samplePeak} for {target?.label}.</span>}
      {selected && conflicts.size > 0 && <span>Reassigning this sample peak will leave {Array.from(conflicts,
        n => evidence?.targets.find(t => t.standardPeak === n)?.label ?? `standard peak ${n}`).join(", ")} unresolved.</span>}
      {outside && <label>Reason for matching outside the RT window{" "}
        <input value={reason} disabled={applying} onChange={e => setDraft({...draft, reason: e.target.value})} />
      </label>}
      {selected && <button type="button" className="gc-visual__primary" disabled={!canSave} onClick={save}>
        {conflicts.size ? "Reassign peak" : "Save peak match"}
      </button>}
      {pair.standardPeak !== null && (!review || peak) &&
        <button type="button" disabled={applying} onClick={() => start(sample.id, review)}>
          {review ? "Choose another sample peak" : "Choose again"}
        </button>}
      <button type="button" disabled={applying} onClick={close}>Cancel matching</button>
    </div>
  );
  return { start, pick, sampleId, panel, notice, matchWindow, clearNotice: () => setSaved(null),
    picking: sample ? { mode: "match" as const, sampleId: sample.id, label: sample.label,
      pairs: [pair], nextPairIndex: pair.samplePeak === null ? 0 : -1 } : null };
}
