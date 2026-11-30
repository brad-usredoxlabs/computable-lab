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
