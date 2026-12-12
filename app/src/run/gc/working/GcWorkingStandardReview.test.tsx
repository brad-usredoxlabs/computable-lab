import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GcWorkingStandardReview } from "./GcWorkingStandardReview";
const mock = vi.hoisted(() => ({
  model: null as any,
  task: null as any,
  request: vi.fn(),
  libraries: vi.fn(),
}));
vi.mock("./useWorkingGc", () => ({ useWorkingGc: () => mock.model }));
vi.mock("../../../agent/AgentTaskProvider", () => ({
  useAgentTask: () => mock.task,
}));
vi.mock("../../../shared/api/client", () => ({
  request: mock.request,
  apiClient: { getGcCompoundLibraries: mock.libraries },
}));
vi.mock("../GcStandardContinuation", () => ({
  GcStandardContinuation: () => <p>Saved standard ready to compare</p>,
}));
vi.mock("../../../editor/taptab/RefCombobox", () => ({
  RefCombobox: () => null,
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
beforeEach(() => {
  const assignment = {
    label: "Original caption",
    compound_ref: {
      kind: "ontology",
      id: "FAME-LOCAL:a",
      namespace: "FAME-LOCAL",
      label: "Original caption",
    },
    assignment_state: "provisional",
    expected_rt_min: 1,
    rt_window_min: 0.15,
    provenance: { source_peak_label: "1", source_run_ref: { id: "ANR-real" } },
  };
  const identificationSchema = {
    identityAssignment: {
      properties: {
        assignmentState: { enum: ["verified", "provisional"] },
        group: {
          properties: { basis: { enum: ["unresolved", "declared-fraction"] } },
        },
      },
    },
    identification: {
      properties: {
        unavailable: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              reason: { type: "string" },
            },
          },
        },
      },
    },
  };
  const configuration = {
    samples: [],
    standardSource: {
      source: { folder: { deviceId: "nas", directoryKey: "My-standard.D" } },
      parameters: { peak_width_s: 12 },
    },
  };
  mock.model = {
    configuration,
    session: { id: "WKA-private", version: 4, jobs: {}, desiredJobs: {} },
    evidence: {
      sessionId: "WKA-private",
      version: 4,
      evidenceHash: "hash-real",
      traces: [
        {
          id: "__standard",
          label: "My standard",
          role: "standard",
          timeMin: [0, 1, 2],
          signalPa: [0, 8, 0],
          t0Min: 0,
          tEndMin: 2,
          peaks: [{ peak: 1, rt_min: 1, area_pa_min: 3 }],
          analysisRunId: "ANR-real",
        },
      ],
      standardReview: {
        editable: true,
        draft: {
          analysisRunId: "ANR-real",
          peakArtifactId: "AOUT-real",
          peakArtifactRevision: "sha-real",
          assignments: [assignment],
          standard: {},
        },
        identificationSchema,
        savePolicy: {
          canSave: true,
          additionalReview: true,
          authority: "qa-reviewer",
        },
      },
      parameterSchema: {
        type: "object",
        properties: {
          peak_width_s: { type: "number", title: "Expected peak width (s)" },
        },
      },
    },
    editPending: 0,
    evidencePending: false,
    error: "",
    edit: vi.fn(async () => {}),
    identify: vi.fn(async () => {}),
    run: vi.fn(),
    undo: vi.fn(),
    setError: vi.fn(),
    setWindow: vi.fn(),
  };
  const scientificReview = {
    assignments: [assignment],
    parameters: { peak_width_s: 12 },
    unavailable: [],
    unassignedReason: "",
    policy: { additionalReview: true, authority: "qa-reviewer" },
  };
  mock.task = {
    view: {
      state: {
        activeTaskId: "TASK",
        tasks: [
          {
            taskId: "TASK",
            currentActionId: "standard",
            actions: [
              {
                actionId: "standard",
                adapterId: "gc-review",
                status: "pending",
                workingValues: {},
              },
            ],
          },
        ],
      },
    },
    draftTransport: {
      compile: vi.fn(async () => ({
        draftId: "DRAFT-native",
        revision: 1,
        reviewHash: "review-real",
        canAccept: true,
        result: { scientificReview },
      })),
      accept: vi.fn(async () => ({})),
      reject: vi.fn(async () => {}),
      restore: vi.fn(async () => null),
    },
  };
  mock.request.mockImplementation(async (path: string) =>
    path.endsWith("/gc-review")
      ? { run: { recordId: "RUN" }, measurements: [] }
      : { annotatedStandards: [] },
  );
  mock.libraries.mockResolvedValue({ libraries: [] });
});
it("places measured signal before the identity table and changes identities privately with row and bulk controls", async () => {
  render(<GcWorkingStandardReview runId="RUN" />);
  const graph = screen.getByRole("img", { name: /GC standard chromatogram/ }),
    table = screen.getByRole("table");
  expect(
    graph.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Select all peaks"));
  fireEvent.click(
    screen.getByRole("button", { name: "Confirm selected identities" }),
  );
  await waitFor(() =>
    expect(mock.model.identify).toHaveBeenCalledWith({
      assignmentChanges: [{ peak: 1, assignmentState: "verified" }],
    }),
  );
  expect(mock.task.draftTransport.compile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Actions for peak 1"));
  fireEvent.click(
    screen.getByRole("button", { name: "Edit identity, label and confidence" }),
  );
  const editor = screen.getByRole("dialog", { name: "Edit peak 1 identity" });
  fireEvent.change(within(editor).getByLabelText("Peak display label"), {
    target: { value: "New caption" },
  });
  fireEvent.click(
    within(editor).getByRole("button", { name: "Apply identity" }),
  );
  await waitFor(() =>
    expect(mock.model.identify).toHaveBeenLastCalledWith({
      assignments: [
        expect.objectContaining({
          compoundRef: expect.objectContaining({
            id: "FAME-LOCAL:a",
            label: "New caption",
          }),
          assignmentState: "provisional",
        }),
      ],
    }),
  );
  expect(mock.task.draftTransport.compile).not.toHaveBeenCalled();
});
it("uses structure-first library labels in the table, picker, and submitted identity while preserving custom captions", async () => {
  const c20 = {compoundId: "FAME-LOCAL:c20", name: "Methyl arachidate — C20:0", structuralNomenclature: "C20:0"};
  const c201 = {compoundId: "FAME-LOCAL:c20-1", name: "Methyl eicosenoate — C20:1 (c11)", structuralNomenclature: "C20:1 (c11)"};
  const review = mock.model.evidence.standardReview;
  review.referenceTable = {components: [c20, c201]};
  const a = review.draft.assignments[0];
  a.label = c20.name;
  a.compound_ref = {...a.compound_ref, id: c20.compoundId, label: c20.name};
  const page = render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByRole("button", {name: "Edit identity for peak 1: C20:0 arachidate"}));
  const editor = screen.getByRole("dialog");
  expect(within(editor).getByLabelText("Peak display label")).toHaveValue("C20:0 arachidate");
  expect(within(editor).getByRole("option", {name: "C20:1 (c11) eicosenoate"})).toBeInTheDocument();
  fireEvent.change(within(editor).getByLabelText("Reference compound"), {target:{value:c201.compoundId}});
  fireEvent.click(within(editor).getByRole("button",{name:"Apply identity"}));
  await waitFor(() => expect(mock.model.identify).toHaveBeenCalledWith({assignments:[expect.objectContaining({
    compoundRef: expect.objectContaining({id:c201.compoundId,label:"C20:1 (c11) eicosenoate"}), assignmentState:"provisional",
  })]}));
  a.label = "My own caption";
  page.rerender(<GcWorkingStandardReview runId="RUN" />);
  expect(screen.getByRole("button",{name:"Edit identity for peak 1: My own caption"})).toBeInTheDocument();
});

it("opens the identity editor from a saved standard's compound name", () => {
  mock.model.configuration.review = {baseStandardRef: {id: "saved-standard"}};
  render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByRole("button", {name: "Edit identity for peak 1: Original caption"}));
  expect(screen.getByRole("dialog", {name: "Edit peak 1 identity"})).toBeVisible();
  expect(mock.model.run).not.toHaveBeenCalled();
});

