import { useParams, useSearchParams } from "react-router-dom";
import { AppShell } from "../../shared/shell";
import { WorkspaceTabStrip } from "../../shared/shell/WorkspaceTabStrip";
import { HarnessChatPane } from "../../agent/HarnessChatPane";
import { useAgentTask } from "../../agent/AgentTaskProvider";
import { useSurfaceChat } from "../../agent/useSurfaceChat";
import { GcReviewLegacyPage } from "./GcReviewLegacyPage";
import { GcWorkingStandardReview } from "./working/GcWorkingStandardReview";
export { GcAttachment } from "./GcReviewLegacyPage";
export type { GcRunView } from "./GcReviewLegacyPage";
/** One active standard workbench; accepted historical outputs retain their owner. */
export function GcReviewPage() {
  const { runId = "" } = useParams(),
    [params] = useSearchParams(),
    task = useAgentTask(),
    active = task?.view?.state.tasks.find(
      (t) => t.taskId === task.view?.state.activeTaskId,
    ),
    action = active?.actions.find((a) => a.actionId === active.currentActionId),
    requested = params.get("agentAction") ?? params.get("agentInspect"),
    historical = task?.view?.state.tasks
      .flatMap((t) => t.actions)
      .find(
        (a) =>
          a.actionId === requested &&
          a.adapterId === "gc-review" &&
          a.input.runId === runId,
      );
  useSurfaceChat(
    {
      endpoint: task?.view?.state.binding.endpoint ?? "event-editor",
      scope: task?.view?.state.binding.scope ?? runId,
      aiContext: {
        surface: "analysis",
        summary:
          "Inspect and refine a GC standard against its chromatogram, then save its intended identities",
        surfaceContext: { runId },
      },
    },
    2,
  );
  if (
    params.has("agentInspect") ||
    (["consumed", "cancelled", "result-ready"].includes(
      (historical ?? action)?.status ?? "",
    ) &&
      (!!historical ||
        (action?.adapterId === "gc-review" && action.input.runId === runId))) ||
    (historical && historical.actionId !== action?.actionId) ||
    (params.has("agentConversation") && action?.adapterId !== "gc-review")
  )
    return <GcReviewLegacyPage />;
  return (
    <AppShell
      brand="GC standard"
      layout="workspace"
      journeyMap={false}
      topbarTabs={<WorkspaceTabStrip />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={
        <GcWorkingStandardReview
          key={
            runId +
            ":" +
            (action?.adapterId === "gc-review" ? action.actionId : "new")
          }
          runId={runId}
        />
      }
    />
  );
}
