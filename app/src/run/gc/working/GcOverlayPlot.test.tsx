import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GcOverlayPlot } from "./GcOverlayPlot";
import { sampleColors, type GcWorkingTrace } from "./types";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const trace = (
  id: string,
  role: "standard" | "sample" = "sample",
): GcWorkingTrace => ({
  id,
  label: id,
  role,
  timeMin: [0, 1, 2],
  signalPa: [4, 20, 4],
  t0Min: 0,
  tEndMin: 2,
  sourceSampleCount: 3,
  representation: "full-resolution",
  peaks: [{ peak: 1, rt_min: 1, area_pa_min: 4, height_pa: 16 }],
});
it("overlays twelve distinctly colored samples and a dashed standard in one shared graph", () => {
  const traces = [
      trace("standard", "standard"),
      ...Array.from({ length: 12 }, (_, i) => trace("sample-" + i)),
    ],
    colors = sampleColors(traces.slice(1).map((t) => t.id));
  render(
    <GcOverlayPlot
      traces={traces}
      colors={colors}
      hidden={[]}
      normalization="raw"
      shifts={{}}
      focus={null}
      onFocus={vi.fn()}
      onVisibility={vi.fn()}
      onNormalization={vi.fn()}
      onWindow={vi.fn()}
    />,
  );
  expect(screen.getAllByRole("img")).toHaveLength(1);
  const paths = traces.map((t) =>
    screen.getByTestId("gc-overlay-trace-" + t.id),
  );
  expect(
    new Set(paths.slice(1).map((p) => p.getAttribute("stroke"))).size,
  ).toBe(12);
  expect(paths[0]).toHaveAttribute("stroke-dasharray", "7 4");
  expect(screen.getByText("FID signal (pA)")).toBeVisible();
  expect(screen.getByText("Retention time (min)")).toBeVisible();
  expect(new Set(paths.map((p) => p.getAttribute("d"))).size).toBe(1);
});
it("hides, isolates and normalizes only the display, and links a measured peak to its row identity", () => {
  const traces = [
      trace("standard", "standard"),
      trace("Sample A"),
      trace("Sample B"),
    ],
    original = structuredClone(traces),
    onFocus = vi.fn(),
    onVisibility = vi.fn(),
    onNormalization = vi.fn();
  render(
    <GcOverlayPlot
      traces={traces}
      hidden={[]}
      normalization="raw"
      shifts={{}}
      focus={{ sampleId: "Sample A", peak: 1 }}
      onFocus={onFocus}
      onVisibility={onVisibility}
      onNormalization={onNormalization}
      onWindow={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Sample B" }));
  expect(onVisibility).toHaveBeenCalledWith(["Sample B"]);
  fireEvent.click(screen.getByRole("button", { name: "Isolate Sample A" }));
  expect(onVisibility).toHaveBeenCalledWith(["standard", "Sample B"]);
  fireEvent.click(screen.getByLabelText("Chromatogram options"));
  fireEvent.click(
    screen.getByRole("button", { name: "Normalize trace heights" }),
  );
  expect(onNormalization).toHaveBeenCalledWith("normalized");
  const peak = document.querySelector('circle[aria-label^="Sample A,"]')!;
  expect(peak).toHaveAttribute("r", "6");
  fireEvent.keyDown(peak, { key: "Enter" });
  expect(onFocus).toHaveBeenCalledWith({ sampleId: "Sample A", peak: 1 });
  expect(traces).toEqual(original);
});
it("uses one drag zoom for every sample and exposes measured RT despite a display shift", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  const onWindow = vi.fn(),
    traces = [trace("standard", "standard"), trace("Sample A")];
  render(
    <GcOverlayPlot
      traces={traces}
      hidden={[]}
      normalization="normalized"
      shifts={{ "Sample A": 0.1 }}
      focus={null}
      onFocus={vi.fn()}
      onVisibility={vi.fn()}
      onNormalization={vi.fn()}
      onWindow={onWindow}
    />,
  );
  const plot = screen.getByRole("img");
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1040,
    height: 420,
  } as DOMRect);
  fireEvent.pointerDown(plot, { button: 0, clientX: 300, pointerId: 1 });
  fireEvent.pointerMove(plot, { clientX: 700, pointerId: 1 });
  fireEvent.pointerUp(plot, { clientX: 700, pointerId: 1 });
  expect(onWindow).toHaveBeenCalledOnce();
  expect(onWindow.mock.calls[0][0][1]).toBeGreaterThan(
    onWindow.mock.calls[0][0][0],
  );
  expect(screen.getByText(/measured retention times unchanged/)).toBeVisible();
  expect(
    document.querySelector('circle[aria-label^="Sample A,"]'),
  ).toHaveAttribute("aria-label", expect.stringContaining("1 min"));
});

