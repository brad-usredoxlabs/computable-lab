/**
 * GcBaselinePanel — compact baseline inspection and preview panel for the
 * working GC analyzer. Rendered immediately above the chromatogram so the
 * plot stays visible.
 *
 * View state (Original / Original + baseline / Corrected) is pure client
 * state over the ALREADY LOADED evidence: switching views, samples or the
 * method chooser never refetches evidence and never queues an integration.
 * Only an explicit "Preview fit" runs the read-only estimator, results are
 * cached per candidate (sample + method + effective settings) and superseded
 * responses are ignored. A preview changes nothing: the current integration
 * is untouched until an explicit, separately scoped apply.
 *
 * A missing saved baseline is explained, never drawn as a zero line.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { apiClient as api } from "../../../shared/api/client";
import {
  baselineAvailability,
  baselineViewSeries,
  integratedAreaAbove,
  numberText,
  type GcBaselineViewMode,
  type GcWorkingTrace,
} from "./types";

export interface GcBaselineParamContract {
  kind: "number" | "integer" | "boolean";
  unit: string;
  default: number | boolean;
  minimum?: number;
  maximum?: number;
  pointsFromMinutes?: boolean;
}
export interface GcBaselineMethodRegistry {
  version: number;
  library: { name: string; pin: string };
  methods: Record<string, { label: string; params: Record<string, GcBaselineParamContract> }>;
}
export interface GcBaselinePreviewFit {
  method: string;
  baseline: number[];
  residual: number[];
  library: string;
  effectiveParams: Record<string, unknown>;
  fitDiagnostics: string[];
  nativeSpacingMin: number;
  sampleCount: number;
  fitSampleCount: number;
  reproducibility: string;
  /** The fit's own (native decode) time axis. Present on server responses;
   * used for display alignment instead of reconstructing a uniform grid. */
  fitAxis?: number[];
}
export interface GcBaselinePreviewSource {
  deviceId: string;
  directoryKey: string;
  /** Declared integration-off masks for this sample, minutes. */
  offRegions?: Array<{ startMin: number; endMin: number | null }>;
}
export type GcBaselinePreviewResult =
  | { ok: true; fit: GcBaselinePreviewFit }
  | { ok: false; code: string; error: string };

/** Deterministic preview cache identity: sample + method + effective
 * settings. Same key → cached result, never a new fit request. */
export const baselinePreviewKey = (
  sampleId: string,
  method: string,
  params: Record<string, unknown>,
) => sampleId + "|" + method + "|" + JSON.stringify(params);

/** Display-only linear interpolation of a fitted series onto the evidence
 * trace grid. The FIT itself runs at decode resolution; this only aligns
 * the drawn/compared series and is declared as display interpolation. */
export function interpolateSeries(
  axis: number[],
  values: number[],
  query: number[],
): number[] {
  if (!axis.length) return query.map(() => NaN);
  let j = 0;
  return query.map((t) => {
    while (j < axis.length - 2 && axis[j + 1]! < t) j++;
    const t0 = axis[j]!,
      t1 = axis[j + 1] ?? axis[j]!;
    if (t <= axis[0]!) return values[0]!;
    if (t >= axis[axis.length - 1]!) return values[axis.length - 1]!;
    if (t1 === t0) return values[j]!;
    const f = (t - t0) / (t1 - t0);
    return values[j]! + f * (values[j + 1]! - values[j]!);
  });
}

