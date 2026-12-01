import {Menu} from './GcMenu';
import { useMemo, useRef, useState } from "react";
import type { GcWorkingTrace } from "./types";
import { numberText, sampleColor } from "./types";
export interface PeakFocus {
  sampleId: string;
  peak: number;
}
const width = 1040,
  defaultHeight = 420,
  pad = { left: 68, right: 20, top: 20, bottom: 46 },
  plotWidth = width - pad.left - pad.right;
export function GcOverlayPlot({
  traces,
  single = false,
  hidden,
  normalization,
  shifts,
  colors = {},
  focus,
  onFocus,
  onVisibility,
  onNormalization,
  onWindow,
}: {
  traces: GcWorkingTrace[];
  single?: boolean;
  hidden: string[];
  normalization: "raw" | "normalized";
  shifts: Record<string, number>;
  colors?: Record<string, string>;
  focus: PeakFocus | null;
  onFocus: (focus: PeakFocus | null) => void;
  onVisibility: (ids: string[]) => void;
  onNormalization: (mode: "raw" | "normalized") => void;
  onWindow: (window: [number, number] | null) => void;
}) {
  const height = single ? 300 : defaultHeight,
    plotHeight = height - pad.top - pad.bottom;
  const svg = useRef<SVGSVGElement>(null),
    drag = useRef<number | null>(null),
    [band, setBand] = useState<[number, number] | null>(null),
    [zoom, setZoom] = useState<Array<[number, number]>>([]),
    [includeExcluded, setIncludeExcluded] = useState(false),
    [hover, setHover] = useState<number | null>(null),
    [emphasis, setEmphasis] = useState<string | null>(null);
  const visible = traces.filter((t) => !hidden.includes(t.id)),
    valid = visible.filter((t) => t.timeMin.length),
    shift = (id: string) => shifts[id] ?? 0;
  const full: [number, number] = valid.length
    ? [
        Math.min(...valid.map((t) => t.t0Min + shift(t.id))),
        Math.max(...valid.map((t) => t.tEndMin + shift(t.id))),
      ]
    : [0, 1];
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
    [traces, hidden.join("|"), normalization, includeExcluded],
  );
  const { yRange, excludedOnly } = useMemo(() => {
    let low = normalization === "normalized" ? 0 : Infinity,
      high = normalization === "normalized" ? 100 : -Infinity;
    let allLow = Infinity, allHigh = -Infinity, included = 0;
    for (const { trace, signal } of scaled)
      for (let i = 0; i < trace.timeMin.length; i++)
        if (
          trace.timeMin[i]! + shift(trace.id) >= min &&
          trace.timeMin[i]! + shift(trace.id) <= max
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
  }, [scaled, min, max, JSON.stringify(shifts), normalization, includeExcluded]);
  const x = (time: number) =>
      pad.left + ((time - min) / (max - min)) * plotWidth,
    y = (signal: number) =>
      pad.top +
      plotHeight -
      ((signal - yRange[0]!) / Math.max(yRange[1]! - yRange[0]!, 1e-12)) *
        plotHeight;
  const timeAt = (clientX: number) => {
    const box = svg.current!.getBoundingClientRect();
    return (
      min +
      Math.max(
        0,
        Math.min(
          1,
          (((clientX - box.left) / Math.max(box.width, 1)) * width - pad.left) /
            plotWidth,
        ),
      ) *
        (max - min)
    );
  };
  const changeZoom = (next: Array<[number, number]>) => {
    setZoom(next);
    onWindow(next.at(-1) ?? null);
  };
  const nearest = (axis: number[], time: number) => {
    let lo = 0,
      hi = axis.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (axis[mid]! < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const paths = useMemo(
    () =>
      scaled.map(({ trace, signal }) => ({
        trace,
        signal,
        path: trace.timeMin
          .map((time, i) => {
            const t = time + shift(trace.id);
            return t >= min && t <= max
              ? `${i && trace.timeMin[i - 1]! + shift(trace.id) >= min ? "L" : "M"}${x(t).toFixed(2)},${y(signal[i]!).toFixed(2)}`
              : "";
          })
          .filter(Boolean)
          .join(" "),
      })),
    [scaled, min, max, yRange, JSON.stringify(shifts)],
  );
  const regions = new Map<string, {start: number; end: number; labels: string[]}>();
  for (const trace of visible) {
    for (const region of trace.integrationOffRegions ?? []) {
      const start = Math.max(min, region.startMin + shift(trace.id));
      const end = Math.min(max, region.endMin === null ? trace.tEndMin + shift(trace.id) : region.endMin + shift(trace.id));
      if (end <= start) continue;
      const key = `${start}:${end}`, existing = regions.get(key);
      if (existing) existing.labels.push(trace.label);
      else regions.set(key, {start, end, labels: [trace.label]});
    }
  }
  return (
    <section
      className="gc-overlay"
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
          </p>
        </div>
        <div className="gc-visual__actions">
          <button
            type="button"
            disabled={!zoom.length}
            onClick={() => changeZoom(zoom.slice(0, -1))}
          >
            Zoom back
          </button>
          <button
            type="button"
            disabled={!zoom.length}
            onClick={() => changeZoom([])}
          >
            Reset zoom
          </button>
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
                  checked={!hidden.includes(trace.id)}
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
      <svg
        ref={svg}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${single ? "GC standard chromatogram" : `${visible.length} overlaid GC traces`}, ${normalization === "raw" ? "pA" : "normalized signal"} versus retention time in minutes`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Escape") changeZoom([]);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          drag.current = timeAt(e.clientX);
          setBand([drag.current, drag.current]);
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const time = timeAt(e.clientX);
          setHover(time);
          if (drag.current !== null) setBand([drag.current, time]);
        }}
        onPointerUp={(e) => {
          if (drag.current !== null) {
            const end = timeAt(e.clientX),
              start = drag.current;
            drag.current = null;
            setBand(null);
            if (Math.abs(end - start) > (max - min) * 0.005)
              changeZoom([
                ...zoom,
                [Math.min(start, end), Math.max(start, end)],
              ]);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
          setBand(null);
        }}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <clipPath id="gc-overlay-clip">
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
        <g clipPath="url(#gc-overlay-clip)">
          {[...regions.values()].map((region, index) => <rect
            key={`${region.start}:${region.end}`} data-testid={`gc-overlay-excluded-${index}`}
            className="gc-overlay__excluded" x={x(region.start)} y={pad.top}
            width={x(region.end) - x(region.start)} height={plotHeight}
          ><title>{region.labels.join(', ')} · integration off · {numberText(region.start)}–{numberText(region.end)} min (display)</title></rect>)}
          {paths.map(({ trace, path, signal }) => (
            <g
              key={trace.id}
              opacity={
                (emphasis ?? focus?.sampleId) &&
                (emphasis ?? focus?.sampleId) !== trace.id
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
              {(trace.peaks ?? [])
                .filter(
                  (p) =>
                    p.rt_min + shift(trace.id) >= min &&
                    p.rt_min + shift(trace.id) <= max,
                )
                .map((peak) => {
                  const selected =
                      focus?.sampleId === trace.id && focus.peak === peak.peak,
                    index = nearest(trace.timeMin, peak.rt_min);
                  return (
                    <circle
                      key={peak.peak}
                      role="button"
                      tabIndex={0}
                      aria-label={`${trace.label}, peak ${peak.peak}, ${numberText(peak.rt_min)} min, area ${numberText(peak.area_pa_min)} pA·min`}
                      cx={x(peak.rt_min + shift(trace.id))}
                      cy={y(signal[index] ?? 0)}
                      r={selected ? 6 : 3.2}
                      fill={selected ? color(trace) : "var(--bg-primary,#fff)"}
                      stroke={color(trace)}
                      strokeWidth={selected ? 2.5 : 1.5}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        onFocus({ sampleId: trace.id, peak: peak.peak })
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onFocus({ sampleId: trace.id, peak: peak.peak });
                        }
                      }}
                    >
                      <title>
                        {trace.label} · {numberText(peak.rt_min)} min ·{" "}
                        {numberText(peak.area_pa_min)} pA·min
                        {peak.saturated ? " · saturated" : ""}
                      </title>
                    </circle>
                  );
                })}
            </g>
          ))}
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
      <div className="gc-overlay__readout" role="status">
        {hover === null ? (
          <span>
            Drag across the plot to zoom all traces together. Select a peak or a
            table value to inspect it.
          </span>
        ) : (
          <>
            <strong>{numberText(hover)} min</strong>
            {valid.map((trace) => {
              const i = nearest(trace.timeMin, hover - shift(trace.id));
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
