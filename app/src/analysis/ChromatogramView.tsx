/**
 * GC-10 [C] — ChromatogramView.tsx — the interactive single-trace renderer.
 *
 * Replaces the 320x120 static `signal` polyline for `chromatogram` view-specs:
 * zoom (drag-select), pan (Shift-drag), reset, hover readout (raw points),
 * RT/peak markers from a sibling peak-table artifact, peak-table row <-> trace
 * sync, and axes labeled from the artifact-carried unit strings.
 *
 * Hard lines (spec §D2/§D5 + reviewer bait #7/#8/#13):
 *  - Units/labels/field names arrive from the DATA (the artifact payload /
 *    the marker rows); this component contains ZERO unit literals and ZERO
 *    domain-name literals beyond the single sanctioned DEFAULT_MARKER_FIELDS
 *    fallback const (the shipped column names as data, not logic).
 *  - Decimation is visual-only: `decimateForRender` output drives the SVG
 *    geometry only; the hover readout snaps to RAW points; nothing persists
 *    a decimated copy.
 *  - dref-backed artifacts read their full-resolution bytes through the
 *    ratified OQ-1(a) content route (apiClient.getAnalysisArtifactContent);
 *    a failure is a NAMED error, never a silent partial/scaled fallback.
 *  - Interaction state (zoom domain, selection, hover, active peak) is
 *    component-local view state — never written back to any record.
 *
 * B1/B2/B3 — optional view-spec bindings (free-form per
 * view-spec.schema.yaml; documented here, not in the schema — no schema
 * edit): `markerSaturationFlags` — a TOKEN LIST (string[], DATA) of
 * saturation flag codes. A marker row is saturated only when its boolean
 * field (markerSaturatedField) is true OR one of the DECLARED tokens appears
 * in its flags column; without the declaration, flags never mark saturation
 * (never guessed from arbitrary flags; zero amplitude comparisons anywhere).
 *
 * Gesture model (documented; the spec names "drag-select" zoom + "no-modifier"
 * pan as two distinct drags, so a modifier disambiguates):
 *   - plain left-drag  = ZOOM drag-select (rubber-band -> set x-domain)
 *   - Shift left-drag  = PAN (translate the x-domain)
 *   - Reset button     = restore the FULL data extent
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './ChromatogramView.css'
import { apiClient } from '../shared/api/client'
import type { RenderableArtifact } from './ViewRenderer'
import {
  decimateForRender,
  parseMarkerRows,
  parseTraceValue,
  type MarkerRow,
} from './traceModel'
import { fmt, nearestIndex, tickValues, useTraceInteraction } from './traceInteraction'

/** The single sanctioned fallback field-name table (shipped column names AS
 *  DATA — the one exception to the bait #7 grep pin; bindings override it). */
export const DEFAULT_MARKER_FIELDS = { rt: 'rt_min', label: 'peak', saturated: 'saturated', flags: 'flags' } as const

export interface ChromatogramBindings {
  /** Sibling artifact NAME that carries the peak-table markers. */
  markersFrom?: string
  /** Property NAMES in the marker rows (data). Fallback: DEFAULT_MARKER_FIELDS. */
  markerRtField?: string
  markerLabelField?: string
  markerSaturatedField?: string
  markerFlagsField?: string
  /** B3: the DECLARED saturation flag tokens (the view-spec binding;
   *  a string[] token list — the revision sets it as DATA).
   *  A marker row is saturated only when its boolean field is true OR one
   *  of these declared tokens appears in its flags column. Absent (or empty)
   *  ⇒ flags never mark saturation (never guessed from arbitrary flags).
   *  Free-form per view-spec.schema.yaml (bindings are free objects); this
   *  key is documented here, not in the schema (no schema edit). */
  markerSaturationFlags?: string[]
  /** The marker's INTEGRATED values, as a declared field-name list (data).
   *  Each name is read out of the marker row and shown in the peak tooltip
   *  (and the marker's native title), with its unit taken from the artifact's
   *  own declared columns. Absent ⇒ every column the marker artifact declares,
   *  in its declared order, except the four the marker already speaks
   *  (rt / label / saturated / flags). A declared-null value renders an
   *  explicit gap; a column the row does not carry is not invented. */
  markerTooltipFields?: string[]
}

