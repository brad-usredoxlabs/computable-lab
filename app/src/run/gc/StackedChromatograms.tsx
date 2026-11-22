/**
 * StackedChromatograms — the standard and the sample in ONE figure.
 *
 * Both traces share a single x scale and a single zoom (one drag zooms both),
 * so a peak at 14.29 min in the standard sits exactly above the same time in
 * the sample. Each panel keeps its OWN y scale (the standard's peaks are much
 * taller than a minor sample constituent) and that is stated in the header.
 *
 * One header, two panels, no separator beyond a hairline.
 */
import { useMemo, useRef, useState } from 'react'
import type { ChromatogramPeak, SolventExclusion } from './ChromatogramCanvas'

export interface StackedTrace {
  label: string
  timeMin: number[]
  signalPa: number[]
  t0Min: number
  tEndMin: number
  /** Detected peaks drawn as markers. */
  peaks?: ChromatogramPeak[]
  /** Optional display label per peak number (e.g. the matched compound). */
  peakLabels?: Record<number, string>
}

interface StackedChromatogramsProps {
  standard: StackedTrace
  sample: StackedTrace
  solventExclusions: SolventExclusion[]
  height?: number
}

const VIEW_W = 920
const PAD_L = 64
const PAD_R = 18
const PAD_T = 24
const PAD_B = 34
const GAP = 8
const PLOT_W = VIEW_W - PAD_L - PAD_R

interface Bounds {
  loY: number
  hiY: number
}

