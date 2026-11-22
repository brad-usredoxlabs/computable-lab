/**
 * ChromatogramCanvas — interactive GC-FID chromatogram viewer (FID response in pA
 * vs retention time in min). Supports click-and-drag solvent exclusion or region
 * zoom, shaded exclusion bands, and clickable peak overlays linked to PeakTable.
 */
import { useMemo, useRef, useState } from 'react'

export interface ChromatogramPeak {
  peak: number
  rtMin: number
  startMin: number
  endMin: number
  heightPa: number | null
  areaPaMin: number | null
  areaPaS: number | null
  areaPercent: number | null
  widthMin: number | null
  symmetry: number | null
  saturated: boolean
  flags: string[]
}

export interface SolventExclusion {
  startMin: number
  endMin: number
}

interface ChromatogramCanvasProps {
  timeMin: number[]
  signalPa: number[]
  peaks: ChromatogramPeak[]
  selectedPeak: number | null
  onSelectPeak: (peakNumber: number | null) => void
  solventExclusions: SolventExclusion[]
  /** Absent = this surface is read-only for exclusions (the region is
   *  declared where the acquisition was attached). */
  onAddSolventExclusion?: (region: SolventExclusion) => void
  t0Min: number
  tEndMin: number
}

const VIEW_W = 920
const VIEW_H = 320
const PAD_L = 64
const PAD_R = 18
const PAD_T = 20
const PAD_B = 40
const PLOT_W = VIEW_W - PAD_L - PAD_R
const PLOT_H = VIEW_H - PAD_T - PAD_B

