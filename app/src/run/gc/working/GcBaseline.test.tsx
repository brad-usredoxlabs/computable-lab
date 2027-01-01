import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GcBaselinePanel, baselinePreviewKey, interpolateSeries } from "./GcBaseline";
import { GcOverlayPlot } from "./GcOverlayPlot";
import { baselineViewSeries, integratedAreaAbove, type GcWorkingTrace } from "./types";

afterEach(cleanup);

const ramp = Array.from({ length: 41 }, (_, i) => i); // 0..40 min
const baselineAt = (t: number) => 100 + 2 * t;
const peakAt = (t: number) =>
  t === 20 ? 500 : 0; // a one-sample planted peak at 20 min
const savedTrace = (
  id: string,
  over: Partial<GcWorkingTrace> = {},
): GcWorkingTrace => ({
  id,
  label: id,
  role: "sample",
  timeMin: ramp,
  signalPa: ramp.map((t) => baselineAt(t) + peakAt(t)),
  baseline: ramp.map(baselineAt),
  t0Min: 0,
  tEndMin: 40,
  sourceSampleCount: 41,
  representation: "full-resolution",
  peaks: [{ peak: 1, rt_min: 20, area_pa_min: 500, height_pa: 500 }],
  ...over,
});
const legacyTrace = (id: string) =>
  savedTrace(id, {
    baseline: undefined,
    baselineUnavailable:
      "The saved integration's signal artifact does not carry a baseline estimate.",
  });

describe("baseline view math shared with the server", () => {
  it("the corrected view is the signed residual on the shared grid", () => {
    const trace = savedTrace("EGG3");
    const view = baselineViewSeries(trace, "corrected");
    expect(view.primary[20]).toBe(500); // exactly the planted peak
    expect(view.primary[10]).toBe(0);
    expect(view.secondary).toEqual(trace.baseline);
  });
  it("a legacy record degrades to the original with an explanation, never a zero baseline", () => {
    const view = baselineViewSeries(legacyTrace("EGG1"), "original-plus-baseline");
    expect(view.mode).toBe("original");
    expect(view.secondary).toBeUndefined();
    expect(view.reason).toMatch(/does not carry a baseline/);
  });
  it("integrated area uses the engine's max(signal − baseline, 0) semantics", () => {
    const trace = savedTrace("EGG3");
    // One-sample spike of 500 pA at 1 min spacing: two half-trapezoids of
    // 250 pA·min each = 500 pA·min total.
    expect(integratedAreaAbove(trace.timeMin, trace.signalPa, trace.baseline!)).toBeCloseTo(500, 6);
  });
});

describe("preview helpers", () => {
  it("the cache key is deterministic and settings-sensitive", () => {
    expect(baselinePreviewKey("EGG3", "arpls", { lam: 1 })).toBe(
      baselinePreviewKey("EGG3", "arpls", { lam: 1 }),
    );
    expect(baselinePreviewKey("EGG3", "arpls", { lam: 1 })).not.toBe(
      baselinePreviewKey("EGG3", "arpls", { lam: 2 }),
    );
    expect(baselinePreviewKey("EGG3", "arpls", { lam: 1 })).not.toBe(
      baselinePreviewKey("EGG1", "arpls", { lam: 1 }),
    );
  });
  it("display interpolation aligns a fit onto the evidence grid", () => {
    const values = interpolateSeries([0, 2, 4], [0, 10, 20], [1, 3, 5, -1]);
    expect(values).toEqual([5, 15, 20, 0]); // clamped at both ends
  });
});

const registry = {
  version: 1,
  library: { name: "pybaselines", pin: "1.2.1" },
  methods: {
    arpls: {
      label: "arPLS",
      params: {
        lam: { kind: "number" as const, unit: "signal-units-squared", default: 100000, minimum: 0, maximum: 1e12 },
      },
    },
    snip: { label: "SNIP", params: {} },
  },
};
const fitResult = (method: string) => ({
  ok: true as const,
  fit: {
    method,
    baseline: ramp.map(baselineAt),
    residual: ramp.map((t) => peakAt(t)),
    library: "pybaselines==1.2.1",
    effectiveParams: {},
    fitDiagnostics: [],
    nativeSpacingMin: 1,
    sampleCount: 41,
    fitSampleCount: 41,
    reproducibility: "exact-from-recipe",
  },
});

function renderPanel(overrides: Partial<Parameters<typeof GcBaselinePanel>[0]> = {}) {
  const props = {
    traces: [savedTrace("EGG1"), savedTrace("EGG3"), legacyTrace("EGG2")],
    sampleIds: ["EGG1", "EGG2", "EGG3"],
    selectedSampleId: "EGG3",
    onSelectSample: vi.fn(),
    mode: "original-plus-baseline" as const,
    onMode: vi.fn(),
    onClose: vi.fn(),
    sources: {
      EGG1: { deviceId: "d", directoryKey: "k/EGG1" },
      EGG3: { deviceId: "d", directoryKey: "k/EGG3" },
    },
    fetchRegistry: async () => registry,
    runPreview: vi.fn(async () => fitResult("arpls")),
    ...overrides,
  };
  render(<GcBaselinePanel {...props} />);
  return props;
}

