import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { v4 as uuid } from "uuid";
import { useAgentTask } from "../../../agent/AgentTaskProvider";
import { agentTaskApi } from "../../../shared/api/agentTaskClient";
import { getCurrentUserId } from "../../../shared/api/base";
import { useOptionalOpenTabs } from "../../../shared/shell/OpenTabsContext";
import { viewRetention } from "../../../shared/shell/viewRetention/viewRetention";
import type {
  GcEvidenceWindow,
  GcWorkingConfiguration,
  GcWorkingEvidence,
  WorkingGcSession,
} from "./types";

/**
 * Retained view state for one GC working analysis (workspace tab continuity).
 * Painted synchronously on activation, then revalidated by the normal
 * load()/evidence flights. Held in memory only — never browser-persisted,
 * never a source of truth; the server session remains authoritative.
 */
interface GcRetentionSnapshot {
  session: WorkingGcSession | null;
  configuration: GcWorkingConfiguration;
  evidence: GcWorkingEvidence | null;
  stage: "select" | "view";
  // RT-alignment widened the evidence window to GcEvidenceWindow (display-space
  // minutes plus optional reference-overlay native window); retention stores
  // whatever shape the hook currently holds.
  window: GcEvidenceWindow | null;
  loadedEvidenceKey: string;
  savedAt: number;
}
const key = (value: WorkingGcSession) =>
  JSON.stringify([
    value.id,
    value.version,
    value.selectedResults,
    value.previousResults,
    (value as any).domainState,
  ]);