it("frames the cell's matching window on the displayed sample axis and restores the previous zoom", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  const onWindow = vi.fn();
  const props = {traces: [trace("standard", "standard"), trace("egg")], hidden: [],
    normalization: "raw" as const, shifts: {standard: 2, egg: 2}, alignments: {standard: {slope: 1, intercept: 0.2}},
    focus: null, onFocus: vi.fn(), onVisibility: vi.fn(), onNormalization: vi.fn(), onWindow};
  const view = render(<GcOverlayPlot {...props}/>);
  const plot = screen.getByRole("img");
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({left: 0, width: 1040} as DOMRect);
  fireEvent.pointerDown(plot, {button: 0, clientX: 300, clientY: 100});
  fireEvent.pointerUp(plot, {button: 0, clientX: 700, clientY: 100});
  const previous = onWindow.mock.lastCall![0];
  const matchWindow = {sampleId: "egg", standardRt: 1, expectedRt: 1.2, tolerance: 0.15};
  view.rerender(<GcOverlayPlot {...props} matchWindow={matchWindow}/>);
  expect(onWindow).toHaveBeenLastCalledWith([2.7, 3.7]);
  expect(screen.getByTestId("gc-match-window")).toBeVisible();
  fireEvent.click(screen.getByRole("button", {name: "Reset zoom"}));
  expect(onWindow).toHaveBeenLastCalledWith(null);
  view.rerender(<GcOverlayPlot {...props}/>);
  expect(onWindow).toHaveBeenLastCalledWith(previous);
});

