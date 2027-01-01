import {HistoryAndSources} from '../../../shared/provenance/HistoryAndSources';
import {Menu} from './GcMenu';
export {Menu} from './GcMenu';
import { useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuid } from "uuid";
import { request } from "../../../shared/api/client";
import { ParameterForm } from "../../../analysis/ParameterForm";
import { GcFolderPicker, type GcFolder } from "../GcFolderPicker";
import type { GcSampleInput } from "../GcSampleCollection";
import type { AnnotatedStandardOption } from "../GcAnnotatedStandardPicker";
import { GcOverlayPlot, type PeakFocus } from "./GcOverlayPlot";
import { GcBaselinePanel } from "./GcBaseline";
import type { GcBaselineViewMode } from "./types";
import {useGcAnalysisSave} from "./useGcAnalysisSave";
import {GcAnalysisSaveReview,FrozenAnalysisValues} from "./GcAnalysisSaveReview";
import {downloadGcReport} from "../gcReportDownload";
import {computeGcSampleSummary} from "../../../../../server/src/analysis/GcSampleSummary";
import { useWorkingGc } from "./useWorkingGc";
import {
  STANDARD_ID,
  numberText,
  sampleColors,
  retentionForward,
  retentionResolutionMin,
  retentionScalePercent,
  retentionTransformFromAnchors,
  type GcWorkingConfiguration,
  type GcWorkingCell,
  type GcRetentionAlignmentRecord,
} from "./types";
const ALIGNMENT_ANCHOR_REASON = "Two-anchor retention alignment anchor";
import "./GcWorkingAnalyzer.css";
type Source = {
  measurementId: string;
  label: string;
  runs: Array<{ analysisRunId: string; status: string }>;
};
export interface GcCatalog {
  run: { recordId: string; payload: { title?: string } };
  annotatedStandards: AnnotatedStandardOption[];
  sampleSources: Source[];
  sampleCollections?: Array<{
    ref: { id: string; revisionRef?: { id?: string } };
    payload: {
      title: string;
      annotatedStandardRef: Record<string, unknown>;
      samples: Array<{
        id: string;
        label: string;
        measurementRef: { id: string };
        integrationRef?: { id: string };
      }>;
    };
  }>;
}
const folderName = (path: string) =>
  path.replace(/\/$/, "").split("/").at(-1) ?? path;