/** A correction the session reports as applied for one sample. */
export interface GcBaselineAppliedChange {
  method: string;
  library?: string;
  libraryVersion: string;
  appliedAt: string;
  candidateKey?: string;
}
export interface GcBaselinePanelProps {
  traces: GcWorkingTrace[];
  /** Selectable SAMPLE ids (the reference standard stays outside). */
  sampleIds: string[];
  selectedSampleId: string;
  onSelectSample: (id: string) => void;
  mode: GcBaselineViewMode;
  onMode: (mode: GcBaselineViewMode) => void;
  onClose: () => void;
  /** Acquisition source per sample; absent when the sample has no folder
   * source (preview then explains itself instead of guessing). */
  sources?: Record<string, GcBaselinePreviewSource | undefined>;
  fetchRegistry?: () => Promise<GcBaselineMethodRegistry>;
  runPreview?: (input: {
    deviceId: string;
    directoryKey: string;
    method: string;
    params: Record<string, unknown>;
    offRegions?: Array<{ startMin: number; endMin: number | null }>;
  }) => Promise<GcBaselinePreviewResult>;
  /** Corrections the session reports as applied, keyed by sample id. */
  appliedChanges?: Record<string, GcBaselineAppliedChange | undefined>;
  /** Apply the reviewed candidate (method + declared parameters) to the
   * named samples; the server re-fits each sample and verifies sources. */
  onApply?: (input: {
    sampleIds: string[];
    method: string;
    params: Record<string, unknown>;
  }) => Promise<void>;
  /** Undo the applied correction for the named samples (exact restore). */
  onUndo?: (sampleIds: string[]) => Promise<void>;
  /** Per-sample matched area (pA·min) from the evidence matrix, when the
   * active metric is an area metric; otherwise percent-of-matched stays "—". */
  matchedAreas?: Record<string, number | undefined>;
}

const VIEWS: Array<{ id: GcBaselineViewMode; label: string; hint: string }> = [
  { id: "original", label: "Original", hint: "The saved signal as integrated." },
  { id: "original-plus-baseline", label: "Original + baseline", hint: "Original signal with its dashed saved baseline." },
  { id: "corrected", label: "Corrected", hint: "Signed residual (signal − baseline) with the dashed baseline." },
];

