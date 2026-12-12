import { gcDisplayLabel, type GcLabelComponent } from "../../../../../server/src/analysis/GcCompoundLabel";
import {HistoryAndSources} from '../../../shared/provenance/HistoryAndSources';
import { useEffect, useRef, useState } from "react";
import { useAgentTask } from "../../../agent/AgentTaskProvider";
import {
  request,
  apiClient,
  type GcCompoundClass,
} from "../../../shared/api/client";
import { ParameterForm } from "../../../analysis/ParameterForm";
import { RefCombobox } from "../../../editor/taptab/RefCombobox";
import { GcFolderPicker } from "../GcFolderPicker";
import { GcStandardContinuation } from "../GcStandardContinuation";
import { GcOverlayPlot, type PeakFocus } from "./GcOverlayPlot";
import { Menu, GcDialog } from "./GcWorkingAnalyzer";
import { useWorkingGc } from "./useWorkingGc";
import { numberText, type GcWorkingConfiguration } from "./types";
import type {
  GcStandardDraft,
  GcStandardReviewEvidence,
} from "../../../../../server/src/analysis/GcWorkingTypes";
import type { GcRunView } from "../GcReviewLegacyPage";
import "./GcWorkingAnalyzer.css";
import "./GcWorkingStandardReview.css";
const obj = (v: unknown): Record<string, any> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, any>)
    : {};
const sourcePeak = (a: Record<string, any>) =>
  Number(a.provenance?.source_peak_label);
const assignmentInput = (a: Record<string, any>) => ({
  peak: sourcePeak(a),
  ...(a.group
    ? {
        group: {
          id: a.group.id,
          basis: a.group.basis,
          members: a.group.members.map((m: any) => ({
            compoundRef: m.compound_ref,
            ...(m.declared_fraction !== undefined
              ? { declaredFraction: m.declared_fraction }
              : {}),
          })),
        },
      }
    : { compoundRef: a.compound_ref }),
  assignmentState: a.assignment_state,
  rtWindowMin: a.rt_window_min,
  ...(a.reporting_basis_ref?.label
    ? { evidence: a.reporting_basis_ref.label }
    : {}),
});
const caption = (a: Record<string, any> | undefined, components?: GcLabelComponent[]) =>
  gcDisplayLabel(a?.label ?? a?.compound_ref?.label ?? "Unassigned",
    components?.find(c => c.compoundId === a?.compound_ref?.id));
