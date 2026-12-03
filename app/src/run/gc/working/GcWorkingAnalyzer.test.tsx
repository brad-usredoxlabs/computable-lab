import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GcWorkingAnalyzer } from "./GcWorkingAnalyzer";
const mock = vi.hoisted(() => ({ model: null as any, request: vi.fn() }));
vi.mock("./useWorkingGc", () => ({ useWorkingGc: () => mock.model }));
vi.mock("../../../shared/api/client", () => ({
  request: mock.request,
  apiClient: {},
}));
vi.mock("../GcFolderPicker", () => ({
  GcFolderPicker: ({ onAdd, onClose }: any) => (
    <div role="dialog">
      <button
        onClick={() => {
          onAdd([{ deviceId: "nas", directoryKey: "Tuesday.D" }]);
          onClose();
        }}
      >
        Choose Tuesday acquisition
      </button>
    </div>
  ),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const config = () => ({
  standardRef: { id: "GCSTD-real", revisionRef: { id: "REV-standard" } },
  samples: [
    {
      id: "one",
      label: "Sample A",
      source: { measurementId: "MSR-one" },
      parameters: { baseline_window_s: 12, peak_width_s: 12 },
    },
    {
      id: "two",
      label: "Sample B",
      source: { measurementId: "MSR-two" },
      parameters: { baseline_window_s: 15, peak_width_s: 12 },
    },
  ],
});
beforeEach(() => {
  const configuration = config(),
    peaks = [{ peak: 1, rt_min: 1, area_pa_min: 12, height_pa: 8 }],
    trace = (id: string, label: string, role: string) => ({
      id,
      label,
      role,
      timeMin: [0, 1, 2],
      signalPa: [0, 8, 0],
      t0Min: 0,
      tEndMin: 2,
      sourceSampleCount: 3,
      representation: "full-resolution",
      peaks,
      analysisRunId: "RUN-" + id,
    });
  mock.model = {
    configuration,
    session: {
      version: 1,
      checkpoint: 2,
      state: "unreleased",
      jobs: {},
      desiredJobs: {},
      selectedResults: {},
      frozenViews: [],
    },
    evidence: {
      version: 1,
      checkpoint: 2,
      standardStatus: "reviewed",
      evidenceHash: "hash",
      traces: [
        trace("__standard", "Standard", "standard"),
        trace("one", "Sample A", "sample"),
        trace("two", "Sample B", "sample"),
      ],
      diagnostics: {},
      unavailable: [],
      targets: [{ standardPeak: 1, label: "C6:0 caproate" }],
      matches: [
        { sampleId: "one", standardPeak: 1, samplePeak: 1 },
        { sampleId: "two", standardPeak: 1, samplePeak: 1 },
      ],
      matrix: {
        columns: [
          {
            id: "standard-reference",
            label: "Standard",
            role: "standard-reference",
          },
          { id: "one", label: "Sample A", role: "sample" },
          { id: "two", label: "Sample B", role: "sample" },
        ],
        rows: [
          {
            standardPeak: 1,
            label: "C6:0 caproate",
            cells: Object.fromEntries(
              ["standard-reference", "one", "two"].map((id) => [
                id,
                {
                  peak: 1,
                  state: "matched",
                  area_pa_min: 12,
                  selected_area_percent: 100,
                  rt_min: 1,
                  height_pa: 8,
                },
              ]),
            ),
          },
        ],
      },
      presentation: {
        defaultMetric: "area_pa_min",
        metrics: [
          {
            id: "area_pa_min",
            label: "Integrated area",
            unit: "pA·min",
            definition: "Measured integrated peak area",
          },
        ],
      },
      parameterSchema: {
        type: "object",
        properties: {
          baseline_window_s: { type: "number", title: "Baseline window (s)" },
          peak_width_s: { type: "number", title: "Expected peak width (s)" },
        },
      },
    },
    stage: "view",
    canUndo: true,
    editPending: 0,
    error: "",
    starting: false,
    saving: false,
    seed: vi.fn(),
    draft: vi.fn(),
    edit: vi.fn().mockResolvedValue({}),
    analyze: vi.fn(),
    run: vi.fn(),
    cancel: vi.fn(),
    save: vi.fn(),
    undo: vi.fn(),
    reload: vi.fn(),
    setError: vi.fn(),
    setStage: vi.fn(),
    setWindow: vi.fn(),
  };
  mock.request.mockResolvedValue({
    run: { recordId: "RUN-test", payload: { title: "Butter samples" } },
    annotatedStandards: [
      {
        recordId: "GCSTD-real",
        available: true,
        ref: configuration.standardRef,
        payload: { title: "Restek standard" },
      },
    ],
    sampleSources: [],
  });
});
it("shows one overlay, compound values and contextual controls without a peak checklist before Analyze", async () => {
  mock.model.stage = "select";
  mock.model.session = null;
  mock.model.configuration = { samples: [] };
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  await screen.findByRole("option", { name: "Restek standard" });
  expect(
    screen.getByRole("heading", { name: "Choose a standard and your samples" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: /Analyze/ })).toBeDisabled();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(mock.model.run).not.toHaveBeenCalled();
});
it("links measured table values and peak exclusion while retaining the chromatogram", async () => {
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  await screen
    .findByRole("option", { name: "Restek standard", hidden: true })
    .catch(() => undefined);
  expect(screen.getAllByRole("img")).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "C6:0 caproate, Sample A: 12" }),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "C6:0 caproate, Sample A: 12" }),
  );
  expect(
    screen.getByRole("region", { name: "Measured peak details" }),
  ).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Exclude this peak from calculations" }),
  );
  const transform = mock.model.edit.mock.calls.at(-1)[0];
  expect(transform(config()).samples[0].excludedPeaks).toEqual([1]);
  expect(screen.getByTestId("gc-overlay-trace-one")).toBeVisible();
  expect(mock.model.run).not.toHaveBeenCalled();
});
it('inspects history over the actual analyzer and returns to the same focused chromatogram without writes',async()=>{
 const catalog=mock.request.getMockImplementation()!;
 mock.request.mockImplementation((path,...args)=>{
  if(path==='/sources/history')return Promise.resolve({schemaVersion:1,events:[],gaps:[],completeness:'complete'});
  if(path==='/sources/working-history')return Promise.resolve({storage:'actor-private-journal',actions:[],gaps:['Earlier history was not captured.'],completeness:'partial'});
  if(path==='/sources/presentation')return Promise.resolve({title:'History and sources',stages:{},origins:{},operations:{}});
  return catalog(path,...args);
 });
 render(<GcWorkingAnalyzer runId="RUN-test"/>);
 await screen.findByText('Butter samples');
 fireEvent.click(screen.getByRole('button',{name:'C6:0 caproate, Sample A: 12'}));
 const overlay=screen.getByTestId('gc-overlay-trace-one');
 fireEvent.click(screen.getByLabelText('Analysis options'));
 fireEvent.click(screen.getByRole('button',{name:'History and sources'}));
 await screen.findByText('Earlier history was not captured.');
 fireEvent.click(screen.getByRole('button',{name:'Close history'}));
 expect(document.activeElement).toBe(screen.getByLabelText('Analysis options'));
 expect(screen.getByTestId('gc-overlay-trace-one')).toBe(overlay);
 expect(screen.getByRole('region',{name:'Measured peak details'})).toBeVisible();
 expect(mock.model.edit).not.toHaveBeenCalled();
 expect(mock.model.run).not.toHaveBeenCalled();
 expect(mock.model.save).not.toHaveBeenCalled();
});
it("applies only changed settings to selected rows and re-integrates in the same viewer", async () => {
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByRole("button", { name: "Select all samples" }));
  fireEvent.click(screen.getByLabelText("Sample table options"));
  fireEvent.click(
    screen.getByRole("button", { name: "Settings for selected samples" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Integration settings" });
  expect(dialog).toBeVisible();
  fireEvent.change(screen.getByLabelText("Expected peak width (s)"), {
    target: { value: "9" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Apply and re-integrate" }),
  );
  await waitFor(() =>
    expect(mock.model.run).toHaveBeenCalledWith(["one", "two"], true),
  );
  const edited = mock.model.edit.mock.calls.at(-1)[0](config());
  expect(edited.samples.map((s: any) => s.parameters)).toEqual([
    { baseline_window_s: 12, peak_width_s: 9 },
    { baseline_window_s: 15, peak_width_s: 9 },
  ]);
  expect(screen.getAllByRole("img")).toHaveLength(1);
});
it("adds Tuesday files directly to this analyzer and runs only the newly added sample", async () => {
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByRole("button", { name: "Add sample folders" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Choose Tuesday acquisition" }),
  );
  await waitFor(() => expect(mock.model.run).toHaveBeenCalled());
  const next = mock.model.edit.mock.calls[0][0](config());
  expect(next.samples).toHaveLength(3);
  expect(next.samples[2].source.folder.directoryKey).toBe("Tuesday.D");
  expect(mock.model.run).toHaveBeenCalledWith([next.samples[2].id]);
  expect(mock.model.save).not.toHaveBeenCalled();
});

it("keeps an explicitly unresolved match instead of reselecting its suggestion", () => {
  mock.model.configuration.samples[0].provisionalMatches = [
    { standardPeak: 1, samplePeak: null },
  ];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByLabelText("Options for C6:0 caproate"));
  fireEvent.click(
    screen.getByRole("button", { name: "Inspect / change sample matches" }),
  );
  expect(screen.getByLabelText("Peak match for Sample A")).toHaveValue("");
  expect(screen.getByLabelText("Peak match for Sample B")).toHaveValue("1");
});