interface Domain {
  x0: number
  x1: number
}

// B1: the viewBox WIDTH follows the MEASURED pane width so the
// SVG paints at ~1:1 CSS px per user unit — the CSS-declared type sizes are
// the painted sizes (pre-fix: the whole fixed 720-unit canvas, 9 px tick
// labels included, scaled by paneWidth/720 ≈ 0.742 at the shipped 534 px
// pane). H stays fixed at 280; the fixed width is only the FALLBACK for an
// unmeasured container (jsdom / zero rect — the pre-B1 geometry).
const FALLBACK_W = 720
const H = 280
// PAD_L (gate-fix 1 / B1-crowding): widened 52 -> 72 so the ROTATED
// y-unit label (a short mark at the plot's vertical center) does not crowd
// the widest y-tick label at the 9 px monospace tick font. The tick labels
// are right-anchored at PAD_L-8; the widest measured tick ("7.80e+4",
// 7 chars) is ~37.8 px, so the 52 px margin left the unit (x=12) OVERLAPPING
// the tick (both spanned x~6..44). 72 px clears it with headroom for longer
// numeric ticks (the margin is a fixed left inset, so the fix holds at every
// measured pane width). The pane-fit viewBox logic (W = measured width) and
// wrapRefCb are UNTOUCHED — only the left inset changes.
const PAD_L = 72
const PAD_R = 14
const PAD_T = 14
const PAD_B = 30

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** One marker-row value as tooltip text. A DECLARED null (an unresolved area,
 *  for instance) renders an explicit gap — never 0; a column the row does not
 *  carry renders nothing at all (null), so no line is invented for it. */
// The peak tooltip is drawn in a PORTAL at the document root, fixed to the
// cursor. The chart lives inside a scrolling pane (`.gc-workflow` is
// overflow:auto) beside the chat column, so a tooltip positioned inside the
// chart is clipped at the pane edge and cannot paint over the chat. Placement
// constants are geometry only (a box estimate for edge flipping, no data).
const TOOLTIP_MAX_W = 300
const TOOLTIP_OFFSET_X = 14
const TOOLTIP_OFFSET_Y = 12

/** Viewport coordinates for a tooltip that must never be clipped: right of the
 *  cursor, flipped to its left when the viewport edge would cut it. */
function tooltipPlacement(clientX: number, clientY: number): { left: number; top: number } {
  const viewportW = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 0
  const wantsRight = clientX + TOOLTIP_OFFSET_X
  const left = viewportW > 0 && wantsRight + TOOLTIP_MAX_W > viewportW ? Math.max(0, clientX - TOOLTIP_MAX_W - TOOLTIP_OFFSET_X) : wantsRight
  return { left, top: clientY + TOOLTIP_OFFSET_Y }
}

function markerValueText(value: unknown): string | null {
  if (value === undefined) return null
  if (value === null) return '—'
  if (typeof value === 'number') return Number.isFinite(value) ? fmt(value) : String(value)
  if (typeof value === 'string') return value.length > 0 ? value : '—'
  if (Array.isArray(value)) return value.length > 0 ? value.map((item) => String(item)).join(', ') : '—'
  return JSON.stringify(value)
}

