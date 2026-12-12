import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { GcAnalysisPage } from "./GcAnalysisPage";
const state = vi.hoisted(() => ({ task: null as any, query: "", analyzer: vi.fn() }));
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
vi.mock("./GcAnalysisHistory", () => ({
  GcAnalysisHistoryBoards: ({action}:any) => <p data-action={action.actionId}>Historical saved analysis</p>,
}));
vi.mock("./GcRetainedAnalysis", () => ({
  GcRetainedAnalysis: () => <p>Retained comparison</p>,
}));
vi.mock("./working/GcWorkingAnalyzer", () => ({
  GcWorkingAnalyzer: (props: unknown) => { state.analyzer(props); return <p>Working visual analyzer</p>; },
}));
// Mirrors GcReviewPage.routing.test.tsx: the page gates its first paint on the
// server-owned workflow admission (9fa573f97). The mock resolves the binding the
// way the server does for these fixtures: a retained action binding wins, an
// unversioned retained action falls back to legacy, and a missing action takes
// the component default (evidence-first).
vi.mock("../../shared/workflow/useWorkflowAdmission", () => ({
  useWorkflowAdmission: (_component: string, _conversation: unknown, action: any) => ({
    pending: false,
    error: "",
    workflow: action?.workflow ?? { presentation: action ? "legacy" : "evidence-first" },
  }),
}));
afterEach(() => {
  cleanup();
  state.analyzer.mockClear();
  state.query = "";
  state.task = null;
});
function CurrentUrl() {
  const location = useLocation();
  return <span data-testid="url" hidden>{location.pathname + location.search + location.hash}</span>;
}
function mount(){
  return render(<MemoryRouter initialEntries={["/runs/RUN-current/analysis?" + state.query]}>
    <CurrentUrl/><Routes><Route path="/runs/:runId/analysis" element={<GcAnalysisPage/>}/></Routes>
  </MemoryRouter>);
}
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
                adapterId: "gc-analysis",
                // The runtime stamps the resolved workflow on every action it
                // creates (AgentTaskRuntime request-action); pending working
                // owners carry the evidence-first pin, unversioned historical
                // owners do not.
                workflow:
                  status === "pending"
                    ? { version: 1, component: "gc-analysis", contractVersion: "evidence-v2", presentation: "evidence-first", consent: "consequence-based" }
                    : undefined,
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
  mount();
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
});
it("keeps a completed current owner read-only when its action is explicitly requested", () => {
  task("consumed");
  state.query = "agentAction=action";
  mount();
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
});
it("keeps completed current results read-only when reopened without an action query", () => {
  task("result-ready");
  mount();
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
});
it("does not treat a different run’s completed owner as this run’s saved analysis", () => {
  task("consumed", "RUN-other");
  mount();
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
});

it("offers a continuation for an unfinished unversioned comparison", () => {
  task("pending");
  delete state.task.view.state.tasks[0].actions[0].workflow;
  mount();
  expect(screen.getByText("Retained comparison")).toBeVisible();
});
it("opens a completed versioned owner read-only", () => {
  task("pending");
  state.task.view.state.tasks[0].actions[0].status = "consumed";
  mount();
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
});

it("passes the requested owner's pinned collection and standard to the analyzer", () => {
  task("pending");
  const collection={id:"GCCOL-eggs",revisionRef:{id:"REV-eggs"}};
  const standard={id:"GCSTD-eggs",revisionRef:{id:"REV-standard"}};
  state.task.view.state.conversationId="CNV-eggs";
  state.task.view.state.tasks[0].actions[0].workingValues.fields={"analysis.collectionRef":collection,"analysis.annotatedStandardRef":standard};
  state.query="agentConversation=CNV-eggs&agentAction=action&journeyStep=select";
  mount();
  expect(state.analyzer).toHaveBeenCalledWith({runId:"RUN-current",seedStandard:standard,seedCollection:collection});
});

it("waits for the conversation in a deep link before mounting an unrelated workspace", () => {
  task("pending");
  state.task.view.state.conversationId="another-conversation";
  state.query="agentConversation=CNV-eggs&agentAction=action";
  mount();
  expect(screen.getByRole("status")).toHaveTextContent("Opening GC workspace");
  expect(state.analyzer).not.toHaveBeenCalled();
});