const solventTrace = (id: string, role: "standard" | "sample" = "sample") => ({
  ...trace(id, role),
  timeMin: [0, 3, 5, 7, 8],
  signalPa: [1, 10000, 20000, 20, 1],
  tEndMin: 8,
  sourceSampleCount: 5,
  integrationOffRegions: [{ startMin: 2, endMin: 6.85 }],
  peaks: [{ peak: 1, rt_min: 7, area_pa_min: 4, height_pa: 19 }],
});
const plotProps = {
  hidden: [], shifts: {}, focus: null, onFocus: vi.fn(),
  onVisibility: vi.fn(), onNormalization: vi.fn(), onWindow: vi.fn(),
};
for (const normalization of ["raw", "normalized"] as const) {
  it(`fits ${normalization} analyte heights outside each trace's declared off windows, retaining the solvent signal`, () => {
    const traces = [solventTrace("standard", "standard"), solventTrace("sample")];
    const original = structuredClone(traces);
    render(<GcOverlayPlot {...plotProps} traces={traces} normalization={normalization} />);
    const marker = document.querySelector('circle[aria-label^="sample,"]')!;
    expect(Number(marker.getAttribute("cy"))).toBeLessThan(100);
    expect(screen.getByTestId("gc-overlay-excluded-0")).toBeVisible();
    expect(screen.getByText(/Excluded regions omitted from height scaling/)).toBeVisible();
    expect(screen.getByTestId("gc-overlay-trace-sample").getAttribute("d")).toMatch(/,-\d/);
    expect(traces).toEqual(original);
    fireEvent.click(screen.getByLabelText("Chromatogram options"));
    fireEvent.click(screen.getByRole("button", { name: "Include excluded regions in scale" }));
    expect(Number(marker.getAttribute("cy"))).toBeGreaterThan(350);
    // The explicit full-signal view remains reversible.
    fireEvent.click(screen.getByRole("button", { name: "Fit peaks outside excluded regions" }));
    expect(Number(marker.getAttribute("cy"))).toBeLessThan(100);
  });
}
it("keeps the full scale when no exclusion is declared, and honors trace-specific windows", () => {
  const excluded = solventTrace("standard", "standard");
  const included = { ...solventTrace("sample"), integrationOffRegions: [] };
  const { rerender } = render(<GcOverlayPlot {...plotProps} traces={[excluded, included]} normalization="raw" />);
  expect(Number(document.querySelector('circle[aria-label^="sample,"]')!.getAttribute("cy"))).toBeGreaterThan(350);
  rerender(<GcOverlayPlot {...plotProps} hidden={["sample"]} traces={[excluded, included]} normalization="raw" />);
  expect(Number(document.querySelector('circle[aria-label^="standard,"]')!.getAttribute("cy"))).toBeLessThan(100);
});
it("places the alignment control beside the zoom tools and marks landmark picking distinctly", () => {
  const onAlign = vi.fn(),
    traces = [trace("standard", "standard"), trace("Sample A")];
  const { rerender } = render(
    <GcOverlayPlot
      {...plotProps}
      traces={traces}
      normalization="raw"
      onAlign={onAlign}
    />
  );
  const align = screen.getByTestId("gc-rt-align-standard");
  expect(align).toBeVisible();
  // Beside the zoom tools, in the same action row.
  expect(align.parentElement).toBe(
    screen.getByRole("button", { name: "Zoom back" }).parentElement,
  );
  fireEvent.click(align);
  expect(onAlign).toHaveBeenCalledOnce();
  rerender(
    <GcOverlayPlot
      {...plotProps}
      traces={traces}
      normalization="raw"
      onAlign={onAlign}
      picking={{ sampleId: "Sample A", label: "Sample A", pairs:[{standardPeak:null,samplePeak:null}], nextPairIndex:0 }}
    />,
  );
  expect(screen.getByTestId("gc-rt-picking-note")).toHaveTextContent(
    /Select a standard peak/,
  );
  expect(
    document
      .querySelector("section.gc-overlay")!
      .getAttribute("data-picking"),
  ).toBe("Sample A");
  // The other trace cannot take the standard landmark slot.
  plotProps.onFocus.mockClear();
  fireEvent.click(document.querySelector('circle[aria-label^="Sample A,"]')!);
  expect(plotProps.onFocus).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('circle[aria-label^="standard,"]')!);
  expect(plotProps.onFocus).toHaveBeenCalledWith({sampleId:"standard", peak:1});
});
it("picks the expected trace at an overlapping apex using screen-pixel tolerance and keeps a drag as zoom", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  const traces = [trace("std","standard"), trace("one"), trace("two")];
  const onFocus = vi.fn(), onWindow = vi.fn();
  const renderPlot = (standardPeak: number | null) => <GcOverlayPlot {...plotProps} traces={traces}
    normalization="raw" hidden={["std"]} onFocus={onFocus} onWindow={onWindow}
    picking={{sampleId:"one",label:"Sample A",pairs:[{standardPeak,samplePeak:null}],nextPairIndex:0}}/>;
  const {rerender} = render(renderPlot(null));
  const svg = screen.getByRole("group", {name:/overlaid GC traces/});
  const matrix = {a:.5,b:0,c:0,d:.5,e:50,f:75};
  Object.defineProperty(svg,"getScreenCTM",{value:()=>matrix});
  const marker = document.querySelector('circle[aria-label^="std,"]')!;
  const point = {clientX:Number(marker.getAttribute("cx")) * matrix.a + matrix.e + 8,
    clientY:Number(marker.getAttribute("cy")) * matrix.d + matrix.f, button:0};
  fireEvent.pointerMove(svg,point);
  expect(screen.getByTestId("gc-rt-picking-note")).toHaveTextContent(/Standard peak 1 · 1 min/);
  fireEvent.pointerDown(svg,point);fireEvent.pointerUp(svg,point);
  expect(onFocus).toHaveBeenLastCalledWith({sampleId:"std",peak:1});
  rerender(renderPlot(1));
  expect(marker).toHaveAttribute("aria-pressed","true");
  fireEvent.pointerMove(svg,point);
  expect(screen.getByTestId("gc-rt-picking-note")).toHaveTextContent(/Sample peak 1 · 1 min/);
  fireEvent.pointerDown(svg,point);fireEvent.pointerUp(svg,point);
  expect(onFocus).toHaveBeenLastCalledWith({sampleId:"one",peak:1});
  fireEvent.pointerDown(svg,point);
  fireEvent.pointerUp(svg,{...point,clientX:point.clientX+60});
  expect(onWindow).toHaveBeenCalledTimes(1);
  expect(onFocus).toHaveBeenCalledTimes(2);
});
it("highlights the sample that the second click will pick when another trace is slightly closer", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  const standard = trace("std", "standard"), sample = trace("egg");
  sample.peaks[0]!.rt_min += .02;
  const onFocus = vi.fn();
  render(<GcOverlayPlot {...plotProps} traces={[standard, sample]} normalization="raw" onFocus={onFocus}
    picking={{sampleId:"egg",label:"Egg",pairs:[{standardPeak:1,samplePeak:null}],nextPairIndex:0}} />);
  const svg = screen.getByRole("group", {name:/overlaid GC traces/});
  Object.defineProperty(svg, "getScreenCTM", {value:()=>({a:1,b:0,c:0,d:1,e:0,f:0})});
  const standardMarker = document.querySelector('circle[aria-label^="std,"]')!;
  const point = {clientX:Number(standardMarker.getAttribute("cx")),clientY:Number(standardMarker.getAttribute("cy")),button:0};
  fireEvent.pointerMove(svg,point);
  expect(screen.getByTestId("gc-rt-picking-note")).toHaveTextContent("Sample peak 1");
  fireEvent.pointerDown(svg,point);
  fireEvent.pointerUp(svg,point);
  expect(onFocus).toHaveBeenCalledWith({sampleId:"egg",peak:1});
});
it("applies the retained alignment to the render and reports it without rewriting measured peak RTs", () => {
  const traces = [trace("standard", "standard"), trace("Sample A")];
  const { rerender } = render(
    <GcOverlayPlot {...plotProps} traces={traces} normalization="raw" />
  );
  expect(screen.queryByText(/retention alignment applied/)).toBeNull();
  const samplePeakCx = () =>
    Number(
      document
        .querySelector('circle[aria-label^="Sample A,"]')!
        .getAttribute("cx"),
    );
  const plainSampleCx = samplePeakCx();
  rerender(
    <GcOverlayPlot
      {...plotProps}
      traces={traces}
      normalization="raw"
      alignments={{ standard: { slope: 2, intercept: 0 } }}
      alignmentCaption="reference alignment driven by Sample A"
    />
  );
  // The caption reports the alignment; it is absent for the identity case.
  expect(
    screen.getByText(
      /retention alignment applied; measured retention times unchanged/,
    )
  ).toBeVisible();
  // The overlay names the sample whose alignment drives the reference drawing.
  expect(
    screen.getByText(/reference alignment driven by Sample A/),
  ).toBeVisible();
  // Measured peak retention times are never rewritten, even though the marker
  // is now drawn through the alignment.
  expect(
    document.querySelector('circle[aria-label^="standard,"]')
  ).toHaveAttribute("aria-label", expect.stringContaining("1 min"));
  // The non-identity transform reaches the render: the aligned standard now
  // spans the shared axis, so the unaligned sample's peak is drawn elsewhere.
  expect(samplePeakCx()).not.toBe(plainSampleCx);
});
it("reads each trace's measured signal at a hovered position through its own inverse transform", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  // The standard is stretched (slope 2) onto a sample that stays measured. The
  // shared axis is driven by the aligned standard ([0,4]); at displayed ~1.9
  // min the inverse maps the standard back to ~0.95 (its peak, 20 pA) while
  // the unaligned sample reads ~1.9 (its edge, 4 pA).
  const traces = [trace("standard", "standard"), trace("Sample A")];
  render(
    <GcOverlayPlot
      {...plotProps}
      traces={traces}
      normalization="raw"
      alignments={{ standard: { slope: 2, intercept: 0 } }}
    />
  );
  const plot = screen.getByRole("img");
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    width: 1040,
    height: 420,
  } as DOMRect);
  fireEvent.pointerMove(plot, { clientX: 520 });
  expect(screen.getByText(/standard: 20 pA/)).toBeVisible();
  expect(screen.getByText(/Sample A: 4 pA/)).toBeVisible();
});
it("moves exclusion shading with display shifts and can inspect a zoom entirely inside an off window", () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  render(<GcOverlayPlot {...plotProps} traces={[solventTrace("sample")]} shifts={{sample: 1}} normalization="raw" />);
  const plot = screen.getByRole("img");
  vi.spyOn(plot, "getBoundingClientRect").mockReturnValue({ left: 0, width: 1040 } as DOMRect);
  const band = screen.getByTestId("gc-overlay-excluded-0");
  expect(Number(band.getAttribute("x"))).toBeCloseTo(306, 0);
  // Display range 3.5–6.5 min contains only excluded samples.
  fireEvent.pointerDown(plot, {button: 0, clientX: 365.5});
  fireEvent.pointerUp(plot, {clientX: 722.5});
  expect(screen.getByText(/Scale fitted to the excluded region/)).toBeVisible();
  expect(screen.getByTestId("gc-overlay-trace-sample").getAttribute("d")).not.toMatch(/NaN|Infinity/);
});
it("draws the measured standard reference only when toggled, without moving any measured drawing", () => {
  const traces = [trace("standard", "standard"), trace("Sample A")];
  const original = structuredClone(traces);
  const { rerender } = render(
    <GcOverlayPlot {...plotProps} traces={traces} normalization="raw" alignments={{ standard: { slope: 0.9, intercept: 1 } }} />,
  );
  expect(screen.queryByTestId("gc-overlay-measured-reference")).toBeNull();
  const sampleBefore = screen.getByTestId("gc-overlay-trace-Sample A").getAttribute("d");
  rerender(
    <GcOverlayPlot {...plotProps} traces={traces} normalization="raw" alignments={{ standard: { slope: 0.9, intercept: 1 } }} measuredReference />,
  );
  const ghost = screen.getByTestId("gc-overlay-measured-reference");
  const standard = screen.getByTestId("gc-overlay-trace-standard");
  // The ghost sits at the measured (identity) position; the aligned standard drawing differs from it.
  expect(ghost.getAttribute("d")).not.toBe(standard.getAttribute("d"));
  expect(ghost.getAttribute("d")).toMatch(/^M/);
  // Toggling only adds drawing; the measured sample trace and input traces stay unchanged.
  expect(screen.getByTestId("gc-overlay-trace-Sample A").getAttribute("d")).toBe(sampleBefore);
  expect(traces).toEqual(original);
});

