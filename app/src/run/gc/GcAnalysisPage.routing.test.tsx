import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GcAnalysisPage } from "./GcAnalysisPage";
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
vi.mock("./GcAnalysisLegacyPage", () => ({
  GcAnalysisLegacyPage: () => <p>Historical saved analysis</p>,
}));
vi.mock("./working/GcWorkingAnalyzer", () => ({
  GcWorkingAnalyzer: () => <p>Working visual analyzer</p>,
}));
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
                adapterId: "gc-analysis",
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
  render(<GcAnalysisPage />);
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
});
it("keeps a completed current owner read-only when its action is explicitly requested", () => {
  task("consumed");
  state.query = "agentAction=action";
  render(<GcAnalysisPage />);
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
});
it("keeps completed current results read-only when reopened without an action query", () => {
  task("result-ready");
  render(<GcAnalysisPage />);
  expect(screen.getByText("Historical saved analysis")).toBeVisible();
});
it("does not treat a different run’s completed owner as this run’s saved analysis", () => {
  task("consumed", "RUN-other");
  render(<GcAnalysisPage />);
  expect(screen.getByText("Working visual analyzer")).toBeVisible();
});