export function useWorkingGc(
  runId: string,
  component: "gc-analysis" | "gc-review" = "gc-analysis",
) {
  const task = useAgentTask(),
    controller = useRef(task);
  controller.current = task;
  const currentTask = task?.view?.state.tasks.find(
      (t) => t.taskId === task.view?.state.activeTaskId,
    ),
    action = currentTask?.actions.find(
      (a) => a.actionId === currentTask.currentActionId,
    ),
    owned = action?.adapterId === component && action.input.runId === runId;
  const [session, setSession] = useState<WorkingGcSession | null>(null),
    sessionRef = useRef(session),
    [configuration, setConfiguration] = useState<GcWorkingConfiguration>({
      samples: [],
    }),
    configRef = useRef(configuration);
  const [evidence, setEvidence] = useState<GcWorkingEvidence | null>(null),
    [error, setError] = useState(""),
    [evidenceError, setEvidenceError] = useState(""),
    [stage, setStage] = useState<"select" | "view">("select"),
    [starting, setStarting] = useState(false),
    [saving, setSaving] = useState(false),
    [editPending, setEditPending] = useState(0),
    [canUndo, setCanUndo] = useState(false),
    [window, setWindow] = useState<GcEvidenceWindow | null>(null);
  const restored = useRef(false);
  const windowRef = useRef(window);
  windowRef.current = window;
  const evidenceRef = useRef(evidence);
  evidenceRef.current = evidence;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const tabs = useOptionalOpenTabs();
  // Retention key: {identity, conversationId, actionId, runId}. Deep links to
  // a different owner produce a different key, so they beat stale snapshots.
  // Memoized on primitives so effect deps stay stable across renders.
  const retentionConversationId =
    controller.current?.interaction?.conversationId ??
    task?.view?.state.conversationId ??
    "";
  const retentionActionId = action?.actionId ?? "";
  const retentionKey = useMemo(
    () =>
      owned && retentionConversationId && retentionActionId
        ? {
            surface: "gc-analysis" as const,
            identity: getCurrentUserId() ?? "",
            conversationId: retentionConversationId,
            actionId: retentionActionId,
            runId,
          }
        : null,
    [owned, retentionConversationId, retentionActionId, runId],
  );
  const queue = useRef<Promise<unknown>>(Promise.resolve()),
    generation = useRef(0),
    localEdit = useRef(0),
    pending = useRef(0),
    undo = useRef<GcWorkingConfiguration[]>([]),
    // Keep one full-range trace set while the plot displays detailed windows.
    overview = useRef<{
      owner: string;
      key: string;
      checkpoint: number;
      hash: string;
      traces: GcWorkingEvidence["traces"];
    } | null>(null),
    runRequests = useRef(new Map<string, Record<string, unknown>>()),
    [retryRequest, setRetryRequest] = useState<string | null>(null);
  const setConfig = (value: GcWorkingConfiguration) => {
    configRef.current = value;
    setConfiguration(value);
  };
  const accept = useCallback((value: WorkingGcSession, edit?: number) => {
    if (
      sessionRef.current?.id === value.id &&
      sessionRef.current.checkpoint > value.checkpoint
    )
      return;
    if (edit === undefined && sessionRef.current?.id === value.id &&
        sessionRef.current.checkpoint === value.checkpoint && sessionRef.current.version === value.version) return;
    sessionRef.current = value;
    setSession(value);
    if (edit === localEdit.current || (edit === undefined && !pending.current))
      setConfig(value.configuration);
  }, []);
  const load = useCallback(async () => {
    const active = controller.current?.interaction;
    if (!active) return;
    const scope = [active.conversationId, active.actionId].join(":");
    const value = (await agentTaskApi.workingAnalysis(
      active.conversationId,
    )) as WorkingGcSession | null;
    const latest = controller.current?.interaction;
    if (!latest || scope !== [latest.conversationId, latest.actionId].join(":"))
      return;
    if (!value) overview.current = null;
    if (value) {
      accept(value);
      if (
        (value.configuration.samples?.length ||
          value.configuration.standardSource) &&
        !restored.current
      ) {
        setStage("view");
        restored.current = true;
      }
    }
  }, [accept]);
  const jobsRunning = Object.values(session?.jobs ?? {}).some(j => ["queued", "running"].includes(j.status));
  useEffect(() => {
    if (!owned) return;
    let live = true, polling = false;
    let timer: ReturnType<typeof globalThis.setTimeout>;
    const poll = async () => {
      if (!live || polling) return;
      globalThis.clearTimeout(timer);
      polling = true;
      try {
        if (document.visibilityState !== "hidden") await load();
      } catch (cause) {
        if (live) {
          overview.current = null;
          setError((cause as Error).message);
        }
      } finally {
        polling = false;
        const current = sessionRef.current;
        const running = Object.values(current?.jobs ?? {}).some(j =>
          ["queued", "running"].includes(j.status));
        if (live) timer = globalThis.setTimeout(poll, running || !current ? 1500 : 15000);
      }
    };
    const wake = () => { if (document.visibilityState !== "hidden") void poll(); };
    void poll();
    document.addEventListener("visibilitychange", wake);
    globalThis.addEventListener("focus", wake);
    return () => {
      live = false;
      globalThis.clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      globalThis.removeEventListener("focus", wake);
    };
  }, [owned, retentionConversationId, retentionActionId, load, jobsRunning]);
  const evidenceKey = session ? key(session) : "";
  const [loadedEvidenceKey, setLoadedEvidenceKey] = useState("");
  const evidenceOwner = JSON.stringify([getCurrentUserId(), component, runId, retentionConversationId, retentionActionId]);
  const windowKey = JSON.stringify(window);
  // Only a locally acknowledged annotation of this exact displayed peak table
  // may reuse the plot. A new owner, source, zoom or external edit rereads it.
  const displayedWindow = useRef<string | null>(null);
  const retainedEdit = useRef<{owner: string; key: string; windowKey: string} | null>(null);
  const usingEditedPlot = retainedEdit.current?.owner === evidenceOwner &&
    retainedEdit.current.key === evidenceKey && retainedEdit.current.windowKey === windowKey;
  useLayoutEffect(() => {
    const active = controller.current?.interaction;
    if (!owned || !active || !session || !(session.configuration.standardRef || session.configuration.standardSource)) {
      overview.current = null;
      return;
    }
    if (usingEditedPlot) return;
    retainedEdit.current = null;
    const cached = overview.current;
    const displayed = evidenceRef.current;
    if (cached && (cached.owner !== evidenceOwner || cached.key !== evidenceKey || cached.checkpoint !== session.checkpoint)) {
      overview.current = null;
    } else if (!window && cached && displayed?.sessionId === session.id &&
               displayed.evidenceHash === cached.hash && displayed.checkpoint === cached.checkpoint) {
      if (displayed.traces !== cached.traces) setEvidence({...displayed, traces: cached.traces});
      displayedWindow.current = windowKey;
      setLoadedEvidenceKey(evidenceKey);
      setEvidenceError("");
      return;
    }

    const abort = new AbortController();
    void agentTaskApi.workingEvidence(active.conversationId, window ?? undefined, abort.signal)
      .then((value) => {
        const latest = sessionRef.current;
        if (abort.signal.aborted || !latest || key(latest) !== evidenceKey) return;
        if (!value) {
          overview.current = null;
          return;
        }
        if (value.sessionId !== latest.id || value.version !== latest.version) return;
        const previous = evidenceRef.current;
        if (previous?.sessionId === value.sessionId && previous.version === value.version && previous.checkpoint > value.checkpoint) return;
        if (!window) {
          overview.current = {owner: evidenceOwner, key: evidenceKey, checkpoint: value.checkpoint, hash: value.evidenceHash, traces: value.traces};
        } else if (overview.current && (overview.current.hash !== value.evidenceHash ||
                   overview.current.checkpoint !== value.checkpoint)) {
          overview.current = null;
        }
        displayedWindow.current = windowKey;
        setEvidence(value);
        setLoadedEvidenceKey(evidenceKey);
        setEvidenceError("");
      })
      .catch((cause) => {
        if (abort.signal.aborted) return;
        overview.current = null;
        setEvidenceError((cause as Error).message);
      });
    return () => abort.abort();
  }, [owned, evidenceOwner, evidenceKey, windowKey, usingEditedPlot]);
  useEffect(() => () => { generation.current++; }, []);
  // ── Workspace tab continuity: snapshot paint + retain/evict ─────────────
  const painted = useRef(false);
  const evicted = useRef(false);
  const loadedEvidenceKeyRef = useRef(loadedEvidenceKey);
  loadedEvidenceKeyRef.current = loadedEvidenceKey;
  // Activation is a read: paint the retained snapshot once per mount, before
  // the revalidation flights land. The normal load()/evidence effects then
  // converge the view onto the authoritative server session.
  useEffect(() => {
    if (!retentionKey || painted.current) return;
    painted.current = true;
    const snap = viewRetention.read(retentionKey) as
      | GcRetentionSnapshot
      | undefined;
    if (!snap) return;
    if (snap.session) accept(snap.session);
    if (snap.configuration) setConfig(snap.configuration);
    if (snap.evidence) setEvidence(snap.evidence);
    if (snap.window !== undefined) setWindow(snap.window);
    if (snap.stage) {
      setStage(snap.stage);
      if (snap.stage === "view") restored.current = true;
    }
    if (snap.loadedEvidenceKey) setLoadedEvidenceKey(snap.loadedEvidenceKey);
  }, [retentionKey, accept]);
  // Closing the tab evicts the retained memory (never accepted server work).
  // Absence before the tab has ever been observed is NOT closure: on a cold
  // deep-link entry the parent page registers the tab in an effect that runs
  // after this one (child effects fire first), so the tab is briefly absent at
  // mount. Treating that absence as closure made `evicted` sticky and
  // suppressed retention for the whole mount, so the first departure retained
  // nothing and the first warm return repaid the cold cost.
  const tabSeen = useRef(false);
  useEffect(() => {
    if (!retentionKey || !tabs) return;
    const present = tabs.state.tabs.some(
      (t) => t.tab.id === "gc-analysis:" + runId,
    );
    if (present) {
      tabSeen.current = true;
      // A re-registered tab resumes retention for this mount.
      evicted.current = false;
      return;
    }
    if (!tabSeen.current) return;
    viewRetention.close(retentionKey);
    evicted.current = true;
  }, [tabs, retentionKey, runId]);
  // Deactivation (tab switch / route leave) retains the current view state.
  useEffect(() => {
    if (!retentionKey) return;
    return () => {
      if (evicted.current) return;
      viewRetention.retain(retentionKey, {
        session: sessionRef.current,
        configuration: configRef.current,
        evidence: evidenceRef.current,
        stage: stageRef.current,
        window: windowRef.current,
        loadedEvidenceKey: loadedEvidenceKeyRef.current,
        savedAt: Date.now(),
      });
    };
  }, [retentionKey]);
  const ensureOwner = async () => {
    const api = controller.current;
    if (!api) throw new Error("The analysis controller is unavailable.");
    const state = api.view,
      owner = state?.state.tasks.find(
        (t) => t.taskId === state.state.activeTaskId,
      ),
      current = owner?.actions.find(
        (a) => a.actionId === owner.currentActionId,
      );
    if (current?.adapterId !== component || current.input.runId !== runId) {
      const opened = await (
        component === "gc-review" ? api.openGcReview : api.openGcAnalysis
      )(runId);
      const value = (await agentTaskApi.workingAnalysis(
        opened.state.conversationId,
      )) as WorkingGcSession | null;
      if (value) {
        sessionRef.current = value;
        setSession(value);
      }
    }
    return controller.current!;
  };
  const run = useCallback(
    async (sampleIds?: string[], rerun = false, retry?: string) => {
      const api = await ensureOwner(),
        id = retry ?? uuid(),
        intent = retry
          ? runRequests.current.get(retry)!
          : {
              operation: "analyze-working-samples",
              expectedVersion: sessionRef.current?.version ?? 0,
              ...(sampleIds ? { sampleIds } : {}),
              ...(rerun ? { rerun: true } : {}),
            };
      runRequests.current.set(id, intent);
      setRetryRequest(null);
      setError("");
      const own = generation.current;
      try {
        const result = (await api.performOperation(
          intent,
          id,
        )) as WorkingGcSession;
        if (own === generation.current) accept(result);
        runRequests.current.delete(id);
      } catch (cause) {
        if (own === generation.current) {
          setError((cause as Error).message);
          setRetryRequest(id);
        }
      }
    },
    [accept, runId],
  );
  const persist = useCallback(
    (next: GcWorkingConfiguration, remember = true) => {
      if (remember) {
        undo.current.push(structuredClone(configRef.current));
        if (undo.current.length > 30) undo.current.shift();
        setCanUndo(true);
      }
      const edit = ++localEdit.current;
      setConfig(next);
      pending.current++;
      setEditPending(pending.current);
      setError("");
      const requestId = uuid(),
        operation = queue.current
          .catch(() => {})
          .then(async () => {
            const api = await ensureOwner();
            const result = (await api.performOperation(
              {
                operation: "update-working-analysis",
                expectedVersion: sessionRef.current?.version ?? 0,
                configuration: next,
              },
              requestId,
            )) as WorkingGcSession;
            accept(result, edit);
            return result;
          });
      queue.current = operation;
      return operation
        .catch((cause) => {
          setError((cause as Error).message);
          throw cause;
        })
        .finally(() => {
          pending.current--;
          setEditPending(pending.current);
        });
    },
    [accept, runId],
  );
  const identify = (identification: Record<string, unknown>) => {
    pending.current++;
    setEditPending(pending.current);
    setError("");
    const requestId = uuid();
    const operation = queue.current
      .catch(() => {})
      .then(async () => {
        const api = await ensureOwner();
        const before = sessionRef.current;
        const shown = evidenceRef.current;
        const currentWindow = JSON.stringify(windowRef.current);
        const result = (await api.performOperation(
          {
            operation: "identify-working-standard",
            expectedVersion: sessionRef.current?.version ?? 0,
            identification,
          },
          requestId,
        )) as WorkingGcSession;
        const displayedDraft = shown?.standardReview?.draft;
        const updated = displayedDraft && result.domainState?.standardDrafts?.[displayedDraft.analysisRunId];
        const latest = sessionRef.current;
        if (before && latest?.id === before.id && latest.checkpoint === before.checkpoint &&
            result.id === before.id && result.version === before.version + 1 && result.checkpoint === before.checkpoint + 1 &&
            shown?.sessionId === before.id && shown === evidenceRef.current && displayedDraft && updated &&
            updated.peakArtifactId === displayedDraft.peakArtifactId && updated.peakArtifactRevision === displayedDraft.peakArtifactRevision &&
            updated.standard?.libraryId === displayedDraft.standard?.libraryId &&
            JSON.stringify(windowRef.current) === currentWindow && currentWindow === windowKey && displayedWindow.current === currentWindow &&
            (loadedEvidenceKey === key(before) || usingEditedPlot)) {
          retainedEdit.current = {owner: evidenceOwner, key: key(result), windowKey: currentWindow};
          // Keep the original evidence version/hash until Save obtains a fresh
          // server proof. Only the server-confirmed identities change here.
          setEvidence({...shown, standardReview: {...shown.standardReview!, draft: updated}});
        }
        accept(result);
        return result;
      });
    queue.current = operation;
    return operation
      .catch((cause) => {
        setError((cause as Error).message);
        throw cause;
      })
      .finally(() => {
        pending.current--;
        setEditPending(pending.current);
      });
  };
  const edit = (
    change: (config: GcWorkingConfiguration) => GcWorkingConfiguration,
  ) => persist(change(structuredClone(configRef.current)));
  const analyze = async () => {
    setStage("view");
    setStarting(true);
    try {
      await persist(configRef.current, false);
      void run();
    } catch {
    } finally {
      setStarting(false);
    }
  };
  const seed = useCallback((config: GcWorkingConfiguration) => {
    if (
      !sessionRef.current &&
      !configRef.current.standardRef &&
      !configRef.current.standardSource &&
      !localEdit.current
    )
      setConfig(config);
  }, []);
  const draft = (
    change: (config: GcWorkingConfiguration) => GcWorkingConfiguration,
  ) => {
    localEdit.current++;
    setConfig(change(structuredClone(configRef.current)));
  };
  const undoEdit = async () => {
    const before = undo.current.pop();
    setCanUndo(undo.current.length > 0);
    if (before) await persist(before, false);
  };
  const cancel = async (jobIds?: string[]) => {
    try {
      const api = await ensureOwner();
      accept(
        (await api.performOperation(
          {
            operation: "cancel-working-analysis",
            expectedVersion: sessionRef.current?.version ?? 0,
            ...(jobIds ? { jobIds } : {}),
          },
          uuid(),
        )) as WorkingGcSession,
      );
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const save = async () => {
    if (!evidence) return;
    setSaving(true);
    setError("");
    try {
      await queue.current;
      const api = await ensureOwner();
      accept(
        (await api.performOperation(
          {
            operation: "save-working-view",
            expectedVersion: sessionRef.current?.version ?? 0,
            evidenceHash: evidence.evidenceHash,
          },
          uuid(),
        )) as WorkingGcSession,
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  // Baseline correction apply/undo — delegates to server-side integration.
  const applyBaseline = async (input: { sampleIds: string[]; method?: string; params?: Record<string, unknown>; undo?: boolean }): Promise<void> => {
    try {
      setSaving(true);
      const response = await fetch("/api/gc/baseline-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, deviceId: "", directoryKey: "" }),
      });
      if (!response.ok) throw new Error(`Baseline operation failed: ${response.status}`);
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };


  return {
    session,
    configuration,
    evidence,
    restoring: owned && !!action.workingValues?.workingAnalysisId && !session,
    evidencePending: evidenceKey !== loadedEvidenceKey && !usingEditedPlot,
    async currentStandardEvidence() {
      const active = controller.current?.interaction;
      const before = sessionRef.current;
      if (!active || !before) throw new Error("The working standard is unavailable.");
      const current = await agentTaskApi.workingEvidence(active.conversationId, windowRef.current ?? undefined);
      if (!current || current.sessionId !== before.id || current.version !== before.version ||
          current.checkpoint !== before.checkpoint || sessionRef.current?.id !== before.id ||
          sessionRef.current.version !== before.version || sessionRef.current.checkpoint !== before.checkpoint ||
          controller.current?.interaction?.actionId !== active.actionId || controller.current?.interaction?.conversationId !== active.conversationId)
        throw new Error("The standard changed. Review its current values before saving.");
      return current;
    },
    stage,
    setStage,
    owned,
    starting,
    saving,
    editPending,
    canUndo,
    error: error || evidenceError,
    retryRequest,
    seed,
    identify,
    draft,
    edit,
    analyze,
    run,
    cancel,
    save,
    undo: undoEdit,
    reload: load,
    applyBaseline,
    flush: async () => { await queue.current; },
    setWindow,
    setError,
  };
}
