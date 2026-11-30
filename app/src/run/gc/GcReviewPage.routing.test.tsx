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
