import { useEffect } from "react";
import {useWorkflowAdmission} from "../../shared/workflow/useWorkflowAdmission";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useSessionReady, useVerifiedSessionRoute } from "../../shared/session/SessionSyncProvider";
import { AppShell } from "../../shared/shell";
import { useOptionalOpenTabs } from "../../shared/shell/OpenTabsContext";
import { WorkspaceTabStrip } from "../../shared/shell/WorkspaceTabStrip";
import { HarnessChatPane } from "../../agent/HarnessChatPane";
import { useAgentTask } from "../../agent/AgentTaskProvider";
import { useSurfaceChat } from "../../agent/useSurfaceChat";
import { useRegisterWorkspaceContext, useWorkspaceContext } from "../../shared/shell/workspaceContext/WorkspaceContextResolver";
import { workspaceParentResolver } from "../../shared/shell/workspaceContext/workspaceParentResolver";
import { workspaceChatIdentifiers } from "../../shared/shell/workspaceContext/workspaceChatContext";
import { GcAnalysisHistoryBoards } from "./GcAnalysisHistory";
import { GcRetainedAnalysis } from "./GcRetainedAnalysis";
import type { GcSampleInput } from "./GcSampleCollection";
import { GcWorkingAnalyzer } from "./working/GcWorkingAnalyzer";
/** Active analysis is one evidence-first workspace. Historical reviewed outputs
 * keep their existing read-only owner and frozen scientific references. */
