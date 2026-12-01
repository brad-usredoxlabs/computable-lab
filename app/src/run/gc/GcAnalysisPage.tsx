import {useWorkflowAdmission} from "../../shared/workflow/useWorkflowAdmission";
import { useParams, useSearchParams } from "react-router-dom";
import { AppShell } from "../../shared/shell";
import { WorkspaceTabStrip } from "../../shared/shell/WorkspaceTabStrip";
import { HarnessChatPane } from "../../agent/HarnessChatPane";
import { useAgentTask } from "../../agent/AgentTaskProvider";
import { useSurfaceChat } from "../../agent/useSurfaceChat";
import { GcAnalysisLegacyPage } from "./GcAnalysisLegacyPage";
import { GcWorkingAnalyzer } from "./working/GcWorkingAnalyzer";
/** Active analysis is one evidence-first workspace. Historical reviewed outputs
 * keep their existing read-only owner and frozen scientific references. */
export function GcAnalysisPage() {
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
      .find((a) => a.actionId === requested && a.adapterId === "gc-analysis");
  useSurfaceChat(
    {
      endpoint: task?.view?.state.binding.endpoint ?? "event-editor",
      scope: task?.view?.state.binding.scope ?? runId,
      aiContext: {
        surface: "analysis",
        summary: "Inspect GC sample chromatograms and measured compound areas",
        surfaceContext: { runId },
      },
    },
    2,
  );
  const selected=(historical??action)?.adapterId==='gc-analysis'&&(historical??action)?.input.runId===runId?(historical??action):undefined;
  const admission=useWorkflowAdmission('gc-analysis',task?.view?.state.conversationId,selected);
  if(admission.pending)return <p role="status">Opening GC workspace…</p>;
  if(admission.error)return <p role="alert">{admission.error}</p>;
  if(admission.workflow?.presentation==='legacy')return <GcAnalysisLegacyPage/>;
  if(params.has('agentInspect'))return <GcAnalysisLegacyPage/>;
  return (
    <AppShell
      brand="GC Analysis"
      layout="workspace"
      journeyMap={false}
      topbarTabs={<WorkspaceTabStrip />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={
        <GcWorkingAnalyzer
          key={runId}
          runId={runId}
          {...(action?.adapterId === "gc-analysis" &&
          action.workingValues.fields
            ? {
                seedStandard: (
                  action.workingValues.fields as Record<string, unknown>
                )["analysis.annotatedStandardRef"] as
                  | Record<string, unknown>
                  | undefined,
              }
            : {})}
        />
      }
    />
  );
}