export function GcBaselinePanel({
  traces,
  sampleIds,
  selectedSampleId,
  onSelectSample,
  mode,
  onMode,
  onClose,
  sources = {},
  fetchRegistry,
  runPreview,
  appliedChanges = {},
  onApply,
  onUndo,
  matchedAreas,
}: GcBaselinePanelProps) {
  // The endpoint returns the declared method registry ({version, library,
  // methods}); the shared client types its responses loosely as generic
  // records, so the registry shape is asserted here at the single call site.
  const fetcher = fetchRegistry ?? (() => api.gcBaselineMethods() as unknown as Promise<GcBaselineMethodRegistry>);
  const runner =
    runPreview ??
    ((async (input: {
      deviceId: string;
      directoryKey: string;
      method: string;
      params: Record<string, unknown>;
      offRegions?: Array<{ startMin: number; endMin: number | null }>;
    }): Promise<GcBaselinePreviewResult> => {
      const result = await api.gcBaselinePreview(input);
      return result.success && result.fit
        ? { ok: true, fit: result.fit as unknown as GcBaselinePreviewFit }
        : {
            ok: false,
            code: String(result.code ?? "PREVIEW_FAILED"),
            error: String(result.error ?? "The preview failed."),
          };
    }) as NonNullable<GcBaselinePanelProps["runPreview"]>);
  const [registry, setRegistry] = useState<GcBaselineMethodRegistry | null>(null),
    [registryError, setRegistryError] = useState(""),
    [method, setMethod] = useState("arpls"),
    [params, setParams] = useState<Record<string, Record<string, unknown>>>({}),
    [previewState, setPreviewState] = useState<{
      key: string | null;
      status: "idle" | "running" | "done" | "failed";
      result?: GcBaselinePreviewResult;
    }>({ key: null, status: "idle" });
  const cache = useRef(new Map<string, GcBaselinePreviewFit>()),
    // Superseded responses are ignored by sequence number, never merged.
    sequence = useRef(0),
    [scope, setScope] = useState<string[]>([]),
    [applying, setApplying] = useState(false),
    [applyError, setApplyError] = useState("");
  useEffect(() => {
    let live = true;
    void fetcher()
      .then((value) => {
        if (!live) return;
        setRegistry(value);
        if (value.methods.arpls) setMethod("arpls");
      })
      .catch((cause) => live && setRegistryError((cause as Error).message));
    return () => {
      live = false;
    };
  }, [fetcher]);
  const trace = traces.find((t) => t.id === selectedSampleId),
    availability = baselineAvailability(trace),
    methodContract = registry?.methods[method],
    effectiveParams = useMemo(() => {
      const declared: Record<string, unknown> = {};
      for (const [name, contract] of Object.entries(methodContract?.params ?? {}))
        declared[name] = params[method]?.[name] ?? contract.default;
      return declared;
    }, [methodContract, params, method]),
    previewKey = baselinePreviewKey(selectedSampleId, method, effectiveParams),
    source = sources[selectedSampleId],
    currentArea = useMemo(() => {
      if (!trace?.timeMin.length) return null;
      return integratedAreaAbove(trace.timeMin, trace.signalPa, trace.baseline ?? null);
    }, [trace]),
    previewArea = useMemo(() => {
      const fit = previewState.result?.ok ? previewState.result.fit : undefined;
      if (!fit || !trace?.timeMin.length) return null;
      return integratedAreaAbove(
        trace.timeMin,
        trace.signalPa,
        interpolateSeries(
          // Display alignment only; the fit ran at decode resolution. The
          // fit's declared axis is preferred; the uniform reconstruction is
          // a fallback for responses that predate it.
          fit.fitAxis ??
            Array.from({ length: fit.baseline.length }, (_, i) => i * fit.nativeSpacingMin),
          fit.baseline,
          trace.timeMin,
        ),
      );
    }, [previewState, trace]);
  /** Display-only area of a cached/live preview on one sample's grid. */
  const previewedAreaFor = (sampleId: string): number | null => {
    const t = traces.find((x) => x.id === sampleId);
    if (!t?.timeMin.length) return null;
    const fit =
      sampleId === selectedSampleId && previewState.result?.ok
        ? previewState.result.fit
        : cache.current.get(baselinePreviewKey(sampleId, method, effectiveParams));
    if (!fit) return null;
    return integratedAreaAbove(
      t.timeMin,
      t.signalPa,
      interpolateSeries(
        // Display alignment only; the fit ran at decode resolution. The
        // fit's declared axis is preferred; the uniform reconstruction is
        // a fallback for responses that predate it.
        fit.fitAxis ??
          Array.from({ length: fit.baseline.length }, (_, i) => i * fit.nativeSpacingMin),
        fit.baseline,
        t.timeMin,
      ),
    );
  };
  const discardPreview = () => {
    cache.current.delete(previewKey);
    setPreviewState({ key: null, status: "idle" });
  };
  const doApply = async (sampleIds: string[]) => {
    if (!onApply || applying) return;
    setApplying(true);
    setApplyError("");
    try {
      await onApply({ sampleIds, method, params: effectiveParams });
    } catch (cause) {
      setApplyError((cause as Error).message);
    } finally {
      setApplying(false);
    }
  };
  const doUndo = async (sampleIds: string[]) => {
    if (!onUndo || applying) return;
    setApplying(true);
    setApplyError("");
    try {
      await onUndo(sampleIds);
    } catch (cause) {
      setApplyError((cause as Error).message);
    } finally {
      setApplying(false);
    }
  };
  const runPreviewFit = () => {
    if (!source) return;
    const cached = cache.current.get(previewKey);
    if (cached) {
      // Viewing a cached result never requeues a fit.
      setPreviewState({ key: previewKey, status: "done", result: { ok: true, fit: cached } });
      return;
    }
    const seq = ++sequence.current;
    setPreviewState({ key: previewKey, status: "running" });
    void runner({
      deviceId: source.deviceId,
      directoryKey: source.directoryKey,
      method,
      params: effectiveParams,
      ...(source.offRegions ? { offRegions: source.offRegions } : {}),
    })
      .then((result) => {
        if (seq !== sequence.current) return; // superseded — ignored
        if (result.ok) cache.current.set(previewKey, result.fit);
        setPreviewState({ key: previewKey, status: result.ok ? "done" : "failed", result });
      })
      .catch((cause) => {
        if (seq !== sequence.current) return;
        setPreviewState({ key: previewKey, status: "failed", result: { ok: false, code: "PREVIEW_FAILED", error: (cause as Error).message } });
      });
  };
  // Candidate table over the apply scope (empty scope = selected sample).
  const scopeIds = scope.length
    ? scope
    : selectedSampleId
      ? [selectedSampleId]
      : [];
  const candidateRows = scopeIds.map((id) => {
    const t = traces.find((x) => x.id === id),
      current = t?.timeMin.length
        ? integratedAreaAbove(t.timeMin, t.signalPa, t.baseline ?? null)
        : null,
      previewed = previewedAreaFor(id),
      matched = matchedAreas?.[id];
    return {
      id,
      label: t?.label ?? id,
      applied: appliedChanges[id],
      current,
      previewed,
      percentOfMatched:
        previewed !== null && typeof matched === "number" && matched > 0
          ? (previewed / matched) * 100
          : null,
    };
  });
  const previewedValues = candidateRows
    .map((row) => row.previewed)
    .filter((value): value is number => value !== null);
  const summaryMean = previewedValues.length
    ? previewedValues.reduce((a, b) => a + b, 0) / previewedValues.length
    : null;
  const summarySd =
    previewedValues.length > 1 && summaryMean !== null
      ? Math.sqrt(
          previewedValues.reduce((a, b) => a + (b - summaryMean) ** 2, 0) /
            (previewedValues.length - 1),
        )
      : null;
  const summary = {
    n: previewedValues.length,
    mean: summaryMean,
    cv:
      summaryMean !== null && summarySd !== null && summaryMean > 0
        ? (summarySd / summaryMean) * 100
        : null,
  };
  const canApply =
    Boolean(onApply) &&
    Boolean(source) &&
    previewState.status === "done" &&
    Boolean(previewState.result?.ok);
  const appliedList = Object.entries(appliedChanges).filter(
    ([, value]) => Boolean(value),
  ) as Array<[string, GcBaselineAppliedChange]>;
  const view = trace ? baselineViewSeries(trace, mode) : null;
  return (
    <section className="gc-baseline-panel" data-testid="gc-baseline-panel" aria-label="Baseline inspection">
      <header>
        <strong>Baseline</strong>
        <div role="radiogroup" aria-label="Baseline view">
          {VIEWS.map((entry) => (
            <label key={entry.id}>
              <input
                type="radio"
                name="gc-baseline-view"
                data-testid={"gc-baseline-view-" + entry.id}
                checked={view ? view.mode === entry.id : mode === entry.id}
                onChange={() => onMode(entry.id)}
              />
              {entry.label}
            </label>
          ))}
        </div>
        <button type="button" data-testid="gc-baseline-close" onClick={onClose}>
          Close
        </button>
      </header>
      <p className="gc-baseline-panel__sample">
        Sample:{" "}
        <select
          data-testid="gc-baseline-sample"
          value={selectedSampleId}
          onChange={(e) => onSelectSample(e.target.value)}
        >
          {sampleIds.map((id) => (
            <option key={id} value={id}>
              {traces.find((t) => t.id === id)?.label ?? id}
            </option>
          ))}
        </select>
        {trace && (
          <span data-testid="gc-baseline-trace-label">
            {" "}
            · {trace.label} · {trace.representation} · signal in pA
            {trace.baselineMethod
              ? ` · integration baseline: ${trace.baselineMethod.method} (${trace.baselineMethod.libraryVersion})`
              : ""}
          </span>
        )}
      </p>
      {!availability.available && view && (
        <p role="status" data-testid="gc-baseline-unavailable" className="gc-baseline-panel__notice">
          Showing the original signal. {availability.reason} No baseline is
          drawn because none was saved — a zero line would be fabricated.
        </p>
      )}
      {view && view.mode !== "original" && availability.available && (
        <p role="status" data-testid="gc-baseline-view-note">
          {view.mode === "corrected"
            ? "Corrected view: the drawn trace is the signed residual (signal − saved baseline), pA. The dashed line is the saved baseline."
            : "Original signal with its dashed saved baseline. Measured retention times and the saved integration are unchanged."}
        </p>
      )}
      <details data-testid="gc-baseline-preview-section">
        <summary>Preview a baseline correction (read-only)</summary>
        {registryError && (
          <p role="alert" data-testid="gc-baseline-registry-error">
            The method registry could not be read: {registryError}
          </p>
        )}
        {registry && (
          <>
            <p>
              <label>
                {" "}
                Method{" "}
                <select
                  data-testid="gc-baseline-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                >
                  {Object.entries(registry.methods).map(([id, contract]) => (
                    <option key={id} value={id}>
                      {contract.label}
                    </option>
                  ))}
                </select>
              </label>
              <span data-testid="gc-baseline-library-pin">
                {" "}
                · {registry.library.name} pinned at {registry.library.pin}
              </span>
            </p>
            <fieldset data-testid="gc-baseline-params">
              <legend>Parameters (declared defaults; bounds enforced by the registry)</legend>
              {Object.entries(methodContract?.params ?? {}).map(([name, contract]) => (
                <label key={name}>
                  {" "}
                  {name} ({contract.unit}
                  {contract.pointsFromMinutes ? ", translated to native spacing" : ""}){" "}
                  <input
                    data-testid={"gc-baseline-param-" + name}
                    type={contract.kind === "boolean" ? "checkbox" : "number"}
                    step={contract.kind === "integer" ? 1 : "any"}
                    min={contract.minimum}
                    max={contract.maximum}
                    checked={contract.kind === "boolean" ? Boolean(effectiveParams[name]) : undefined}
                    value={contract.kind === "boolean" ? undefined : String(effectiveParams[name])}
                    onChange={(e) =>
                      setParams((current) => ({
                        ...current,
                        [method]: {
                          ...current[method],
                          [name]:
                            contract.kind === "boolean"
                              ? e.target.checked
                              : Number(e.target.value),
                        },
                      }))
                    }
                  />
                </label>
              ))}
            </fieldset>
            {!source && (
              <p role="status" data-testid="gc-baseline-preview-no-source">
                This sample has no acquisition folder source, so a preview fit
                cannot be run for it. Nothing is guessed.
              </p>
            )}
            {source && (
              <button
                type="button"
                data-testid="gc-baseline-preview-run"
                onClick={runPreviewFit}
              >
                {cache.current.has(previewKey)
                  ? "Show cached preview"
                  : previewState.status === "running"
                    ? "Fitting…"
                    : "Preview fit"}
              </button>
            )}
            {previewState.status === "failed" && previewState.result && !previewState.result.ok && (
              <p role="alert" data-testid="gc-baseline-preview-failed">
                {previewState.result.code}: {previewState.result.error} The
                current integration is untouched.
              </p>
            )}
            {previewState.status === "done" && previewState.result?.ok && (
              <div data-testid="gc-baseline-preview-result">
                <p>
                  <strong>Preview only</strong> — {previewState.result.fit.method} ·{" "}
                  {previewState.result.fit.library} · reproducible:{" "}
                  {previewState.result.fit.reproducibility}. Nothing here changes
                  the current integration.
                </p>
                <table data-testid="gc-baseline-preview-table">
                  <thead>
                    <tr>
                      <th>Measurement</th>
                      <th>Current integration</th>
                      <th>Previewed estimate</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Integrated area above baseline (pA·min, whole trace)</td>
                      <td data-testid="gc-baseline-area-current">{currentArea === null ? "—" : numberText(currentArea, 1)}</td>
                      <td data-testid="gc-baseline-area-preview">{previewArea === null ? "—" : numberText(previewArea, 1)}</td>
                    </tr>
                    <tr>
                      <td>Fitted samples / declared masks</td>
                      <td>—</td>
                      <td data-testid="gc-baseline-fit-count">
                        {previewState.result.fit.sampleCount} samples
                        {previewState.result.fit.fitSampleCount < previewState.result.fit.sampleCount
                          ? ` · ${previewState.result.fit.sampleCount - previewState.result.fit.fitSampleCount} masked (integration off)`
                          : ""}
                      </td>
                    </tr>
                  </tbody>
                </table>
                {previewState.result.fit.fitDiagnostics.length > 0 && (
                  <p data-testid="gc-baseline-fit-diagnostics">
                    Fit diagnostics: {previewState.result.fit.fitDiagnostics.join("; ")}
                  </p>
                )}
                <button
                  type="button"
                  data-testid="gc-baseline-discard-preview"
                  onClick={discardPreview}
                >
                  Discard preview
                </button>
              </div>
            )}
            <section data-testid="gc-baseline-apply-section" aria-label="Apply a reviewed correction">
              <h4>Apply a reviewed correction</h4>
              <p>
                Applying replaces the displayed peak table for the named samples
                with the corrected integration produced by the production
                executor under {registry.library.name} {registry.library.pin}.
                The fit is re-run per sample with the same declared method and
                parameters; the original integration is retained and undo is
                exact. A candidate is only applicable after a successful
                preview.
              </p>
              <fieldset data-testid="gc-baseline-scope-list">
                <legend>Apply scope (empty = the selected sample)</legend>
                {sampleIds.map((id) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      data-testid={"gc-baseline-scope-" + id}
                      checked={scope.includes(id)}
                      onChange={(e) =>
                        setScope((current) =>
                          e.target.checked
                            ? [...current, id]
                            : current.filter((x) => x !== id),
                        )
                      }
                    />{" "}
                    {traces.find((t) => t.id === id)?.label ?? id}
                    {appliedChanges[id]
                      ? ` · applied ${appliedChanges[id]!.method}`
                      : ""}
                  </label>
                ))}
              </fieldset>
              <p data-testid="gc-baseline-candidate-note">
                Area columns are whole-trace residual estimates for comparison
                only. An applied peak table is produced by the pinned
                integration engine with its own acceptance/reject legs, so its
                areas can differ from these estimates.
              </p>
              <table data-testid="gc-baseline-candidate-table">
                <thead>
                  <tr>
                    <th>Sample (assignment)</th>
                    <th>Applied</th>
                    <th>Current residual estimate (pA·min)</th>
                    <th>Preview residual estimate (pA·min)</th>
                    <th>% of matched area</th>
                  </tr>
                </thead>
                <tbody>
                  {candidateRows.map((row) => (
                    <tr key={row.id} data-testid={"gc-baseline-candidate-" + row.id}>
                      <td>{row.label}</td>
                      <td data-testid={"gc-baseline-candidate-applied-" + row.id}>
                        {row.applied
                          ? `${row.applied.method} @ ${row.applied.libraryVersion} · ${row.applied.appliedAt}`
                          : "—"}
                      </td>
                      <td>{row.current === null ? "—" : numberText(row.current, 1)}</td>
                      <td>{row.previewed === null ? "—" : numberText(row.previewed, 1)}</td>
                      <td>
                        {row.percentOfMatched === null
                          ? "—"
                          : numberText(row.percentOfMatched, 1) + "%"}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr data-testid="gc-baseline-candidate-summary">
                    <td>Scope summary</td>
                    <td>n = {summary.n} / N = {scopeIds.length}</td>
                    <td colSpan={2}>
                      mean {summary.mean === null ? "—" : numberText(summary.mean, 1)} pA·min
                      {summary.cv === null ? "" : ` · CV ${numberText(summary.cv, 2)}%`}
                      {summary.n < 2 && summary.n > 0 ? " · CV unavailable below n = 2" : ""}
                    </td>
                    <td>—</td>
                  </tr>
                </tfoot>
              </table>
              <div data-testid="gc-baseline-apply-actions">
                <button
                  type="button"
                  data-testid="gc-baseline-apply-this"
                  disabled={!canApply || applying}
                  onClick={() => doApply([selectedSampleId])}
                >
                  Apply to this sample
                </button>
                <button
                  type="button"
                  data-testid="gc-baseline-apply-scope"
                  disabled={!canApply || applying}
                  onClick={() => doApply(scopeIds)}
                >
                  Apply to selected samples
                  {scope.length ? ` (${scope.length})` : " (this sample)"}
                </button>
                {appliedChanges[selectedSampleId] && (
                  <button
                    type="button"
                    data-testid="gc-baseline-undo"
                    disabled={applying}
                    onClick={() => doUndo([selectedSampleId])}
                  >
                    Undo baseline change
                  </button>
                )}
                {applying && <span role="status">Applying…</span>}
              </div>
              {applyError && (
                <p role="alert" data-testid="gc-baseline-apply-error">
                  {applyError}
                </p>
              )}
              {appliedList.length > 0 && (
                <ul data-testid="gc-baseline-applied-list">
                  {appliedList.map(([id, change]) => (
                    <li key={id} data-testid={"gc-baseline-applied-" + id}>
                      {traces.find((t) => t.id === id)?.label ?? id}:{" "}
                      {change.method} @ {change.libraryVersion} · applied{" "}
                      {change.appliedAt}
                      {change.candidateKey ? ` · candidate ${change.candidateKey}` : ""}
                      {onUndo && (
                        <button
                          type="button"
                          data-testid={"gc-baseline-undo-" + id}
                          disabled={applying}
                          onClick={() => doUndo([id])}
                        >
                          Undo
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </details>
    </section>
  );
}