/** Fit-check residuals below display precision read as "0", never "-0". */
const residualText = (residual: number) => {
  const shown = Math.round(residual * 1000) / 1000;
  return shown === 0 ? "0" : (shown > 0 ? "+" : "") + numberText(shown);
};
export function GcWorkingAnalyzer({
  runId,
  seedStandard,
  seedCollection,
  seedSamples,
}: {
  runId: string;
  seedStandard?: Record<string, unknown>;
  /** Pinned saved-collection revision (id + optional revision id) to
   * restore: the catalog entry matching that exact revision supplies the
   * standard and the original sample order. */
  seedCollection?: { id: string; revisionRef?: { id?: string } };
  /** Draft sample rows from the collection editor, used when no pinned
   * collection revision was requested. */
  seedSamples?: GcSampleInput[];
}) {
  const model = useWorkingGc(runId),
    finalSave = useGcAnalysisSave(model),
    { configuration: config, session, evidence } = model,
    [catalog, setCatalog] = useState<GcCatalog | null>(null),
    [catalogError, setCatalogError] = useState(""),
    [picker, setPicker] = useState<"samples" | "standard" | null>(null),
    [savedPicker, setSavedPicker] = useState(false),
    [referencePicker, setReferencePicker] = useState(false),
    [sourceSelection, setSourceSelection] = useState<string[]>([]),
    [checked, setChecked] = useState<string[]>([]),
    [focus, setFocus] = useState<PeakFocus | null>(null),
    [settings, setSettings] = useState<string[] | null>(null),
    [matchPeak, setMatchPeak] = useState<number | null>(null),
    [inspectedSample, setInspectedSample] = useState<string | null>(null),
    [alignmentFor, setAlignmentFor] = useState<string | null>(null),
    /** Baseline inspection panel state. Pure client view state over the
     * loaded evidence: opening, switching samples/views or closing never
     * refetches evidence and never queues an integration. */
    [baselinePanel, setBaselinePanel] = useState<{
      open: boolean;
      sampleId: string | null;
      mode: GcBaselineViewMode;
      defaulted: boolean;
    }>({ open: false, sampleId: null, mode: "original", defaulted: false }),
    [alignmentPreview, setAlignmentPreview] = useState(true),
    /** Draws the standard at its measured retention times beside the aligned
     * drawing, so the original reference stays visible during alignment. */
    [showMeasuredRef, setShowMeasuredRef] = useState(false),
    [alignmentPairs, setAlignmentPairs] = useState<
      Array<{ standardPeak: number | null; samplePeak: number | null }>
    >([
      { standardPeak: null, samplePeak: null },
      { standardPeak: null, samplePeak: null },
    ]),
    /** Before/after summary captured at the moment an alignment is applied,
     * so the scientist can see which provisional assignments changed. The
     * pre-apply evidence matches let the summary report the actual matrix
     * changes (newly matched, lost or ambiguous, re-paired) once the
     * refreshed evidence lands — not just the anchor re-pairings. */
    [alignmentAppliedSummary, setAlignmentAppliedSummary] = useState<{
      sampleId: string;
      changes: Array<{
        standardPeak: number;
        before: number | null;
        after: number | null;
      }>;
      beforeMatches: Array<{
        standardPeak: number;
        samplePeak: number | null;
      }>;
      beforeHash: string;
    } | null>(null);
  useEffect(() => {
    let live = true;
    void request<GcCatalog>(`/runs/${encodeURIComponent(runId)}/gc-analysis?view=sources`)
      .then((value) => {
        if (!live) return;
        setCatalog(value);
        // A pinned collection restores exactly the requested revision: the
        // matching catalog entry supplies the standard and the original
        // sample order. A missing revision is named, never silently
        // substituted with a different one or an empty selection.
        const pinned = seedCollection
          ? (value.sampleCollections ?? []).find(
              (c) =>
                c.ref.id === seedCollection.id &&
                (!seedCollection.revisionRef ||
                  c.ref.revisionRef?.id === seedCollection.revisionRef.id),
            )
          : undefined;
        if (seedCollection && !pinned) {
          setCatalogError("The saved sample collection revision is unavailable.");
          return;
        }
        if (pinned) {
          model.seed({
            standardRef: pinned.payload.annotatedStandardRef,
            samples: pinned.payload.samples.map((s) => ({
              id: s.id,
              label: s.label,
              source: {
                measurementId: s.measurementRef.id,
                ...(s.integrationRef
                  ? { analysisRunId: s.integrationRef.id }
                  : {}),
              },
            })),
          });
          return;
        }
        // Draft rows from the collection editor carry no saved collection
        // yet; seed them as-is alongside the optional standard.
        model.seed({
          samples: (seedSamples ?? []).map((s, i) => ({
            id: s.measurementId ?? `seed-sample-${i}`,
            label: s.label ?? `Sample ${i + 1}`,
            source: {
              ...(s.measurementId ? { measurementId: s.measurementId } : {}),
              ...(s.analysisRunId ? { analysisRunId: s.analysisRunId } : {}),
              ...(s.folder ? { folder: s.folder } : {}),
            },
          })),
          ...(seedStandard ? { standardRef: seedStandard } : {}),
        });
      })
      .catch((cause) => {
        if (live) setCatalogError((cause as Error).message);
      });
    return () => {
      live = false;
    };
  }, [runId, seedCollection, seedSamples]);
  const change = (
    transform: (config: GcWorkingConfiguration) => GcWorkingConfiguration,
  ) => {
    if (model.stage === "select" && !session) model.draft(transform);
    else void model.edit(transform).catch(() => {});
  };
  const changeStandard = (
    transform: (c: GcWorkingConfiguration) => GcWorkingConfiguration,
  ) => {
    if (model.stage !== "view") {
      change(transform);
      return;
    }
    const next = transform(structuredClone(config));
    void model
      .edit(() => next)
      .then(() => {
        if (next.standardSource) return model.run([STANDARD_ID]);
      })
      .catch(() => {});
  };
  const addSamples = (samples: import("./types").WorkingSample[]) => {
    if (!samples.length) return;
    const next = { ...config, samples: [...config.samples, ...samples] };
    if (model.stage === "view")
      void model
        .edit(() => next)
        .then(() => model.run(samples.map((s) => s.id)))
        .catch(() => {});
    else model.draft(() => next);
  };
  const addFolders = (folders: GcFolder[]) => {
    if (picker === "standard") {
      if (folders.length !== 1) {
        model.setError("Choose one folder for the reference standard.");
        return;
      }
      changeStandard((c) => {
        delete c.standardRef;
        c.standardSource = { source: { folder: folders[0]! } };
        return c;
      });
      return;
    }
    const selected = new Set(
      config.samples
        .filter((s) => s.source.folder)
        .map((s) => JSON.stringify(s.source.folder)),
    );
    addSamples(
      folders
        .filter((f) => !selected.has(JSON.stringify(f)))
        .map((folder) => ({
          id: "sample-" + uuid(),
          label: folderName(folder.directoryKey),
          source: { folder },
        })),
    );
  };
  const addSaved = () => {
    const exists = new Set(config.samples.map((s) => s.source.measurementId));
    addSamples(
      (
        catalog?.sampleSources.filter(
          (s) =>
            sourceSelection.includes(s.measurementId) &&
            !exists.has(s.measurementId),
        ) ?? []
      ).map((s) => {
        const saved = s.runs.filter((r) => r.status === "succeeded").at(-1);
        return {
          id: "sample-" + uuid(),
          label: s.label,
          source: {
            measurementId: s.measurementId,
            ...(saved ? { analysisRunId: saved.analysisRunId } : {}),
          },
        };
      }),
    );
    setSavedPicker(false);
    setSourceSelection([]);
  };
  const standardValue = config.standardRef
    ? "reviewed:" + String(config.standardRef.id)
    : config.standardSource?.source.measurementId
      ? "source:" + config.standardSource.source.measurementId
      : config.standardSource?.source.folder
        ? "folder"
        : "";
  const selectStandard = (value: string) => {
    if (value === "folder") {
      setPicker("standard");
      return;
    }
    changeStandard((c) => {
      delete c.standardRef;
      delete c.standardSource;
      if (value.startsWith("reviewed:")) {
        const selected = catalog?.annotatedStandards.find(
          (s) => s.recordId === value.slice(9),
        );
        if (selected) c.standardRef = selected.ref;
      } else if (value.startsWith("source:")) {
        const selected = catalog?.sampleSources.find(
            (s) => s.measurementId === value.slice(7),
          ),
          last = selected?.runs.filter((r) => r.status === "succeeded").at(-1);
        if (selected)
          c.standardSource = {
            source: {
              measurementId: selected.measurementId,
              ...(last ? { analysisRunId: last.analysisRunId } : {}),
            },
          };
      }
      return c;
    });
  };
  const standardControl = (
    <label className="gc-visual__reference">
      Reference standard
      <select
        aria-label="Reference standard"
        value={standardValue}
        onChange={(e) => selectStandard(e.target.value)}
      >
        <option value="" disabled={model.stage === "view"}>
          Choose a standard
        </option>
        <optgroup label="Reviewed standards">
          {catalog?.annotatedStandards.map((s) => (
            <option
              key={s.recordId}
              disabled={!s.available}
              value={"reviewed:" + s.recordId}
            >
              {s.payload.title ?? s.recordId}
            </option>
          ))}
        </optgroup>
        <optgroup label="Other acquisitions — provisional reference">
          {catalog?.sampleSources.map((s) => (
            <option key={s.measurementId} value={"source:" + s.measurementId}>
              {s.label}
            </option>
          ))}
        </optgroup>
        <option value="folder">
          {config.standardSource?.source.folder
            ? folderName(config.standardSource.source.folder.directoryKey)
            : "Choose an original standard folder…"}
        </option>
      </select>
    </label>
  );
  const colors = useMemo(
    () => sampleColors(config.samples.map((s) => s.id)),
    [config.samples.map((s) => s.id).join("|")],
  );
  const metricNames = Object.fromEntries(
    (evidence?.presentation.metrics ?? []).map((m) => [
      m.id,
      `${m.label} (${m.unit})`,
    ]),
  );
  const jobs = Object.values(session?.jobs ?? {}),
    currentJob = (id: string) => {
      const desired = session?.desiredJobs[id];
      return desired
        ? session?.jobs[desired]
        : jobs.filter((j) => j.sampleId === id).at(-1);
    },
    running = jobs.filter(
      (j) =>
        ["queued", "running"].includes(j.status) &&
        session?.desiredJobs[j.sampleId] === j.id,
    ),
    metric =
      config.display?.metric ?? evidence?.presentation.defaultMetric ?? "",
    display = config.display ?? {};
  // Derived, read-only preview of the same sample-acquisition summary that
  // saved reports export; the standard-reference column never contributes.
  const sampleSummary = useMemo(() => {
    if (!evidence?.matrix || !metric) return null;
    const m = evidence.presentation.metrics.find((x) => x.id === metric);
    return computeGcSampleSummary({
      columns: evidence.matrix.columns,
      rows: evidence.matrix.rows.map((row) => ({
        standardPeak: row.standardPeak,
        label: row.label,
        cells: Object.fromEntries(
          evidence.matrix.columns.map((c) => {
            const cell = row.cells[c.id];
            return [
              c.id,
              {
                value: (cell?.[metric as keyof GcWorkingCell] as number) ?? null,
                state: cell?.state ?? "unmatched",
              },
            ];
          }),
        ),
      })),
      metric: {
        id: metric,
        label: m?.label ?? metric,
        unit: m?.unit ?? "",
      },
    });
  }, [evidence, metric]);
  const summaryByPeak = useMemo(
    () => new Map(sampleSummary?.rows.map((r) => [r.standardPeak, r]) ?? []),
    [sampleSummary],
  );
  // Per-sample matched area (pA·min) for the baseline candidate table's
  // "% of matched area" column. Computed only when the active metric is the
  // area metric; otherwise the panel shows "—" instead of a fabricated ratio.
  const matchedAreas = useMemo(() => {
    if (!evidence?.matrix || metric !== "area_pa_min") return undefined;
    const out: Record<string, number | undefined> = {};
    for (const col of evidence.matrix.columns) {
      if (col.role !== "sample") continue;
      let sum = 0,
        any = false;
      for (const row of evidence.matrix.rows) {
        const cell = row.cells[col.id],
          value = cell?.area_pa_min;
        if (
          cell?.state === "matched" &&
          typeof value === "number" &&
          Number.isFinite(value)
        ) {
          sum += value;
          any = true;
        }
      }
      out[col.id] = any ? sum : undefined;
    }
    return out;
  }, [evidence, metric]);
  const allIds = config.samples.map((s) => s.id),
    selectedIds = checked.filter((id) => allIds.includes(id));
  // Acquisition sources for the read-only baseline preview panel. A sample
  // without a folder source gets no entry — the panel explains that instead
  // of guessing a source.
  // OFF-REGION PROJECTION (display/preview only): the same half-open
  // semantics the server declares in GcWorkingEvidence.workingIntegrationOffRegions
  // (off-event starts a region; the next on-event closes it; a trailing
  // off-event runs to the end). Kept client-side here so the analyzer does
  // not pull the server evidence module graph into the browser bundle.
  function baselineOffRegions(parameters: Record<string, unknown>) {
    const regions: Array<{ startMin: number; endMin: number | null }> = [];
    const events = (parameters.timed_events ?? []) as Array<{
      at_min: number;
      integration: "off" | "on";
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
  const baselineSources = useMemo(
    () =>
      Object.fromEntries(
        config.samples.map((s) => [
          s.id,
          s.source.folder
            ? {
                deviceId: s.source.folder.deviceId,
                directoryKey: s.source.folder.directoryKey,
                offRegions: baselineOffRegions(s.parameters ?? {}),
              }
            : undefined,
        ]),
      ),
    [config.samples],
  );
  const toggleBaseline = () =>
    setBaselinePanel((current) => {
      if (current.open) return { ...current, open: false };
      const id =
        current.sampleId ??
        (focus && focus.sampleId !== STANDARD_ID ? focus.sampleId : null) ??
        inspectedSample ??
        config.samples[0]?.id ??
        null;
      const trace = evidence?.traces.find((t) => t.id === id);
      const hasBaseline = Boolean(trace?.baseline?.length);
      return {
        open: true,
        sampleId: id,
        // First inspection of an available baseline shows the original with
        // its dashed, identifiable baseline; a missing baseline falls back
        // to the original plus the explicit explanation — never a zero line.
        mode: current.defaulted
          ? current.mode
          : hasBaseline
            ? "original-plus-baseline"
            : "original",
        defaulted: true,
      };
    });
  const updateDisplay = (
    patch: Partial<NonNullable<GcWorkingConfiguration["display"]>>,
  ) => change((c) => ({ ...c, display: { ...c.display, ...patch } }));
  const exclude = (sampleId: string, peak: number, excluded: boolean) =>
    change((c) => {
      const sample = c.samples.find((s) => s.id === sampleId);
      if (sample)
        sample.excludedPeaks = excluded
          ? [...new Set([...(sample.excludedPeaks ?? []), peak])]
          : (sample.excludedPeaks ?? []).filter((p) => p !== peak);
      return c;
    });
  // ---- Two-anchor retention alignment (preview + explicit apply) ----
  const alignmentSample = config.samples.find((s) => s.id === alignmentFor),
    alignmentStdTrace = evidence?.traces.find((t) => t.id === STANDARD_ID),
    alignmentSampleTrace = evidence?.traces.find((t) => t.id === alignmentFor),
    alignmentAnchorPairs = alignmentPairs.map((pair) => {
      const standard =
          pair.standardPeak === null
            ? undefined
            : alignmentStdTrace?.peaks.find((p) => p.peak === pair.standardPeak),
        sample =
          pair.samplePeak === null
            ? undefined
            : alignmentSampleTrace?.peaks.find(
                (p) => p.peak === pair.samplePeak,
              );
      return standard && sample
        ? {
            standardPeak: standard.peak,
            samplePeak: sample.peak,
            standardRtMin: standard.rt_min,
            sampleRtMin: sample.rt_min,
          }
        : null;
    }),
    alignmentResolution = alignmentSampleTrace
      ? retentionResolutionMin(alignmentSampleTrace)
      : null,
    alignmentAttempt = (() => {
      const pairs = alignmentAnchorPairs.filter(
        (p): p is NonNullable<typeof p> => Boolean(p),
      );
      if (
        alignmentPairs.some(
          (p) => (p.standardPeak === null) !== (p.samplePeak === null),
        )
      )
        return {
          error: "Complete both peaks of every anchor pair, or leave the pair empty.",
          candidate: null,
        };
      if (!pairs.length) return { error: null, candidate: null };
      try {
        return {
          error: null,
          candidate: retentionTransformFromAnchors(pairs, {
            resolutionMin: alignmentResolution,
          }),
        };
      } catch (cause) {
        return { error: (cause as Error).message, candidate: null };
      }
    })(),
    alignmentError = alignmentAttempt.error,
    alignmentCandidate = alignmentAttempt.candidate,
    // Scientific application requires two reviewed pairs. One pair is a
    // preview-only translation: the overlay may show it, but it can never be
    // applied to provisional matches.
    alignmentCanApply =
      Boolean(alignmentCandidate) && alignmentCandidate!.anchors.length === 2,
    // The overlay draws the standard trace through the previewed candidate or,
    // once applied and this sample is focused/inspected, its retained
    // alignment. Sample traces keep their measured axes either way.
    plotAlignment = (() => {
      const id = alignmentFor ?? inspectedSample ?? focus?.sampleId ?? null;
      if (!id) return null;
      const sample = config.samples.find((s) => s.id === id),
        transform =
          alignmentFor === id && alignmentPreview && alignmentCandidate
            ? alignmentCandidate.transform
            : sample?.alignment?.transform;
      return transform && (transform.slope !== 1 || transform.intercept !== 0)
        ? { sampleId: id, label: sample?.label ?? id, transform }
        : null;
    })(),
    plotAlignments: Record<string, { slope: number; intercept: number }> =
      plotAlignment ? { [STANDARD_ID]: plotAlignment.transform } : {},
    // The actual matrix changes the apply produced, computed from the
    // pre-apply evidence matches once the refreshed evidence lands. The
    // anchor-only list can never see lost or newly ambiguous matches, so the
    // summary reports the real before/after (M3).
    alignmentMatrixChanges = (() => {
      const summary = alignmentAppliedSummary;
      if (!summary || !evidence || evidence.evidenceHash === summary.beforeHash)
        return null;
      const after = new Map(
          (evidence.matches ?? [])
            .filter((m) => m.sampleId === summary.sampleId)
            .map((m) => [m.standardPeak, m.samplePeak] as const),
        ),
        changes: string[] = [],
        text = (peak: number | null) =>
          peak === null ? "unresolved" : "sample peak " + peak;
      for (const before of summary.beforeMatches) {
        const next = after.get(before.standardPeak);
        if (next === undefined || next === before.samplePeak) continue;
        const label =
            evidence.targets.find((t) => t.standardPeak === before.standardPeak)
              ?.label ?? "reference peak " + before.standardPeak;
        changes.push(
          before.samplePeak === null
            ? `${label}: ${text(before.samplePeak)} → ${text(next)} (newly matched)`
            : next === null
              ? `${label}: ${text(before.samplePeak)} → ${text(next)} (lost or newly ambiguous)`
              : `${label}: ${text(before.samplePeak)} → ${text(next)} (re-paired)`,
        );
      }
      return changes;
    })(),
    // Fit check on peaks the anchors did not use: predict their sample time
    // through the active transform and compare with the one measured sample
    // peak near the prediction. This is a check on the fit; it never refits
    // the line and never changes any match.
    alignmentThirdCheck = (() => {
      const transform =
          alignmentCandidate?.transform ??
          alignmentSample?.alignment?.transform,
        stdTrace = alignmentStdTrace,
        sampleTrace = alignmentSampleTrace;
      if (!transform || !stdTrace || !sampleTrace) return [];
      const used = new Set(
          alignmentPairs
            .map((p) => p.standardPeak)
            .filter((p): p is number => p !== null),
        ),
        anchorRts = alignmentAnchorPairs
          .map((p) => p?.standardRtMin)
          .filter((r): r is number => r !== undefined),
        checks: Array<{
          standardPeak: number;
          label: string;
          predictedRtMin: number;
          measuredRtMin: number | null;
          residualRtMin: number | null;
          extrapolated: boolean;
        }> = [];
      for (const peak of stdTrace.peaks) {
        if (used.has(peak.peak)) continue;
        const predicted = retentionForward(transform, peak.rt_min),
          near = (sampleTrace.peaks ?? []).filter(
            (p) => Math.abs(p.rt_min - predicted) <= 0.5,
          ),
          measured = near.length === 1 ? near[0]! : null;
        checks.push({
          standardPeak: peak.peak,
          label:
            evidence?.targets.find((t) => t.standardPeak === peak.peak)
              ?.label ?? "Reference peak " + peak.peak,
          predictedRtMin: predicted,
          measuredRtMin: measured ? measured.rt_min : null,
          residualRtMin: measured ? measured.rt_min - predicted : null,
          extrapolated:
            anchorRts.length === 2 &&
            (peak.rt_min < Math.min(...anchorRts) ||
              peak.rt_min > Math.max(...anchorRts)),
        });
      }
      return checks;
    })(),
    openAlignment = (id: string) => {
      const anchors = config.samples.find((s) => s.id === id)?.alignment
        ?.anchors ?? [];
      // Opening another sample's panel replaces the in-progress pairs; warn
      // first so an unsaved pairing is never discarded silently.
      if (
        alignmentFor !== null &&
        alignmentFor !== id &&
        alignmentPairs.some(
          (pair) => pair.standardPeak !== null || pair.samplePeak !== null,
        ) &&
        !window.confirm(
          "Discard the unsaved alignment pairs for " +
            (config.samples.find((s) => s.id === alignmentFor)?.label ??
              alignmentFor) +
            " and open " +
            (config.samples.find((s) => s.id === id)?.label ?? id) +
            "?",
        )
      )
        return;
      setAlignmentFor(id);
      setAlignmentPreview(true);
      setAlignmentAppliedSummary(null);
      setAlignmentPairs([
        anchors[0]
          ? {
              standardPeak: anchors[0].standardPeak,
              samplePeak: anchors[0].samplePeak,
            }
          : { standardPeak: null, samplePeak: null },
        anchors[1]
          ? {
              standardPeak: anchors[1].standardPeak,
              samplePeak: anchors[1].samplePeak,
            }
          : { standardPeak: null, samplePeak: null },
      ]);
    },
    /** Landmark picking from the overlay: click a standard peak, then its
     * sample peak, to pair the first incomplete anchor. Distinct from
     * drag-to-zoom and from plain peak inspection. */
    pickAnchor = (traceId: string, peak: number) => {
      if (alignmentFor === null || !alignmentPreview) return;
      const side =
          traceId === STANDARD_ID
            ? "standard"
            : traceId === alignmentFor
              ? "sample"
              : null;
      if (!side) return;
      const field = side === "standard" ? "standardPeak" : "samplePeak";
      setAlignmentPairs((current) => {
        const index = current.findIndex((pair) =>
          side === "standard"
            ? pair.standardPeak === null
            : pair.samplePeak === null,
        );
        const at = index === -1 ? 0 : index;
        return current.map((pair, i) =>
          i === at ? { ...pair, [field]: peak } : pair,
        );
      });
    },
    /** Peak interaction: pairs landmarks while picking, otherwise inspects. */
    plotFocus = (next: PeakFocus | null) => {
      if (
        next &&
        alignmentFor !== null &&
        alignmentPreview &&
        (next.sampleId === STANDARD_ID || next.sampleId === alignmentFor)
      ) {
        pickAnchor(next.sampleId, next.peak);
        return;
      }
      setFocus(next);
    },
    applyAlignment = () => {
      const id = alignmentFor;
      // Scientific application requires two reviewed pairs; a one-pair
      // translation stays a preview capability.
      if (!id || !alignmentCanApply || !alignmentCandidate) return;
      // Pin the exact measured peak tables the anchors were drawn from, so
      // the retained record names the data the scientist authorized.
      const pinFor = (traceId: string) => {
          const trace = evidence?.traces.find((t) => t.id === traceId),
            artifact = evidence?.artifactPins.find(
              (p) => p.recordId === trace?.peakArtifactId,
            );
          return trace?.peakArtifactId
            ? {
                id: trace.peakArtifactId,
                ...(artifact?.revision ? { revision: artifact.revision } : {}),
              }
            : null;
        },
        standardPin = pinFor(STANDARD_ID),
        samplePin = pinFor(id),
        anchorRts = alignmentCandidate.anchors.map((a) => a.standardRtMin);
      const alignment: GcRetentionAlignmentRecord = {
        ...alignmentCandidate,
        // Bracket policy travels with the record (M4): inside the anchor
        // bracket the alignment expectation drives matching; outside it the
        // ordinary native-RT rule keeps its place and labels its basis.
        bracketPolicy: {
          minStandardRtMin: Math.min(...anchorRts),
          maxStandardRtMin: Math.max(...anchorRts),
          outsideBracket: "native-standard-rt",
        },
        appliedAt: new Date().toISOString(),
        ...(config.standardRef ? { standardRef: config.standardRef } : {}),
        ...(standardPin && samplePin
          ? {
              sourcePins: {
                standardPeakTable: standardPin,
                samplePeakTable: samplePin,
              },
            }
          : {}),
      };
      // Capture the before/after of the provisional assignments this apply
      // changes, for the review summary shown after the edit lands.
      const sample = config.samples.find((s) => s.id === id);
      if (sample) {
        const before = sample.provisionalMatches ?? [],
          changes: Array<{
            standardPeak: number;
            before: number | null;
            after: number | null;
          }> = [];
        for (const anchor of alignment.anchors) {
          const prev = before.find((m) => m.standardPeak === anchor.standardPeak)
              ?.samplePeak ?? null,
            next = anchor.samplePeak;
          if (prev !== next)
            changes.push({
              standardPeak: anchor.standardPeak,
              before: prev,
              after: next,
            });
        }
        setAlignmentAppliedSummary({
          sampleId: id,
          changes,
          beforeMatches: (evidence?.matches ?? [])
            .filter((m) => m.sampleId === id)
            .map((m) => ({
              standardPeak: m.standardPeak,
              samplePeak: m.samplePeak,
            })),
          beforeHash: evidence?.evidenceHash ?? "",
        });
      }
      change((c) => {
        const target = c.samples.find((s) => s.id === id);
        if (!target) return c;
        target.alignment = alignment;
        // Each anchor becomes an explicit provisional match with its reason.
        for (const anchor of alignment.anchors)
          target.provisionalMatches = [
            ...(target.provisionalMatches ?? []).filter(
              (m) => m.standardPeak !== anchor.standardPeak,
            ),
            {
              standardPeak: anchor.standardPeak,
              samplePeak: anchor.samplePeak,
              reason: ALIGNMENT_ANCHOR_REASON,
            },
          ];
        return c;
      });
      setAlignmentFor(null);
      setShowMeasuredRef(false);
    },
    clearAlignment = () => {
      const id = alignmentFor;
      if (!id) return;
      change((c) => {
        const sample = c.samples.find((s) => s.id === id);
        if (sample) {
          // Clearing removes the anchor-derived provisional matches too:
          // they exist only because of the alignment, and keeping them would
          // freeze phantom matches into saved reports.
          const kept = (sample.provisionalMatches ?? []).filter(
            (m) => m.reason !== ALIGNMENT_ANCHOR_REASON,
          );
          if (kept.length) sample.provisionalMatches = kept;
          else delete sample.provisionalMatches;
          delete sample.alignment;
        }
        return c;
      });
      setAlignmentAppliedSummary((current) =>
        current?.sampleId === id ? null : current,
      );
    };
  const remove = (ids: string[]) => {
    change((c) => ({
      ...c,
      samples: c.samples.filter((s) => !ids.includes(s.id)),
    }));
    setChecked((current) => current.filter((id) => !ids.includes(id)));
  };
  const sampleMenu = (id: string) => (
    <Menu
      label={
        "Options for " +
        (config.samples.find((s) => s.id === id)?.label ?? "standard")
      }
    >
      <HistoryAndSources includeWorkingTask={model.owned} label="Why this setting?" target={{kind:"record",id:evidence?.traces.find(t=>t.id===id)?.analysisRunId??runId}} context={{sampleId:id,parameters:config.samples.find(s=>s.id===id)?.parameters??config.standardSource?.parameters??{}}}/>
      <button
        type="button"
        onClick={() =>
          updateDisplay({
            hiddenSamples: (display.hiddenSamples ?? []).includes(id)
              ? (display.hiddenSamples ?? []).filter((s) => s !== id)
              : [...(display.hiddenSamples ?? []), id],
          })
        }
      >
        {(display.hiddenSamples ?? []).includes(id)
          ? "Show trace"
          : "Hide trace"}
      </button>
      <button
        type="button"
        onClick={() => {
          setInspectedSample(id);
          setFocus(null);
        }}
      >
        Inspect measured peaks
      </button>
      <button type="button" onClick={() => openAlignment(id)}>
        Align retention times…
      </button>
      <button type="button" onClick={() => setSettings([id])}>
        Integration settings
      </button>
      <button type="button" onClick={() => void model.run([id], true)}>
        Re-integrate
      </button>
      {["queued", "running"].includes(currentJob(id)?.status ?? "") && (
        <button
          type="button"
          onClick={() => void model.cancel([currentJob(id)!.id])}
        >
          Cancel integration
        </button>
      )}
      <button type="button" onClick={() => remove([id])}>
        Remove sample
      </button>
      <label>
        Display shift (min)
        <input
          type="number"
          step="0.01"
          aria-label={
            "Display shift for " +
            (config.samples.find((s) => s.id === id)?.label ?? id)
          }
          value={display.shifts?.[id] ?? 0}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isFinite(value) && Math.abs(value) <= 60)
              updateDisplay({ shifts: { ...display.shifts, [id]: value } });
          }}
        />
      </label>
      <small>
        Display shift changes the overlay only. Matching and measured RT stay
        unchanged.
      </small>
    </Menu>
  );
  const focusTrace = evidence?.traces.find((t) => t.id === focus?.sampleId),
    focusPeak = focusTrace?.peaks.find((p) => p.peak === focus?.peak),
    inspect = evidence?.traces.find(
      (t) => t.id === (inspectedSample ?? focus?.sampleId),
    ),
    allIncluded = evidence?.targets.every(
      (t) => !config.excludedStandardPeaks?.includes(t.standardPeak),
    ),
    savedView = finalSave.saved;
  return (
    <main className="gc-visual" data-testid="gc-visual-analyzer">
      <header className="gc-visual__header">
        <div>
          <h1>{config.title ?? "Compare GC samples"}</h1>
          <p>{catalog?.run.payload.title ?? runId}</p>
        </div>
        <div className="gc-visual__actions">
          {savedView && savedView.evidenceHash===evidence?.evidenceHash && <span role="status">Saved</span>}
          {model.stage === "view" && (
            <>
              <button
                type="button"
                disabled={!model.canUndo || !!model.editPending}
                onClick={() => void model.undo().catch(() => {})}
              >
                Undo
              </button>
              <Menu label="Analysis options">
                <HistoryAndSources includeWorkingTask={model.owned} target={{kind:"record",id:runId}}/>
                <label>Analysis title<input aria-label="Analysis title" value={config.title??""} onChange={e=>change(c=>({...c,title:e.target.value}))}/></label>
                <label>Analysis notes<textarea aria-label="Analysis notes" value={config.reporting?.notes??""} onChange={e=>change(c=>({...c,reporting:{...c.reporting,notes:e.target.value}}))}/></label>
                <button
                  type="button"
                  onClick={() => setReferencePicker((v) => !v)}
                >
                  Change reference standard
                </button>
                <button type="button" onClick={() => setSavedPicker(true)}>
                  Add saved acquisitions
                </button>
                <button
                  type="button"
                  onClick={() => setSettings(config.samples.map((s) => s.id))}
                >
                  Settings for all samples
                </button>
                <button
                  type="button"
                  onClick={() => void model.run(undefined, true)}
                >
                  Re-integrate all samples
                </button>
                <button
                  type="button"
                  disabled={!running.length}
                  onClick={() => void model.cancel()}
                >
                  Cancel all integrations
                </button>
                <button
                  type="button"
                  onClick={() => updateDisplay({ hiddenSamples: [] })}
                >
                  Show all traces
                </button>
              </Menu>
              <button
                className="gc-visual__primary"
                type="button"
                disabled={
                  !evidence ||
                  model.evidencePending ||
                  finalSave.busy ||
                  !!model.editPending
                }
                onClick={() => void finalSave.start()}
              >
                {finalSave.busy ? "Saving analysis…" : "Save analysis"}
              </button>
            </>
          )}
        </div>
      </header>
      {(catalogError || model.error) && (
        <div role="alert" className="gc-visual__notice">
          {catalogError || model.error}
          {model.retryRequest ? (
            <button
              type="button"
              onClick={() =>
                void model.run(undefined, false, model.retryRequest!)
              }
            >
              Recover request
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                void model
                  .reload()
                  .catch((cause) => model.setError((cause as Error).message))
              }
            >
              Reload analysis
            </button>
          )}
        </div>
      )}
      {model.stage === "select" ? (
        <section
          className="gc-visual__select"
          data-journey-board="gc-analysis-select"
        >
          <h2>Choose a standard and your samples</h2>
          <p>
            Analyze opens the chromatograms and measured peak table. You can add
            more samples and adjust settings there.
          </p>
          {standardControl}
          <div className="gc-visual__sample-intake">
            <h3>Samples · {config.samples.length}</h3>
            <div className="gc-visual__actions">
              <button type="button" onClick={() => setPicker("samples")}>
                Choose sample folders
              </button>
              <button type="button" onClick={() => setSavedPicker(true)}>
                Choose saved acquisitions
              </button>
            </div>
            {!config.samples.length ? (
              <p>No samples selected.</p>
            ) : (
              <ul>
                {config.samples.map((s) => (
                  <li key={s.id}>
                    <span>{s.label}</span>
                    <button
                      type="button"
                      aria-label={"Remove " + s.label}
                      onClick={() => remove([s.id])}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className="gc-visual__primary gc-visual__analyze"
            disabled={
              !(config.standardRef || config.standardSource) ||
              !config.samples.length ||
              model.starting
            }
            onClick={() => void model.analyze()}
          >
            Analyze{" "}
            {config.samples.length
              ? `${config.samples.length} sample${config.samples.length === 1 ? "" : "s"}`
              : ""}
          </button>
        </section>
      ) : (
        <>
          {referencePicker && (
            <section className="gc-visual__inline">
              {standardControl}
              <button type="button" onClick={() => setReferencePicker(false)}>
                Done
              </button>
            </section>
          )}
          <section
            className="gc-visual__sample-bar"
            data-journey-board="gc-analysis-integrate-compare"
          >
            <div>
              <strong>{config.samples.length} samples</strong>
              <span role="status">
                {model.starting
                  ? "Opening chromatograms…"
                  : running.length
                    ? `${running.length} integration${running.length === 1 ? "" : "s"} running`
                    : "Working comparison · provisional RT matches"}
              </span>
            </div>
            <button type="button" onClick={() => setPicker("samples")}>
              Add sample folders
            </button>
          </section>
          {baselinePanel.open && (
            <GcBaselinePanel
              traces={evidence?.traces ?? []}
              sampleIds={config.samples.map((s) => s.id)}
              selectedSampleId={
                baselinePanel.sampleId ?? config.samples[0]?.id ?? ""
              }
              onSelectSample={(id) =>
                setBaselinePanel((c) => ({ ...c, sampleId: id }))
              }
              mode={baselinePanel.mode}
              onMode={(mode) => setBaselinePanel((c) => ({ ...c, mode }))}
              onClose={() =>
                setBaselinePanel((c) => ({ ...c, open: false }))
              }
              sources={baselineSources}
              appliedChanges={model.session?.baselineChanges}
              matchedAreas={matchedAreas}
              onApply={(input) =>
                model.applyBaseline({
                  sampleIds: input.sampleIds,
                  method: input.method,
                  params: input.params,
                })
              }
              onUndo={(sampleIds) =>
                model.applyBaseline({ sampleIds, undo: true })
              }
            />
          )}
          <GcOverlayPlot
            onBaseline={toggleBaseline}
            baselineView={
              baselinePanel.open &&
              baselinePanel.mode !== "original" &&
              baselinePanel.sampleId
                ? {
                    sampleId: baselinePanel.sampleId,
                    mode: baselinePanel.mode,
                  }
                : null
            }
            traces={
              evidence?.traces.filter(
                (t) =>
                  t.id === STANDARD_ID ||
                  config.samples.some((s) => s.id === t.id),
              ) ?? [
                {
                  id: STANDARD_ID,
                  label: "Standard",
                  role: "standard",
                  timeMin: [],
                  signalPa: [],
                  t0Min: 0,
                  tEndMin: 1,
                  sourceSampleCount: 0,
                  representation: "loading",
                  peaks: [],
                },
                ...config.samples.map((s) => ({
                  id: s.id,
                  label: s.label,
                  role: "sample" as const,
                  timeMin: [],
                  signalPa: [],
                  t0Min: 0,
                  tEndMin: 1,
                  sourceSampleCount: 0,
                  representation: "loading",
                  peaks: [],
                })),
              ]
            }
            hidden={display.hiddenSamples ?? []}
            normalization={display.normalization ?? "raw"}
            shifts={display.shifts ?? {}}
            alignments={plotAlignments}
            alignmentCaption={
              plotAlignment
                ? `reference alignment driven by ${plotAlignment.label}`
                : undefined
            }
            measuredReference={showMeasuredRef}
            colors={colors}
            focus={focus}
            onFocus={plotFocus}
            onVisibility={(hiddenSamples) => updateDisplay({ hiddenSamples })}
            onNormalization={(normalization) =>
              updateDisplay({ normalization })
            }
            onWindow={(range) => {
              if (range === null) return model.setWindow(null);
              const a = plotAlignments[STANDARD_ID],
                shift = display.shifts?.[STANDARD_ID] ?? 0,
                // The standard's native window under the active alignment;
                // without one the server falls back to the display shift.
                native = (t: number) =>
                  a ? (t - shift - a.intercept) / a.slope : t - shift;
              model.setWindow({
                startMin: range[0],
                endMin: range[1],
                ...(a
                  ? {
                      refStartMin: native(range[0]),
                      refEndMin: native(range[1]),
                    }
                  : {}),
              });
            }}
            onAlign={() => {
              const id =
                alignmentFor ??
                (focus && focus.sampleId !== STANDARD_ID
                  ? focus.sampleId
                  : null) ??
                inspectedSample ??
                config.samples[0]?.id;
              if (id) openAlignment(id);
            }}
            picking={
              alignmentFor !== null && alignmentPreview && alignmentSample
                ? { sampleId: alignmentFor, label: alignmentSample.label }
                : null
            }
          />
          {alignmentAppliedSummary && alignmentFor === null && (
            <p
              className="gc-visual__notice"
              role="status"
              data-testid="gc-rt-applied-summary"
            >
              Applied retention alignment for{" "}
              {config.samples.find(
                (s) => s.id === alignmentAppliedSummary.sampleId,
              )?.label ?? alignmentAppliedSummary.sampleId}
              {alignmentAppliedSummary.changes.length === 0
                ? " · no provisional assignments changed."
                : " · provisional matches now: " +
                  alignmentAppliedSummary.changes
                    .map(
                      (c) =>
                        `reference peak ${c.standardPeak}: ${
                          c.before === null
                            ? "unassigned"
                            : "sample peak " + c.before
                        } → sample peak ${c.after}`,
                    )
                    .join("; ") +
                  "."}
              {alignmentMatrixChanges && (
                <>{" "}
                  {alignmentMatrixChanges.length === 0
                    ? "Matrix changes: none beyond the provisional assignments above."
                    : "Matrix changes: " +
                      alignmentMatrixChanges.join("; ") +
                      "."}
                </>
              )}
              {alignmentAppliedSummary &&
                evidence &&
                evidence.evidenceHash === alignmentAppliedSummary.beforeHash &&
                " Matching changes refresh with the next evidence read."}
              {" "}Measured retention times, areas and integrations are
              unchanged.
            </p>
          )}
          {alignmentFor !== null && alignmentSample && (
            <section
              className="gc-visual__inline"
              aria-label="Retention time alignment"
              data-testid="gc-rt-alignment-panel"
            >
              <header>
                <h2>Align retention times · {alignmentSample.label}</h2>
                <button
                  type="button"
                  onClick={() => {
                    setAlignmentFor(null);
                    setShowMeasuredRef(false);
                  }}
                >
                  Close alignment panel
                </button>
              </header>
              <p>
                Pair measured standard peaks with the measured sample peaks
                they correspond to. One pair previews a pure translation;
                two separated pairs fit the retention scale and are required
                to apply. The preview only redraws the standard trace —
                measured retention times, areas and integrations are never
                changed. Targets outside the two-anchor bracket keep the
                ordinary native-RT matching rule and keep their native basis.
              </p>
              {[0, 1].map((index) => (
                <label key={index}>
                  Anchor {index + 1}
                  {index === 1 && <small> · optional second pair</small>}
                  <select
                    aria-label={`Anchor ${index + 1} standard peak`}
                    value={alignmentPairs[index]!.standardPeak ?? ""}
                    onChange={(e) =>
                      setAlignmentPairs((current) =>
                        current.map((pair, i) =>
                          i === index
                            ? {
                                ...pair,
                                standardPeak: e.target.value
                                  ? Number(e.target.value)
                                  : null,
                              }
                            : pair,
                        ),
                      )
                    }
                  >
                    <option value="">Standard peak…</option>
                    {alignmentStdTrace?.peaks.map((p) => (
                      <option key={p.peak} value={p.peak}>
                        Peak {p.peak} · {numberText(p.rt_min)} min
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label={`Anchor ${index + 1} sample peak`}
                    value={alignmentPairs[index]!.samplePeak ?? ""}
                    onChange={(e) =>
                      setAlignmentPairs((current) =>
                        current.map((pair, i) =>
                          i === index
                            ? {
                                ...pair,
                                samplePeak: e.target.value
                                  ? Number(e.target.value)
                                  : null,
                              }
                            : pair,
                        ),
                      )
                    }
                  >
                    <option value="">Sample peak…</option>
                    {alignmentSampleTrace?.peaks.map((p) => (
                      <option key={p.peak} value={p.peak}>
                        Peak {p.peak} · {numberText(p.rt_min)} min
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {alignmentError && <p role="alert">{alignmentError}</p>}
              {alignmentCandidate && (
                <p role="status" data-testid="gc-rt-alignment-preview-status">
                  Preview: standard scale ×
                  {numberText(alignmentCandidate.transform.slope, 4)} ({
                    numberText(
                      retentionScalePercent(alignmentCandidate.transform),
                      2,
                    )
                  }
                  %){alignmentCanApply
                    ? " · two-anchor scale"
                    : " · pure translation"}
                  . Applying this is one working-analysis edit; no integration
                  runs.
                </p>
              )}
              {alignmentCandidate &&
                (() => {
                  // Signed shift the alignment corrects at the last complete
                  // anchor: sample minutes minus measured standard minutes.
                  const complete = alignmentAnchorPairs.filter(
                    (p): p is NonNullable<typeof p> => Boolean(p),
                  ),
                    anchor = complete[complete.length - 1];
                  if (!anchor) return null;
                  const shift = anchor.sampleRtMin - anchor.standardRtMin,
                    direction =
                      Math.abs(shift) < 1e-9
                        ? "no shift"
                        : shift > 0
                          ? "sample later than standard"
                          : "sample earlier than standard";
                  return (
                    <p
                      role="status"
                      data-testid="gc-rt-shift-summary"
                    >
                      Signed shift at the anchors: {shift > 0 ? "+" : ""}
                      {numberText(shift)} min · {direction}. The alignment
                      moves the standard overlay onto the sample axis only.
                    </p>
                  );
                })()}
              {alignmentCandidate && alignmentThirdCheck.length > 0 && (
                <div data-testid="gc-rt-third-peak-check">
                  <h3>Fit check on unused peaks</h3>
                  <p>
                    Predicted through the fit, not refit. A residual is a check
                    on the anchors; it changes no match.
                  </p>
                  <ul>
                    {alignmentThirdCheck.map((c) => (
                      <li key={c.standardPeak}>
                        {c.label} · standard{" "}
                        {numberText(
                          alignmentStdTrace?.peaks.find(
                            (p) => p.peak === c.standardPeak,
                          )?.rt_min,
                        )}
                        {" "}min → predicted {numberText(c.predictedRtMin)} min
                        {c.extrapolated &&
                          " · outside the anchor bracket (extrapolated)"}
                        {c.measuredRtMin === null
                          ? " · no unique sample peak within ±0.5 min"
                          : ` · measured ${numberText(c.measuredRtMin)} min · residual ${residualText(c.residualRtMin!)} min`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {alignmentSample.alignment && (
                <p role="status">
                  Applied {alignmentSample.alignment.appliedAt} · scale ×
                  {numberText(alignmentSample.alignment.transform.slope, 4)}
                  {evidence?.alignmentDiagnostics?.[alignmentSample.id] && (
                    <small role="alert">
                      {" "}
                      {evidence.alignmentDiagnostics[alignmentSample.id]}
                    </small>
                  )}
                </p>
              )}
              <div className="gc-visual__actions">
                <label>
                  <input
                    type="checkbox"
                    data-testid="gc-rt-measured-reference"
                    aria-label="Show measured standard reference"
                    checked={showMeasuredRef}
                    onChange={(e) => setShowMeasuredRef(e.target.checked)}
                  />
                  Show measured standard reference
                </label>
                <label>
                  <input
                    type="checkbox"
                    aria-label="Preview alignment on the overlay"
                    checked={alignmentPreview}
                    onChange={(e) => setAlignmentPreview(e.target.checked)}
                  />
                  Preview on the overlay
                </label>
                {alignmentCandidate && !alignmentCanApply && (
                  <p role="note" data-testid="gc-rt-apply-requirement">
                    Applying requires two reviewed pairs; one pair only
                    previews the translation and is never applied to
                    provisional matches.
                  </p>
                )}
                <button
                  type="button"
                  className="gc-visual__primary"
                  disabled={!alignmentCanApply || model.editPending > 0}
                  onClick={applyAlignment}
                >
                  Use alignment for provisional matches
                </button>
                {alignmentSample.alignment && (
                  <button type="button" onClick={clearAlignment}>
                    Clear applied alignment
                  </button>
                )}
              </div>
            </section>
          )}
          <section className="gc-visual__matrix">
            <header>
              <div>
                <h2>Compound-by-sample table</h2>
                <p>
                  {metricNames[metric]}. Missing or ambiguous peaks remain
                  unknown; an empty cell is not zero.{" "}
                  {sampleSummary &&
                    `Mean and CV (%) summarize ${sampleSummary.metric.label} across the selected sample acquisitions (sample SD, n−1); the reference standard never contributes.`}
                </p>
              </div>
              <Menu label="Compound table options">
                <label>
                  Displayed field
                  <select
                    aria-label="Comparison metric"
                    value={metric}
                    onChange={(e) => updateDisplay({ metric: e.target.value })}
                  >
                    {Object.entries(metricNames).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() =>
                    change((c) => ({ ...c, excludedStandardPeaks: [] }))
                  }
                >
                  Include all reference peaks
                </button>
                <button
                  type="button"
                  onClick={() =>
                    change((c) => ({
                      ...c,
                      excludedStandardPeaks:
                        evidence?.targets.map((t) => t.standardPeak) ?? [],
                    }))
                  }
                >
                  Exclude all reference peaks
                </button>
              </Menu>
            </header>
            {metric === "selected_area_percent" && (
              <p>
                100 × each included compound area ÷ the sum of included compound
                areas in that sample. Every included area must be usable. Values
                are area percentages, not concentrations.
              </p>
            )}
            {evidence?.standardStatus === "provisional" && (
              <p className="gc-visual__notice">
                Provisional reference: measured peaks may be compared, but their
                chemical identities are not confirmed.
              </p>
            )}
            <div
              className="gc-visual__scroll"
              role="region"
              aria-label="Compound-by-sample values"
              tabIndex={0}
            >
              <table>
                <caption>
                  {metricNames[metric]} · provisional measured RT
                  correspondences
                </caption>
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        aria-label="Include all reference peaks"
                        checked={!!allIncluded && !!evidence?.targets.length}
                        onChange={(e) =>
                          change((c) => ({
                            ...c,
                            excludedStandardPeaks: e.target.checked
                              ? []
                              : (evidence?.targets.map((t) => t.standardPeak) ??
                                []),
                          }))
                        }
                      />
                    </th>
                    <th>Reference compound / peak</th>
                    <th>Standard</th>
                    {config.samples.map((s) => (
                      <th key={s.id}>
                        <span
                          className="gc-swatch"
                          style={{ background: colors[s.id] }}
                        />
                        {s.label}
                        {sampleMenu(s.id)}
                        {metric === "selected_area_percent" && (
                          <small>
                            Included area:{" "}
                            {numberText(
                              evidence?.matrix.columns.find(
                                (c) => c.id === s.id,
                              )?.denominator,
                            )}{" "}
                            pA·min
                          </small>
                        )}
                      </th>
                    ))}
                    {sampleSummary && (
                      <>
                        <th>Contributing</th>
                        <th>Mean ({sampleSummary.metric.unit})</th>
                        <th>CV (%)</th>
                      </>
                    )}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence?.matrix.rows.map((row) => (
                    <tr
                      key={row.standardPeak}
                      className={
                        config.excludedStandardPeaks?.includes(row.standardPeak)
                          ? "gc-visual__excluded"
                          : ""
                      }
                    >
                      <td>
                        <input
                          type="checkbox"
                          aria-label={"Include " + row.label}
                          checked={
                            !config.excludedStandardPeaks?.includes(
                              row.standardPeak,
                            )
                          }
                          onChange={(e) =>
                            change((c) => ({
                              ...c,
                              excludedStandardPeaks: e.target.checked
                                ? (c.excludedStandardPeaks ?? []).filter(
                                    (p) => p !== row.standardPeak,
                                  )
                                : [
                                    ...new Set([
                                      ...(c.excludedStandardPeaks ?? []),
                                      row.standardPeak,
                                    ]),
                                  ],
                            }))
                          }
                        />
                      </td>
                      <th scope="row">
                        {row.label}
                        {row.group && (
                          <small>Co-eluting group · combined area only</small>
                        )}
                      </th>
                      {[STANDARD_ID, ...config.samples.map((s) => s.id)].map(
                        (id) => {
                          const cell =
                              row.cells[
                                id === STANDARD_ID ? "standard-reference" : id
                              ],
                            value = cell?.[metric as keyof GcWorkingCell],
                            excluded = cell?.state === "excluded";
                          return (
                            <td
                              key={id}
                              className={excluded ? "gc-visual__excluded" : ""}
                            >
                              <button
                                type="button"
                                className="gc-value"
                                disabled={
                                  cell?.peak === null ||
                                  cell?.peak === undefined
                                }
                                onClick={() =>
                                  setFocus({ sampleId: id, peak: cell!.peak! })
                                }
                                title={cell?.diagnostic}
                                aria-label={`${row.label}, ${id === STANDARD_ID ? "Standard" : config.samples.find((s) => s.id === id)?.label}: ${numberText(value)}`}
                              >
                                {numberText(value)}
                              </button>
                              {excluded ? (
                                <small>Excluded</small>
                              ) : (
                                cell?.state !== "matched" && (
                                  <small title={cell?.diagnostic}>
                                    {cell?.state === "awaiting-integration"
                                      ? "Integrating…"
                                      : "Unresolved"}
                                  </small>
                                )
                              )}
                              {!excluded &&
                                cell?.state === "matched" &&
                                cell.matchBasis === "aligned-rt" && (
                                  <small
                                    className="gc-value__aligned-basis"
                                    data-testid="gc-rt-aligned-cell"
                                    title={`Matched through the applied retention alignment; expected sample RT ${numberText(cell.alignedExpectedRtMin)} min. Measured retention times are unchanged.`}
                                  >
                                    aligned basis · expected{" "}
                                    {numberText(cell.alignedExpectedRtMin)} min
                                  </small>
                                )}
                              {!excluded &&
                                cell?.state === "matched" &&
                                cell.matchBasis === "standard-rt" && (
                                  <small
                                    className="gc-value__aligned-basis"
                                    data-testid="gc-rt-native-basis-cell"
                                    title="Matched on the ordinary native standard-RT rule: this reference peak sits outside the applied alignment's anchor bracket, so the alignment expectation is not used for it."
                                  >
                                    native basis
                                  </small>
                                )}
                            </td>
                          );
                        },
                      )}
                      {sampleSummary &&
                        (() => {
                          const stat = summaryByPeak.get(row.standardPeak);
                          if (!stat) return null;
                          return (
                            <>
                              <td title={`Sample acquisitions contributing, of ${stat.total} selected samples.`}>
                                {stat.contributing}/{stat.total}
                              </td>
                              <td
                                title={
                                  stat.meanUnavailableReason ??
                                  "Arithmetic mean of contributing sample acquisitions (sample SD summary)."
                                }
                              >
                                {numberText(stat.mean)}
                                {stat.mean === null && <small>Unavailable</small>}
                              </td>
                              <td
                                title={
                                  stat.cvUnavailableReason ??
                                  "100 × sample standard deviation (n−1) ÷ mean."
                                }
                              >
                                {stat.cvPercent === null ? (
                                  <>
                                    —<small>Unavailable</small>
                                  </>
                                ) : (
                                  numberText(stat.cvPercent, 2)
                                )}
                              </td>
                            </>
                          );
                        })()}
                      <td>
                        <Menu label={"Options for " + row.label}>
                          <button
                            type="button"
                            onClick={() =>
                              setFocus({
                                sampleId: STANDARD_ID,
                                peak: row.standardPeak,
                              })
                            }
                          >
                            Inspect reference peak
                          </button>
                          <button
                            type="button"
                            onClick={() => setMatchPeak(row.standardPeak)}
                          >
                            Inspect / change sample matches
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              change((c) => ({
                                ...c,
                                excludedStandardPeaks:
                                  c.excludedStandardPeaks?.includes(
                                    row.standardPeak,
                                  )
                                    ? c.excludedStandardPeaks.filter(
                                        (p) => p !== row.standardPeak,
                                      )
                                    : [
                                        ...(c.excludedStandardPeaks ?? []),
                                        row.standardPeak,
                                      ],
                              }))
                            }
                          >
                            {config.excludedStandardPeaks?.includes(
                              row.standardPeak,
                            )
                              ? "Include in calculation"
                              : "Exclude from calculation"}
                          </button>
                        </Menu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!evidence?.matrix.rows.length && (
              <p role="status">
                Measured peak values will appear here as integration results
                arrive. The raw traces remain available above.
              </p>
            )}
            {evidence?.unavailable.map((item) => (
              <p key={item.label}>
                {item.label}: {item.reason}. No zero quantity inferred.
              </p>
            ))}
          </section>
          <section className="gc-visual__samples">
            <header>
              <h2>Samples</h2>
              <div className="gc-visual__actions">
                <button type="button" onClick={() => setChecked(allIds)}>
                  Select all samples
                </button>
                <button type="button" onClick={() => setChecked([])}>
                  Deselect all samples
                </button>
                <Menu label="Sample table options">
                  <button
                    type="button"
                    disabled={!selectedIds.length}
                    onClick={() => setSettings(selectedIds)}
                  >
                    Settings for selected samples
                  </button>
                  <button
                    type="button"
                    disabled={!selectedIds.length}
                    onClick={() => void model.run(selectedIds, true)}
                  >
                    Re-integrate selected samples
                  </button>
                  <button
                    type="button"
                    disabled={!selectedIds.length}
                    onClick={() =>
                      updateDisplay({
                        hiddenSamples: [
                          ...new Set([
                            ...(display.hiddenSamples ?? []),
                            ...selectedIds,
                          ]),
                        ],
                      })
                    }
                  >
                    Hide selected traces
                  </button>
                  <button
                    type="button"
                    disabled={!selectedIds.length}
                    onClick={() => remove(selectedIds)}
                  >
                    Remove selected samples
                  </button>
                </Menu>
              </div>
            </header>
            <div className="gc-visual__scroll">
              <table>
                <thead>
                  <tr>
                    <th>Select</th>
                    <th>Sample</th>
                    <th>Integration</th>
                    <th>Peaks</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {config.samples.map((sample) => {
                    const job = currentJob(sample.id),
                      trace = evidence?.traces.find((t) => t.id === sample.id),
                      status =
                        job?.status ??
                        (trace?.analysisRunId
                          ? "succeeded"
                          : "awaiting integration");
                    return (
                      <tr key={sample.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={"Select sample " + sample.label}
                            checked={checked.includes(sample.id)}
                            onChange={(e) =>
                              setChecked((current) =>
                                e.target.checked
                                  ? [...current, sample.id]
                                  : current.filter((id) => id !== sample.id),
                              )
                            }
                          />
                        </td>
                        <th scope="row">
                          <span
                            className="gc-swatch"
                            style={{ background: colors[sample.id] }}
                          />
                          {sample.label}
                        </th>
                        <td>
                          <span
                            role={
                              ["running", "queued"].includes(status)
                                ? "status"
                                : undefined
                            }
                          >
                            {status === "succeeded" ? "Ready" : status}
                          </span>
                          {job?.error && (
                            <small role="alert">{job.error}</small>
                          )}
                          {evidence?.diagnostics[sample.id] && (
                            <small>{evidence.diagnostics[sample.id]}</small>
                          )}
                          {sample.alignment && (
                            <small
                              data-testid={`gc-rt-alignment-note-${sample.id}`}
                            >
                              RT alignment applied
                              {evidence?.alignmentDiagnostics?.[sample.id]
                                ? " · not used for provisional matches"
                                : ""}
                            </small>
                          )}
                          {["failed", "cancelled", "interrupted"].includes(
                            status,
                          ) && (
                            <button
                              type="button"
                              onClick={() =>
                                void model.run(
                                  [sample.id],
                                  status !== "interrupted",
                                )
                              }
                            >
                              {status === "interrupted"
                                ? "Recover run"
                                : "Retry integration"}
                            </button>
                          )}
                        </td>
                        <td>
                          {trace?.analysisRunId ? trace.peaks.length : "—"}
                        </td>
                        <td>{sampleMenu(sample.id)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          {(focusPeak || inspect) && (
            <section
              className="gc-visual__inline"
              aria-label="Measured peak details"
            >
              <header>
                <h2>
                  {focusPeak
                    ? `${focusTrace!.label} · peak ${focusPeak.peak}`
                    : `Peaks · ${inspect?.label}`}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setFocus(null);
                    setInspectedSample(null);
                  }}
                >
                  Close peak details
                </button>
              </header>
              {focusPeak && (
                <>
                  <p>
                    Measured RT: {numberText(focusPeak.rt_min)} min · area:{" "}
                    {numberText(focusPeak.area_pa_min)} pA·min · height:{" "}
                    {numberText(focusPeak.height_pa)} pA
                    {focusPeak.saturated ? " · Saturated" : ""}
                  </p>
                  {focusTrace?.role === "sample" && (
                    <button
                      type="button"
                      onClick={() =>
                        exclude(
                          focusTrace.id,
                          focusPeak.peak,
                          !config.samples
                            .find((s) => s.id === focusTrace.id)
                            ?.excludedPeaks?.includes(focusPeak.peak),
                        )
                      }
                    >
                      {config.samples
                        .find((s) => s.id === focusTrace!.id)
                        ?.excludedPeaks?.includes(focusPeak.peak)
                        ? "Include this peak"
                        : "Exclude this peak from calculations"}
                    </button>
                  )}
                </>
              )}
              <div className="gc-visual__scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Include</th>
                      <th>Peak</th>
                      <th>Measured RT (min)</th>
                      <th>Area (pA·min)</th>
                      <th>Height (pA)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inspect?.peaks.map((p) => (
                      <tr key={p.peak}>
                        <td>
                          <input
                            type="checkbox"
                            disabled={inspect.role === "standard"}
                            aria-label={`Include ${inspect.label} peak ${p.peak}`}
                            checked={
                              !config.samples
                                .find((s) => s.id === inspect.id)
                                ?.excludedPeaks?.includes(p.peak)
                            }
                            onChange={(e) =>
                              exclude(inspect.id, p.peak, !e.target.checked)
                            }
                          />
                        </td>
                        <th>
                          <button
                            type="button"
                            onClick={() =>
                              setFocus({ sampleId: inspect.id, peak: p.peak })
                            }
                          >
                            {p.peak}
                          </button>
                        </th>
                        <td>{numberText(p.rt_min)}</td>
                        <td>{numberText(p.area_pa_min)}</td>
                        <td>{numberText(p.height_pa)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {savedView && (
            <section
              className="gc-visual__saved"
              data-journey-board="gc-analysis-publish"
            >
              <h2>Saved analysis</h2>
              <p>{savedView.evidenceHash===evidence?.evidenceHash ? "These displayed values are saved." : "The current view has changed. Exports retain the saved values."}</p>
              <div className="gc-visual__actions">{(["csv","json","html"] as const).map(format=><button key={format} type="button" onClick={()=>void downloadGcReport(runId,savedView.reportId,format).catch(cause=>model.setError((cause as Error).message))}>Export {format.toUpperCase()}</button>)}</div>
              <details><summary>Inspect saved values</summary><FrozenAnalysisValues review={savedView.scientificReview}/></details>
            </section>
          )}
        </>
      )}
      {finalSave.notice && <p role="status">{finalSave.notice}</p>}
      {finalSave.error && !finalSave.review && <p role="alert">{finalSave.error}</p>}
      {finalSave.error && finalSave.pendingReview && !finalSave.review && <button type="button" disabled={finalSave.busy} onClick={()=>void finalSave.back()}>Back to analysis</button>}
      {finalSave.review && <GcAnalysisSaveReview review={finalSave.review} busy={finalSave.busy} error={finalSave.error} stale={finalSave.stale} retry={finalSave.retry} onBack={()=>void finalSave.back()} onSave={password=>void finalSave.confirm(password)}/>}
      {picker && (
        <GcFolderPicker
          purpose="comparison"
          single={picker === "standard"}
          existing={
            picker === "samples"
              ? config.samples.flatMap((s) =>
                  s.source.folder ? [s.source.folder] : [],
                )
              : []
          }
          onAdd={addFolders}
          onClose={() => setPicker(null)}
        />
      )}
      {savedPicker && (
        <GcDialog
          label="Choose saved acquisitions"
          onClose={() => setSavedPicker(false)}
        >
          <header>
            <h2>Saved acquisitions</h2>
            <button type="button" onClick={() => setSavedPicker(false)}>
              Close
            </button>
          </header>
          <p>
            Choose files to add to this same comparison. Existing successful
            integrations are reused.
          </p>
          {catalog?.sampleSources.map((s) => (
            <label className="gc-visual__check" key={s.measurementId}>
              <input
                type="checkbox"
                checked={sourceSelection.includes(s.measurementId)}
                disabled={config.samples.some(
                  (sample) => sample.source.measurementId === s.measurementId,
                )}
                onChange={(e) =>
                  setSourceSelection((current) =>
                    e.target.checked
                      ? [...current, s.measurementId]
                      : current.filter((id) => id !== s.measurementId),
                  )
                }
              />
              {s.label}
            </label>
          ))}
          <button
            type="button"
            disabled={!sourceSelection.length}
            onClick={addSaved}
          >
            Add selected acquisitions
          </button>
        </GcDialog>
      )}
      {settings && (
        <Settings
          key={settings.join("|")}
          ids={settings}
          config={config}
          schema={evidence?.parameterSchema}
          onClose={() => setSettings(null)}
          onApply={async (patch, run) => {
            await model.edit((c) => {
              for (const sample of c.samples.filter((s) =>
                settings.includes(s.id),
              )) {
                sample.parameters = { ...sample.parameters, ...patch };
              }
              return c;
            });
            setSettings(null);
            if (run) void model.run(settings, true);
          }}
        />
      )}
      {matchPeak !== null && (
        <GcDialog
          label="Inspect sample matches"
          onClose={() => setMatchPeak(null)}
        >
          <header>
            <h2>
              {
                evidence?.targets.find((t) => t.standardPeak === matchPeak)
                  ?.label
              }{" "}
              · provisional matches
            </h2>
            <button type="button" onClick={() => setMatchPeak(null)}>
              Done
            </button>
          </header>
          <p>
            Measured RT is used for suggestions. Multiple candidates stay
            unresolved; display shifts never change these matches. An applied
            retention alignment shifts the RT each reference peak is expected
            at inside that sample.
          </p>
          {config.samples.map((s) => {
            const matched = evidence?.matches.find(
                (m) => m.sampleId === s.id && m.standardPeak === matchPeak,
              ),
              trace = evidence?.traces.find((t) => t.id === s.id);
            return (
              <label key={s.id}>
                {s.label}
                <select
                  aria-label={"Peak match for " + s.label}
                  value={
                    (s.provisionalMatches?.find(
                      (m) => m.standardPeak === matchPeak,
                    )
                      ? s.provisionalMatches.find(
                          (m) => m.standardPeak === matchPeak,
                        )!.samplePeak
                      : matched?.samplePeak) ?? ""
                  }
                  onChange={(e) =>
                    change((c) => {
                      const sample = c.samples.find((v) => v.id === s.id)!;
                      sample.provisionalMatches = [
                        ...(sample.provisionalMatches ?? []).filter(
                          (m) => m.standardPeak !== matchPeak,
                        ),
                        {
                          standardPeak: matchPeak,
                          samplePeak: e.target.value
                            ? Number(e.target.value)
                            : null,
                        },
                      ];
                      return c;
                    })
                  }
                >
                  <option value="">Unresolved / no selected peak</option>
                  {trace?.peaks.map((p) => (
                    <option key={p.peak} value={p.peak}>
                      Peak {p.peak} · {numberText(p.rt_min)} min ·{" "}
                      {numberText(p.area_pa_min)} pA·min
                    </option>
                  ))}
                </select>
                <input
                  placeholder="Reason for a match outside its RT window"
                  aria-label={"Match override reason for " + s.label}
                  value={
                    s.provisionalMatches?.find(
                      (m) => m.standardPeak === matchPeak,
                    )?.reason ?? ""
                  }
                  onChange={(e) =>
                    change((c) => {
                      const sample = c.samples.find((v) => v.id === s.id)!;
                      const override = sample.provisionalMatches?.find(
                        (m) => m.standardPeak === matchPeak,
                      );
                      if (override) override.reason = e.target.value;
                      return c;
                    })
                  }
                />
              </label>
            );
          })}
        </GcDialog>
      )}
    </main>
  );
}
function Settings({
  ids,
  config,
  schema,
  onClose,
  onApply,
}: {
  ids: string[];
  config: GcWorkingConfiguration;
  schema: Record<string, unknown> | undefined;
  onClose: () => void;
  onApply: (patch: Record<string, unknown>, run: boolean) => Promise<void>;
}) {
  const initial =
      config.samples.find((s) => ids.includes(s.id))?.parameters ?? {},
    [values, setValues] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const apply = async (run: boolean) => {
    const patch = Object.fromEntries(
      Object.keys(values)
        .filter(
          (key) => JSON.stringify(values[key]) !== JSON.stringify(initial[key]),
        )
        .map((key) => [key, values[key]]),
    );
    setBusy(true);
    try {
      await onApply(patch, run);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };
  return (
    <GcDialog
      label="Integration settings"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>
          Integration settings · {ids.length} sample
          {ids.length === 1 ? "" : "s"}
        </h2>
        <button type="button" disabled={busy} onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        Only changed fields are applied. Other settings and earlier integrations
        are retained.
      </p>
      {error && <p role="alert">{error}</p>}
      <ParameterForm
        schema={schema}
        value={values}
        onChange={setValues}
        disabled={busy}
        testIdPrefix="working-gc-settings"
      />
      <footer>
        <button type="button" disabled={busy} onClick={() => void apply(false)}>
          Apply settings
        </button>
        <button
          type="button"
          className="gc-visual__primary"
          disabled={busy}
          onClick={() => void apply(true)}
        >
          Apply and re-integrate
        </button>
      </footer>
    </GcDialog>
  );
}

export function GcDialog({
  label,
  onClose,
  children,
  className,
  consentScope,
}: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
  className?:string;
  consentScope?:"scientific-commitment";
}) {
  const element = useRef<HTMLDialogElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = element.current!,
      opener = document.activeElement as HTMLElement | null;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    return () => {
      if (typeof dialog.close === "function") dialog.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      data-consent-scope={consentScope}
      ref={element}
      className={["gc-visual__dialog",className].filter(Boolean).join(" ")}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
    >
      {children}
    </dialog>
  );
}