function boundsFor(
  timeMin: number[],
  signalPa: number[],
  minX: number,
  maxX: number,
  exclusions: SolventExclusion[],
): Bounds {
  const excluded = (t: number) => exclusions.some((ex) => t >= ex.startMin && t <= ex.endMin)
  let lo = Infinity
  let hi = -Infinity
  let loAll = Infinity
  let hiAll = -Infinity
  for (let i = 0; i < timeMin.length; i++) {
    const t = timeMin[i]!
    if (t < minX || t > maxX) continue
    const y = signalPa[i]!
    if (y < loAll) loAll = y
    if (y > hiAll) hiAll = y
    if (!excluded(t)) {
      if (y < lo) lo = y
      if (y > hi) hi = y
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = Number.isFinite(loAll) ? loAll : 0
    hi = Number.isFinite(hiAll) ? hiAll : 100
  }
  const span = Math.max(hi - lo, 1)
  return { loY: lo - span * 0.05, hiY: hi + span * 0.08 }
}

function pathFor(
  timeMin: number[],
  signalPa: number[],
  minX: number,
  maxX: number,
  bounds: Bounds,
  top: number,
  height: number,
): string {
  const toX = (t: number) => PAD_L + ((t - minX) / Math.max(maxX - minX, 1e-6)) * PLOT_W
  const toY = (y: number) => {
    const clamped = Math.min(Math.max(y, bounds.loY), bounds.hiY)
    return top + height - ((clamped - bounds.loY) / Math.max(bounds.hiY - bounds.loY, 1e-6)) * height
  }
  const parts: string[] = []
  let started = false
  for (let i = 0; i < timeMin.length; i++) {
    const t = timeMin[i]!
    if (t < minX || t > maxX) continue
    const command = started ? 'L' : 'M'
    parts.push(`${command}${toX(t).toFixed(1)},${toY(signalPa[i]!).toFixed(1)}`)
    started = true
  }
  return parts.join(' ')
}

export function StackedChromatograms({ standard, sample, solventExclusions, height = 430 }: StackedChromatogramsProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [zoomStack, setZoomStack] = useState<Array<[number, number]>>([])
  const [dragStart, setDragStart] = useState<number | null>(null)
  const [dragCurrent, setDragCurrent] = useState<number | null>(null)
  // Hover tooltip: which peak is under the cursor, and where to draw the box.
  const [hover, setHover] = useState<{ panel: 'standard' | 'sample'; peak: ChromatogramPeak; left: number; top: number } | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)

  const baseMin = Math.min(standard.t0Min, sample.t0Min)
  const baseMax = Math.max(standard.tEndMin, sample.tEndMin)
  const xRange = zoomStack.length > 0 ? zoomStack[zoomStack.length - 1]! : null
  const minX = xRange ? xRange[0] : baseMin
  const maxX = xRange ? xRange[1] : Math.max(baseMax, baseMin + 1)
  const isZoomed = zoomStack.length > 0

  const panelH = Math.max(90, (height - PAD_T - PAD_B - GAP) / 2)
  const topStandard = PAD_T
  const topSample = PAD_T + panelH + GAP

  const standardBounds = useMemo(
    () => boundsFor(standard.timeMin, standard.signalPa, minX, maxX, solventExclusions),
    [standard.timeMin, standard.signalPa, minX, maxX, solventExclusions],
  )
  const sampleBounds = useMemo(
    () => boundsFor(sample.timeMin, sample.signalPa, minX, maxX, solventExclusions),
    [sample.timeMin, sample.signalPa, minX, maxX, solventExclusions],
  )
  const standardPath = useMemo(
    () => pathFor(standard.timeMin, standard.signalPa, minX, maxX, standardBounds, topStandard, panelH),
    [standard.timeMin, standard.signalPa, minX, maxX, standardBounds, topStandard, panelH],
  )
  const samplePath = useMemo(
    () => pathFor(sample.timeMin, sample.signalPa, minX, maxX, sampleBounds, topSample, panelH),
    [sample.timeMin, sample.signalPa, minX, maxX, sampleBounds, topSample, panelH],
  )

  const toX = (t: number) => PAD_L + ((t - minX) / Math.max(maxX - minX, 1e-6)) * PLOT_W
  const toStandardY = (y: number) => {
    const clamped = Math.min(Math.max(y, standardBounds.loY), standardBounds.hiY)
    return topStandard + panelH - ((clamped - standardBounds.loY) / Math.max(standardBounds.hiY - standardBounds.loY, 1e-6)) * panelH
  }
  const toSampleY = (y: number) => {
    const clamped = Math.min(Math.max(y, sampleBounds.loY), sampleBounds.hiY)
    return topSample + panelH - ((clamped - sampleBounds.loY) / Math.max(sampleBounds.hiY - sampleBounds.loY, 1e-6)) * panelH
  }

  const clientXToMin = (clientX: number): number => {
    const svg = svgRef.current
    if (!svg) return minX
    const rect = svg.getBoundingClientRect()
    const frac = Math.min(Math.max((clientX - rect.left) / Math.max(rect.width, 1), 0), 1)
    const svgX = frac * VIEW_W
    const plotFrac = Math.min(Math.max((svgX - PAD_L) / PLOT_W, 0), 1)
    return minX + plotFrac * (maxX - minX)
  }

  const xTicks = useMemo(() => {
    const count = 8
    return Array.from({ length: count + 1 }, (_, i) => minX + ((maxX - minX) * i) / count)
  }, [minX, maxX])

  const apexOf = (trace: StackedTrace, peak: ChromatogramPeak): number => {
    let lo = 0
    let hi = trace.timeMin.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (trace.timeMin[mid]! < peak.rtMin) lo = mid + 1
      else hi = mid
    }
    return trace.signalPa[lo] ?? 0
  }
  const markersFor = (trace: StackedTrace) =>
    (trace.peaks ?? [])
      .filter((peak) => peak.rtMin >= minX && peak.rtMin <= maxX)
      .map((peak) => ({ peak, apexY: apexOf(trace, peak) }))
  const standardMarkers = useMemo(() => markersFor(standard), [standard, minX, maxX])
  const sampleMarkers = useMemo(() => markersFor(sample), [sample, minX, maxX])

  /** The peak under the cursor (within a few pixels), with tooltip placement. */
  const updateHover = (event: React.MouseEvent<SVGSVGElement>) => {
    const box = boxRef.current
    if (!box) return
    const rect = box.getBoundingClientRect()
    const svgY = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * height
    const panel: 'standard' | 'sample' = svgY < topSample - GAP / 2 ? 'standard' : 'sample'
    const trace = panel === 'standard' ? standard : sample
    const time = clientXToMin(event.clientX)
    // A hover target is a few screen pixels, converted to minutes.
    const toleranceMin = (10 / PLOT_W) * (maxX - minX)
    const nearest = (trace.peaks ?? [])
      .filter((peak) => Math.abs(peak.rtMin - time) <= Math.max(toleranceMin, 0.02))
      .sort((a, b) => Math.abs(a.rtMin - time) - Math.abs(b.rtMin - time))[0]
    if (!nearest) { setHover(null); return }
    setHover({ panel, peak: nearest, left: event.clientX - rect.left + 14, top: event.clientY - rect.top + 12 })
  }

  const yTicks = (bounds: Bounds, top: number) =>
    [0, 0.5, 1].map((fraction) => ({ y: top + panelH * (1 - fraction), value: bounds.loY + (bounds.hiY - bounds.loY) * fraction }))

  const dragBand =
    dragStart !== null && dragCurrent !== null
      ? { x: toX(Math.min(dragStart, dragCurrent)), w: Math.abs(toX(dragCurrent) - toX(dragStart)) }
      : null

  return (
    <div className="gc-stack" data-testid="gc-stack" ref={boxRef} style={{ position: 'relative' }}>
      <div className="gc-stack__bar">
        <span className="gc-stack__title">
          <strong>{standard.label}</strong> (top) · <strong>{sample.label}</strong> (bottom)
        </span>
        <button type="button" data-testid="gc-stack-zoom-back" disabled={!isZoomed} onClick={() => setZoomStack((stack) => stack.slice(0, -1))}>Zoom back</button>
        <button type="button" data-testid="gc-stack-zoom-reset" disabled={!isZoomed} onClick={() => setZoomStack([])}>Reset view</button>
        <span className="gc-workflow__hint" style={{ marginLeft: 'auto', marginBottom: 0 }}>
          {minX.toFixed(2)}–{maxX.toFixed(2)} min · shared time axis · each panel has its own pA scale
        </span>
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${height}`}
        className="gc-stack__svg"
        tabIndex={0}
        data-testid="gc-stack-svg"
        onMouseDown={(event) => {
          const t = clientXToMin(event.clientX)
          setDragStart(t)
          setDragCurrent(t)
        }}
        onMouseMove={(event) => {
          if (dragStart !== null) {
            setDragCurrent(clientXToMin(event.clientX))
            return
          }
          updateHover(event)
        }}
        onMouseUp={() => {
          if (dragStart !== null && dragCurrent !== null && Math.abs(dragCurrent - dragStart) >= 0.05) {
            setZoomStack((stack) => [...stack, [Math.min(dragStart, dragCurrent), Math.max(dragStart, dragCurrent)]])
          }
          setDragStart(null)
          setDragCurrent(null)
        }}
        onMouseLeave={() => { setDragStart(null); setDragCurrent(null); setHover(null) }}
        onDoubleClick={() => setZoomStack([])}
        onKeyDown={(event) => { if (event.key === 'Escape') setZoomStack([]) }}
      >
        <defs>
          <clipPath id="gc-stack-clip-top"><rect x={PAD_L} y={topStandard} width={PLOT_W} height={panelH} /></clipPath>
          <clipPath id="gc-stack-clip-bottom"><rect x={PAD_L} y={topSample} width={PLOT_W} height={panelH} /></clipPath>
        </defs>

        {[{ top: topStandard, bounds: standardBounds, clip: 'gc-stack-clip-top' }, { top: topSample, bounds: sampleBounds, clip: 'gc-stack-clip-bottom' }].map((panel, index) => (
          <g key={index}>
            {yTicks(panel.bounds, panel.top).map((tick, tickIndex) => (
              <g key={tickIndex}>
                <line x1={PAD_L} y1={tick.y} x2={PAD_L + PLOT_W} y2={tick.y} stroke="var(--cl-border, #2b3340)" strokeDasharray="2 3" />
                <text x={PAD_L - 8} y={tick.y + 4} textAnchor="end" fontSize="10" fill="var(--cl-text-dim, #8a93a0)">
                  {tick.value >= 1000 ? `${(tick.value / 1000).toFixed(1)}k` : tick.value.toFixed(0)}
                </text>
              </g>
            ))}
            {/* The exclusion bands are identical in both panels: one declaration. */}
            {solventExclusions.map((ex, exIndex) => {
              const x1 = toX(ex.startMin)
              const x2 = toX(ex.endMin)
              if (x2 < PAD_L || x1 > PAD_L + PLOT_W) return null
              return (
                <rect
                  key={exIndex}
                  x={Math.max(x1, PAD_L)}
                  y={panel.top}
                  width={Math.max(0, Math.min(x2, PAD_L + PLOT_W) - Math.max(x1, PAD_L))}
                  height={panelH}
                  fill="rgba(210, 153, 34, 0.16)"
                  stroke="rgba(210, 153, 34, 0.45)"
                  strokeDasharray="4 3"
                />
              )
            })}
            <rect x={PAD_L} y={panel.top} width={PLOT_W} height={panelH} fill="none" stroke="var(--cl-border-strong, #3a4150)" />
          </g>
        ))}

        <g clipPath="url(#gc-stack-clip-top)">
          {standardPath && <path d={standardPath} fill="none" stroke="var(--cl-accent, #58a6ff)" strokeWidth="1.1" />}
          {standardMarkers.map(({ peak, apexY }) => (
            <circle key={peak.peak} cx={toX(peak.rtMin)} cy={toStandardY(apexY)} r={2} fill="var(--cl-accent, #58a6ff)" opacity="0.7" />
          ))}
        </g>
        <g clipPath="url(#gc-stack-clip-bottom)">
          {samplePath && <path d={samplePath} fill="none" stroke="var(--cl-success, #3fb950)" strokeWidth="1.1" />}
          {sampleMarkers.map(({ peak, apexY }) => (
            <circle key={peak.peak} cx={toX(peak.rtMin)} cy={toSampleY(apexY)} r={peak.saturated ? 3 : 2} fill={peak.saturated ? '#f85149' : '#f0883e'} />
          ))}
        </g>

        {/* ONE x axis, drawn under both panels. */}
        {xTicks.map((value, index) => (
          <g key={index}>
            <line x1={toX(value)} y1={PAD_T} x2={toX(value)} y2={topSample + panelH} stroke="var(--cl-border, #2b3340)" strokeDasharray="2 3" opacity="0.5" />
            <text x={toX(value)} y={height - 8} textAnchor="middle" fontSize="10" fill="var(--cl-text-dim, #8a93a0)">{value.toFixed(1)}</text>
          </g>
        ))}
        <text x={PAD_L + PLOT_W / 2} y={height - 18} textAnchor="middle" fontSize="11" fill="var(--cl-text-dim, #8a93a0)" opacity="0">Retention time (min)</text>

        {dragBand && (
          <rect x={dragBand.x} y={PAD_T} width={dragBand.w} height={panelH * 2 + GAP} fill="rgba(88,166,255,0.18)" stroke="#58a6ff" />
        )}

        {hover && (
          <g pointerEvents="none">
            <line
              x1={toX(hover.peak.rtMin)}
              y1={PAD_T}
              x2={toX(hover.peak.rtMin)}
              y2={topSample + panelH}
              stroke="var(--cl-text, #e6edf3)"
              strokeDasharray="3 3"
              opacity="0.65"
            />
            <circle
              cx={toX(hover.peak.rtMin)}
              cy={(hover.panel === 'standard' ? toStandardY(apexOf(standard, hover.peak)) : toSampleY(apexOf(sample, hover.peak)))}
              r={5}
              fill="none"
              stroke="var(--cl-text, #e6edf3)"
              strokeWidth="1.5"
            />
          </g>
        )}
      </svg>
      {hover && (
        <div
          className="gc-stack__tooltip"
          data-testid="gc-stack-tooltip"
          role="tooltip"
          style={{ left: hover.left, top: hover.top }}
        >
          {(() => {
            const trace = hover.panel === 'standard' ? standard : sample
            const label = trace.peakLabels?.[hover.peak.peak]
            const { peak } = hover
            return (
              <>
                <strong>{hover.panel === 'standard' ? 'Standard' : 'Sample'} · peak {peak.peak}</strong>
                <span>RT {peak.rtMin.toFixed(3)} min</span>
                <span>Height {peak.heightPa === null ? '—' : `${peak.heightPa.toFixed(1)} pA`}</span>
                <span>Area {peak.areaPaS === null ? '—' : `${peak.areaPaS.toFixed(1)} pA·s`}</span>
                {peak.areaPercent !== null && <span>{peak.areaPercent.toFixed(2)} % of trace area</span>}
                {label ? <span>Identity {label}</span> : null}
                {peak.saturated ? <span>Saturated — area unrecoverable</span> : null}
                {peak.flags.length > 0 ? <span>{peak.flags.join(', ')}</span> : null}
              </>
            )
          })()}
        </div>
      )}
    </div>
  )
}