it("shows the standard label and outlines only its resolved, visible sample peaks", () => {
  const traces = [trace("std", "standard"), trace("one"), trace("two"), trace("three")];
  const matches = [
    {standardPeak: 1, sampleId: "one", samplePeak: 1},
    {standardPeak: 1, sampleId: "two", samplePeak: 1},
    {standardPeak: 1, sampleId: "three", samplePeak: null},
  ];
  const props = {...plotProps, traces, matches, hidden: ["two"], normalization: "raw" as const};
  const {rerender} = render(<GcOverlayPlot {...props} standardLabels={new Map([[1, "C6:0 caproate"]])} />);
  const standard = document.querySelector('circle[aria-label^="std,"]')!;
  fireEvent.focus(standard);
  expect(screen.getByRole("tooltip")).toHaveTextContent("C6:0 caproate");
  expect(standard.querySelector("title")).toHaveTextContent("C6:0 caproate");
  expect(Array.from(document.querySelectorAll("[data-matched-peak]"), m => m.getAttribute("data-matched-peak"))).toEqual(["one:1"]);
  rerender(<GcOverlayPlot {...props} hidden={[]} picking={{
    sampleId:"one", label:"one", pairs:[{standardPeak:1, samplePeak:null}], nextPairIndex:0,
  }} />);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Standard peak 1");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent("caproate");
  fireEvent.blur(standard);
  expect(screen.queryByRole("tooltip")).toBeNull();
  const rings = Array.from(document.querySelectorAll("[data-matched-peak] circle:first-child"));
  expect(rings).toHaveLength(2);
  expect(rings[0]!.getAttribute("r")).not.toBe(rings[1]!.getAttribute("r"));
});
