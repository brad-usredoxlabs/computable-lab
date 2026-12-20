import {Menu} from './GcMenu';
import { useLayoutEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { GcBaselineViewMode, GcWorkingEvidence, GcWorkingTrace } from "./types";
import { baselineViewSeries, numberText, sampleColor } from "./types";
export interface PeakFocus {
  sampleId: string;
  peak: number;
}
export interface LandmarkPair {
  standardPeak: number | null;
  samplePeak: number | null;
}
type MatchWindow = {sampleId: string; standardRt: number; expectedRt: number; tolerance: number};
type ZoomStack = Array<[number, number]>;
const width = 1040,
  defaultHeight = 420,
  pad = { left: 68, right: 20, top: 20, bottom: 46 },
  plotWidth = width - pad.left - pad.right;
function tooltipPosition(svg: SVGSVGElement | null, cx: number, cy: number): CSSProperties {
  const transform = svg?.getScreenCTM?.();
  if (!svg || !transform) return {top: 8, right: 8};
  const box = svg.getBoundingClientRect();
  const x = transform.a * cx + transform.c * cy + transform.e - box.left;
  const y = transform.b * cx + transform.d * cy + transform.f - box.top;
  const right = x <= box.width / 2;
  return {
    ...(right ? {left: x + 12} : {right: box.width - x + 12}),
    ...(y < box.height / 2 ? {top: y + 8} : {bottom: box.height - y + 8}),
    maxWidth: Math.min(340, (right ? box.width - x : x) - 16),
  };
}

export function GcOverlayPlot({
  traces,
  single = false,
  locateWindow,
  hidden,
  normalization,
  shifts,
  alignments = {},
  alignmentCaption,
  measuredReference = false,
  colors = {},
  focus,
  onFocus,
  onVisibility,
  onNormalization,
  onWindow,
  onAlign,
  onMatch,
  matchControls,
  matchWindow = null,
  standardLabels,
  matches,
  onResetAdjustment,
  undoAlignment,
  canResetAdjustment,
  baselineView = null,
  onBaseline,
  picking = null,
}: {
  traces: GcWorkingTrace[];
  single?: boolean;
  locateWindow?: [number, number] | null;
  hidden: string[];
  normalization: "raw" | "normalized";
  shifts: Record<string, number>;
  /** Reversible per-trace retention alignment (standard minutes → displayed
   * minutes), composed with the display shift. Measured data is never moved;
   * only the projected drawing changes. */
  alignments?: Record<string, { slope: number; intercept: number }>;
  /** Names the sample whose alignment drives the single reference overlay
   * when several aligned samples exist, so the drawing is never anonymous. */
  alignmentCaption?: string;
  /** Draws the standard trace at its measured retention times (identity
   * mapping, no alignment or display shift) beside the aligned drawing, so
   * the original reference stays visible. Purely additive drawing. */
  measuredReference?: boolean;
  colors?: Record<string, string>;
  focus: PeakFocus | null;
  onFocus: (focus: PeakFocus | null) => void;
  onVisibility: (ids: string[]) => void;
  onNormalization: (mode: "raw" | "normalized") => void;
  onWindow: (window: [number, number] | null) => void;
  /** Opens the retention-time alignment flow; rendered beside the zoom
   * tools so the scientist finds it next to the viewing controls. */
  onAlign?: () => void;
  onMatch?: (() => void) | undefined;
  matchControls?: ReactNode;
  matchWindow?: MatchWindow | null;
  standardLabels?: ReadonlyMap<number, string>;
  matches?: GcWorkingEvidence["matches"] | undefined;
  onResetAdjustment?: () => void;
  undoAlignment?: { sample: string; pending: boolean; onUndo: () => void } | undefined;
  canResetAdjustment?: boolean;
  /** Saved-baseline overlay for one sample: the dashed baseline (or, in the
   * corrected view, its residual reference) drawn beside the original signal
   * on that sample's native grid. Views without a saved baseline degrade to
   * no overlay — never a fabricated zero line. */
  baselineView?: { sampleId: string; mode: GcBaselineViewMode } | null;
  /** Opens the saved-baseline panel; rendered as a toolbar toggle when set. */
  onBaseline?: () => void;
  /** Active landmark-picking mode. Peak clicks pair alignment anchors
   * instead of inspecting peaks, and the mode is visibly distinct from
   * drag-to-zoom. `pairs`/`nextPairIndex` drive the match-pairing flow; an
   * alignment preview picks without pairs and keeps peak focus available on
   * the sample and standard traces. */
  picking?: { mode?: "match"; sampleId: string; label: string; pairs?: LandmarkPair[]; nextPairIndex?: number } | null;
}) {
  const clipId = useId();
  const height = single ? 300 : defaultHeight,
    plotHeight = height - pad.top - pad.bottom;
  const svg = useRef<SVGSVGElement>(null),
    drag = useRef<{time: number; x: number; y: number} | null>(null),
    [hoverPeak, setHoverPeak] = useState<PeakFocus | null>(null),
    [band, setBand] = useState<[number, number] | null>(null),
    [normalZoom, setNormalZoom] = useState<ZoomStack>([]),
    [reviewZoom, setReviewZoom] = useState<{window: MatchWindow; stack: ZoomStack} | null>(null),
    [includeExcluded, setIncludeExcluded] = useState(false),
    [hover, setHover] = useState<number | null>(null),
    [emphasis, setEmphasis] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!locateWindow) return;
    setNormalZoom(stack => {
      const previous = stack.at(-1);
      return previous?.[0] === locateWindow[0] && previous[1] === locateWindow[1]
        ? stack : [...stack, locateWindow];
    });
    svg.current?.focus({preventScroll: true});
    svg.current?.scrollIntoView?.({block: "center", inline: "nearest"});
  }, [locateWindow]);
  const neededForPicking = (trace: GcWorkingTrace) => !!picking && (trace.role === "standard" || trace.id === picking.sampleId);
  const visible = traces.filter(t => neededForPicking(t) || !hidden.includes(t.id)),
    valid = visible.filter((t) => t.timeMin.length),
    alignmentKey = JSON.stringify(alignments),
    /** Displayed time for a measured time on one trace: alignment first,
     * then the display shift. Identity when neither is declared. */
    map = (id: string, time: number) => {
      const a = alignments[id];
      return (a ? a.slope * time + a.intercept : time) + (shifts[id] ?? 0);
    },
    /** Exact inverse of `map`, used to read measured signals at a hovered
     * displayed time. */
    unmap = (id: string, displayed: number) => {
      const a = alignments[id],
        shifted = displayed - (shifts[id] ?? 0);
      return a ? (shifted - a.intercept) / a.slope : shifted;
    };
  const full: [number, number] = valid.length
    ? [
        Math.min(...valid.map((t) => map(t.id, t.t0Min))),
        Math.max(...valid.map((t) => map(t.id, t.tEndMin))),
      ]
    : [0, 1];
  const standard = traces.find(t => t.role === "standard");
  const expectedX = matchWindow && map(matchWindow.sampleId, matchWindow.expectedRt);
  let zoom = normalZoom;
  if (matchWindow && expectedX !== null && standard) {
    const standardX = map(standard.id, matchWindow.standardRt);
    const margin = Math.max(0.5, 3 * matchWindow.tolerance);
    zoom = reviewZoom?.window === matchWindow ? reviewZoom.stack :
      [[Math.min(standardX, expectedX) - margin, Math.max(standardX, expectedX) + margin]];
  }
  const setZoom = (stack: ZoomStack) => {
    if (matchWindow) setReviewZoom({window: matchWindow, stack});
    else setNormalZoom(stack);
  };
  const range = zoom.at(-1) ?? full,
    min = range[0],
    max = Math.max(range[1], min + 0.001);
  const color = (trace: GcWorkingTrace) =>
    trace.role === "standard"
      ? "var(--text-primary,#273241)"
      : (colors[trace.id] ?? sampleColor(trace.id));
  const excluded = (trace: GcWorkingTrace, time: number) =>
    !includeExcluded && (trace.integrationOffRegions ?? []).some(
      (region) => time >= region.startMin && (region.endMin === null || time < region.endMin),
    );
  const hasExclusions = visible.some(trace => trace.integrationOffRegions?.length);
  const scaled = useMemo(
    () =>
      visible.map((trace) => {
        let low = Infinity,
          high = -Infinity;
        for (let i = 0; i < trace.signalPa.length; i++) {
          if (excluded(trace, trace.timeMin[i]!)) continue;
          low = Math.min(low, trace.signalPa[i]!);
          high = Math.max(high, trace.signalPa[i]!);
        }
        // A zoom wholly inside an off window can still inspect the raw signal.
        if (!Number.isFinite(low)) {
          for (const y of trace.signalPa) {
            low = Math.min(low, y);
            high = Math.max(high, y);
          }
        }
        return {
          trace,
          signal:
            normalization === "raw"
              ? trace.signalPa
              : trace.signalPa.map(
                  (y) => (100 * (y - low)) / Math.max(high - low, 1e-12),
                ),
        };
      }),
    [traces, hidden.join("|"), normalization, includeExcluded, picking?.sampleId],
  );
  const { yRange, excludedOnly } = useMemo(() => {
    let low = normalization === "normalized" ? 0 : Infinity,
      high = normalization === "normalized" ? 100 : -Infinity;
    let allLow = Infinity, allHigh = -Infinity, included = 0;
    for (const { trace, signal } of scaled)
      for (let i = 0; i < trace.timeMin.length; i++)
        if (
          map(trace.id, trace.timeMin[i]!) >= min &&
          map(trace.id, trace.timeMin[i]!) <= max
        ) {
          allLow = Math.min(allLow, signal[i]!);
          allHigh = Math.max(allHigh, signal[i]!);
          if (excluded(trace, trace.timeMin[i]!)) continue;
          included++;
          low = Math.min(low, signal[i]!);
          high = Math.max(high, signal[i]!);
        }
    const excludedOnly = !included && Number.isFinite(allLow);
    if (excludedOnly) { low = allLow; high = allHigh; }
    if (!Number.isFinite(low) || !Number.isFinite(high)) return {yRange: [0, 1], excludedOnly};
    const span = Math.max(high - low, 1);
    return {yRange: [low - span * 0.04, high + span * 0.08], excludedOnly};
  }, [scaled, min, max, JSON.stringify(shifts), alignmentKey, normalization, includeExcluded]);
  const x = (time: number) =>
      pad.left + ((time - min) / (max - min)) * plotWidth,
    y = (signal: number) =>
      pad.top +
      plotHeight -
      ((signal - yRange[0]!) / Math.max(yRange[1]! - yRange[0]!, 1e-12)) *
        plotHeight;
  const timeAt = (clientX: number) => {
    const matrix = svg.current?.getScreenCTM?.();
    const box = svg.current!.getBoundingClientRect();
    const plotX = matrix ? (clientX - matrix.e) / matrix.a
      : (clientX - box.left) * width / Math.max(box.width, 1);
    const fraction = Math.max(0, Math.min(1, (plotX - pad.left) / plotWidth));
    return min + fraction * (max - min);
  };
  const displayedWindow = zoom.at(-1);
  const referenceShift = standard ? shifts[standard.id] ?? 0 : 0;
  const windowKey = displayedWindow ? JSON.stringify([displayedWindow, alignmentKey, referenceShift]) : null;
  const lastWindow = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (lastWindow.current === windowKey) return;
    lastWindow.current = windowKey;
    onWindow(displayedWindow ?? null);
  }, [windowKey, displayedWindow, onWindow]);
  const nearest = (axis: number[], time: number) => {
    let lo = 0,
      hi = axis.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (axis[mid]! < time) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && time - axis[lo - 1]! < axis[lo]! - time) return lo - 1;
    return lo;
  };
  const paths = useMemo(
    () =>
      scaled.map(({ trace, signal }) => ({
        trace,
        signal,
        path: trace.timeMin
          .map((time, i) => {
            const t = map(trace.id, time);
            return t >= min && t <= max
              ? `${i && map(trace.id, trace.timeMin[i - 1]!) >= min ? "L" : "M"}${x(t).toFixed(2)},${y(signal[i]!).toFixed(2)}`
              : "";
          })
          .filter(Boolean)
          .join(" "),
      })),
    [scaled, min, max, yRange, JSON.stringify(shifts), alignmentKey],
  );
  // The saved-baseline overlay for the declared sample, on that sample's
  // native grid. Only the raw (pA) display carries the baseline's units; the
  // per-trace normalized view would misrepresent them, and a view without a
  // saved baseline draws nothing rather than a fabricated zero line.
  const baselineOverlay = useMemo(() => {
    if (!baselineView || normalization !== "raw") return null;
    const trace = visible.find((t) => t.id === baselineView.sampleId);
    if (!trace) return null;
    const secondary = baselineViewSeries(trace, baselineView.mode).secondary;
    if (!secondary?.length) return null;
    const path = trace.timeMin
      .map((time, i) => {
        const t = map(trace.id, time);
        return t >= min && t <= max && i < secondary.length
          ? `${i && map(trace.id, trace.timeMin[i - 1]!) >= min ? "L" : "M"}${x(t).toFixed(2)},${y(secondary[i]!).toFixed(2)}`
          : "";
      })
      .filter(Boolean)
      .join(" ");
    return path ? { traceId: trace.id, path } : null;
  }, [baselineView, normalization, visible, min, max, yRange, JSON.stringify(shifts), alignmentKey]);
  // Use the same apex coordinates for drawing and picking. Test proximity in
  // screen pixels so a small marker on a narrow plot is still easy to select.
  const markers = useMemo(() => paths.flatMap(({trace, signal}) =>
    (trace.peaks ?? []).flatMap(peak => {
      const time = map(trace.id, peak.rt_min);
      if (!signal.length || time < min || time > max) return [];
      // During cell review the signal for the previous zoom can still be on screen.
      if (matchWindow && (peak.rt_min < trace.timeMin[0]! || peak.rt_min > trace.timeMin.at(-1)!)) return [];
      return [{trace, peak, cx: x(time), cy: y(signal[nearest(trace.timeMin, peak.rt_min)] ?? 0)}];
    })), [paths, matchWindow]);
  const nextPair = picking?.pairs?.[picking.nextPairIndex ?? 0];
  const pickStandard = nextPair?.standardPeak === null;
  const expectedTrace = nextPair && (pickStandard ? traces.find(t => t.role === "standard") : traces.find(t => t.id === picking?.sampleId));
  const anchorIndex = (trace: GcWorkingTrace, peak: number) => neededForPicking(trace) && picking?.pairs
    ? picking.pairs.findIndex(p => (trace.role === "standard" ? p.standardPeak : p.samplePeak) === peak) : -1;
  // Pair-less picking (an alignment preview) keeps focus available on the
  // traces the preview names; pairing flows restrict clicks to the expected
  // trace and never to an already-anchored peak.
  const eligible = (trace: GcWorkingTrace, peak: number) =>
    (expectedTrace ? trace.id === expectedTrace.id : neededForPicking(trace)) && anchorIndex(trace, peak) === -1;
  const nearPeak = (clientX: number, clientY: number) => {
    const matrix = svg.current?.getScreenCTM?.();
    if (!matrix) return null;
    let best: PeakFocus | null = null, distance = 15;

    for (const {trace, peak, cx, cy} of markers) {
      if (picking && !eligible(trace, peak.peak)) continue;
      const dx = matrix.a * cx + matrix.c * cy + matrix.e - clientX;
      const dy = matrix.b * cx + matrix.d * cy + matrix.f - clientY;
      const d = Math.hypot(dx, dy);
      if (d < distance) {
        distance = d;
        best = {sampleId: trace.id, peak: peak.peak};
      }
    }
    return best;
  };
  const emphasizedTrace = emphasis ?? focus?.sampleId;
  const located = single && focus ? markers.find(m => m.trace.id === focus.sampleId && m.peak.peak === focus.peak) : undefined;
  const hovered = markers.find(m => hoverPeak?.sampleId === m.trace.id && hoverPeak.peak === m.peak.peak);
  const hoveredStandard = hovered?.trace.role === "standard" ? hovered : undefined;
  const compoundName = hoveredStandard && standardLabels?.get(hoveredStandard.peak.peak);
  const selectedReference = hoveredStandard?.peak.peak ?? nextPair?.standardPeak ??
    (picking?.mode === "match" ? picking.pairs?.[0]?.standardPeak : null);
  const matchedPeaks = new Map(matches?.filter(m => m.standardPeak === selectedReference && m.samplePeak !== null)
    .map(m => [m.sampleId, m.samplePeak]));
  const matchedMarkers = matchedPeaks.size ? markers.filter(m =>
    m.trace.role === "sample" && matchedPeaks.get(m.trace.id) === m.peak.peak) : [];
  const tooltipId = clipId + "-peak-info";
  const matchedTraces = hoveredStandard ? traces.filter(t => matchedPeaks.has(t.id)) : [];
  // The standard at its measured position: identity mapping, never aligned
  // or shifted. Empty when the standard trace is hidden or the toggle is off.
  const referencePath = useMemo(() => {
    if (!measuredReference) return null;
    const entry = scaled.find((s) => s.trace.role === "standard");
    if (!entry) return null;
    const { trace, signal } = entry;
    return trace.timeMin
      .map((time, i) =>
        time >= min && time <= max
          ? `${i && trace.timeMin[i - 1]! >= min ? "L" : "M"}${x(time).toFixed(2)},${y(signal[i]!).toFixed(2)}`
          : "",
      )
      .filter(Boolean)
      .join(" ");
  }, [measuredReference, scaled, min, max, yRange]);
  const regions = new Map<string, {start: number; end: number; labels: string[]}>();
  for (const trace of visible) {
    for (const region of trace.integrationOffRegions ?? []) {
      const start = Math.max(min, map(trace.id, region.startMin));
      const end = Math.min(max, region.endMin === null ? map(trace.id, trace.tEndMin) : map(trace.id, region.endMin));
      if (end <= start) continue;
      const key = `${start}:${end}`, existing = regions.get(key);
      if (existing) existing.labels.push(trace.label);
      else regions.set(key, {start, end, labels: [trace.label]});
    }
  }
  return (
    <section
      className={"gc-overlay" + (picking ? " gc-overlay--picking" : "")}
      data-picking={picking ? picking.sampleId : undefined}
      aria-label={single ? "Standard chromatogram" : "Overlaid chromatograms"}
    >
      <header>
        <div>
          <h2>{single ? "Chromatogram" : "Chromatograms"}</h2>
          <p>
            {normalization === "raw"
              ? "Shared signal scale · pA"
              : "Each trace scaled from its minimum to maximum · display only"}{" "}
            · retention time (min)
            {Object.values(shifts).some((v) => v !== 0) &&
              " · display shifts applied; measured retention times unchanged"}
            {Object.values(alignments).some((a) => a.slope !== 1 || a.intercept !== 0) &&
              " · retention alignment applied; measured retention times unchanged"}
            {alignmentCaption && ` · ${alignmentCaption}`}
            {measuredReference &&
              " · measured standard reference shown (original, unaligned)"}
          </p>
        </div>
        <div className="gc-visual__actions">
          {onAlign && (
            <button
              type="button"
              data-testid="gc-rt-align-standard"
              disabled={!!picking}
              onClick={onAlign}
            >
              Align standard to sample
            </button>
          )}
          {onMatch && <button type="button" disabled={picking?.mode === "match"} onClick={onMatch}>Match peaks</button>}
          {undoAlignment && (
            <button type="button" disabled={undoAlignment.pending} onClick={undoAlignment.onUndo}
              title={`Undo the last applied alignment for ${undoAlignment.sample}`}>
              Undo realignment
            </button>
          )}
          {onResetAdjustment && <button type="button" disabled={!canResetAdjustment} onClick={onResetAdjustment}>
            Reset adjustment
          </button>}
          <button
            type="button"
            disabled={!zoom.length}
            onClick={() => setZoom(zoom.slice(0, -1))}
          >
            Zoom back
          </button>
          <button
            type="button"
            disabled={!zoom.length}
            onClick={() => setZoom([])}
          >
            Reset zoom
          </button>
          {onBaseline && (
            <button
              type="button"
              data-testid="gc-overlay-baseline-toggle"
              title="Show the saved integration baseline"
              onClick={onBaseline}
            >
              Baseline
            </button>
          )}
          {(!single || hasExclusions) && (
            <Menu label="Chromatogram options">
              {!single && <>
                <button
                  type="button"
                  onClick={() =>
                    onNormalization(
                      normalization === "raw" ? "normalized" : "raw",
                    )
                  }
                >
                  {normalization === "raw"
                    ? "Normalize trace heights"
                    : "Show measured signal (pA)"}
                </button>
                <button type="button" onClick={() => onVisibility([])}>
                  Show all traces
                </button>
              </>}
              {hasExclusions && <button type="button" onClick={() => setIncludeExcluded(!includeExcluded)}>
                {includeExcluded ? "Fit peaks outside excluded regions" : "Include excluded regions in scale"}
              </button>}
            </Menu>
          )}
        </div>
      </header>
      {!single && (
        <ul className="gc-overlay__legend" aria-label="Trace legend">
          {traces.map((trace) => (
            <li
              key={trace.id}
              onMouseEnter={() => setEmphasis(trace.id)}
              onMouseLeave={() => setEmphasis(null)}
            >
              <label>
                <input
                  type="checkbox"
                  disabled={neededForPicking(trace)}
                  checked={neededForPicking(trace) || !hidden.includes(trace.id)}
                  onChange={(e) =>
                    onVisibility(
                      e.target.checked
                        ? hidden.filter((id) => id !== trace.id)
                        : [...hidden, trace.id],
                    )
                  }
                />
                <span
                  className="gc-swatch"
                  style={{
                    background: color(trace),
                    borderTop:
                      trace.role === "standard"
                        ? "2px dashed currentColor"
                        : undefined,
                  }}
                />
                {trace.label}
                {trace.raw && <small>raw</small>}
              </label>
              <button
                type="button"
                aria-label={"Isolate " + trace.label}
                title="Show only this trace"
                onClick={() =>
                  onVisibility(
                    traces.filter((t) => t.id !== trace.id).map((t) => t.id),
                  )
                }
              >
                Only
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasExclusions && <p className="gc-overlay__exclusion-note">
        {includeExcluded ? "Full signal sets the height scale." : excludedOnly
          ? "Scale fitted to the excluded region for inspection."
          : "Excluded regions omitted from height scaling."} Shaded signal is retained; display only.
      </p>}
      {matchControls}
      {picking && picking.mode !== "match" && <div className="gc-overlay__picking" role="status" data-testid="gc-rt-picking-note">
        <strong>{picking.label}</strong>
        <span>{!picking.pairs ? "Select the peaks that anchor the alignment on the highlighted traces." :
          !nextPair ? "Both pairs selected. Review and apply the alignment below." :
          <>{`Pair ${(picking.nextPairIndex ?? 0) + 1} of 2 · `}
            {pickStandard ? (picking.nextPairIndex === 1 ? "Select a second standard peak away from the first." : "Select a standard peak.") : `Standard peak ${nextPair.standardPeak} selected. Select the matching sample peak.`}
            {!expectedTrace?.peaks.length && ` No measured ${pickStandard ? "standard" : "sample"} peaks are available yet.`}
          </>}</span>
        <span className="gc-overlay__picking-hover">{hovered && <>{hovered.trace.role === "standard" ? "Standard" : "Sample"} peak {hovered.peak.peak} · {numberText(hovered.peak.rt_min)} min{compoundName && ` · ${compoundName}`}</>}</span>
      </div>}
      <div className="gc-overlay__plot">
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${height}`}
        role={picking ? "group" : "img"}
        aria-label={`${single ? "GC standard chromatogram" : `${visible.length} overlaid GC traces`}, ${normalization === "raw" ? "pA" : "normalized signal"} versus retention time in minutes`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Escape") setZoom([]);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const start = timeAt(e.clientX);
          drag.current = {time: start, x: e.clientX, y: e.clientY};
          setBand([start, start]);
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const time = timeAt(e.clientX);
          setHover(time);
          if (!drag.current) setHoverPeak(nearPeak(e.clientX, e.clientY));
          if (drag.current !== null) setBand([drag.current.time, time]);
        }}
        onPointerUp={(e) => {
          if (drag.current !== null) {
            const end = timeAt(e.clientX),
              start = drag.current.time,
              moved = Math.hypot(e.clientX - drag.current.x, e.clientY - drag.current.y);
            drag.current = null;
            setBand(null);
            if (picking && moved < 5) {
              const hit = nearPeak(e.clientX, e.clientY);
              if (hit) onFocus(hit);
              setHoverPeak(null);
            } else if (Math.abs(end - start) > (max - min) * 0.005)
              setZoom([
                ...zoom,
                [Math.min(start, end), Math.max(start, end)],
              ]);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
          setBand(null);
        }}
        onPointerLeave={() => { setHover(null); setHoverPeak(null); }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect
              x={pad.left}
              y={pad.top}
              width={plotWidth}
              height={plotHeight}
            />
          </clipPath>
        </defs>
        {Array.from({ length: 6 }, (_, i) => {
          const val = yRange[0]! + ((yRange[1]! - yRange[0]!) * i) / 5;
          return (
            <g key={i} className="gc-overlay__grid">
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y(val)}
                y2={y(val)}
              />
              <text x={pad.left - 8} y={y(val) + 4} textAnchor="end">
                {numberText(val, 1)}
              </text>
            </g>
          );
        })}
        {Array.from({ length: 9 }, (_, i) => {
          const val = min + ((max - min) * i) / 8;
          return (
            <g key={i} className="gc-overlay__grid">
              <line
                x1={x(val)}
                x2={x(val)}
                y1={pad.top}
                y2={height - pad.bottom}
              />
              <text x={x(val)} y={height - pad.bottom + 21} textAnchor="middle">
                {numberText(val, 3)}
              </text>
            </g>
          );
        })}
        <text x={width / 2} y={height - 5} textAnchor="middle">
          Retention time (min)
        </text>
        <text
          transform={`translate(16 ${height / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {normalization === "raw" ? "FID signal (pA)" : "Relative signal (%)"}
        </text>
        <g clipPath={`url(#${clipId})`}>
          {matchWindow && expectedX !== null && <rect className="gc-overlay__match-window" data-testid="gc-match-window"
            pointerEvents="none" x={x(expectedX - matchWindow.tolerance)} y={pad.top}
            width={x(expectedX + matchWindow.tolerance) - x(expectedX - matchWindow.tolerance)} height={plotHeight}>
            <title>Matching window in the selected sample</title>
          </rect>}
          {[...regions.values()].map((region, index) => <rect
            key={`${region.start}:${region.end}`} data-testid={`gc-overlay-excluded-${index}`}
            className="gc-overlay__excluded" x={x(region.start)} y={pad.top}
            width={x(region.end) - x(region.start)} height={plotHeight}
          ><title>{region.labels.join(', ')} · integration off · {numberText(region.start)}–{numberText(region.end)} min (display)</title></rect>)}
          {referencePath && (
            <path
              data-testid="gc-overlay-measured-reference"
              d={referencePath}
              fill="none"
              stroke="var(--text-muted,#7d8794)"
              strokeWidth={1.1}
              strokeDasharray="2 5"
              opacity={0.75}
              vectorEffect="non-scaling-stroke"
            >
              <title>
                Standard at measured retention times (original reference)
              </title>
            </path>
          )}
          {baselineOverlay && (
            <path
              data-testid={"gc-overlay-baseline-" + baselineOverlay.traceId}
              d={baselineOverlay.path}
              fill="none"
              stroke="var(--text-muted,#7d8794)"
              strokeWidth={1.2}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            >
              <title>Saved integration baseline</title>
            </path>
          )}
          {paths.map(({ trace, path }) => (
            <g
              key={trace.id}
              opacity={
                picking ? (trace.id === expectedTrace?.id ? 1 : neededForPicking(trace) ? 0.72 : 0.16) : emphasizedTrace &&
                emphasizedTrace !== trace.id
                  ? 0.24
                  : 1
              }
            >
              <path
                data-testid={"gc-overlay-trace-" + trace.id}
                d={path}
                fill="none"
                stroke={color(trace)}
                strokeWidth={emphasis === trace.id ? 2.4 : 1.4}
                strokeDasharray={trace.role === "standard" ? "7 4" : undefined}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
          {located && <line aria-hidden="true" pointerEvents="none"
            x1={located.cx} x2={located.cx} y1={pad.top} y2={height - pad.bottom}
            stroke="currentColor" strokeDasharray="4 3" />}
          {markers.map(({trace, peak, cx, cy}) => {
            const index = anchorIndex(trace, peak.peak);
            const locked = index >= 0;
            const enabled = !picking || eligible(trace,peak.peak);
            const lit = hovered?.trace === trace && hovered.peak === peak;
            const name = trace.role === "standard" ? standardLabels?.get(peak.peak) : undefined;
            const selected = locked || lit || (!picking && focus?.sampleId === trace.id && focus.peak === peak.peak);
            const dimmed = picking ? !enabled && !locked : emphasizedTrace && emphasizedTrace !== trace.id;
            const pick = () => {
              if (enabled) onFocus({sampleId: trace.id, peak: peak.peak});
            };
            return <circle key={trace.id + ":" + peak.peak}
              role="button" tabIndex={enabled ? 0 : -1} aria-disabled={!enabled}
              pointerEvents={picking && !enabled ? "none" : undefined}
              aria-pressed={picking ? locked : undefined}
              aria-label={`${trace.label}, peak ${peak.peak}, ${numberText(peak.rt_min)} min, area ${numberText(peak.area_pa_min)} pA·min${name ? `, ${name}` : ""}`}
              aria-describedby={lit && trace.role === "standard" ? tooltipId : undefined}
              cx={cx} cy={cy} r={selected ? 6 : picking && enabled ? 4.5 : 3.2}
              opacity={dimmed ? 0.24 : 1}
              fill={selected || (picking && enabled) ? color(trace) : "var(--bg-primary,#fff)"}
              stroke={picking && enabled ? "var(--gc-accent,#2f81f7)" : color(trace)} strokeWidth={selected ? 2.5 : 1.5}
              onPointerDown={e => { if (!picking) e.stopPropagation(); }}
              onClick={e => { if (!picking || e.detail === 0) pick(); }}
              onFocus={() => { if (enabled) setHoverPeak({sampleId:trace.id,peak:peak.peak}); }}
              onBlur={() => setHoverPeak(null)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}
            ><title>{name && `${name} · `}{trace.label} · {numberText(peak.rt_min)} min · {numberText(peak.area_pa_min)} pA·min{peak.saturated ? " · saturated" : ""}</title></circle>;
          })}
          {matchedMarkers.map(({trace, peak, cx, cy}, index) => {
            // Concentric rings keep coincident matched apices distinguishable.
            const overlaps = matchedMarkers.slice(0, index).filter(m => Math.hypot(m.cx - cx, m.cy - cy) < 6);
            const radius = 11 + 5 * Math.min(overlaps.length, 4);
            return (
              <g key={trace.id} data-matched-peak={`${trace.id}:${peak.peak}`} className="gc-overlay__matched"
                pointerEvents="none" aria-hidden="true">
                <circle cx={cx} cy={cy} r={radius} stroke="var(--bg-primary, white)" strokeWidth={5} />
                <circle cx={cx} cy={cy} r={radius} stroke={color(trace)} strokeWidth={3} strokeDasharray="5 2" />
              </g>
            );
          })}
          {picking && markers.map(({trace,peak,cx,cy}) => {
            const index = anchorIndex(trace,peak.peak), locked = index >= 0;
            if (!locked && !(eligible(trace, peak.peak) && hovered?.trace === trace && hovered.peak === peak)) return null;
            return <g key={trace.id + ":" + peak.peak} pointerEvents="none" aria-hidden="true"
              className="gc-overlay__landmark" data-landmark={locked ? "selected" : "hover"}>
              <circle cx={cx} cy={cy} r={locked ? 9 : 10} fill="none"/>
              {locked && <text x={cx + 11} y={cy + (trace.role === "standard" ? -8 : 16)}>{trace.role === "standard" ? "Std" : "Sample"} {picking.mode === "match" ? peak.peak : index + 1}</text>}
            </g>;
          })}
          {hover !== null && (
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={pad.top}
              y2={height - pad.bottom}
              className="gc-overlay__cursor"
            />
          )}
          {band && (
            <rect
              x={x(Math.min(...band))}
              y={pad.top}
              width={Math.abs(x(band[1]) - x(band[0]))}
              height={plotHeight}
              fill="#60a5fa33"
            />
          )}
        </g>
      </svg>
      {hoveredStandard && (
        <div role="tooltip" id={tooltipId} className="gc-overlay__peak-tooltip"
          style={tooltipPosition(svg.current, hoveredStandard.cx, hoveredStandard.cy)}>
          <strong>{compoundName ?? `Standard peak ${hoveredStandard.peak.peak}`}</strong>
          <span>{compoundName && `Standard peak ${hoveredStandard.peak.peak} · `}{numberText(hoveredStandard.peak.rt_min)} min</span>
          {matchedTraces.slice(0, 4).map(t =>
            <span key={t.id}><i className="gc-swatch" style={{background: color(t)}} /> {t.label} · peak {matchedPeaks.get(t.id)}</span>
          )}
          {matchedTraces.length > 4 && <span>+{matchedTraces.length - 4} more matched samples</span>}
        </div>
      )}
      </div>
      <div className="gc-overlay__readout" role="status">
        {located && <strong className="gc-overlay__located">
          Peak {located.peak.peak} · {standardLabels?.get(located.peak.peak) ?? "Unassigned"} · {numberText(located.peak.rt_min)} min
        </strong>}
        {hover === null ? (
          <span>
            Drag across the plot to zoom all traces together. Select a peak or a
            table value to inspect it.
          </span>
        ) : (
          <>
            <strong>{numberText(hover)} min</strong>
            {valid.map((trace) => {
              const i = nearest(trace.timeMin, unmap(trace.id, hover));
              return (
                <span key={trace.id} style={{ borderColor: color(trace) }}>
                  {trace.label}: {numberText(trace.signalPa[i])} pA
                </span>
              );
            })}
          </>
        )}
      </div>
      {!valid.length && (
        <p role="status">
          {traces.length
            ? "Reading acquisition traces…"
            : "Choose samples and Analyze to view their chromatograms."}
        </p>
      )}
    </section>
  );
}
