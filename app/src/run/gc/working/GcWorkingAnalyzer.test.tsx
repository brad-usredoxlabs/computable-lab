import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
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
      artifactPins: [],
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
it("opens the clicked sample cell and can exclude and restore just its measured peak", () => {
  const { evidence } = mock.model;
  evidence.presentation.metrics.push({id: "matched_area_percent", label: "Percent of matched peak areas", unit: "%"});
  mock.model.configuration.display = {metric: "matched_area_percent"};
  const cells = evidence.matrix.rows[0].cells;
  for (const [id, value] of [["standard-reference", 3.1], ["one", 20], ["two", 11.046]] as const)
    cells[id].matched_area_percent = value;
  const { rerender } = render(<GcWorkingAnalyzer runId="RUN-test" />);
  const button = screen.getByRole("button", {name: "C6:0 caproate, Sample B: 11.046%"});
  const cell = within(button.closest("td")!);
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(cell.getByRole("region", {name: "Measured peak details"})).toContainElement(cell.getByText("Sample B · peak 1"));
  expect(mock.model.edit).not.toHaveBeenCalled();
  fireEvent.click(cell.getByRole("button", {name: "Exclude this peak from calculations"}));
  const original = structuredClone(mock.model.configuration);
  const next = mock.model.edit.mock.calls.at(-1)[0](structuredClone(original));
  expect(next).toEqual({...original, samples: [original.samples[0], {...original.samples[1], excludedPeaks: [1]}]});

  mock.model.configuration = next;
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(button).toHaveTextContent("Excluded");
  expect(cell.getByRole("status")).toHaveTextContent("Updating calculations");
  Object.assign(cells.two, {state: "excluded", matched_area_percent: null});
  mock.model.evidence = structuredClone(evidence);
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(cell.queryByRole("status")).toBeNull();
  expect(screen.getByRole("button", {name: "C6:0 caproate, Sample A: 20%"})).toBeVisible();
  expect(screen.getByRole("button", {name: "C6:0 caproate, Standard: 3.1%"})).toBeVisible();
  expect(screen.getByRole("checkbox", {name: "Include C6:0 caproate"})).toBeChecked();
  expect(screen.getByText("1/2")).toBeVisible();
  fireEvent.click(button);
  expect(cell.queryByRole("region")).toBeNull();
  fireEvent.click(button);
  fireEvent.click(cell.getByRole("button", {name: "Include this peak"}));
  mock.model.configuration = mock.model.edit.mock.calls.at(-1)[0](structuredClone(next));
  expect(mock.model.configuration.samples[1].excludedPeaks).toEqual([]);
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(button).toHaveTextContent("Updating");
  Object.assign(cells.two, {state: "matched", matched_area_percent: 11.046});
  mock.model.evidence = structuredClone(evidence);
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(button).toHaveTextContent("11.046%");
  expect(screen.getByText("2/2")).toBeVisible();
  expect(screen.getByTestId("gc-overlay-trace-two")).toBeVisible();
  expect(mock.model.run).not.toHaveBeenCalled();
});
it("changes a whole-row exclusion to one sample peak in a single edit", () => {
  const original = mock.model.configuration;
  original.excludedStandardPeaks = [1, 9];
  original.samples[0].excludedPeaks = [3];
  original.samples[1].excludedPeaks = [2];
  mock.model.evidence.traces[2].peaks = [];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const button = screen.getByRole("button", {name: "C6:0 caproate, Sample B: Excluded"});
  fireEvent.click(button);
  const details = within(button.closest("td")!).getByRole("region", {name: "Measured peak details"});
  expect(within(details).getByText("The entire compound row is excluded.")).toBeVisible();
  expect(mock.model.edit).not.toHaveBeenCalled();
  fireEvent.click(within(details).getByRole("button", {name: "Include row and exclude this sample peak"}));
  expect(mock.model.edit).toHaveBeenCalledTimes(1);
  const next = mock.model.edit.mock.calls[0][0](structuredClone(original));
  expect(next).toEqual({...original, excludedStandardPeaks: [9],
    samples: [original.samples[0], {...original.samples[1], excludedPeaks: [2, 1]}]});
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

it("previews per-reference-peak sample summaries from matched sample cells only", () => {
  mock.model.evidence.matrix.rows[0].cells["two"]!.area_pa_min = 14;
  mock.model.evidence.matrix.rows[0].cells["standard-reference"]!.area_pa_min = 999;
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(screen.getByRole("columnheader", {name: "Contributing"})).toBeVisible();
  expect(screen.getByRole("columnheader", {name: /Mean \(pA·min\)/})).toBeVisible();
  expect(screen.getByRole("columnheader", {name: "CV (%)"})).toBeVisible();
  // 12 and 14 contribute (standard excluded); mean 13, sd 1.414…, CV 10.88%.
  expect(screen.getByText("2/2")).toBeVisible();
  expect(screen.getByText("13")).toBeVisible();
  expect(screen.getByText("10.88")).toBeVisible();
  expect(screen.getByText(/sample acquisitions/)).toBeVisible();
});

it("shows an unavailable percentage and allows match review when a selected area is missing", () => {
  const evidence = mock.model.evidence;
  mock.model.configuration.display = { metric: "selected_area_percent" };
  evidence.presentation.metrics.push({ id: "selected_area_percent", label: "Percent of selected areas", unit: "%" });
  evidence.matrix.columns[1].denominator = null;
  evidence.matrix.rows[0].cells.one.selected_area_percent = null;
  evidence.matrix.rows.push({
    ...structuredClone(evidence.matrix.rows[0]), label: "Second compound", standardPeak: 2,
    cells: { ...evidence.matrix.rows[0].cells, one: {
      peak: null, state: "unresolved", selected_area_percent: null, area_pa_min: null
    } }
  });
  evidence.targets.push({standardPeak: 2, label: "Second compound", supported: true, rtMin: 1.2, rtWindowMin: 0.15});
  evidence.traces[0].peaks = [...evidence.traces[0].peaks, {peak: 2, rt_min: 1.2, area_pa_min: 9}];
  mock.model.configuration.samples[0].provisionalMatches = [{standardPeak: 2, samplePeak: null}];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(screen.getByLabelText("Comparison metric")).toBeVisible();
  expect(screen.getByText("1 of 2 included areas usable · % unavailable")).toBeVisible();
  expect(screen.getByRole("button", { name: "C6:0 caproate, Sample A: percentage unavailable" })).toHaveTextContent("—");
  const row = screen.getByRole("row", { name: /Include C6:0 caproate/ });
  expect(within(row).getByText("1/2")).toBeVisible();
  const cell = screen.getByRole("button", {name: "Second compound, Sample A: Match on graph"});
  fireEvent.click(cell);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("group", {name: "Graphical peak matching"})).toHaveFocus();
  expect(screen.getByLabelText("Match in sample")).toHaveValue("one");
  expect(screen.getByText("Second compound selected. Select its sample peak.")).toBeVisible();
  expect(screen.getByText(/0 integrated peaks inside\. Saved as unresolved/)).toBeVisible();
  expect(screen.getByTestId("gc-match-window")).toBeVisible();
  expect(mock.model.setWindow).toHaveBeenLastCalledWith({startMin: 0.7, endMin: 1.7});
  fireEvent.click(document.querySelector('circle[aria-label^="Sample B, peak 1,"]')!);
  expect(screen.queryByLabelText("Reason for matching outside the RT window")).toBeNull();
  fireEvent.click(document.querySelector('circle[aria-label^="Sample A, peak 1,"]')!);
  expect(screen.getByLabelText("Reason for matching outside the RT window")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Choose another sample peak"}));
  expect(screen.getByText("Second compound selected. Select its sample peak.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Cancel matching"}));
  expect(cell).toHaveFocus();
  expect(mock.model.setWindow).toHaveBeenLastCalledWith(null);
  expect(mock.model.edit).not.toHaveBeenCalled();
});

it("switches from area to matched percentage for both the table and the sample mean", () => {
  const {evidence} = mock.model;
  evidence.presentation.metrics.push({id:"matched_area_percent", label:"Percent of matched peak areas", unit:"%"});
  const cells = evidence.matrix.rows[0].cells;
  Object.assign(cells.one, {matched_area_percent:25, selected_area_percent:null});
  Object.assign(cells.two, {matched_area_percent:75, selected_area_percent:null});
  const {rerender} = render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.change(screen.getByLabelText("Comparison metric"), {target:{value:"matched_area_percent"}});
  mock.model.configuration = mock.model.edit.mock.calls[0][0](mock.model.configuration);
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  const row = screen.getByRole("row", {name:/Include C6:0 caproate/});
  expect(within(row).getByText("25%")).toBeVisible();
  expect(within(row).getByText("75%")).toBeVisible();
  expect(within(row).getByText("50")).toBeVisible();
  expect(screen.getByRole("columnheader", {name:"Mean (%)"})).toBeVisible();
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
it("previews a two-pair retention alignment and applies it as one working-analysis edit without re-integrating", async () => {
  // Give the traces distinct measured RTs so the alignment is non-identity
  // and two separated anchors exist.
  mock.model.evidence.traces = mock.model.evidence.traces.map((t: any) =>
    t.id === "one"
      ? {
          ...t,
          peaks: [
            { peak: 1, rt_min: 10.6, area_pa_min: 12, height_pa: 8 },
            { peak: 2, rt_min: 12.6, area_pa_min: 10, height_pa: 7 },
          ],
          peakArtifactId: "ART-ONE",
        }
      : t.id === "__standard"
        ? {
            ...t,
            peaks: [
              { peak: 1, rt_min: 10, area_pa_min: 12, height_pa: 8 },
              { peak: 2, rt_min: 12, area_pa_min: 10, height_pa: 7 },
            ],
            peakArtifactId: "ART-STD",
          }
        : t,
  );
  mock.model.evidence.artifactPins = [
    { recordId: "ART-STD", revision: "rev-std" },
    { recordId: "ART-ONE", revision: "rev-one" },
  ];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  expect(screen.getByTestId("gc-rt-alignment-panel")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Anchor 1 standard peak"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 1 sample peak"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 2 standard peak"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 2 sample peak"), {
    target: { value: "2" },
  });
  await screen.findByTestId("gc-rt-alignment-preview-status");
  expect(screen.getByTestId("gc-rt-alignment-preview-status")).toHaveTextContent(
    /two-anchor scale/,
  );
  const apply = screen.getByRole("button", {
    name: "Use alignment for provisional matches",
  });
  expect(apply).toBeEnabled();
  fireEvent.click(apply);
  // Applying is a single working-analysis edit; no integration runs.
  expect(mock.model.run).not.toHaveBeenCalled();
  expect(mock.model.analyze).not.toHaveBeenCalled();
  const edited = mock.model.edit.mock.calls.at(-1)[0](config());
  expect(edited.samples[0].alignment.transform.slope).toBe(1);
  expect(edited.samples[0].alignment.transform.intercept).toBeCloseTo(0.6, 12);
  expect(edited.samples[0].alignment.anchors).toHaveLength(2);
  expect(edited.samples[0].alignment.appliedAt).toBeTruthy();
  // The bracket policy travels with the record (M4): inside the anchor
  // bracket the alignment expectation drives matching; outside it the
  // native-RT rule keeps its place.
  expect(edited.samples[0].alignment.bracketPolicy).toEqual({
    minStandardRtMin: 10,
    maxStandardRtMin: 12,
    outsideBracket: "native-standard-rt",
  });
  expect(edited.samples[0].provisionalMatches).toEqual([
    {
      standardPeak: 1,
      samplePeak: 1,
      reason: "Two-anchor retention alignment anchor",
    },
    {
      standardPeak: 2,
      samplePeak: 2,
      reason: "Two-anchor retention alignment anchor",
    },
  ]);
  // The applied alignment pins the exact measured peak tables its anchors
  // were drawn from (record id + revision from the evidence pins).
  expect(edited.samples[0].alignment.sourcePins).toEqual({
    standardPeakTable: { id: "ART-STD", revision: "rev-std" },
    samplePeakTable: { id: "ART-ONE", revision: "rev-one" },
  });
  // The other sample is untouched.
  expect(edited.samples[1].alignment).toBeUndefined();
});
it("keeps a one-pair translation preview-only and refuses to apply it", async () => {
  // One pair may preview a pure translation, but applying requires two
  // reviewed pairs: the Apply control stays disabled and says why.
  mock.model.evidence.traces = mock.model.evidence.traces.map((t: any) =>
    t.id === "one"
      ? {
          ...t,
          peaks: [
            { peak: 1, rt_min: 10.5, area_pa_min: 12, height_pa: 8 },
            { peak: 2, rt_min: 12, area_pa_min: 10, height_pa: 7 },
          ],
        }
      : t.id === "__standard"
        ? {
            ...t,
            peaks: [
              { peak: 1, rt_min: 10, area_pa_min: 12, height_pa: 8 },
              { peak: 2, rt_min: 12, area_pa_min: 10, height_pa: 7 },
            ],
          }
        : t,
  );
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  fireEvent.change(screen.getByLabelText("Anchor 1 standard peak"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 1 sample peak"), {
    target: { value: "1" },
  });
  await screen.findByTestId("gc-rt-alignment-preview-status");
  expect(
    screen.getByTestId("gc-rt-alignment-preview-status"),
  ).toHaveTextContent(/pure translation/);
  const apply = screen.getByRole("button", {
    name: "Use alignment for provisional matches",
  });
  expect(apply).toBeDisabled();
  expect(screen.getByTestId("gc-rt-apply-requirement")).toHaveTextContent(
    /Select the standard peak for pair 2 of 2/,
  );
  fireEvent.click(within(menu).getByRole("button", { name: "Align retention times…" }));
  expect(screen.getByLabelText("Anchor 1 sample peak")).toHaveValue("1");
  fireEvent.change(screen.getByLabelText("Anchor 2 standard peak"), {target: {value: "2"}});
  expect(apply).toHaveAccessibleDescription(/matching sample peak for pair 2/);
  fireEvent.change(screen.getByLabelText("Anchor 2 sample peak"), {target: {value: "1"}});
  expect(apply).toBeDisabled();
  expect(apply).toHaveAccessibleDescription(/distinct measured sample peaks/);
  fireEvent.change(screen.getByLabelText("Anchor 2 sample peak"), {target: {value: "2"}});
  expect(apply).toBeEnabled();
  mock.model.edit.mockRejectedValueOnce(new Error("Unable to save"));
  fireEvent.click(apply);
  await waitFor(() => expect(mock.model.edit).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText("Anchor 2 sample peak")).toHaveValue("2");
  expect(screen.queryByTestId("gc-rt-applied-summary")).toBeNull();
  fireEvent.click(apply);
  await screen.findByTestId("gc-rt-applied-summary");
});
it("pairs alignment landmarks from overlay clicks and checks a third peak without refitting", () => {
  mock.model.evidence.traces = mock.model.evidence.traces.map((t: any) =>
    t.id === "__standard"
      ? {
          ...t,
          tEndMin: 16,
          sourceSampleCount: 301,
          peaks: [
            { peak: 1, rt_min: 10, area_pa_min: 10, height_pa: 8 },
            { peak: 2, rt_min: 12, area_pa_min: 10, height_pa: 8 },
            { peak: 3, rt_min: 14, area_pa_min: 10, height_pa: 8 },
          ],
        }
      : t.id === "one"
        ? {
            ...t,
            tEndMin: 16,
            sourceSampleCount: 301,
            peaks: [
              { peak: 1, rt_min: 10.2, area_pa_min: 10, height_pa: 8 },
              { peak: 2, rt_min: 12.2, area_pa_min: 10, height_pa: 8 },
              { peak: 3, rt_min: 14.6, area_pa_min: 10, height_pa: 8 },
            ],
          }
        : { ...t, tEndMin: 16 },
  );
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  const standardPath = screen.getByTestId("gc-overlay-trace-__standard");
  const initialPath = standardPath.getAttribute("d");
  // Landmarks come from peak clicks on the overlay: standard 1 ↔ sample 1,
  // then standard 3 ↔ sample 3. Slope 1.1 through (10, 10.2) and (14, 14.6).
  fireEvent.click(
    document.querySelector('circle[aria-label^="Standard, peak 1,"]')!,
  );
  fireEvent.click(
    document.querySelector('circle[aria-label^="Sample A, peak 1,"]')!,
  );
  const firstPairPath = standardPath.getAttribute("d");
  expect(firstPairPath).not.toBe(initialPath);
  fireEvent.click(document.querySelector('circle[aria-label^="Standard, peak 3,"]')!);
  expect(standardPath.getAttribute("d")).toBe(firstPairPath);
  fireEvent.click(
    document.querySelector('circle[aria-label^="Sample A, peak 3,"]')!,
  );
  expect(screen.getByLabelText("Anchor 1 standard peak")).toHaveValue("1");
  expect(screen.getByLabelText("Anchor 1 sample peak")).toHaveValue("1");
  expect(screen.getByLabelText("Anchor 2 standard peak")).toHaveValue("3");
  expect(screen.getByLabelText("Anchor 2 sample peak")).toHaveValue("3");
  // Picking is visibly distinct from ordinary drag-to-zoom viewing.
  expect(screen.getByTestId("gc-rt-picking-note")).toBeVisible();
  // The signed shift at the anchors is reported with direction.
  expect(screen.getByTestId("gc-rt-shift-summary")).toHaveTextContent(
    /\+0\.6 min/,
  );
  expect(screen.getByTestId("gc-rt-shift-summary")).toHaveTextContent(
    /sample later than standard/,
  );
  // The unused standard peak 2 (12 min) is predicted through the fit
  // (12.4 min) and compared with the one measured sample peak nearby.
  const check = screen.getByTestId("gc-rt-third-peak-check");
  expect(check).toHaveTextContent(/predicted 12\.4 min/);
  expect(check).toHaveTextContent(/measured 12\.2 min/);
  expect(check).toHaveTextContent(/residual -0\.2 min/);
  // Nothing was written: the fit check never refits or matches.
  expect(mock.model.edit).not.toHaveBeenCalled();
  expect(mock.model.run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Reset adjustment"}));
  expect(standardPath.getAttribute("d")).toBe(initialPath);
  expect(screen.getByLabelText("Anchor 1 standard peak")).toHaveValue("");
  expect(screen.getByLabelText("Anchor 2 sample peak")).toHaveValue("");
  expect(screen.getByTestId("gc-rt-picking-note")).toHaveTextContent(/Select a standard peak/);
  expect(mock.model.edit).not.toHaveBeenCalled();
});
it("overlays a paired peak even when the sample and reference have different display shifts", () => {
  mock.model.configuration.display = {shifts:{__standard:0.1,one:0.35}};
  render(<GcWorkingAnalyzer runId="RUN-test"/>);
  fireEvent.click(screen.getByTestId("gc-rt-align-standard"));
  const standard = document.querySelector('circle[aria-label^="Standard, peak 1,"]')!;
  const sample = document.querySelector('circle[aria-label^="Sample A, peak 1,"]')!;
  const originalX = standard.getAttribute("cx");
  fireEvent.click(standard);fireEvent.click(sample);
  expect(standard.getAttribute("cx")).toBe(sample.getAttribute("cx"));
  fireEvent.click(screen.getByRole("button",{name:"Reset adjustment"}));
  expect(standard.getAttribute("cx")).toBe(originalX);
  expect(mock.model.edit).not.toHaveBeenCalled();
});
it("reports the before/after of provisional assignments when an alignment is applied", async () => {
  mock.model.evidence.traces = mock.model.evidence.traces.map((t: any) =>
    t.id === "one"
      ? {
          ...t,
          peaks: [
            { peak: 1, rt_min: 1.5, area_pa_min: 12, height_pa: 8 },
            { peak: 2, rt_min: 2.5, area_pa_min: 10, height_pa: 7 },
          ],
        }
      : t.id === "__standard"
        ? {
            ...t,
            peaks: [
              { peak: 1, rt_min: 1, area_pa_min: 12, height_pa: 8 },
              { peak: 2, rt_min: 2, area_pa_min: 10, height_pa: 7 },
            ],
          }
        : t,
  );
  mock.model.configuration.samples[0].provisionalMatches = [
    { standardPeak: 1, samplePeak: null, reason: "previously unresolved" },
  ];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  fireEvent.change(screen.getByLabelText("Anchor 1 standard peak"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 1 sample peak"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 2 standard peak"), {
    target: { value: "2" },
  });
  fireEvent.change(screen.getByLabelText("Anchor 2 sample peak"), {
    target: { value: "2" },
  });
  await screen.findByTestId("gc-rt-alignment-preview-status");
  fireEvent.click(
    screen.getByRole("button", {
      name: "Use alignment for provisional matches",
    }),
  );
  // The summary states exactly which assignment changed and that measured
  // values are untouched.
  const summary = await screen.findByTestId("gc-rt-applied-summary");
  expect(summary).toHaveTextContent(/Sample A/);
  expect(summary).toHaveTextContent(
    /reference peak 1: unassigned → sample peak 1/,
  );
  expect(summary).toHaveTextContent(
    /reference peak 2: unassigned → sample peak 2/,
  );
  expect(summary).toHaveTextContent(/unchanged/);
  expect(mock.model.run).not.toHaveBeenCalled();
  expect(mock.model.analyze).not.toHaveBeenCalled();
});
it("labels a matched cell whose expectation came from the applied alignment", () => {
  const cell = mock.model.evidence.matrix.rows[0].cells.one;
  cell.matchBasis = "aligned-rt";
  cell.alignedExpectedRtMin = 1.5;
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const label = screen.getByTestId("gc-rt-aligned-cell");
  expect(label).toHaveTextContent(/aligned basis · expected 1\.5 min/);
  expect(label.getAttribute("title")).toContain("retention alignment");
});
it("labels a matched cell outside the anchor bracket with its native basis", () => {
  // Targets outside the two-anchor bracket keep the ordinary native-RT rule;
  // the cell must say so instead of borrowing the aligned basis (M3/M4).
  const cell = mock.model.evidence.matrix.rows[0].cells.one;
  cell.matchBasis = "standard-rt";
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const label = screen.getByTestId("gc-rt-native-basis-cell");
  expect(label).toHaveTextContent(/native basis/);
  expect(label.getAttribute("title")).toContain(
    "outside the applied alignment's anchor bracket",
  );
  expect(screen.queryByTestId("gc-rt-aligned-cell")).toBeNull();
});
it("surfaces an applied alignment that drift disabled and clears it on request", () => {
  const alignment = {
    algorithm: { id: "gc-retention-affine-two-anchor", version: 1 },
    transform: { slope: 1, intercept: 0.5 },
    anchors: [
      {
        standardPeak: 1,
        samplePeak: 1,
        standardRtMin: 1,
        sampleRtMin: 1.5,
      },
    ],
    appliedAt: "2024-01-01T00:00:00.000Z",
  };
  mock.model.configuration.samples[0].alignment = alignment;
  mock.model.evidence.alignmentDiagnostics = {
    one: "The alignment is inactive until this sample has a successful integration.",
  };
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  // The sample table flags the retained alignment as not used for matches.
  expect(screen.getByTestId("gc-rt-alignment-note-one")).toHaveTextContent(
    /RT alignment applied · not used for provisional matches/,
  );
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  const panel = screen.getByTestId("gc-rt-alignment-panel");
  expect(panel).toHaveTextContent(/Applied 2024-01-01T00:00:00.000Z/);
  expect(panel).toHaveTextContent(/inactive until this sample/);
  // The retained anchors pre-fill the panel.
  expect(screen.getByLabelText("Anchor 1 standard peak")).toHaveValue("1");
  expect(screen.getByLabelText("Anchor 1 sample peak")).toHaveValue("1");
  fireEvent.click(
    screen.getByRole("button", { name: "Reset adjustment" }),
  );
  const withAlignment = config();
  (withAlignment.samples[0] as { alignment?: unknown }).alignment = alignment;
  const edited = mock.model.edit.mock.calls.at(-1)[0](withAlignment);
  expect(edited.samples[0].alignment).toBeUndefined();
  expect(mock.model.run).not.toHaveBeenCalled();
});
it("clearing an applied alignment removes its anchor-derived provisional matches", () => {
  // Anchor-derived matches exist only because of the alignment; keeping them
  // after a clear would freeze phantom matches into saved reports (D1). The
  // reviewer's own decisions survive.
  const alignment = {
    algorithm: { id: "gc-retention-affine-two-anchor", version: 1 },
    transform: { slope: 1, intercept: 0.5 },
    anchors: [
      { standardPeak: 1, samplePeak: 1, standardRtMin: 1, sampleRtMin: 1.5 },
      { standardPeak: 2, samplePeak: 2, standardRtMin: 2, sampleRtMin: 2.5 },
    ],
    appliedAt: "2024-01-01T00:00:00.000Z",
  };
  mock.model.configuration.samples[0].alignment = alignment;
  mock.model.configuration.samples[0].provisionalMatches = [
    {
      standardPeak: 1,
      samplePeak: 1,
      reason: "Two-anchor retention alignment anchor",
    },
    { standardPeak: 2, samplePeak: null, reason: "reviewer decision" },
  ];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const menu = screen
    .getAllByLabelText("Options for Sample A")[0]
    .closest("details")!;
  fireEvent.click(
    within(menu).getByRole("button", { name: "Align retention times…" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Reset adjustment" }),
  );
  const withState = config();
  (withState.samples[0] as Record<string, unknown>).alignment = alignment;
  (withState.samples[0] as Record<string, unknown>).provisionalMatches = [
    {
      standardPeak: 1,
      samplePeak: 1,
      reason: "Two-anchor retention alignment anchor",
    },
    { standardPeak: 2, samplePeak: null, reason: "reviewer decision" },
  ];
  const edited = mock.model.edit.mock.calls.at(-1)[0](withState);
  expect(edited.samples[0].alignment).toBeUndefined();
  expect(edited.samples[0].provisionalMatches).toEqual([
    { standardPeak: 2, samplePeak: null, reason: "reviewer decision" },
  ]);
  expect(mock.model.run).not.toHaveBeenCalled();
});
it("undoes the chosen sample’s applied fit from the sample row after reopening", async () => {
  const fit = {
    algorithm: {id: "gc-retention-affine-two-anchor", version: 1}, transform: {slope: 1, intercept: 0.2},
    appliedAt: "2026-12-05T10:00:00Z",
    anchors: [{standardPeak: 1, samplePeak: 1, standardRtMin: 1, sampleRtMin: 1.2},
      {standardPeak: 2, samplePeak: 2, standardRtMin: 2, sampleRtMin: 2.2}],
  };
  for (const sample of mock.model.configuration.samples) sample.alignment = fit;
  const override = {standardPeak: 1, samplePeak: null, reason: "Unresolved by reviewer"};
  const landmark = {standardPeak: 1, samplePeak: 1, reason: "Two-anchor retention alignment anchor"};
  const later = {standardPeak: 2, samplePeak: 4, reason: "Reviewed after alignment"};
  mock.model.configuration.samples[1].provisionalMatches = [landmark, later];
  const previous = {...fit, appliedAt: "2026-12-04T10:00:00Z"};
  mock.model.session.domainState = {alignmentHistory: {two: [{
    appliedAt: fit.appliedAt, previous, changes: [
      {standardPeak: 1, before: override, after: landmark},
      {standardPeak: 2, before: null, after: {...landmark, standardPeak: 2, samplePeak: 2}},
    ],
  }]}};
  mock.model.edit.mockImplementation(async (change: (c: ReturnType<typeof config>) => ReturnType<typeof config>) => {
    mock.model.configuration = change(structuredClone(mock.model.configuration));
    return {configuration: mock.model.configuration};
  });
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(screen.getByRole("button", {name: "Undo realignment"})).toHaveAttribute("title", expect.stringContaining("Sample A"));
  fireEvent.click(screen.getByRole("button", {name: "Undo realignment for Sample B"}));
  await screen.findByText("Undid realignment for Sample B.");
  expect(mock.model.configuration.samples[0].alignment).toEqual(fit);
  expect(mock.model.configuration.samples[1].alignment).toEqual(previous);
  expect(mock.model.configuration.samples[1].provisionalMatches).toEqual([later, override]);
  expect(mock.model.run).not.toHaveBeenCalled();
});
it("warns before discarding unsaved alignment pairs when switching samples", () => {
  // Reopening the panel for another sample must not silently throw away an
  // in-progress pairing (D4).
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  const openMenu = (label: string) =>
    screen.getAllByLabelText(`Options for ${label}`)[0].closest("details")!;
  const alignButton = (label: string) =>
    within(openMenu(label)).getByRole("button", {
      name: "Align retention times…",
    });
  fireEvent.click(alignButton("Sample A"));
  fireEvent.change(screen.getByLabelText("Anchor 1 standard peak"), {
    target: { value: "1" },
  });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(alignButton("Sample B"));
  // Declining keeps the in-progress pairs on Sample A.
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByTestId("gc-rt-alignment-panel")).toHaveTextContent(
    /Sample A/,
  );
  expect(screen.getByLabelText("Anchor 1 standard peak")).toHaveValue("1");
  confirm.mockReturnValue(true);
  fireEvent.click(alignButton("Sample B"));
  // Accepting switches samples and starts from empty pairs.
  expect(screen.getByTestId("gc-rt-alignment-panel")).toHaveTextContent(
    /Sample B/,
  );
  expect(screen.getByLabelText("Anchor 1 standard peak")).toHaveValue("");
  confirm.mockRestore();
});

it('loads only the pinned collection revision with its standard, original sample order and saved integrations', async () => {
 const ref={id:'GCCOL-eggs',revisionRef:{id:'REV-eggs'}};
 const standard={id:'GCSTD-eggs',revisionRef:{id:'REV-standard'}};
 const rows=[
   {id:'egg-B',label:'Egg B',measurementRef:{id:'MSR-B'},integrationRef:{id:'ANR-B'}},
   {id:'egg-A',label:'Egg A',measurementRef:{id:'MSR-A'}},
 ];
 mock.model.session=null;mock.model.stage='select';
 // Hold the full catalog open: the pinned request must be enough to restore the selection.
 mock.request.mockImplementation((path:string)=>path.endsWith('/gc-analysis')?new Promise(()=>{}):Promise.resolve({run:{payload:{title:'Eggs'}},annotatedStandards:[],sampleSources:[],sampleCollections:[
  {ref:{...ref,revisionRef:{id:'REV-other'}},payload:{title:'Other revision',samples:[],annotatedStandardRef:{id:'other'}}},
  {ref,payload:{title:'Egg collection',samples:rows,annotatedStandardRef:standard}},
 ]}));
 const {rerender}=render(<GcWorkingAnalyzer runId="RUN-eggs" seedCollection={ref}/>);
 await waitFor(()=>expect(mock.model.seed).toHaveBeenCalledWith({standardRef:standard,samples:[
  {id:'egg-B',label:'Egg B',source:{measurementId:'MSR-B',analysisRunId:'ANR-B'}},
  {id:'egg-A',label:'Egg A',source:{measurementId:'MSR-A'}},
 ]}));
 mock.model.seed.mockClear();
 rerender(<GcWorkingAnalyzer runId="RUN-eggs" seedCollection={{...ref,revisionRef:{id:'REV-missing'}}}/>);
 expect(await screen.findByText(/saved sample collection revision is unavailable/i)).toBeVisible();
 expect(mock.model.seed).not.toHaveBeenCalled();expect(mock.model.run).not.toHaveBeenCalled();
});

it("reassigns a graphical peak pair in one working edit and requires a reason outside the RT window", async () => {
  const model = mock.model, ev = model.evidence;
  ev.targets[0] = {...ev.targets[0], supported:true, rtMin:1, rtWindowMin:0.05};
  ev.targets.push({standardPeak:2, label:"C8:0 octanoate", supported:true, rtMin:1.5, rtWindowMin:0.05});
  ev.traces[0].peaks = [...ev.traces[0].peaks, {peak:2, rt_min:1.5, area_pa_min:4}];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByRole("button", {name:"Match peaks"}));
  fireEvent.change(screen.getByLabelText("Match in sample"), {target:{value:"two"}});
  const marker = (label: string, peak: number) => document.querySelector(`circle[aria-label^="${label}, peak ${peak},"]`)!;
  fireEvent.click(marker("Standard", 2));
  fireEvent.click(marker("Sample A", 1));
  expect(screen.queryByRole("button", {name:"Reassign peak"})).toBeNull();
  fireEvent.click(marker("Sample B", 1));
  expect(screen.getByText(/will leave C6:0 caproate unresolved/)).toBeVisible();
  const commit = screen.getByRole("button", {name:"Reassign peak"});
  expect(commit).toBeDisabled();
  expect(model.edit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Reason for matching outside the RT window"), {target:{value:"Verified against the reference."}});
  model.edit.mockImplementation(async () => {
    model.session.version = 2;
    ev.version = 2;
    ev.matches = [...ev.matches.filter((m: {sampleId: string}) => m.sampleId !== "two"),
      {standardPeak:1, sampleId:"two", samplePeak:null}, {standardPeak:2, sampleId:"two", samplePeak:1}];
    return {version:2};
  });
  fireEvent.click(commit);
  await screen.findByText("Matched C8:0 octanoate to peak 1 in Sample B.");
  expect(model.edit).toHaveBeenCalledTimes(1);
  const updated = model.edit.mock.calls[0][0](config());
  expect(updated.samples[1].provisionalMatches).toEqual([
    {standardPeak:1, samplePeak:null, reason:"Kept unresolved in peak review."},
    {standardPeak:2, samplePeak:1, reason:"Verified against the reference."},
  ]);
  expect(updated.samples[1].alignment).toBeUndefined();
  expect(updated.samples[0]).toEqual(config().samples[0]);
  expect(model.run).not.toHaveBeenCalled();
});

it("uses the applied alignment window for a graph match and drops picks if the peak table changes", () => {
  const model = mock.model;
  model.configuration.samples[0].alignment = {
    appliedAt: "2026-12-05", transform: {slope:1, intercept:0.3},
    anchors: [{standardPeak:1, samplePeak:1, standardRtMin:1, sampleRtMin:1.3},
      {standardPeak:2, samplePeak:2, standardRtMin:2, sampleRtMin:2.3}],
  };
  model.evidence.targets[0] = {...model.evidence.targets[0], supported:true, rtMin:1, rtWindowMin:0.05};
  model.evidence.traces[1].peaks = [{peak:1, rt_min:1.3, area_pa_min:12}];
  const {rerender} = render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByRole("button", {name:"Match peaks"}));
  fireEvent.click(document.querySelector('circle[aria-label^="Standard, peak 1,"]')!);
  fireEvent.click(document.querySelector('circle[aria-label^="Sample A, peak 1,"]')!);
  expect(screen.getByRole("button", {name:"Save peak match"})).toBeEnabled();
  expect(screen.queryByLabelText("Reason for matching outside the RT window")).toBeNull();
  model.evidence.traces[1].peakArtifactId = "replacement";
  rerender(<GcWorkingAnalyzer runId="RUN-test" />);
  expect(screen.queryByRole("button", {name:"Save peak match"})).toBeNull();
  expect(screen.getByText("Select a standard peak on the plot.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name:"Cancel matching"}));
  expect(model.edit).not.toHaveBeenCalled();
});

it("opens the graph and table with the same shared alignment as the automatic matcher", () => {
  const {configuration, evidence} = mock.model;
  configuration.samples[0].alignment = {transform:{slope:1,intercept:0.3},anchors:[
    {standardPeak:1,samplePeak:1,standardRtMin:1,sampleRtMin:1.3},
    {standardPeak:2,samplePeak:2,standardRtMin:2,sampleRtMin:2.3}]};
  configuration.samples[1].provisionalMatches = [{standardPeak:1,samplePeak:null}];
  evidence.alignmentSources = {one:"one",two:"one"};
  evidence.targets[0] = {...evidence.targets[0],supported:true,rtMin:1,rtWindowMin:0.05};
  evidence.traces[2].peaks = [{peak:1,rt_min:1.32,area_pa_min:12}];
  render(<GcWorkingAnalyzer runId="RUN-test" />);
  fireEvent.click(screen.getByLabelText("Options for C6:0 caproate"));
  fireEvent.click(screen.getByRole("button",{name:"Inspect / change sample matches"}));
  expect(screen.getByLabelText("Peak match for Sample B")).toHaveValue("1");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button",{name:"Done"}));
  fireEvent.click(screen.getByRole("button",{name:"Match peaks"}));
  fireEvent.change(screen.getByLabelText("Match in sample"),{target:{value:"two"}});
  fireEvent.click(document.querySelector('circle[aria-label^="Standard, peak 1,"]')!);
  fireEvent.click(document.querySelector('circle[aria-label^="Sample B, peak 1,"]')!);
  expect(screen.getByRole("button",{name:"Save peak match"})).toBeEnabled();
  expect(screen.queryByLabelText("Reason for matching outside the RT window")).toBeNull();
});
