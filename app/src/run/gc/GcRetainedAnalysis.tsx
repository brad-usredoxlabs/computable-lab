import { useState } from "react";
import { useAgentTask } from "../../agent/AgentTaskProvider";
import { WorkstateProposalCard } from "../../event-editor/right-pane/ai/WorkstateProposalCard";
import { useWorkstateProposalFlow } from "../../shared/ai/useWorkstateProposalFlow";
import type { TaskAction } from "../../types/agentTask";
import { useGcNativeReview } from "./useGcNativeReview";

/** A retained native draft must finish on the action that created it. */
export function GcRetainedAnalysis({ runId, action }: { runId: string; action: TaskAction }) {
  const task = useAgentTask();
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  const flow = useWorkstateProposalFlow({
    transport: task?.draftTransport,
    onAccepted: async () => { await task?.refresh(); },
  });
  useGcNativeReview(flow, action.review, setError);
  const execution = action.workingValues.execution as { phase?: string; error?: string } | undefined;
  const waiting = action.status === "saving" || ["running", "uncertain"].includes(execution?.phase ?? "");
  async function continueComparison() {
    if (!task || opening) return;
    setOpening(true);
    setError("");
    try { await task.openGcAnalysis(runId, action.actionId); }
    catch (cause) { setError((cause as Error).message); }
    finally { setOpening(false); }
  }
  return <main className="gc-workflow gc-analysis">
    <h1>Compare GC samples</h1>
    {action.review ? <>
      <p>Finish the pending review to continue this comparison.</p>
      {flow.card ? <WorkstateProposalCard {...flow.card} onAccept={() => void flow.acceptWorkstate()} onReject={flow.rejectWorkstate}/> : <p role="status">Opening saved review…</p>}
    </> : waiting ? <p role="status">{action.status === "saving" ? "Saving the reviewed changes…" : "Checking the existing integration…"}</p> :
    <button type="button" disabled={!task || opening} onClick={() => void continueComparison()}>{opening ? "Opening comparison…" : "Continue comparison"}</button>}
    {(error || execution?.error || task?.error) && <p role="alert">{error || execution?.error || task?.error}</p>}
  </main>;
}