it("locates a table peak on the chromatogram and can reset the zoom", () => {
  render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByLabelText("Actions for peak 1"));
  fireEvent.click(screen.getByRole("button", { name: "Locate in chromatogram" }));
  expect(screen.getByRole("img", { name: /GC standard chromatogram/ })).toHaveFocus();
  expect(screen.getByText("Peak 1 · Original caption · 1 min")).toBeVisible();
  expect(mock.model.setWindow).toHaveBeenLastCalledWith({startMin: 0.5, endMin: 1.5});
  fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
  expect(mock.model.setWindow).toHaveBeenLastCalledWith(null);
});

it("shows only the final scientific review under regulated policy, then saves its exact native receipt", async () => {
  render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByRole("button", { name: "Save standard" }));
  const review = await screen.findByRole("dialog", {
    name: "Confirm standard meaning",
  });
  expect(within(review).getByText("Original caption")).toBeTruthy();
  expect(mock.task.draftTransport.accept).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  expect(mock.task.draftTransport.compile).toHaveBeenCalledWith({
    adapter: "gc-review",
    intent: {
      operation: "save-working-standard",
      workingSessionId: "WKA-private",
      expectedVersion: 4,
      evidenceHash: "hash-real",
    },
  });
  fireEvent.click(
    within(review).getByRole("button", { name: "Save standard" }),
  );
  await waitFor(() =>
    expect(mock.task.draftTransport.accept).toHaveBeenCalledWith({
      draftId: "DRAFT-native",
      revision: 1,
      reviewHash: "review-real",
    }),
  );
  expect(
    await screen.findByText("Saved standard ready to compare"),
  ).toBeTruthy();
});
it("commits directly from deliberate Save when policy needs no extra confirmation, with visible pending feedback", async () => {
  const compiled = await mock.task.draftTransport.compile();
  compiled.result.scientificReview.policy = {
    additionalReview: false,
    authority: "none",
  };
  let finish: () => void = () => {};
  mock.task.draftTransport.compile.mockResolvedValue(compiled);
  mock.task.draftTransport.accept.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByRole("button", { name: "Save standard" }));
  await waitFor(() =>
    expect(mock.task.draftTransport.accept).toHaveBeenCalled(),
  );
  expect(
    screen.getByRole("button", { name: "Saving standard…" }),
  ).toBeDisabled();
  expect(
    screen.queryByRole("dialog", { name: "Confirm standard meaning" }),
  ).toBeNull();
  finish();
  expect(
    await screen.findByText("Saved standard ready to compare"),
  ).toBeTruthy();
});
it("keeps a failed final Save visible within the review and retains the working identities", async () => {
  mock.task.draftTransport.accept.mockRejectedValue(
    new Error("The evidence changed."),
  );
  mock.model.setError.mockImplementation((value: string) => {
    mock.model.error = value;
  });
  const page = render(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByRole("button", { name: "Save standard" }));
  const review = await screen.findByRole("dialog", {
    name: "Confirm standard meaning",
  });
  fireEvent.click(
    within(review).getByRole("button", { name: "Save standard" }),
  );
  await waitFor(() =>
    expect(mock.model.setError).toHaveBeenCalledWith("The evidence changed."),
  );
  page.rerender(<GcWorkingStandardReview runId="RUN" />);
  expect(
    within(
      screen.getByRole("dialog", { name: "Confirm standard meaning" }),
    ).getByRole("alert"),
  ).toHaveTextContent("The evidence changed.");
  expect(screen.getAllByText("Original caption").length).toBeGreaterThan(0);
});

