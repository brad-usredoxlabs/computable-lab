import { useEffect, useMemo, useRef, useState } from "react";
import { v4 as uuid } from "uuid";
import { request } from "../../../shared/api/client";
import { ParameterForm } from "../../../analysis/ParameterForm";
import { GcFolderPicker, type GcFolder } from "../GcFolderPicker";
import type { AnnotatedStandardOption } from "../GcAnnotatedStandardPicker";
import { GcOverlayPlot, type PeakFocus } from "./GcOverlayPlot";
import {useGcAnalysisSave} from "./useGcAnalysisSave";
import {GcAnalysisSaveReview,FrozenAnalysisValues} from "./GcAnalysisSaveReview";
import {downloadGcReport} from "../gcReportDownload";
import { useWorkingGc } from "./useWorkingGc";
import {
  STANDARD_ID,
  numberText,
  sampleColors,
  type GcWorkingConfiguration,
  type GcWorkingCell,
} from "./types";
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
export function Menu({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <details
      className="gc-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.currentTarget.removeAttribute("open");
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={label}>⋯</summary>
      <div
        onClick={(event) => {
          if (
            event.target instanceof HTMLElement &&
            event.target.closest("button")
          )
            event.currentTarget.parentElement?.removeAttribute("open");
        }}
      >
        {children}
      </div>
    </details>
  );
}
export function GcWorkingAnalyzer({
  runId,
  seedStandard,
}: {
  runId: string;
  seedStandard?: Record<string, unknown>;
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
    [inspectedSample, setInspectedSample] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void request<GcCatalog>(`/runs/${encodeURIComponent(runId)}/gc-analysis`)
      .then((value) => {
        if (live) {
          setCatalog(value);
          model.seed({
            samples: [],
            ...(seedStandard ? { standardRef: seedStandard } : {}),
          });
        }
      })
      .catch((cause) => {
        if (live) setCatalogError((cause as Error).message);
      });
    return () => {
      live = false;
    };
  }, [runId]);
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
    display = config.display ?? {},
    allIds = config.samples.map((s) => s.id),
    selectedIds = checked.filter((id) => allIds.includes(id));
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
          <GcOverlayPlot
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
            colors={colors}
            focus={focus}
            onFocus={setFocus}
            onVisibility={(hiddenSamples) => updateDisplay({ hiddenSamples })}
            onNormalization={(normalization) =>
              updateDisplay({ normalization })
            }
            onWindow={model.setWindow}
          />
          <section className="gc-visual__matrix">
            <header>
              <div>
                <h2>Compound-by-sample table</h2>
                <p>
                  {metricNames[metric]}. Missing or ambiguous peaks remain
                  unknown; an empty cell is not zero.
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
                            </td>
                          );
                        },
                      )}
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
      {finalSave.pendingReview && !finalSave.review && <button type="button" disabled={finalSave.busy} onClick={()=>void finalSave.back()}>Back to analysis</button>}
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
            unresolved; changing the display alignment never changes these
            matches.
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
}: {
  label: string;
  onClose: () => void;
  children: React.ReactNode;
  className?:string;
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