export function GcAnalysisPage() {
  const { runId = "" } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const task = useAgentTask();
  const state = task?.view?.state;
  const requestedTask = params.get("agentTask");
  const requestedAction = params.get("agentInspect") ?? params.get("agentAction");
  const owner = requestedTask
    ? state?.tasks.find(t => t.taskId === requestedTask)
    : requestedAction
      ? state?.tasks.find(t => t.actions.some(a => a.actionId === requestedAction))
      : state?.tasks.find(t => t.taskId === (state.activeTaskId ?? task?.view?.projection?.taskId));
  const actionId = requestedAction ?? owner?.currentActionId ?? owner?.context?.componentSourceActionId
    ?? (owner && owner.taskId === task?.view?.projection?.taskId ? task?.view?.projection?.componentSourceActionId : undefined);
  const candidates = owner?.actions.filter(a => a.adapterId === "gc-analysis" && a.input.runId === runId);
  const selected = actionId ? candidates?.find(a => a.actionId === actionId) : candidates?.at(-1);
  const current = !!selected && state?.activeTaskId === owner?.taskId && owner?.currentActionId === selected.actionId;
  const tabs = useOptionalOpenTabs();
  // M1/M5 — the page publishes the identifiers IT owns for its tab (the live
  // working-analysis owner may lead the tab's stamped copy), and the chat
  // payload mirrors the strip's resolved context (the same resolver the host
  // uses, including the server's authorized-parent answer).
  const activeEntry = tabs?.state.tabs.find(e => e.tab.id === tabs.state.activeTabId);
  const gcTabId =
    activeEntry?.tab.kind === "gc-analysis" && activeEntry.tab.runId === runId
      ? activeEntry.tab.id
      : "gc-analysis:" + runId;
  useRegisterWorkspaceContext(runId ? gcTabId : null, {
    runId,
    ...(state?.conversationId || owner?.taskId || selected?.actionId
      ? {
          analysisOwner: {
            ...(state?.conversationId ? { conversationId: state.conversationId } : {}),
            ...(owner?.taskId ? { taskId: owner.taskId } : {}),
            ...(selected?.actionId ? { actionId: selected.actionId } : {}),
          },
        }
      : {}),
  });
  const { context: workspaceContext } = useWorkspaceContext({ resolveParent: workspaceParentResolver });
  const workspaceIdentifiers = workspaceChatIdentifiers(workspaceContext);
  useSurfaceChat(
    {
      endpoint: task?.view?.state.binding.endpoint ?? "event-editor",
      scope: task?.view?.state.binding.scope ?? runId,
      aiContext: {
        surface: "analysis",
        summary: "Inspect GC sample chromatograms and measured compound areas",
        surfaceContext: {
          runId,
          ...(workspaceContext.state === "resolved" || workspaceContext.state === "inaccessible" || workspaceContext.state === "unknown-relationship"
            ? { workspace: workspaceIdentifiers }
            : {}),
        },
      },
    },
    2,
  );
  const admission = useWorkflowAdmission("gc-analysis", state?.conversationId, selected);
  const requestedConversation = params.get("agentConversation");
  const sessionReady = useSessionReady();
  const savedTab = tabs?.state.tabs.find(entry => entry.tab.id === tabs.state.activeTabId)?.tab;
  const recoverTab = !requestedConversation && !requestedAction && !requestedTask && savedTab?.kind === "gc-analysis" &&
    savedTab.runId === runId && savedTab.conversationId && savedTab.taskId && savedTab.actionId ? savedTab : null;
  const ownerConversation = state?.conversationId;
  const ownerTaskId = owner?.taskId;
  const ownerActionId = selected?.actionId;
  const inspecting = params.has("agentInspect");
  const sameConversation = !!requestedConversation && requestedConversation === ownerConversation;
  useVerifiedSessionRoute(!!selected && selected.actionId === requestedAction && sameConversation);
  // Only recover a missing action from a journey for this exact owner and run.
  // A valid bookmark, including a historical one, retains its own action.
  const unknownAction = requestedAction && !state?.tasks.some(t => t.actions.some(a => a.actionId === requestedAction));
  const journeyAction = sameConversation && requestedTask && unknownAction && !inspecting
    ? candidates?.find(a => params.get("journeyMap") === `gc-analysis:${requestedTask}:${a.actionId}`)
    : undefined;
  function comparisonLocation(id: string, keepJourney: boolean) {
    const next = new URLSearchParams(params);
    next.set("agentAction", id);
    if (!keepJourney) {
      next.delete("agentInspect");
      next.delete("journeyMap");
      next.delete("journeyStep");
    }
    return { pathname: location.pathname, search: "?" + next.toString(), hash: location.hash };
  }
  useEffect(() => {
    if (recoverTab || !runId || !ownerConversation || inspecting || (requestedAction && !ownerActionId) ||
        (requestedConversation && ownerConversation !== requestedConversation)) return;
    tabs?.openTab(
      {
        id: "gc-analysis:" + runId,
        kind: "gc-analysis",
        runId,
        conversationId: ownerConversation,
        ...(ownerTaskId ? { taskId: ownerTaskId } : {}),
        ...(ownerActionId ? { actionId: ownerActionId } : {}),
        title: "GC analysis · " + runId,
      },
      true,
    );
  }, [runId, ownerConversation, ownerTaskId, ownerActionId, tabs?.openTab, inspecting, requestedConversation, requestedAction, recoverTab]);
  if (!requestedConversation && !sessionReady) return <p role="status">Restoring GC workspace…</p>;
  if (recoverTab) {
    const next = new URLSearchParams(params);
    next.set("agentConversation", recoverTab.conversationId!);
    next.set("agentTask", recoverTab.taskId!);
    next.set("agentAction", recoverTab.actionId!);
    return <Navigate replace to={{pathname:location.pathname, search:"?"+next, hash:location.hash}} state={location.state}/>;
  }
  if (requestedConversation && ownerConversation !== requestedConversation) {
    return task?.error ? <p role="alert">{task.error}</p> : <p role="status">Opening GC workspace…</p>;
  }

  if (journeyAction) {
    return <Navigate to={comparisonLocation(journeyAction.actionId, true)} replace state={location.state}/>;
  }

  const source = candidates?.find(a => a.actionId === selected?.workspaceSourceActionId);
  const fields = (selected?.workingValues.fields ?? source?.workingValues.fields) as {
    "analysis.annotatedStandardRef"?: Record<string, unknown>;
    "analysis.collectionStandardRef"?: Record<string, unknown>;
    "analysis.collectionRef"?: { id: string; revisionRef?: { id: string } };
    "analysis.collectionDraft"?: GcSampleInput[];
  } | undefined;
  let content;
  if ((requestedAction && !selected) || (requestedTask && !selected && (!owner || owner.taskId !== state?.activeTaskId))) {
    const currentComparison = sameConversation && requestedTask && owner?.taskId === state?.activeTaskId
      ? candidates?.find(a => a.actionId === owner?.currentActionId && ["pending", "saving"].includes(a.status))
      : undefined;
    content = <div><p role="alert">This GC analysis is unavailable for this run.</p>
      {currentComparison && <Link to={comparisonLocation(currentComparison.actionId, false)} replace>Open current comparison</Link>}
    </div>;
  } else if (selected && owner && (inspecting || !current || !["pending", "saving"].includes(selected.status))) {
    content = <GcAnalysisHistoryBoards key={selected.actionId} runId={runId} taskId={owner.taskId} action={selected}
      conversationId={ownerConversation} revision={state?.revision}
      onReturn={state?.activeTaskId ? () => void task?.returnToCurrent() : undefined}/>;
  } else if (admission.pending) {
    content = <p role="status">Opening GC workspace…</p>;
  } else if (admission.error) {
    content = <p role="alert">{admission.error}</p>;
  } else if (admission.workflow?.presentation === "legacy") {
    content = selected ? <GcRetainedAnalysis key={selected.actionId} runId={runId} action={selected}/>
      : <p role="status">Visual GC comparison is disabled in this installation’s workflow settings.</p>;
  } else {
    content = <GcWorkingAnalyzer key={runId} runId={runId}
      seedStandard={fields?.["analysis.collectionStandardRef"] ?? fields?.["analysis.annotatedStandardRef"]}
      seedCollection={fields?.["analysis.collectionRef"]} seedSamples={fields?.["analysis.collectionDraft"]}/>;
  }
  return (
    <AppShell
      brand="GC Analysis"
      rootClassName="gc-analysis-workspace"
      layout="workspace"
      journeyMap={false}
      topbarTabs={<WorkspaceTabStrip />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={content}
    />
  );
}