it("can undo a working identity edit received through AI without publishing a scientific draft", async () => {
  const page = render(<GcWorkingStandardReview runId="RUN" />);
  const draft = structuredClone(mock.model.evidence.standardReview.draft);
  draft.assignments[0].label = "Changed through AI";
  draft.assignments[0].compound_ref.label = "Changed through AI";
  mock.model.evidence = {
    ...mock.model.evidence,
    standardReview: { ...mock.model.evidence.standardReview, draft },
  };
  page.rerender(<GcWorkingStandardReview runId="RUN" />);
  fireEvent.click(screen.getByLabelText("Peak table actions"));
  const undo = screen.getByRole("button", { name: "Undo identity edit" });
  expect(undo).toBeEnabled();
  fireEvent.click(undo);
  await waitFor(() =>
    expect(mock.model.identify).toHaveBeenCalledWith(
      expect.objectContaining({
        assignments: [
          expect.objectContaining({
            compoundRef: expect.objectContaining({
              id: "FAME-LOCAL:a",
              label: "Original caption",
            }),
          }),
        ],
      }),
    ),
  );
  expect(mock.task.draftTransport.compile).not.toHaveBeenCalled();
});

it('restores the completed standard continuation after reloading without reopening acquisition selection',async()=>{
 const owner={taskId:'task-standard',currentActionId:undefined,context:{componentSourceActionId:'saved-standard'},actions:[{actionId:'saved-standard',adapterId:'gc-review',status:'consumed',workingValues:{}}]};
 mock.task.view={state:{activeTaskId:owner.taskId,tasks:[owner]},projection:{taskId:owner.taskId}};
 mock.model.stage='select';mock.model.evidence=null;mock.model.session=null;
 render(<GcWorkingStandardReview runId="RUN-one"/>);
 await screen.findByText('Saved standard ready to compare');expect(screen.queryByText('Choose the standard acquisition')).toBeNull();
});