export function GcWorkingStandardReview({ runId }: { runId: string }) {
  const task = useAgentTask(),
    model = useWorkingGc(runId, "gc-review"),
    { configuration: config, session, evidence } = model,
    review = evidence?.standardReview,
    draft = review?.draft,
    trace = evidence?.traces[0];
  const [catalog, setCatalog] = useState<GcRunView | null>(null),
    [libraries, setLibraries] = useState<GcCompoundClass[]>([]),
    [savedStandards, setSavedStandards] = useState<any[]>([]),
    [catalogError, setCatalogError] = useState(""),
    [picker, setPicker] = useState(false),
    [settings, setSettings] = useState(false),
    [identity, setIdentity] = useState<number | null>(null),
    [mapping, setMapping] = useState(false),
    [unavailable, setUnavailable] = useState(false),
    [checked, setChecked] = useState<number[]>([]),
    [focus, setFocus] = useState<PeakFocus | null>(null),
    [locateWindow, setLocateWindow] = useState<[number, number] | null>(null),
    [compiled, setCompiled] = useState<any>(null),
    [saving, setSaving] = useState(false),
    [saved, setSaved] = useState(false),
    [notice, setNotice] = useState("");
  const observedIdentities = useRef<GcStandardDraft | null>(null),
    skipIdentityHistory = useRef(false);
  const previousIdentities = useRef<GcStandardDraft[]>([]),
    [canUndoIdentity, setCanUndoIdentity] = useState(false),
    lastRun = useRef(""),
    ownerRef = useRef<{ taskId: string; actionId: string } | undefined>();
  const currentTask = task?.view?.state.tasks.find(
      (t) => t.taskId === (task.view?.state.activeTaskId??task.view?.projection.taskId),
    ),
    action = currentTask?.actions.find(
      (a) => a.actionId === (currentTask.currentActionId??currentTask.context?.componentSourceActionId),
    ),
    fields = obj(action?.workingValues.fields),
    resultReady =
      action?.adapterId === "gc-review" &&
      ["result-ready", "consumed"].includes(action.status);
  if (action?.adapterId === "gc-review" && currentTask)
    ownerRef.current = {
      taskId: currentTask.taskId,
      actionId: action.actionId,
    };
  useEffect(() => {
    let live = true;
    void apiClient.getGcCompoundLibraries().then(refs => {
      if (live) setLibraries(refs.libraries);
    }).catch(e => { if (live) setCatalogError(e.message); });
    return () => { live = false; };
  }, []);
  const choosingSource = !config.standardSource && !model.restoring && !resultReady;
  useEffect(() => {
    if (!choosingSource) return;
    const abort = new AbortController();
    const options = {signal: abort.signal};
    const report = (e: Error) => {if (!abort.signal.aborted) setCatalogError(e.message);};
    void request<GcRunView>(`/runs/${encodeURIComponent(runId)}/gc-review`, options)
      .then(value => {if (!abort.signal.aborted) setCatalog(value);}).catch(report);
    void request<{annotatedStandards: any[]}>(`/runs/${encodeURIComponent(runId)}/gc-analysis?view=standards`, options)
      .then(value => {if (!abort.signal.aborted) setSavedStandards(value.annotatedStandards ?? []);}).catch(report);
    return () => abort.abort();
  }, [runId, choosingSource]);
  useEffect(() => {
    if (!catalog || session || config.standardSource) return;
    // Restore only the source explicitly owned by the original standard review.
    const id = String(fields.measurementId ?? ""),
      measurement = catalog.measurements.find((m) => m.recordId === id);
    if (measurement) {
      const selected = String(fields["gc.selectedRunId"] ?? "");
      void model
        .edit(() => ({
          samples: [],
          standardSource: {
            source: {
              measurementId: id,
              ...(selected ? { analysisRunId: selected } : {}),
            },
            ...(fields["gc.parameters"]
              ? { parameters: fields["gc.parameters"] }
              : {}),
          },
          ...(fields["standard.libraryId"]
            ? { review: { libraryId: fields["standard.libraryId"] } }
            : {}),
        }))
        .catch(() => {});
    }
  }, [catalog, session?.id]);
  useEffect(() => {
    if (lastRun.current !== draft?.analysisRunId) {
      lastRun.current = draft?.analysisRunId ?? "";
      setChecked([]);
      setFocus(null);
      setLocateWindow(null);
      previousIdentities.current = [];
      setCanUndoIdentity(false);
    }
  }, [draft?.analysisRunId]);
  useEffect(() => {
    if (!action?.review || compiled || !task) return;
    let live = true;
    void task.draftTransport
      .restore()
      .then((value) => {
        if (live && obj(value?.compiled.result).scientificReview){
          if(action.status==='saving')pendingStandardSave.current=value!.compiled;
          setCompiled(value!.compiled);
        }
      })
      .catch((e) => {
        if (live) model.setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [action?.review?.reviewHash]);
  const jobs = Object.values(session?.jobs ?? {}).filter(
      (j) => session?.desiredJobs[j.sampleId] === j.id,
    ),
    busy = jobs.some((j) => ["queued", "running"].includes(j.status)),
    editable =
      !!review?.editable &&
      !busy &&
      !model.editPending &&
      !resultReady &&
      !saved &&
      !saving,
    assignments = draft?.assignments ?? [],
    byPeak = new Map(assignments.map((a) => [sourcePeak(a), a])),
    peaks = trace?.peaks ?? [],
    selectedNamed = checked.filter((p) => byPeak.has(p));
  useEffect(() => {
    if (!draft) return;
    const before = observedIdentities.current;
    if (
      before?.analysisRunId === draft.analysisRunId &&
      JSON.stringify(before) !== JSON.stringify(draft) &&
      !skipIdentityHistory.current
    ) {
      previousIdentities.current.push(before);
      if (previousIdentities.current.length > 30)
        previousIdentities.current.shift();
      setCanUndoIdentity(true);
    }
    observedIdentities.current = structuredClone(draft);
    skipIdentityHistory.current = false;
  }, [JSON.stringify(draft)]);
  const change = async (value: Record<string, unknown>, remember = true) => {
    try {
      if (!remember) skipIdentityHistory.current = true;
      await model.identify(value);
      setNotice("Working identities updated.");
      return true;
    } catch {
      skipIdentityHistory.current = false;
      return false;
    }
  };
  const choose = (configuration: GcWorkingConfiguration) => {
    setSaved(false);
    setNotice("");
    void model.edit(() => configuration).catch(() => {});
  };
  const pendingStandardSave=useRef<any>(null);
  const saveAccepted = async (value: any,password="",confirmed=false) => {
    if (!task) return;
    setSaving(true);
    model.setError("");
    try {
      if(pendingStandardSave.current)value=pendingStandardSave.current;
      else if(confirmed){
        const review=obj(value.result.scientificReview),signatureRefs:string[]=[];
        for(const requirement of review.policy?.signatureRequirements??[]){const signature=await apiClient.createSignature({action:requirement.action,subjectRecordId:review.signatureSubjectId,expectedContentHash:review.decisionHash,statement:requirement.statement,password});signatureRefs.push(signature.signatureId)}
        password="";
        value=await task.draftTransport.compile({adapter:"gc-review",intent:{operation:"save-working-standard",workingSessionId:review.signatureSubjectId??session!.id,expectedVersion:review.version,evidenceHash:review.evidenceHash,acknowledgement:{decisionHash:review.decisionHash},signatureRefs}});
        setCompiled(value);
        if(!value.canAccept)throw new Error(value.diagnostics?.map((d:any)=>d.message).join(" ")||"This standard needs attention before Save.");
        if(JSON.stringify(obj(value.result.scientificReview).policy)!==JSON.stringify(review.policy))throw new Error("The Save policy changed. Review its current requirements before saving.");
      }
      pendingStandardSave.current=value;
      await task.draftTransport.accept({
        draftId: value.draftId,
        revision: value.revision,
        reviewHash: value.reviewHash,
      });
      pendingStandardSave.current=null;
      setCompiled(null);
      setSaved(true);
      setNotice("Standard saved. This version is ready for sample comparison.");
    } catch (e) {
      model.setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const save = async () => {
    if (!task || !session || !evidence) return;
    setSaving(true);
    model.setError("");
    setNotice("Preparing the selected standard for Save…");
    try {
      const currentEvidence = evidence.version === session.version && evidence.checkpoint === session.checkpoint
        ? evidence
        : await model.currentStandardEvidence();
      const value = await task.draftTransport.compile({
        adapter: "gc-review",
        intent: {
          operation: "save-working-standard",
          workingSessionId: session.id,
          expectedVersion: session.version,
          evidenceHash: currentEvidence.evidenceHash,
        },
      });
      if (!value.canAccept)
        throw new Error(
          value.diagnostics?.map((d: any) => d.message).join(" ") ||
            "The standard needs attention before Save.",
        );
      if (obj(obj(value.result).scientificReview).policy?.additionalReview) {
        setCompiled(value);
        setNotice("Review the scientific meaning before saving.");
      } else await saveAccepted(value);
    } catch (e) {
      model.setError((e as Error).message);
      setNotice("");
    } finally {
      setSaving(false);
    }
  };
  const discardReview = async () => {
    if (!task) return;
    setSaving(true);
    try {
      await task.draftTransport.reject();
      pendingStandardSave.current=null;
      setCompiled(null);
      setNotice("Continue editing the working standard.");
    } catch (e) {
      model.setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const locatePeak = (peak: (typeof peaks)[number]) => {
    if (!trace) return;
    const margin = Math.max(0.5, (peak.width_min ?? 0) * 2);
    setFocus({sampleId: trace.id, peak: peak.peak});
    setLocateWindow([
      Math.max(trace.t0Min, Math.min(peak.start_min ?? peak.rt_min, peak.rt_min - margin)),
      Math.min(trace.tEndMin, Math.max(peak.end_min ?? peak.rt_min, peak.rt_min + margin)),
    ]);
  };
  const shownTrace = trace
    ? {
        ...trace,
        peaks: peaks.map((p) => ({ ...p, label: caption(byPeak.get(p.peak), review?.referenceTable?.components) })),
      }
    : null;
  return (
    <main className="gc-visual gc-standard" aria-label="GC standard workbench">
      <header className="gc-visual__header">
        <div>
          <h1>Review GC standard</h1>
          <p>
            Inspect the chromatogram, refine its integration and names, then
            save the standard you intend to use.
          </p>
        </div>
        {config.standardSource && (
          <button
            type="button"
            className="gc-visual__primary"
            disabled={
              !editable ||
              model.evidencePending ||
              !review?.savePolicy.canSave ||
              saving ||
              !!compiled
            }
            onClick={() => void save()}
          >
            {saving ? "Saving standard…" : "Save standard"}
          </button>
        )}
      </header>
      {(model.error || catalogError) && (
        <p role="alert">{model.error || catalogError}</p>
      )}
      {notice && <p role="status">{notice}</p>}
      {!config.standardSource ? (
        <section className="gc-standard__source">
          <h2>Choose the standard acquisition</h2>
          <p>Open the original GC folder to see its measured signal.</p>
          <button
            className="gc-visual__primary"
            type="button"
            onClick={() => setPicker(true)}
          >
            Choose GC folder
          </button>
          {!!catalog?.measurements.length && (
            <label>
              Or open an attached acquisition
              <select
                aria-label="Saved standard acquisition"
                value=""
                onChange={(e) => {
                  if (e.target.value)
                    choose({
                      samples: [],
                      standardSource: {
                        source: { measurementId: e.target.value },
                      },
                    });
                }}
              >
                <option value="">Choose acquisition…</option>
                {catalog.measurements.map((m) => (
                  <option key={m.recordId} value={m.recordId}>
                    {m.payload.title ?? m.recordId}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!!savedStandards.length && (
            <label>
              Or refine a saved standard version
              <select
                aria-label="Saved standard version"
                value=""
                onChange={(e) => {
                  const s = savedStandards.find(
                    (s) => s.recordId === e.target.value,
                  );
                  if (s)
                    choose({
                      samples: [],
                      standardSource: {
                        source: {
                          measurementId: s.payload.sources.measurement.id,
                          analysisRunId: s.payload.sources.integration.id,
                        },
                        parameters: s.payload.parameters,
                      },
                      review: {
                        baseStandardRef: s.ref,
                        ...(s.payload.libraryId
                          ? { libraryId: s.payload.libraryId }
                          : {}),
                      },
                    });
                }}
              >
                <option value="">Choose saved version…</option>
                {savedStandards.map((s) => (
                  <option
                    key={s.recordId}
                    disabled={!s.available}
                    value={s.recordId}
                  >
                    {s.payload.title ?? s.recordId}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
      ) : (
        <>
          <section aria-label="Standard chromatogram">
            <header>
              <div>
                <h2>
                  {config.standardSource.source.folder?.directoryKey
                    .split("/")
                    .at(-1) ??
                    trace?.label ??
                    "Standard chromatogram"}
                </h2>
                <p>
                  {busy
                    ? "Integrating the current settings…"
                    : trace?.analysisRunId && !review?.editable
                      ? "Previous integration shown while the current settings await integration."
                      : trace?.raw
                        ? "Original measured signal. Integrate to inspect its detected peaks."
                        : `${peaks.length} measured peaks · ${assignments.length} named`}
                </p>
              </div>
              <div className="gc-visual__actions">
                <button
                  type="button"
                  disabled={busy || !!model.editPending || resultReady || saved}
                  onClick={() =>
                    void model.run(undefined, !!trace?.analysisRunId)
                  }
                >
                  {busy
                    ? "Integrating…"
                    : trace?.analysisRunId
                      ? "Re-integrate"
                      : "Integrate"}
                </button>
                <Menu label="Standard actions">
                  <HistoryAndSources includeWorkingTask={model.owned} label="Why this setting?" target={{kind:"record",id:trace?.analysisRunId??runId}} context={{parameters:config.standardSource?.parameters??{}}}/>
                  <button
                    type="button"
                    disabled={!evidence || busy || resultReady || saved}
                    onClick={() => setSettings(true)}
                  >
                    Integration settings, regional events and splits
                  </button>
                  <button
                    type="button"
                    disabled={!model.canUndo || busy || resultReady || saved}
                    onClick={() => void model.undo().catch(() => {})}
                  >
                    Undo settings
                  </button>
                  <button
                    type="button"
                    disabled={busy || resultReady || saved}
                    onClick={() => setPicker(true)}
                  >
                    Choose another acquisition
                  </button>
                </Menu>
                {busy && (
                  <button type="button" onClick={() => void model.cancel()}>
                    Stop integration
                  </button>
                )}
              </div>
            </header>
            {shownTrace ? (
              <GcOverlayPlot
                single
                locateWindow={locateWindow}
                standardLabels={new Map(assignments.map(a => [sourcePeak(a), caption(a, review?.referenceTable?.components)]))}
                traces={[shownTrace]}
                hidden={[]}
                normalization="raw"
                shifts={{}}
                focus={focus}
                onFocus={setFocus}
                onVisibility={() => {}}
                onNormalization={() => {}}
                onWindow={(range) =>
                  model.setWindow(
                    range === null
                      ? null
                      : { startMin: range[0], endMin: range[1] },
                  )
                }
              />
            ) : (
              <p role="status">Loading original chromatogram…</p>
            )}
            {trace?.diagnostic && <p role="status">{trace.diagnostic}</p>}
            {model.error && model.retryRequest && (
              <button
                type="button"
                onClick={() =>
                  void model.run(undefined, false, model.retryRequest!)
                }
              >
                Retry integration request
              </button>
            )}
          </section>
          <section aria-label="Standard peak identities">
            <header>
              <div>
                <h2>Measured peaks and identities</h2>
                <p>
                  {config.review?.baseStandardRef && editable
                    ? "Select an identity to edit it. Save standard records a new version."
                    : "Choose names after inspecting the signal. Identity confidence and missing components remain explicit."}
                </p>
              </div>
              <Menu label="Peak table actions">
                <button
                  type="button"
                  disabled={!editable || !review?.referenceTable}
                  onClick={() => setMapping(true)}
                >
                  Map reference components in a declared order
                </button>
                <button
                  type="button"
                  disabled={!editable}
                  onClick={() => setUnavailable(true)}
                >
                  Unavailable components and unresolved peaks
                </button>
                <button
                  type="button"
                  disabled={!editable || !review?.referenceTable}
                  onClick={() =>
                    void change({
                      labelFormat: "structure-name-without-methyl",
                    })
                  }
                >
                  Use structural labels without “Methyl”
                </button>
                <button
                  type="button"
                  disabled={!editable || !canUndoIdentity}
                  onClick={() => {
                    const before = previousIdentities.current.pop();
                    setCanUndoIdentity(previousIdentities.current.length > 0);
                    if (before)
                      void change(
                        {
                          ...(before.assignments.length
                            ? {
                                assignments:
                                  before.assignments.map(assignmentInput),
                              }
                            : {}),
                          unassignedPeaks: peaks
                            .map((p) => p.peak)
                            .filter(
                              (p) =>
                                !before.assignments.some(
                                  (a) => sourcePeak(a) === p,
                                ),
                            ),
                          unavailable: before.standard.unavailable ?? [],
                          unassignedReason: before.unassignedReason ?? "",
                        },
                        false,
                      );
                  }}
                >
                  Undo identity edit
                </button>
              </Menu>
            </header>
            <label className="gc-standard__library">
              Reference library
              <select
                aria-label="Reference library"
                disabled={busy || resultReady || saved}
                value={
                  config.review?.libraryId ?? draft?.standard.libraryId ?? ""
                }
                onChange={(e) =>
                  void model
                    .edit((c) => ({
                      ...c,
                      review: {
                        ...c.review,
                        libraryId: e.target.value || undefined,
                        referenceRevision: undefined,
                      },
                    }))
                    .catch(() => {})
                }
              >
                <option value="">No declared library</option>
                {libraries.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            {!!checked.length && (
              <div
                className="gc-standard__bulk"
                aria-label="Selected peak actions"
              >
                <span>{checked.length} selected</span>
                <button
                  type="button"
                  disabled={!editable || !selectedNamed.length}
                  onClick={() =>
                    void change({
                      assignmentChanges: selectedNamed.map((peak) => ({
                        peak,
                        assignmentState: "verified",
                      })),
                    })
                  }
                >
                  Confirm selected identities
                </button>
                <button
                  type="button"
                  disabled={!editable || !selectedNamed.length}
                  onClick={() =>
                    void change({
                      assignmentChanges: selectedNamed.map((peak) => ({
                        peak,
                        assignmentState: "provisional",
                      })),
                    })
                  }
                >
                  Mark provisional
                </button>
                <button
                  type="button"
                  disabled={!editable}
                  onClick={() => void change({ unassignedPeaks: checked })}
                >
                  Clear selected names
                </button>
                <button type="button" onClick={() => setChecked([])}>
                  Deselect all
                </button>
              </div>
            )}
            {!peaks.length ? (
              <p>
                {busy
                  ? "Detected peaks will appear here as integration finishes."
                  : "Integrate the displayed signal to inspect its peak measurements."}
              </p>
            ) : (
              <div className="gc-visual__scroll">
                <table>
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          aria-label="Select all peaks"
                          checked={
                            !!peaks.length && checked.length === peaks.length
                          }
                          onChange={(e) =>
                            setChecked(
                              e.target.checked ? peaks.map((p) => p.peak) : [],
                            )
                          }
                        />
                      </th>
                      <th>Peak</th>
                      <th>RT (min)</th>
                      <th>Area (pA·min)</th>
                      <th>Identity</th>
                      <th>Confidence</th>
                      <th>
                        <span className="gc-standard__sr">Peak actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {peaks.map((p) => {
                      const a = byPeak.get(p.peak);
                      return (
                        <tr
                          key={p.peak}
                          className={
                            focus?.peak === p.peak ? "gc-standard__focused" : ""
                          }
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`Select peak ${p.peak}`}
                              checked={checked.includes(p.peak)}
                              onChange={(e) =>
                                setChecked((current) =>
                                  e.target.checked
                                    ? [...current, p.peak]
                                    : current.filter((v) => v !== p.peak),
                                )
                              }
                            />
                          </td>
                          <td>
                            <button
                              type="button"
                              className="gc-standard__peak"
                              onClick={() => locatePeak(p)}
                            >
                              {p.peak}
                            </button>
                          </td>
                          <td>{numberText(p.rt_min)}</td>
                          <td>{numberText(p.area_pa_min)}</td>
                          <td>
                            {editable ? (
                              <button type="button" className="gc-standard__peak"
                                aria-label={`Edit identity for peak ${p.peak}: ${caption(a, review?.referenceTable?.components)}`}
                                onClick={() => setIdentity(p.peak)}>
                                {caption(a, review?.referenceTable?.components)}
                              </button>
                            ) : caption(a, review?.referenceTable?.components)}
                            {a?.group && (
                              <small>Co-eluting group · {a.group.basis}</small>
                            )}
                            {a?.reporting_basis_ref?.label && (
                              <small>{a.reporting_basis_ref.label}</small>
                            )}
                          </td>
                          <td>
                            {a?.assignment_state === "verified"
                              ? "Confirmed by scientist"
                              : a
                                ? "Provisional"
                                : "Unassigned"}
                          </td>
                          <td>
                            <Menu label={`Actions for peak ${p.peak}`}>
                              <button
                                type="button"
                                onClick={() => locatePeak(p)}
                              >
                                Locate in chromatogram
                              </button>
                              <button
                                type="button"
                                disabled={!editable}
                                onClick={() => setIdentity(p.peak)}
                              >
                                Edit identity, label and confidence
                              </button>
                              <button
                                type="button"
                                disabled={!editable || !a}
                                onClick={() =>
                                  void change({ unassignedPeaks: [p.peak] })
                                }
                              >
                                Clear name
                              </button>
                            </Menu>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!!draft?.standard.elutionOrderAssumption && (
              <p>Mapping assumption: {draft.standard.elutionOrderAssumption}</p>
            )}
            {(draft?.standard.unavailable ?? []).map((c: any, i: number) => (
              <p key={i}>
                Unavailable: {c.label} — {c.reason}
              </p>
            ))}
            {draft?.unassignedReason && (
              <p>Unresolved peaks: {draft.unassignedReason}</p>
            )}
          </section>
        </>
      )}
      {(saved || resultReady) && (
        <GcStandardContinuation source={ownerRef.current} />
      )}
      {picker && (
        <GcFolderPicker
          single
          purpose="standard review"
          existing={[]}
          onClose={() => setPicker(false)}
          onAdd={(folders) =>
            choose({
              samples: [],
              standardSource: { source: { folder: folders[0] } },
              ...(config.review?.libraryId
                ? { review: { libraryId: config.review.libraryId } }
                : {}),
            })
          }
        />
      )}
      {settings && evidence && (
        <StandardSettings
          schema={evidence.parameterSchema}
          parameters={config.standardSource?.parameters ?? {}}
          onClose={() => setSettings(false)}
          onApply={async (parameters, run) => {
            await model.edit((c) => ({
              ...c,
              standardSource: { ...c.standardSource!, parameters },
            }));
            setSettings(false);
            if (run) void model.run(undefined, true);
          }}
        />
      )}
      {identity !== null && review && (
        <IdentityEditor
          key={identity}
          peak={identity}
          assignment={byPeak.get(identity)}
          review={review}
          error={model.error}
          onClose={() => setIdentity(null)}
          onApply={async (value) => {
            if (await change({ assignments: [value] })) setIdentity(null);
          }}
        />
      )}
      {mapping && review && draft && (
        <MappingEditor
          review={review}
          draft={draft}
          error={model.error}
          peaks={peaks.map((p) => p.peak)}
          onClose={() => setMapping(false)}
          onApply={async (value) => {
            if (await change({ mapping: value })) setMapping(false);
          }}
        />
      )}
      {unavailable && review && draft && (
        <UnavailableEditor
          draft={draft}
          schema={review.identificationSchema}
          error={model.error}
          onClose={() => setUnavailable(false)}
          onApply={async (value) => {
            if (await change(value)) setUnavailable(false);
          }}
        />
      )}
      {compiled && (
        <StandardSaveReview
          compiled={compiled}
          error={model.error}
          busy={saving}
          onBack={() => void discardReview()}
          retry={!!pendingStandardSave.current}
          onSave={password => void saveAccepted(compiled,password,true)}
        />
      )}
    </main>
  );
}
function StandardSettings({
  schema,
  parameters,
  onClose,
  onApply,
}: {
  schema: Record<string, unknown>;
  parameters: Record<string, unknown>;
  onClose: () => void;
  onApply: (parameters: Record<string, unknown>, run: boolean) => Promise<void>;
}) {
  const [values, setValues] = useState(structuredClone(parameters)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const apply = async (run: boolean) => {
    setBusy(true);
    try {
      await onApply(values, run);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <GcDialog
      label="Standard integration settings"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>Refine the standard integration</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        Settings, regional events and split boundaries change this working
        trial. Earlier integrations remain available.
      </p>
      {error && <p role="alert">{error}</p>}
      <ParameterForm
        schema={schema}
        value={values}
        onChange={setValues}
        disabled={busy}
        testIdPrefix="standard-settings"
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
function IdentityEditor({
  peak,
  assignment,
  review,
  error,
  onClose,
  onApply,
}: {
  peak: number;
  assignment?: Record<string, any>;
  review: GcStandardReviewEvidence;
  error?: string;
  onClose: () => void;
  onApply: (value: Record<string, unknown>) => Promise<void>;
}) {
  const components: GcLabelComponent[] = review.referenceTable?.components ?? [];
  const displayName = (id: string, label: string) =>
    gcDisplayLabel(label, components.find(c => c.compoundId === id));
  const [ref, setRef] = useState<Record<string, any> | null>(
      assignment?.compound_ref ?? null,
    ),
    [label, setLabel] = useState(displayName(assignment?.compound_ref?.id, assignment?.label ?? assignment?.compound_ref?.label ?? "")),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(false),
    [state, setState] = useState(assignment?.assignment_state ?? ""),
    [window, setWindow] = useState(assignment?.rt_window_min?.toString() ?? ""),
    [evidence, setEvidence] = useState(
      assignment?.reporting_basis_ref?.label ?? "",
    ),
    [group, setGroup] = useState(!!assignment?.group),
    [members, setMembers] = useState<
      Array<{ compoundRef: Record<string, any>; declaredFraction?: number }>
    >(
      assignment?.group?.members.map((m: any) => ({
        compoundRef: m.compound_ref,
        ...(m.declared_fraction !== undefined
          ? { declaredFraction: m.declared_fraction }
          : {}),
      })) ?? [],
    ),
    [groupBasis, setGroupBasis] = useState(assignment?.group?.basis ?? ""),
    [busy, setBusy] = useState(false);
  const select = (candidate: Record<string, any>) => {
      const value = {...candidate, id: candidate.id, label: displayName(candidate.id, candidate.label)};
      if (group)
        setMembers((current) =>
          current.some((m) => m.compoundRef.id === value.id)
            ? current
            : [...current, { compoundRef: value }],
        );
      else {
        setRef(value);
        setLabel(value.label);
      }
      setSearch(false);
    },
    valid =
      !!state &&
      (group ? members.length >= 2 && !!groupBasis : !!ref && !!label.trim()) &&
      (!window || Number(window) > 0);
  return (
    <GcDialog
      label={`Edit peak ${peak} identity`}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>Peak {peak} · identity and confidence</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        Changing a display label preserves the compound identity. A co-eluting
        group retains one measured area unless you declare component fractions.
      </p>
      <label>
        Identity type
        <select
          value={group ? "group" : "compound"}
          onChange={(e) => setGroup(e.target.value === "group")}
        >
          <option value="compound">One compound</option>
          <option value="group">Co-eluting group</option>
        </select>
      </label>
      {!!components.length && (
        <label>
          {group ? "Add a group member" : "Compound from the reference library"}
          <select
            aria-label="Reference compound"
            value=""
            onChange={(e) => {
              const c = components.find(
                (c: any) => c.compoundId === e.target.value,
              );
              if (c)
                select({
                  kind: "ontology",
                  id: c.compoundId,
                  namespace: c.compoundId.split(":")[0],
                  label: c.name,
                });
            }}
          >
            <option value="">Choose compound…</option>
            {components.map((c: any) => (
              <option key={c.compoundId} value={c.compoundId}>
                {gcDisplayLabel(c.name, c)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button type="button" onClick={() => setSearch(true)}>
        Search compound identities
      </button>
      {search && (
        <RefCombobox
          value={query}
          onQueryChange={setQuery}
          refKind="material"
          suggestionPlan={review.identitySearch as any}
          onCancel={() => setSearch(false)}
          onSelect={(value, _source, term) => {
            const id = term?.oboId ?? value;
            select({
              kind: "ontology",
              id,
              namespace: id.split(":")[0],
              label: term?.label ?? value,
              ...(term?.iri ? { uri: term.iri } : {}),
            });
          }}
        />
      )}
      {group ? (
        <>
          <label>
            Group interpretation
            <select
              value={groupBasis}
              onChange={(e) => setGroupBasis(e.target.value)}
            >
              <option value="">Choose interpretation…</option>
              {review.identificationSchema.identityAssignment.properties.group.properties.basis.enum.map(
                (value: string) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ),
              )}
            </select>
          </label>
          {members.map((m, i) => (
            <div className="gc-standard__member" key={m.compoundRef.id}>
              <span>{m.compoundRef.label}</span>
              {groupBasis === "declared-fraction" && (
                <label>
                  Declared fraction
                  <input
                    type="number"
                    step="any"
                    min="0"
                    max="1"
                    value={m.declaredFraction ?? ""}
                    onChange={(e) =>
                      setMembers((current) =>
                        current.map((v, j) =>
                          j === i
                            ? {
                                ...v,
                                declaredFraction:
                                  e.target.value === ""
                                    ? undefined
                                    : Number(e.target.value),
                              }
                            : v,
                        ),
                      )
                    }
                  />
                </label>
              )}
              <button
                type="button"
                onClick={() =>
                  setMembers((current) => current.filter((_, j) => i !== j))
                }
              >
                Remove member
              </button>
            </div>
          ))}
        </>
      ) : (
        <>
          {ref && (
            <p>
              Compound identity: {displayName(ref.id, ref.label)} <small>{ref.id}</small>
            </p>
          )}
          <label>
            Display label
            <input
              aria-label="Peak display label"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
        </>
      )}
      <label>
        Identity confidence
        <select
          aria-label="Identity confidence"
          required
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          <option value="">Choose confidence…</option>
          {review.identificationSchema.identityAssignment.properties.assignmentState.enum.map(
            (value: string) => (
              <option key={value} value={value}>
                {value === "verified"
                  ? "Confirmed by scientist"
                  : "Provisional"}
              </option>
            ),
          )}
        </select>
      </label>
      <label>
        Retention-time matching window (min)
        <input
          type="number"
          step="any"
          value={window}
          onChange={(e) => setWindow(e.target.value)}
        />
      </label>
      <label>
        Evidence or interpretation
        <textarea
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          className="gc-visual__primary"
          type="button"
          disabled={busy || !valid}
          onClick={() => {
            setBusy(true);
            void onApply({
              peak,
              ...(group
                ? {
                    group: {
                      id:
                        assignment?.group?.id ??
                        `GRP-${review.draft?.analysisRunId}-${peak}`,
                      basis: groupBasis,
                      members: members.map((m) => ({
                        compoundRef: m.compoundRef,
                        ...(groupBasis === "declared-fraction" &&
                        m.declaredFraction !== undefined
                          ? { declaredFraction: m.declaredFraction }
                          : {}),
                      })),
                    },
                  }
                : { compoundRef: { ...ref, label: label.trim() } }),
              assignmentState: state,
              ...(window ? { rtWindowMin: Number(window) } : {}),
              ...(evidence.trim() ? { evidence: evidence.trim() } : {}),
            }).finally(() => setBusy(false));
          }}
        >
          {busy ? "Applying identity…" : "Apply identity"}
        </button>
      </footer>
    </GcDialog>
  );
}
function MappingEditor({
  review,
  draft,
  peaks,
  error,
  onClose,
  onApply,
}: {
  review: GcStandardReviewEvidence;
  draft: GcStandardDraft;
  peaks: number[];
  error?: string;
  onClose: () => void;
  onApply: (value: Record<string, unknown>) => Promise<void>;
}) {
  const schema = review.identificationSchema.peakMapping,
    [values, setValues] = useState<Record<string, any>>({
      firstPeak: peaks[0],
      count: peaks.length,
    }),
    [busy, setBusy] = useState(false),
    properties = Object.fromEntries(
      Object.entries(schema.properties).filter(
        ([key]) =>
          ![
            "libraryRevision",
            "peakArtifactId",
            "peakArtifactRevision",
          ].includes(key),
      ),
    );
  return (
    <GcDialog
      label="Map reference components"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>Apply a declared component order</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        {review.referenceTable?.assumption}. Reference retention times are not
        this acquisition’s measured times. Enter your starting component and
        scientific instruction; no identity order is inferred.
      </p>
      <ParameterForm
        schema={{ ...schema, properties }}
        value={values}
        onChange={setValues}
        disabled={busy}
        testIdPrefix="standard-mapping"
      />
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          className="gc-visual__primary"
          type="button"
          disabled={
            busy ||
            !values.order ||
            !values.firstComponent ||
            !values.instruction?.trim()
          }
          onClick={() => {
            setBusy(true);
            void onApply({
              ...values,
              libraryRevision: review.referenceTable!.revision,
              peakArtifactId: draft.peakArtifactId,
              peakArtifactRevision: draft.peakArtifactRevision,
            }).finally(() => setBusy(false));
          }}
        >
          Apply working names
        </button>
      </footer>
    </GcDialog>
  );
}
function UnavailableEditor({
  draft,
  schema,
  error,
  onClose,
  onApply,
}: {
  draft: GcStandardDraft;
  schema: Record<string, any>;
  error?: string;
  onClose: () => void;
  onApply: (value: Record<string, unknown>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, any>>({
      unavailable: draft.standard.unavailable ?? [],
      unassignedReason: draft.unassignedReason ?? "",
    }),
    [busy, setBusy] = useState(false);
  return (
    <GcDialog
      label="Unavailable components"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>Missing components and unresolved peaks</h2>
        <button type="button" disabled={busy} onClick={onClose}>
          Close
        </button>
      </header>
      <p>
        An unavailable component is unknown, with your reason recorded. It is
        never treated as zero.
      </p>
      <ParameterForm
        schema={{
          type: "object",
          properties: {
            unavailable: schema.identification.properties.unavailable,
            unassignedReason: {
              type: "string",
              title: "Reason for any unnamed measured peaks",
            },
          },
        }}
        value={values}
        onChange={setValues}
        disabled={busy}
        testIdPrefix="standard-unavailable"
      />
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          className="gc-visual__primary"
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onApply(values).finally(() => setBusy(false));
          }}
        >
          Apply reasons
        </button>
      </footer>
    </GcDialog>
  );
}
function StandardSaveReview({
  compiled,
  busy,
  error,
  onBack,
  onSave,
  retry,
}: {
  compiled: any;
  busy: boolean;
  error?: string;
  onBack: () => void;
  onSave: (password:string) => void;
  retry:boolean;
}) {
  const [password,setPassword]=useState("");
  const values = obj(compiled.result.scientificReview),
    policy = obj(values.policy);
  return (
    <GcDialog
      consentScope="scientific-commitment"
      label="Confirm standard meaning"
      onClose={() => {
        if (!busy) onBack();
      }}
    >
      <header>
        <h2>Save this standard</h2>
      </header>
      <p>
        The current policy asks you to confirm the identities and integration
        being saved. This creates the standard version used for future sample
        comparisons.
      </p>
      <p>
        {values.assignments.length} named peaks. Required authority:{" "}
        {policy.authority}.
      </p>
      <div className="gc-visual__scroll">
        <table>
          <caption>Standard identities to save</caption>
          <thead>
            <tr>
              <th>Peak</th>
              <th>Measured RT (min)</th>
              <th>Identity</th>
              <th>Confidence</th>
            </tr>
          </thead>
          <tbody>
            {values.assignments.map((a: any) => (
              <tr key={sourcePeak(a)}>
                <td>{sourcePeak(a)}</td>
                <td>{numberText(a.expected_rt_min)}</td>
                <td>{caption(a)}</td>
                <td>
                  {a.assignment_state === "verified"
                    ? "Confirmed by scientist"
                    : "Provisional"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {values.unavailable.map((v: any, i: number) => (
        <p key={i}>
          Unavailable: {v.label} — {v.reason}
        </p>
      ))}
      {values.unassignedReason && (
        <p>Unresolved peaks: {values.unassignedReason}</p>
      )}
      {values.orderingAssumption && (
        <p>Mapping assumption: {values.orderingAssumption}</p>
      )}
      <details>
        <summary>Integration settings being saved</summary>
        <dl>
          {Object.entries(values.parameters).map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>
                {typeof value === "object"
                  ? JSON.stringify(value)
                  : String(value)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      {policy.signatureRequirements?.length>0&&<section aria-label="Required scientific signature">{policy.signatureRequirements.map((r:any,i:number)=><p key={i}>{r.statement}</p>)}<label>Password to sign this standard<input type="password" autoComplete="current-password" disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/></label></section>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={onBack}>
          Back to analysis
        </button>
        <button
          type="button"
          className="gc-visual__primary"
          disabled={busy || !compiled.canAccept || (!retry&&!!policy.signatureRequirements?.length&&!password)}
          onClick={()=>{const value=password;setPassword("");onSave(value)}}
        >
          {busy ? "Saving standard…" : retry ? "Retry original Save" : policy.signatureRequirements?.length ? "Sign and save standard" : "Save standard"}
        </button>
      </footer>
    </GcDialog>
  );
}
