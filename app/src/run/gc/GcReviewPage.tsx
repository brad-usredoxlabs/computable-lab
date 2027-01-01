import {useWorkflowAdmission} from "../../shared/workflow/useWorkflowAdmission";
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
      (t) => t.taskId === (task.view?.state.activeTaskId??task.view?.projection?.taskId??params.get("agentTask")),
    ),
    action = active?.actions.find((a) => a.actionId === (active.currentActionId??active.context?.componentSourceActionId)),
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
  const selected=(historical??action)?.adapterId==='gc-review'&&(historical??action)?.input.runId===runId?(historical??action):undefined;
  const admission=useWorkflowAdmission('gc-review',task?.view?.state.conversationId,selected);
  const requestedConversation = params.get("agentConversation");
  if (requestedConversation && task?.view?.state.conversationId !== requestedConversation) {
    return task?.error ? <p role="alert">{task.error}</p> : <p role="status">Opening GC workspace…</p>;
  }
  if(admission.pending)return <p role="status">Opening GC workspace…</p>;
  if(admission.error)return <p role="alert">{admission.error}</p>;
  if(admission.workflow?.presentation==='legacy')return <GcReviewLegacyPage/>;
  if(params.has('agentInspect'))return <GcReviewLegacyPage/>;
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
