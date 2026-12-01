import { useCallback, useEffect, useRef, useState } from "react";
import { v4 as uuid } from "uuid";
import { useAgentTask } from "../../../agent/AgentTaskProvider";
import { agentTaskApi } from "../../../shared/api/agentTaskClient";
import type {
  GcWorkingConfiguration,
  GcWorkingEvidence,
  WorkingGcSession,
} from "./types";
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
    [window, setWindow] = useState<[number, number] | null>(null);
  const restored = useRef(false);
  const windowRef = useRef(window);
  windowRef.current = window;
  const queue = useRef<Promise<unknown>>(Promise.resolve()),
    generation = useRef(0),
    localEdit = useRef(0),
    pending = useRef(0),
    undo = useRef<GcWorkingConfiguration[]>([]),
    evidenceFlight = useRef(0),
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
  useEffect(() => {
    if (!owned) return;
    let live = true;
    void load().catch((cause) => {
      if (live) setError((cause as Error).message);
    });
    const timer = globalThis.setInterval(() => {
      if (document.visibilityState !== "hidden")
        void load().catch((cause) => {
          if (live) setError((cause as Error).message);
        });
    }, 1500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [owned, action?.actionId, load]);
  const evidenceKey = session ? key(session) : "";
  const [loadedEvidenceKey, setLoadedEvidenceKey] = useState("");
  useEffect(() => {
    const active = controller.current?.interaction;
    if (
      !owned ||
      !active ||
      !session ||
      !(
        session.configuration.standardRef ||
        session.configuration.standardSource
      )
    )
      return;
    const request = ++evidenceFlight.current,
      scope = active.actionId;
    void agentTaskApi
      .workingEvidence(active.conversationId, window ?? undefined)
      .then((value) => {
        if (
          value &&
          controller.current?.interaction?.actionId === scope &&
          value.version === sessionRef.current?.version &&
          JSON.stringify(windowRef.current) === JSON.stringify(window)
        ) {
          setEvidence((current) =>
            current?.version === value.version &&
            current.checkpoint > value.checkpoint
              ? current
              : value,
          );
          if (request === evidenceFlight.current)
            setLoadedEvidenceKey(evidenceKey);
          setEvidenceError("");
        }
      })
      .catch((cause) => {
        if (request === evidenceFlight.current)
          setEvidenceError((cause as Error).message);
      });
  }, [owned, evidenceKey, JSON.stringify(window)]);
  useEffect(
    () => () => {
      generation.current++;
      evidenceFlight.current++;
    },
    [],
  );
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
        const result = (await api.performOperation(
          {
            operation: "identify-working-standard",
            expectedVersion: sessionRef.current?.version ?? 0,
            identification,
          },
          requestId,
        )) as WorkingGcSession;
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
  const seed = (config: GcWorkingConfiguration) => {
    if (
      !sessionRef.current &&
      !configRef.current.standardRef &&
      !configRef.current.standardSource &&
      !localEdit.current
    )
      setConfig(config);
  };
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
  return {
    session,
    configuration,
    evidence,
    evidencePending: evidenceKey !== loadedEvidenceKey,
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
    flush: async () => { await queue.current; },
    setWindow,
    setError,
  };
}