it("opens the historical review when explicitly inspecting a working action", () => {
  task("pending");
  state.query="agentInspect=action";
  mount();
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
  expect(state.analyzer).not.toHaveBeenCalled();
});

it("inspects the specified action even when the same run has a different active comparison", () => {
  task("pending");
  const owner = state.task.view.state.tasks[0];
  owner.actions.push({...owner.actions[0],actionId:"prior",status:"suspended"});
  state.query="agentInspect=prior&agentAction=action";
  mount();
  expect(screen.getByText("Historical saved analysis")).toHaveAttribute("data-action","prior");
  expect(state.analyzer).not.toHaveBeenCalled();
});
it("does not substitute the current editor for a missing action", () => {
  task("pending");
  state.query="agentTask=task&agentAction=missing";
  mount();
  expect(screen.getByRole("alert")).toHaveTextContent("unavailable");
  expect(state.analyzer).not.toHaveBeenCalled();
});
it("resumes source selections in a linked comparison", () => {
  task("pending");
  const owner = state.task.view.state.tasks[0];
  const samples=[{measurementId:"MSR-1",label:"Egg 1"}];
  owner.actions.push({...owner.actions[0],actionId:"prior",status:"suspended",workingValues:{fields:{"analysis.collectionDraft":samples}}});
  owner.actions[0].workspaceSourceActionId="prior";
  mount();
  expect(state.analyzer).toHaveBeenCalledWith(expect.objectContaining({seedSamples:samples}));
});

it("repairs a missing bookmark from its verified journey and keeps the step, workspace, and hash", () => {
  task("pending");
  state.task.view.state.conversationId="CNV";
  state.query="agentConversation=CNV&agentTask=task&agentAction=missing&journeyMap=gc-analysis%3Atask%3Aaction&journeyStep=select&ws=gc-analysis%3ARUN-current&wsa=gc-analysis%3ARUN-current#plot";
  mount();
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
  expect(screen.getByTestId("url").textContent).toBe("/runs/RUN-current/analysis?"+state.query.replace("agentAction=missing","agentAction=action"));
});
it("recovers a historical journey to its read-only action when another comparison is active", () => {
  task("pending");
  state.task.view.state.conversationId="CNV";
  const owner=state.task.view.state.tasks[0];
  owner.actions.push({...owner.actions[0],actionId:"prior",status:"consumed"});
  state.query="agentConversation=CNV&agentTask=task&agentAction=missing&journeyMap=gc-analysis:task:prior";
  mount();
  expect(screen.getByText("Historical saved analysis")).toHaveAttribute("data-action","prior");
  expect(state.analyzer).not.toHaveBeenCalled();
});
it.each(["agentInspect=missing","agentAction=other-run","agentAction=other-task","agentAction=missing&agentTask=wrong"])("does not recover conflicting or inspection targets (%s)", (target) => {
  task("pending");
  state.task.view.state.conversationId="CNV";
  const owner=state.task.view.state.tasks[0], action=owner.actions[0];
  owner.actions.push({...action,actionId:"other-run",input:{runId:"RUN-another"}});
  state.task.view.state.tasks.push({...owner,taskId:"TASK-another",actions:[{...action,actionId:"other-task"}]});
  state.query=target+"&agentConversation=CNV&agentTask=task&journeyMap=gc-analysis:task:action";
  mount();
  expect(screen.getByRole("alert")).toHaveTextContent("unavailable");
  expect(state.analyzer).not.toHaveBeenCalled();
});
it("offers explicit recovery for a stale bookmark without a matching journey", () => {
  task("pending");
  state.task.view.state.conversationId="CNV";
  state.query="agentConversation=CNV&agentTask=task&agentAction=missing&journeyMap=gc-analysis:other:action&journeyStep=publish";
  mount();
  expect(state.analyzer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link",{name:"Open current comparison"}));
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
  expect(screen.getByTestId("url").textContent).toBe("/runs/RUN-current/analysis?agentConversation=CNV&agentTask=task&agentAction=action");
});