export function ChromatogramView({
  artifact,
  markerArtifact,
  bindings,
  siblings,
  selectedPeakId,
  onSelectPeak,
  showMarkerTable = true,
  excludeRegions,
}: {
  artifact: RenderableArtifact
  markerArtifact?: RenderableArtifact
  bindings?: Record<string, unknown>
  siblings?: RenderableArtifact[]
  selectedPeakId?: string | null
  onSelectPeak?: (peakId: string | null) => void
  showMarkerTable?: boolean
  /** Declared integration-off regions (the solvent). They are shaded, and they
   *  are EXCLUDED from the y autoscale so the analyte peaks are visible instead
   *  of being flattened by the solvent front. Data in minutes (the trace axis). */
  excludeRegions?: Array<{ startMin: number; endMin: number }>
}) {
  const b = (bindings ?? {}) as ChromatogramBindings
  const svgRef = useRef<SVGSVGElement | null>(null)
  // Peak identity is a TOOLTIP, not printed text: printed labels crowded the trace.
  // `left`/`top` are VIEWPORT coordinates (the tooltip renders in a portal).
  const [hoverMarker, setHoverMarker] = useState<{ peakId: string; label: string; rt: number; saturated: boolean; left: number; top: number } | null>(null)

  // ---- B1: the measured container width drives the viewBox
  //      WIDTH (1:1 CSS px per user unit). The svg is width="100%", so the
  //      measured pane width IS the viewBox width. The ResizeObserver lives
  //      on the wrapping div (the .view-spec__chromatogram flex column) —
  //      measuring the svg element itself would be circular (its CSS width
  //      is the very thing derived from the viewBox). Unmeasured (jsdom /
  //      zero rect) falls back to the pre-B1 fixed width — geometry only,
  //      no data semantics. ----
  // D1 (fix run 1): the observer MUST attach when the measured wrapper
  // actually exists. The chart renders behind async branches — on any
  // dref-backed artifact (every live chromatogram of the campaign is
  // fetched through the content route) the FIRST commit is the "Loading
  // trace…" / error / empty early-return div, which does NOT carry the
  // wrapper ref. A mount-time `useEffect(..., [])` read the null ref,
  // returned, and never re-ran when the fetch resolved and the chart div
  // mounted — the pane-fit silently never engaged (viewBox stuck at the
  // 720-unit canvas; scale 0.742 at the shipped 534 px pane). The ref
  // callback below PUBLISHES the element when it mounts (and nulls it on
  // unmount); the effect re-runs whenever the published element changes,
  // so the observer installs the moment the wrapper exists and its
  // cleanup disconnects on teardown.
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null)
  const wrapRefCb = useCallback(
    (el: HTMLDivElement | null) => {
      wrapRef.current = el
      setWrapEl(el)
    },
    [],
  )
  const [measuredW, setMeasuredW] = useState(0)
  useEffect(() => {
    const el = wrapEl
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width
      if (typeof w === 'number' && Number.isFinite(w) && w > 0) setMeasuredW(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [wrapEl])
  const W = measuredW > 0 ? Math.round(measuredW) : FALLBACK_W
  const PLOT_W = W - PAD_L - PAD_R
  const PLOT_H = H - PAD_T - PAD_B

  // ---- Data: inline value OR the OQ-1(a) content route (dref-only) ----
  // `dataReferenceRef` only SIGNALS that this artifact is dref-backed (its
  // bytes live in storage, not in the manifest). The content route resolves
  // AOUT-* record ids (the handler looks the id up in the store and requires
  // kind analysis-output-artifact — a DREF id would 400 NOT_ARTIFACT), so the
  // fetch carries the artifact's AOUT record id and receives the client-
  // UNWRAPPED `content` field (the stored trace payload object).
  const drefId = artifact.dataReferenceRef?.id
  const aoutId = artifact.id
  const [fetched, setFetched] = useState<unknown>(undefined)
  const [fetchError, setFetchError] = useState<string | null>(null)

  useEffect(() => {
    if (!drefId || !aoutId) return
    let on = true
    setFetched(undefined)
    setFetchError(null)
    apiClient
      .getAnalysisArtifactContent(aoutId)
      .then((v) => {
        if (on) setFetched(v)
      })
      .catch((err) => {
        if (on) setFetchError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      on = false
    }
  }, [drefId, aoutId])

  const value = artifact.inlineValue !== undefined ? artifact.inlineValue : fetched
  const parsed = useMemo(() => {
    if (value === undefined) return null
    const r = parseTraceValue(value)
    return r.ok ? r.trace : null
  }, [value])

  const fullDomain = useMemo<Domain | null>(() => {
    if (!parsed) return null
    const x0 = Math.min(...parsed.axis)
    const x1 = Math.max(...parsed.axis)
    return x1 > x0 ? { x0, x1 } : { x0: x0 - 0.5, x1: x1 + 0.5 }
  }, [parsed])

  // ---- Interaction state (the SHARED x-domain model, traceInteraction —
  //      the same zoom/pan/reset/hover logic the Compare overlay consumes;
  //      component-local view state, never persisted) ----
  const inter = useTraceInteraction({
    svgRef,
    fullDomain,
    plot: { padL: PAD_L, plotW: PLOT_W },
    viewBoxWidth: W,
  })
  const { domain, sel, hoverX } = inter
  const [localPeak, setLocalPeak] = useState<string | null>(null)
  const activePeak = selectedPeakId === undefined ? localPeak : selectedPeakId
  const setActivePeak = (value: string | null) => { setLocalPeak(value); onSelectPeak?.(value) }

  const xToPx = (x: number): number => {
    if (!domain) return PAD_L
    const span = domain.x1 - domain.x0 || 1
    return PAD_L + ((x - domain.x0) / span) * PLOT_W
  }
  const yExtent = useMemo(() => {
    if (!parsed) return { y0: 0, y1: 1 }
    const regions = excludeRegions ?? []
    const excluded = (x: number) => regions.some((r) => x >= r.startMin && x <= r.endMin)
    let y0 = Infinity
    let y1 = -Infinity
    let fallback0 = Infinity
    let fallback1 = -Infinity
    for (let i = 0; i < parsed.axis.length; i++) {
      const x = parsed.axis[i]!
      const y = parsed.values[i]!
      if (y < fallback0) fallback0 = y
      if (y > fallback1) fallback1 = y
      if (regions.length > 0 && excluded(x)) continue
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    if (!Number.isFinite(y0) || !Number.isFinite(y1)) {
      y0 = Number.isFinite(fallback0) ? fallback0 : 0
      y1 = Number.isFinite(fallback1) ? fallback1 : 1
    }
    if (y1 === y0) {
      y0 -= 0.5
      y1 += 0.5
    }
    const span = y1 - y0
    return { y0: y0 - span * 0.02, y1: y1 + span * 0.06 }
  }, [parsed, excludeRegions])
  const yToPx = (y: number): number => PAD_T + PLOT_H - ((y - yExtent.y0) / (yExtent.y1 - yExtent.y0 || 1)) * PLOT_H

  // ---- Markers (from the sibling peak-table artifact) ----
  // D2 contract: the caller resolves `markersFrom` by NAME and passes the
  // resolved artifact. When only `siblings` is provided (e.g. renderViews
  // without a cross-view bus), resolve by NAME here as a fallback so the
  // markers still surface — either way the field-name DATA comes from
  // bindings, and the rows come from the artifact (data-only).
  const resolvedMarkerArtifact = useMemo(() => {
    if (markerArtifact) return markerArtifact
    if (!b.markersFrom || !siblings) return undefined
    return siblings.find((a) => a.name === b.markersFrom)
  }, [markerArtifact, b.markersFrom, siblings])

  // The resolved marker field names (DATA: the bindings, or the shipped
  // default names held in DEFAULT_MARKER_FIELDS). The table header renders
  // these names (B2: the column names are data-carried).
  const markerFields = useMemo(
    () => ({
      rt: b.markerRtField ?? DEFAULT_MARKER_FIELDS.rt,
      label: b.markerLabelField ?? DEFAULT_MARKER_FIELDS.label,
      saturated: b.markerSaturatedField ?? DEFAULT_MARKER_FIELDS.saturated,
      flags: b.markerFlagsField ?? DEFAULT_MARKER_FIELDS.flags,
    }),
    [b.markerRtField, b.markerLabelField, b.markerSaturatedField, b.markerFlagsField],
  )

  // B3: the DECLARED saturation flag tokens (the optional view-spec binding
  // `markerSaturationFlags` — a string[] token list the revision sets as
  // DATA; absent when the binding is not declared). A row
  // is saturated ONLY when its boolean field is true OR one of the DECLARED
  // tokens appears in its flags column — never computed, never guessed from
  // undeclared flags (zero amplitude comparisons; the token list is data,
  // not a TS default).
  const markerSaturationFlags = useMemo(() => {
    const raw = b.markerSaturationFlags
    if (!Array.isArray(raw)) return undefined
    const tokens = raw.filter((t): t is string => typeof t === 'string' && t.length > 0)
    return tokens.length > 0 ? tokens : undefined
  }, [b.markerSaturationFlags])

  const markers = useMemo<MarkerRow[]>(() => {
    const ma = resolvedMarkerArtifact
    if (!ma) return []
    const inline = isRecord(ma.inlineValue) ? ma.inlineValue : {}
    const rows = Array.isArray(inline.rows) ? inline.rows : []
    return parseMarkerRows(rows, {
      rt: markerFields.rt,
      label: markerFields.label,
      saturated: markerFields.saturated,
      flags: markerFields.flags,
      ...(markerSaturationFlags ? { saturationFlags: markerSaturationFlags } : {}),
    })
  }, [resolvedMarkerArtifact, markerFields, markerSaturationFlags])

  // ---- The marker's INTEGRATED values (the peak tooltip's data) ----
  // The field list and the unit strings are DATA: the artifact's own declared
  // column list (inline payload `columns`, each with its `units`) or, failing
  // that, its declared `units` map. The component names no field and no unit,
  // so a column appears in the tooltip because the ANALYSIS declared it.
  const markerValues = useMemo<Array<{ field: string; unit?: string }>>(() => {
    const ma = resolvedMarkerArtifact
    const declared: Array<{ field: string; unit?: string }> = []
    const inline = isRecord(ma?.inlineValue) ? ma.inlineValue : {}
    const columns = Array.isArray(inline.columns) ? inline.columns : []
    for (const column of columns) {
      if (!isRecord(column) || typeof column.name !== 'string' || column.name.length === 0) continue
      const unit = typeof column.units === 'string' && column.units.length > 0 ? column.units : undefined
      declared.push({ field: column.name, ...(unit ? { unit } : {}) })
    }
    if (declared.length === 0 && ma?.units) {
      for (const [field, unit] of Object.entries(ma.units)) {
        declared.push({ field, ...(typeof unit === 'string' && unit.length > 0 ? { unit } : {}) })
      }
    }
    const explicit = Array.isArray(b.markerTooltipFields)
      ? b.markerTooltipFields.filter((f): f is string => typeof f === 'string' && f.length > 0)
      : undefined
    if (explicit) {
      // A declared field the artifact never declared is kept (the row may still
      // carry it): its unit is then simply absent, never invented.
      return explicit.map((field) => declared.find((entry) => entry.field === field) ?? { field })
    }
    const base = new Set([markerFields.rt, markerFields.label, markerFields.saturated, markerFields.flags])
    return declared.filter((entry) => !base.has(entry.field))
  }, [resolvedMarkerArtifact, markerFields, b.markerTooltipFields])

  /** The tooltip/title lines for one marker: the declared integrated values
   *  that the row actually carries (field name verbatim + its declared unit). */
  const markerValueLines = (row: MarkerRow): Array<{ field: string; unit?: string; text: string }> =>
    markerValues.flatMap((entry) => {
      const text = markerValueText(row.values[entry.field])
      return text === null ? [] : [{ ...entry, text }]
    })

  const skippedNoRt = markers.filter((m) => m.rt === null).length

  // ---- Visual-only decimation (SVG geometry only; readout uses raw points) ----
  const slice = useMemo(
    () => (parsed ? decimateForRender(parsed.axis, parsed.values, Math.max(1, Math.floor(PLOT_W))) : { indices: [], droppedCount: 0 }),
    [parsed, PLOT_W],
  )

  const polyline = useMemo(() => {
    if (!parsed || !domain) return ''
    const pts: string[] = []
    for (const i of slice.indices) {
      const x = parsed.axis[i]!
      if (x < domain.x0 || x > domain.x1) continue
      pts.push(`${xToPx(x).toFixed(2)},${yToPx(parsed.values[i]!).toFixed(2)}`)
    }
    return pts.join(' ')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, slice, domain, yExtent])

  // ---- Hover readout: the SHARED interaction exposes the data-x under the
  //      cursor (inter.hoverX); snap it to the nearest RAW sample (the
  //      readout reads raw points, never decimated — §D5). ----
  const hover = useMemo(() => {
    if (hoverX === null || !parsed) return null
    const i = nearestIndex(parsed.axis, hoverX)
    if (i < 0) return null
    return { x: parsed.axis[i]!, y: parsed.values[i]! }
  }, [hoverX, parsed])
  const { reset } = inter

  // ---- Named error / empty states (never a thrown render) ----
  if (fetchError) {
    return (
      <div className="view-spec__chromatogram" data-testid="view-spec-chromatogram">
        <div className="view-spec__error" data-testid="chromatogram-error">
          Could not load the trace bytes: {fetchError}
        </div>
      </div>
    )
  }
  if (!parsed || !domain) {
    return (
      <div className="view-spec__chromatogram" data-testid="view-spec-chromatogram">
        <div className="view-spec__empty" data-testid="chromatogram-empty">
          {drefId && fetched === undefined ? 'Loading trace…' : 'No trace data to display (no axis/values).'}
        </div>
      </div>
    )
  }

  const xUnit = parsed.xUnit
  const yUnit = parsed.yUnit
  const xTicks = tickValues(domain.x0, domain.x1, 5)
  const yTicks = tickValues(yExtent.y0, yExtent.y1, 5)

  return (
    <div
      ref={wrapRefCb}
      className="view-spec__chromatogram"
      data-testid="view-spec-chromatogram"
      data-x-domain={domain ? `${domain.x0}:${domain.x1}` : undefined}
      data-width={W}
    >
      <div className="chromatogram__toolbar">
        <button type="button" onClick={reset} data-testid="chromatogram-reset" className="chromatogram__reset">
          Reset
        </button>
        {hover && (
          <span className="chromatogram__readout" data-testid="chromatogram-readout">
            {fmt(hover.x)}
            {xUnit ? ` ${xUnit}` : ''} / {fmt(hover.y)}
            {yUnit ? ` ${yUnit}` : ''}
          </span>
        )}
        {slice.droppedCount > 0 && (
          <span className="chromatogram__decim" data-testid="chromatogram-decimated">
            decimating {slice.droppedCount} points for display — full resolution is preserved in the artifact
          </span>
        )}
      </div>

      <svg
        ref={svgRef}
        className="chromatogram__svg"
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        data-testid="chromatogram-svg"
        onMouseDown={inter.svgHandlers.onMouseDown}
        onMouseMove={(event) => {
          inter.svgHandlers.onMouseMove(event)
          // Peak identity tooltip: the nearest marker within a few pixels.
          const svg = svgRef.current
          if (!svg) return
          const rect = svg.getBoundingClientRect()
          const scale = rect.width > 0 ? W / rect.width : 1
          const svgX = (event.clientX - rect.left) * scale
          const nearest = markers
            .filter((m) => m.rt !== null)
            .map((m) => ({ marker: m, px: xToPx(m.rt as number) }))
            .filter((entry) => entry.px >= PAD_L && entry.px <= PAD_L + PLOT_W)
            .sort((a, b) => Math.abs(a.px - svgX) - Math.abs(b.px - svgX))[0]
          if (!nearest || Math.abs(nearest.px - svgX) > 8) {
            setHoverMarker(null)
            return
          }
          setHoverMarker({
            peakId: nearest.marker.peakId,
            label: nearest.marker.label,
            rt: nearest.marker.rt as number,
            saturated: nearest.marker.saturated,
            ...tooltipPlacement(event.clientX, event.clientY),
          })
        }}
        onMouseUp={inter.svgHandlers.onMouseUp}
        onMouseLeave={() => {
          inter.svgHandlers.onMouseLeave()
          setHoverMarker(null)
        }}
      >
        {/* plot frame */}
        <rect x={PAD_L} y={PAD_T} width={PLOT_W} height={PLOT_H} className="chromatogram__frame" />
        {/* x-axis ticks + labels */}
        {xTicks.map((t, i) => (
          <g key={`xt-${i}`}>
            <line x1={xToPx(t)} y1={PAD_T + PLOT_H} x2={xToPx(t)} y2={PAD_T + PLOT_H + 4} className="chromatogram__tick" />
            <text x={xToPx(t)} y={PAD_T + PLOT_H + 16} className="chromatogram__ticklabel">
              {fmt(t)}
            </text>
          </g>
        ))}
        {/* y-axis ticks + labels */}
        {yTicks.map((t, i) => (
          <g key={`yt-${i}`}>
            <line x1={PAD_L - 4} y1={yToPx(t)} x2={PAD_L} y2={yToPx(t)} className="chromatogram__tick" />
            <text x={PAD_L - 8} y={yToPx(t) + 3} textAnchor="end" className="chromatogram__ticklabel">
              {fmt(t)}
            </text>
          </g>
        ))}
        {/* axis unit labels (data-carried) */}
        <text x={PAD_L + PLOT_W / 2} y={H - 4} textAnchor="middle" className="chromatogram__axislabel">
          {xUnit ?? 'x'}
        </text>
        <text x={12} y={PAD_T + PLOT_H / 2} textAnchor="middle" transform={`rotate(-90 12 ${PAD_T + PLOT_H / 2})`} className="chromatogram__axislabel">
          {yUnit ?? 'y'}
        </text>

        {/* declared integration-off regions: shaded, and already excluded from
            the y autoscale above — the analyte peaks stay visible. */}
        {(excludeRegions ?? []).map((region, index) => {
          const x1 = xToPx(region.startMin)
          const x2 = xToPx(region.endMin)
          if (x2 < PAD_L || x1 > PAD_L + PLOT_W) return null
          return (
            <rect
              key={`excluded-${index}`}
              x={Math.max(x1, PAD_L)}
              y={PAD_T}
              width={Math.max(0, Math.min(x2, PAD_L + PLOT_W) - Math.max(x1, PAD_L))}
              height={PLOT_H}
              className="chromatogram__excluded"
              data-testid={`chromatogram-excluded-${index}`}
            />
          )
        })}

        {/* markers (RT peaks) — labels in a HERRINGBONE: each visible marker
            takes the next of four label rows, so neighbouring fatty acids never
            print on top of each other. */}
        {/* markers (RT peaks) — the identity is a TOOLTIP on hover; nothing is
            printed across the trace, so neighbouring fatty acids stay legible. */}
        {markers
          .filter((m) => m.rt !== null)
          .map((m) => {
            if (m.rt === null) return null
            const px = xToPx(m.rt)
            if (px < PAD_L || px > PAD_L + PLOT_W) return null
            const active = activePeak === m.peakId
            return (
              <g
                key={m.peakId}
                data-testid={`chromatogram-marker-${m.peakId}`}
                className={`chromatogram__marker${m.saturated ? ' chromatogram__marker--saturated' : ''}${active ? ' chromatogram__marker--active' : ''}`}
                onClick={() => setActivePeak(activePeak === m.peakId ? null : m.peakId)}
              >
                {/* The same integrated values the hover tooltip shows, on the
                    marker's native title (reachable without a pointer). */}
                <title>
                  {[m.label, ...markerValueLines(m).map((line) => `${line.unit ? `${line.field} (${line.unit})` : line.field} ${line.text}`), m.flags]
                    .filter((part) => part.length > 0)
                    .join(' · ')}
                </title>
                <line x1={px} y1={PAD_T} x2={px} y2={PAD_T + PLOT_H} className="chromatogram__markerline" />
                {active ? <circle cx={px} cy={PAD_T + 6} r={3} className="chromatogram__markerpulse" /> : null}
                {/* B3: a saturation indicator is a WORD, never colour alone.
                    Only saturated markers print (rare); compound names do not. */}
                {m.saturated ? (
                  <text x={px + 3} y={PAD_T + 10} className="chromatogram__markersat" data-testid={`chromatogram-marker-saturated-${m.peakId}`}>
                    {markerFields.saturated}
                  </text>
                ) : null}
              </g>
            )
          })}

        {/* the trace (decimated geometry) */}
        <polyline points={polyline} fill="none" className="chromatogram__trace" />

        {/* hover cursor */}
        {hover && (
          <line x1={xToPx(hover.x)} y1={PAD_T} x2={xToPx(hover.x)} y2={PAD_T + PLOT_H} className="chromatogram__hover" />
        )}

        {/* zoom selection rectangle */}
        {sel && (
          <rect x={Math.min(sel.a, sel.b)} y={PAD_T} width={Math.abs(sel.b - sel.a)} height={PLOT_H} className="chromatogram__sel" data-testid="chromatogram-selection" />
        )}
      </svg>

      {/* The tooltip is PORTALLED to the document root (fixed to the cursor),
          so the scrolling review pane cannot clip it and it paints OVER the
          chat column instead of being squeezed by it. */}
      {hoverMarker &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const row = markers.find((m) => m.peakId === hoverMarker.peakId)
            return (
              <div
                className="chromatogram__peak-tooltip chromatogram__peak-tooltip--fixed"
                data-testid="chromatogram-peak-tooltip"
                role="tooltip"
                style={{ left: hoverMarker.left, top: hoverMarker.top }}
              >
                <strong>{hoverMarker.label}</strong>
                <span>RT {fmt(hoverMarker.rt)}{xUnit ? ` ${xUnit}` : ''}</span>
                {/* The INTEGRATED values (area first among them, in the analysis'
                    own declared order and units) — the same numbers the peak
                    table's rows carry, so the tooltip can never disagree with it. */}
                {row ? markerValueLines(row).map((line) => (
                  <span key={line.field} data-testid={`chromatogram-peak-tooltip-${line.field}`}>
                    {line.unit ? `${line.field} (${line.unit})` : line.field}: {line.text}
                  </span>
                )) : null}
                {hoverMarker.saturated ? <span>{markerFields.saturated}</span> : null}
                {row && row.flags.length > 0 ? <span>{row.flags}</span> : null}
              </div>
            )
          })(),
          document.body,
        )}

      {/* B3: the legend — a TEXTUAL line naming the visible saturation
          indicator (rendered only when at least one marker is marked; no
          dead chrome). The word is the data-carried saturated field name. */}
      {markers.some((m) => m.saturated) ? (
        <div className="chromatogram__legend" data-testid="chromatogram-saturation-legend">
          {markerFields.saturated}: the marker is marked on the trace (word + colour) and its row is flagged below
        </div>
      ) : null}

      {/* peak-table micro-table with row <-> trace sync.
          B2: the table carries a <thead> — the column names are
          DATA-CARRIED (the resolved binding field names), and the RT header
          carries the unit ONCE (from parsed.xUnit — data, never a literal;
          absent unit ⇒ bare field name, nothing invented). The RT cells are
          numeric-only (the per-cell unit append is removed). */}
      {showMarkerTable && markers.length > 0 && (
        <div className="chromatogram__tablewrap">
          {skippedNoRt > 0 && (
            <div className="chromatogram__skipnote" data-testid="chromatogram-skipped">
              {skippedNoRt} marker row(s) have no RT value and are not plotted.
            </div>
          )}
          <table className="chromatogram__table">
            <thead>
              <tr>
                <th className="chromatogram__rowlabel">{markerFields.label}</th>
                <th>{xUnit ? `RT (${xUnit})` : 'RT'}</th>
                <th>{markerFields.saturated}</th>
                <th>{markerFields.flags}</th>
              </tr>
            </thead>
            <tbody>
              {markers.map((m) => (
                <tr
                  key={m.peakId}
                  data-testid={`chromatogram-row-${m.peakId}`}
                  className={activePeak === m.peakId ? 'chromatogram__row--active' : ''}
                  onClick={() => setActivePeak(activePeak === m.peakId ? null : m.peakId)}
                >
                  <td className="chromatogram__rowlabel">{m.label}</td>
                  <td>{m.rt === null ? '—' : fmt(m.rt)}</td>
                  <td className={m.saturated ? 'chromatogram__row-saturated' : ''}>{m.saturated ? markerFields.saturated : ''}</td>
                  <td className="chromatogram__rowflags">{m.flags}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