describe("baseline inspection panel", () => {
  it("offers the three views and a sample selector; views never fetch", async () => {
    const props = renderPanel();
    await waitFor(() => expect(screen.getByTestId("gc-baseline-method")).toBeInTheDocument());
    // Switching samples and views issues no preview calls at all.
    fireEvent.change(screen.getByTestId("gc-baseline-sample"), { target: { value: "EGG1" } });
    fireEvent.click(screen.getByTestId("gc-baseline-view-corrected"));
    expect(props.onSelectSample).toHaveBeenCalledWith("EGG1");
    expect(props.onMode).toHaveBeenCalledWith("corrected");
    expect(props.runPreview).not.toHaveBeenCalled();
  });
  it("a missing saved baseline is explained, and the original stands", async () => {
    renderPanel({ selectedSampleId: "EGG2" });
    await waitFor(() => expect(screen.getByTestId("gc-baseline-unavailable")).toBeInTheDocument());
    expect(screen.getByTestId("gc-baseline-unavailable").textContent).toMatch(
      /does not carry a baseline estimate/,
    );
  });
  it("the method chooser starts at arPLS and exposes the declared parameters", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByTestId("gc-baseline-method")).toBeInTheDocument());
    expect(screen.getByTestId("gc-baseline-method")).toHaveValue("arpls");
    expect(screen.getByTestId("gc-baseline-library-pin").textContent).toMatch(/pinned at 1.2.1/);
    expect(screen.getByTestId("gc-baseline-param-lam")).toBeInTheDocument();
  });
  it("a preview runs once; the cached candidate is shown without requeueing a fit", async () => {
    const props = renderPanel();
    await waitFor(() => expect(screen.getByTestId("gc-baseline-preview-run")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    await waitFor(() => expect(screen.getByTestId("gc-baseline-preview-result")).toBeInTheDocument());
    expect(props.runPreview).toHaveBeenCalledTimes(1);
    // Same candidate again: cached, zero new requests.
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    expect(props.runPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("gc-baseline-area-current").textContent).not.toBe("—");
    expect(screen.getByTestId("gc-baseline-area-preview").textContent).not.toBe("—");
  });
  it("a superseded preview response is ignored, never merged", async () => {
    const pending: Array<(value: ReturnType<typeof fitResult>) => void> = [];
    const runPreview = vi.fn(
      (): Promise<ReturnType<typeof fitResult>> =>
        new Promise((resolve) => {
          pending.push(resolve as (value: ReturnType<typeof fitResult>) => void);
        }),
    );
    const props = renderPanel({ runPreview });
    await waitFor(() => expect(screen.getByTestId("gc-baseline-preview-run")).toBeInTheDocument());
    // First preview, then change the method so the second candidate differs.
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    fireEvent.change(screen.getByTestId("gc-baseline-method"), { target: { value: "snip" } });
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    expect(props.runPreview).toHaveBeenCalledTimes(2);
    // The FIRST response lands last — it must be ignored as superseded.
    pending[0]!(fitResult("arpls"));
    pending[1]!(fitResult("snip"));
    await waitFor(() => expect(screen.getByTestId("gc-baseline-preview-result")).toBeInTheDocument());
    expect(screen.getByTestId("gc-baseline-preview-result").textContent).toMatch(/snip/);
  });
  it("a sample without an acquisition folder source explains itself instead of guessing", async () => {
    renderPanel({ selectedSampleId: "EGG2", sources: {} });
    await waitFor(() =>
      expect(screen.getByTestId("gc-baseline-preview-no-source")).toBeInTheDocument(),
    );
  });
  it("applies only a previewed candidate, reports the candidate table, discards and undoes (M3)", async () => {
    const onApply = vi.fn(
        async (
          _input: {
            sampleIds: string[];
            method: string;
            params: Record<string, unknown>;
          },
        ) => {},
      ),
      onUndo = vi.fn(async (_sampleIds: string[]) => {});
    renderPanel({
      onApply,
      onUndo,
      matchedAreas: { EGG3: 1000 },
      appliedChanges: {
        EGG3: {
          method: "arpls",
          libraryVersion: "1.2.1",
          appliedAt: "2024-03-15T00:00:00.000Z",
          candidateKey: "CAND-1",
        },
      },
    });
    await waitFor(() =>
      expect(screen.getByTestId("gc-baseline-preview-run")).toBeInTheDocument(),
    );
    // The candidate table reports the applied state and an empty preview scope.
    expect(screen.getByTestId("gc-baseline-candidate-EGG3").textContent).toContain(
      "arpls @ 1.2.1",
    );
    expect(screen.getByTestId("gc-baseline-candidate-summary").textContent).toContain(
      "n = 0 / N = 1",
    );
    // Apply is refused until this candidate has been previewed (reviewed first).
    expect(screen.getByTestId("gc-baseline-apply-this")).toBeDisabled();
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    await waitFor(() =>
      expect(screen.getByTestId("gc-baseline-preview-result")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("gc-baseline-apply-this")).not.toBeDisabled();
    // One previewed sample in scope: n = 1, and the planted 500 pA·min spike
    // over a 1000 pA·min matched area is exactly 50%.
    expect(screen.getByTestId("gc-baseline-candidate-summary").textContent).toContain(
      "n = 1 / N = 1",
    );
    expect(screen.getByTestId("gc-baseline-candidate-EGG3").textContent).toContain("50%");
    fireEvent.click(screen.getByTestId("gc-baseline-apply-this"));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    expect(onApply.mock.calls[0]![0]).toMatchObject({
      sampleIds: ["EGG3"],
      method: "arpls",
    });
    // Discard clears the shown result (and its cached candidate).
    fireEvent.click(screen.getByTestId("gc-baseline-discard-preview"));
    expect(screen.queryByTestId("gc-baseline-preview-result")).toBeNull();
    expect(screen.getByTestId("gc-baseline-apply-this")).toBeDisabled();
    // Undo is offered for the sample carrying an applied change and is exact.
    expect(screen.getByTestId("gc-baseline-applied-list").textContent).toContain("CAND-1");
    fireEvent.click(screen.getByTestId("gc-baseline-undo"));
    await waitFor(() => expect(onUndo).toHaveBeenCalledTimes(1));
    expect(onUndo).toHaveBeenCalledWith(["EGG3"]);
  });
  it("multi-sample apply uses the checked scope and reports n/N honestly", async () => {
    const onApply = vi.fn(
      async (
        _input: {
          sampleIds: string[];
          method: string;
          params: Record<string, unknown>;
        },
      ) => {},
    );
    renderPanel({ onApply });
    await waitFor(() =>
      expect(screen.getByTestId("gc-baseline-preview-run")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("gc-baseline-scope-EGG1"));
    expect(screen.getByTestId("gc-baseline-apply-scope").textContent).toContain("(1)");
    // Only the selected sample has a previewed fit: EGG1 contributes "—".
    expect(screen.getByTestId("gc-baseline-candidate-summary").textContent).toContain(
      "n = 0 / N = 1",
    );
    fireEvent.click(screen.getByTestId("gc-baseline-preview-run"));
    await waitFor(() =>
      expect(screen.getByTestId("gc-baseline-preview-result")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId("gc-baseline-apply-scope"));
    await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    expect(onApply.mock.calls[0]![0]).toMatchObject({ sampleIds: ["EGG1"], method: "arpls" });
  });
});

describe("overlay plot baseline drawing is additive", () => {
  const plotProps = {
    hidden: [] as string[],
    normalization: "raw" as const,
    shifts: {},
    focus: null,
    onFocus: vi.fn(),
    onVisibility: vi.fn(),
    onNormalization: vi.fn(),
    onWindow: vi.fn(),
  };
  it("draws the dashed saved baseline beside the original signal", () => {
    render(
      <GcOverlayPlot
        {...plotProps}
        traces={[savedTrace("EGG3")]}
        baselineView={{ sampleId: "EGG3", mode: "original-plus-baseline" }}
      />,
    );
    expect(screen.getByTestId("gc-overlay-baseline-EGG3")).toBeInTheDocument();
    expect(screen.getByTestId("gc-overlay-trace-EGG3")).toBeInTheDocument();
  });
  it("the corrected view draws the residual for the selected sample only", () => {
    render(
      <GcOverlayPlot
        {...plotProps}
        traces={[savedTrace("EGG3"), savedTrace("EGG1")]}
        baselineView={{ sampleId: "EGG3", mode: "corrected" }}
      />,
    );
    expect(screen.getByTestId("gc-overlay-baseline-EGG3")).toBeInTheDocument();
    // No baseline drawing for the non-selected sample.
    expect(screen.queryByTestId("gc-overlay-baseline-EGG1")).toBeNull();
  });
  it("a trace without a saved baseline draws no baseline line", () => {
    render(
      <GcOverlayPlot
        {...plotProps}
        traces={[legacyTrace("EGG2")]}
        baselineView={{ sampleId: "EGG2", mode: "original-plus-baseline" }}
      />,
    );
    expect(screen.queryByTestId("gc-overlay-baseline-EGG2")).toBeNull();
  });
});