export function ChromatogramCanvas({
  timeMin,
  signalPa,
  peaks,
  selectedPeak,
  onSelectPeak,
  solventExclusions,
  onAddSolventExclusion,
  t0Min,
  tEndMin,
}: ChromatogramCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [dragMode, setDragMode] = useState<'zoom' | 'exclude'>('zoom')
  // Zoom is a STACK, not a single range: every zoom-in is one level, so the
  // scientist can always step back out instead of being trapped in a view.
  const [zoomStack, setZoomStack] = useState<Array<[number, number]>>([])
  const [dragStartMin, setDragStartMin] = useState<number | null>(null)
  const [dragCurrentMin, setDragCurrentMin] = useState<number | null>(null)

  const xRange = zoomStack.length > 0 ? zoomStack[zoomStack.length - 1]! : null
  const isZoomed = zoomStack.length > 0
  const zoomIn = (range: [number, number]) => setZoomStack((stack) => [...stack, range])
  const zoomOut = () => setZoomStack((stack) => stack.slice(0, -1))
  const resetZoom = () => setZoomStack([])

  const minX = xRange ? xRange[0] : t0Min
  const maxX = xRange ? xRange[1] : Math.max(tEndMin, t0Min + 1)

  // Compute visible slice and Y bounds (ignoring excluded solvent regions when auto-scaling Y
  // so the 36 FAME peaks aren't squashed to 1px by a huge solvent front!).
  const { pathD, minY, maxY } = useMemo(() => {
    if (timeMin.length === 0) return { pathD: '', minY: 0, maxY: 100 }

    const inExclusion = (t: number) =>
      solventExclusions.some((ex) => t >= ex.startMin && t <= ex.endMin)

    let yLo = Infinity
    let yHi = -Infinity
    let yLoAll = Infinity
    let yHiAll = -Infinity
    const visIdx: number[] = []

    for (let i = 0; i < timeMin.length; i++) {
      const t = timeMin[i]!
      if (t < minX || t > maxX) continue
      visIdx.push(i)
      const y = signalPa[i]!
      if (y < yLoAll) yLoAll = y
      if (y > yHiAll) yHiAll = y
      if (!inExclusion(t)) {
        if (y < yLo) yLo = y
        if (y > yHi) yHi = y
      }
    }

    if (!Number.isFinite(yLo) || !Number.isFinite(yHi)) {
      yLo = Number.isFinite(yLoAll) ? yLoAll : 0
      yHi = Number.isFinite(yHiAll) ? yHiAll : 100
    }
    const span = Math.max(yHi - yLo, 1)
    const padYLo = yLo - span * 0.05
    const padYHi = yHi + span * 0.12

    const toX = (t: number) => PAD_L + ((t - minX) / Math.max(maxX - minX, 1e-6)) * PLOT_W
    const toY = (y: number) => {
      const clamped = Math.min(Math.max(y, padYLo), padYHi)
      return PAD_T + PLOT_H - ((clamped - padYLo) / Math.max(padYHi - padYLo, 1e-6)) * PLOT_H
    }

    const parts: string[] = []
    for (let k = 0; k < visIdx.length; k++) {
      const idx = visIdx[k]!
      const x = toX(timeMin[idx]!).toFixed(1)
      const y = toY(signalPa[idx]!).toFixed(1)
      parts.push(k === 0 ? `M${x},${y}` : `L${x},${y}`)
    }
    return { pathD: parts.join(' '), minY: padYLo, maxY: padYHi }
  }, [timeMin, signalPa, minX, maxX, solventExclusions])

  const toX = (t: number) => PAD_L + ((t - minX) / Math.max(maxX - minX, 1e-6)) * PLOT_W
  const toY = (y: number) => {
    const clamped = Math.min(Math.max(y, minY), maxY)
    return PAD_T + PLOT_H - ((clamped - minY) / Math.max(maxY - minY, 1e-6)) * PLOT_H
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

  const handleMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    const t = clientXToMin(e.clientX)
    setDragStartMin(t)
    setDragCurrentMin(t)
  }

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (dragStartMin === null) return
    setDragCurrentMin(clientXToMin(e.clientX))
  }

  const cancelDrag = () => {
    setDragStartMin(null)
    setDragCurrentMin(null)
  }

  const handleMouseUp = () => {
    if (dragStartMin === null || dragCurrentMin === null) {
      cancelDrag()
      return
    }
    const a = Math.min(dragStartMin, dragCurrentMin)
    const b = Math.max(dragStartMin, dragCurrentMin)
    cancelDrag()
    if (b - a < 0.05) return
    if (dragMode === 'zoom' || !onAddSolventExclusion) {
      zoomIn([a, b])
    } else {
      onAddSolventExclusion({ startMin: Number(a.toFixed(2)), endMin: Number(b.toFixed(2)) })
      // One exclusion per gesture: drop back to zoom so the next drag on the
      // plot cannot silently create a second (mistaken) exclusion.
      setDragMode('zoom')
    }
  }

  const xTicks = useMemo(() => {
    const count = 8
    const out: number[] = []
    for (let i = 0; i <= count; i++) {
      out.push(minX + ((maxX - minX) * i) / count)
    }
    return out
  }, [minX, maxX])

  const yTicks = useMemo(() => {
    const count = 4
    const out: number[] = []
    for (let i = 0; i <= count; i++) {
      out.push(minY + ((maxY - minY) * i) / count)
    }
    return out
  }, [minY, maxY])

  // Find signal apex Y for each visible peak so markers sit right on the peak top.
  const visiblePeaks = useMemo(() => {
    return peaks
      .filter((p) => p.rtMin >= minX && p.rtMin <= maxX)
      .map((p) => {
        // Binary search closest index in timeMin
        let lo = 0
        let hi = timeMin.length - 1
        while (lo < hi) {
          const mid = (lo + hi) >> 1
          if (timeMin[mid]! < p.rtMin) lo = mid + 1
          else hi = mid
        }
        const apexY = signalPa[lo] ?? minY
        return { ...p, apexY }
      })
  }, [peaks, minX, maxX, timeMin, signalPa, minY])

  const dragBand =
    dragStartMin !== null && dragCurrentMin !== null
      ? {
          x: toX(Math.min(dragStartMin, dragCurrentMin)),
          w: Math.abs(toX(dragCurrentMin) - toX(dragStartMin)),
        }
      : null

  return (
    <div className="gc-canvas" data-testid="gc-chromatogram-canvas">
      <div className="gc-canvas__toolbar" data-testid="gc-canvas-toolbar">
        <span className="gc-canvas__mode-label">Drag on plot:</span>
        <button
          type="button"
          data-testid="gc-canvas-mode-zoom"
          className={dragMode === 'zoom' ? 'gc-workflow__primary' : ''}
          onClick={() => setDragMode('zoom')}
        >
          Zoom region
        </button>
        {onAddSolventExclusion && (
          <button
            type="button"
            data-testid="gc-canvas-mode-exclude"
            className={dragMode === 'exclude' ? 'gc-workflow__primary' : ''}
            onClick={() => setDragMode('exclude')}
          >
            Exclude solvent
          </button>
        )}
        {/* Always present (never a control that vanishes and traps the view):
            disabled only when the view is already at full range. */}
        <button
          type="button"
          data-testid="gc-canvas-zoom-out"
          disabled={!isZoomed}
          title="Step back one zoom level"
          onClick={zoomOut}
        >
          Zoom back
        </button>
        <button
          type="button"
          data-testid="gc-canvas-zoom-reset"
          disabled={!isZoomed}
          title="Reset the view to the full time range"
          onClick={resetZoom}
        >
          Reset view
        </button>
        <span className="gc-workflow__hint" style={{ marginLeft: 'auto', marginBottom: 0 }}>
          Showing {minX.toFixed(2)}–{maxX.toFixed(2)} min · FID response (pA)
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="gc-canvas__svg"
        tabIndex={0}
        data-testid="gc-canvas-svg"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={cancelDrag}
        onDoubleClick={resetZoom}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            resetZoom()
          }
        }}
      >
        <defs>
          <clipPath id="gc-plot-clip">
            <rect x={PAD_L} y={PAD_T} width={PLOT_W} height={PLOT_H} />
          </clipPath>
        </defs>

        {/* Gridlines */}
        {yTicks.map((yv, i) => {
          const py = toY(yv)
          return (
            <g key={`y-${i}`}>
              <line x1={PAD_L} y1={py} x2={PAD_L + PLOT_W} y2={py} stroke="var(--cl-border, #2b3340)" strokeDasharray="2 3" />
              <text x={PAD_L - 8} y={py + 4} textAnchor="end" fontSize="11" fill="var(--cl-text-dim, #8a93a0)">
                {yv >= 1000 ? `${(yv / 1000).toFixed(1)}k` : yv.toFixed(0)}
              </text>
            </g>
          )
        })}
        {xTicks.map((xv, i) => {
          const px = toX(xv)
          return (
            <g key={`x-${i}`}>
              <line x1={px} y1={PAD_T} x2={px} y2={PAD_T + PLOT_H} stroke="var(--cl-border, #2b3340)" strokeDasharray="2 3" />
              <text x={px} y={PAD_T + PLOT_H + 16} textAnchor="middle" fontSize="11" fill="var(--cl-text-dim, #8a93a0)">
                {xv.toFixed(1)}
              </text>
            </g>
          )
        })}

        {/* Axis labels */}
        <text x={PAD_L + PLOT_W / 2} y={VIEW_H - 6} textAnchor="middle" fontSize="12" fill="var(--cl-text-dim, #8a93a0)">
          Retention time (min)
        </text>
        <text
          x={14}
          y={PAD_T + PLOT_H / 2}
          textAnchor="middle"
          fontSize="12"
          fill="var(--cl-text-dim, #8a93a0)"
          transform={`rotate(-90 14 ${PAD_T + PLOT_H / 2})`}
        >
          FID response (pA)
        </text>

        <g clipPath="url(#gc-plot-clip)">
          {/* Solvent exclusion bands */}
          {solventExclusions.map((ex, idx) => {
            const x1 = toX(ex.startMin)
            const x2 = toX(ex.endMin)
            if (x2 < PAD_L || x1 > PAD_L + PLOT_W) return null
            return (
              <g key={`ex-${idx}`}>
                <rect
                  x={Math.max(x1, PAD_L)}
                  y={PAD_T}
                  width={Math.max(0, Math.min(x2, PAD_L + PLOT_W) - Math.max(x1, PAD_L))}
                  height={PLOT_H}
                  fill="rgba(210, 153, 34, 0.16)"
                  stroke="rgba(210, 153, 34, 0.55)"
                  strokeDasharray="4 3"
                />
                <text
                  x={Math.max(x1, PAD_L) + 6}
                  y={PAD_T + 14}
                  fontSize="10"
                  fill="var(--cl-warn, #d29922)"
                >
                  Excluded: solvent ({ex.startMin}–{ex.endMin} min)
                </text>
              </g>
            )
          })}

          {/* Raw FID trace */}
          {pathD && (
            <path d={pathD} fill="none" stroke="var(--cl-accent, #58a6ff)" strokeWidth="1.25" />
          )}

          {/* Peak markers */}
          {visiblePeaks.map((p) => {
            const px = toX(p.rtMin)
            const py = toY(p.apexY)
            const isSel = selectedPeak === p.peak
            return (
              <g
                key={p.peak}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation()
                  onSelectPeak(isSel ? null : p.peak)
                }}
              >
                <line
                  x1={toX(p.startMin)}
                  y1={PAD_T + PLOT_H}
                  x2={toX(p.startMin)}
                  y2={PAD_T + PLOT_H - 6}
                  stroke={isSel ? '#3fb950' : '#8a93a0'}
                  strokeWidth={isSel ? 2 : 1}
                />
                <line
                  x1={toX(p.endMin)}
                  y1={PAD_T + PLOT_H}
                  x2={toX(p.endMin)}
                  y2={PAD_T + PLOT_H - 6}
                  stroke={isSel ? '#3fb950' : '#8a93a0'}
                  strokeWidth={isSel ? 2 : 1}
                />
                <circle
                  cx={px}
                  cy={py}
                  r={isSel ? 5 : 3}
                  fill={isSel ? '#3fb950' : p.saturated ? '#f85149' : '#f0883e'}
                />
                <text
                  x={px}
                  y={Math.max(PAD_T + 11, py - 6)}
                  textAnchor="middle"
                  fontSize={isSel ? '11' : '9.5'}
                  fontWeight={isSel ? '700' : '500'}
                  fill={isSel ? '#3fb950' : 'var(--cl-text, #e6edf3)'}
                >
                  {p.peak}
                </text>
              </g>
            )
          })}

          {/* Active drag selection */}
          {dragBand && (
            <rect
              x={dragBand.x}
              y={PAD_T}
              width={dragBand.w}
              height={PLOT_H}
              fill={dragMode === 'exclude' ? 'rgba(210, 153, 34, 0.25)' : 'rgba(88, 166, 255, 0.2)'}
              stroke={dragMode === 'exclude' ? '#d29922' : '#58a6ff'}
            />
          )}
        </g>

        {/* Plot border */}
        <rect x={PAD_L} y={PAD_T} width={PLOT_W} height={PLOT_H} fill="none" stroke="var(--cl-border-strong, #3a4150)" />
      </svg>
    </div>
  )
}
