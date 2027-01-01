import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GcReviewPage } from "./GcReviewPage";
const state = vi.hoisted(() => ({ task: null as any, query: "" }));
vi.mock("react-router-dom", () => ({
  useParams: () => ({ runId: "RUN-current" }),
  useSearchParams: () => [new URLSearchParams(state.query)],
}));
vi.mock("../../agent/AgentTaskProvider", () => ({
  useAgentTask: () => state.task,
}));
vi.mock("../../agent/useSurfaceChat", () => ({ useSurfaceChat: () => {} }));
vi.mock("../../shared/shell", () => ({
  AppShell: ({ leftPane }: any) => leftPane,
}));
vi.mock("../../shared/shell/WorkspaceTabStrip", () => ({
  WorkspaceTabStrip: () => null,
}));
vi.mock("../../agent/HarnessChatPane", () => ({ HarnessChatPane: () => null }));
vi.mock("./GcReviewLegacyPage", () => ({
  GcReviewLegacyPage: () => <p>Historical saved standard</p>,
}));
vi.mock("./working/GcWorkingStandardReview", () => ({
  GcWorkingStandardReview: () => <p>Working standard review</p>,
}));
vi.mock("../../shared/workflow/useWorkflowAdmission",()=>({useWorkflowAdmission:(_component:string,_conversation:unknown,action:any)=>({pending:false,error:'',workflow:action?.workflow??{presentation:action?'legacy':'evidence-first'}})}));
afterEach(() => {
  cleanup();
  state.query = "";
  state.task = null;
});
function task(status: string, runId = "RUN-current") {
  state.task = {
    view: {
      state: {
        binding: {},
        activeTaskId: "task",
        tasks: [
          {
            taskId: "task",
            currentActionId: "action",
            actions: [
              {
                actionId: "action",
                adapterId: "gc-review",
                workflow:status==='pending'?{version:1,component:'gc-review',contractVersion:'evidence-v2',presentation:'evidence-first',consent:'consequence-based'}:undefined,
                status,
                input: { runId },
                workingValues: {},
              },
            ],
          },
        ],
      },
    },
  };
}
it("opens the active pending owner in the visual analyzer", () => {
  task("pending");
  render(<GcReviewPage />);
  expect(screen.getByText("Working standard review")).toBeVisible();
});
it("keeps a completed current owner read-only when its action is explicitly requested", () => {
  task("consumed");
  state.query = "agentAction=action";
  render(<GcReviewPage />);
  expect(screen.getByText("Historical saved standard")).toBeVisible();
});
it("keeps completed current results read-only when reopened without an action query", () => {
  task("result-ready");
  render(<GcReviewPage />);
  expect(screen.getByText("Historical saved standard")).toBeVisible();
});
it("does not treat a different run’s completed owner as this run’s saved analysis", () => {
  task("consumed", "RUN-other");
  render(<GcReviewPage />);
  expect(screen.getByText("Working standard review")).toBeVisible();
});

it("keeps an unfinished unversioned review on its compatible owner",()=>{task("pending");delete state.task.view.state.tasks[0].actions[0].workflow;render(<GcReviewPage/>);expect(screen.getByText("Historical saved standard")).toBeVisible()});

it('recovers a completed legacy owner from its retained task projection',()=>{
 task('consumed');delete state.task.view.state.activeTaskId;delete state.task.view.state.tasks[0].currentActionId;
 state.task.view.projection={taskId:'task'};state.task.view.state.tasks[0].context={componentSourceActionId:'action'};
 render(<GcReviewPage/>);expect(screen.getByText('Historical saved standard')).toBeVisible();
});
it('keeps a completed versioned owner in its compatible workbench after rollback',()=>{
 task('pending');state.task.view.state.tasks[0].actions[0].status='consumed';
 render(<GcReviewPage/>);expect(screen.getByText('Working standard review')).toBeVisible();
});

it("waits for the bookmarked conversation before mounting the acquisition picker", () => {
  state.query = "agentConversation=CNV-standard&agentAction=action";
  const page = render(<GcReviewPage />);
  expect(screen.getByRole("status")).toHaveTextContent("Opening GC workspace");
  expect(screen.queryByText("Working standard review")).toBeNull();
  task("pending");
  state.task.view.state.conversationId = "CNV-standard";
  page.rerender(<GcReviewPage />);
  expect(screen.getByText("Working standard review")).toBeVisible();
});
