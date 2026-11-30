// @vitest-environment jsdom
/**
 * ChromatogramView — the peak tooltip carries the INTEGRATED values.
 *
 * The Identify-Peaks board must let a scientist read a peak's area (and the
 * rest of the integrated row) without leaving the trace. The values are the
 * marker row's own declared columns; the UNITS are the artifact's declared
 * units. Nothing here is a component literal: the field names and unit strings
 * in this fixture are TEST DATA, mirroring the shipped GC peak-table artifact.
 *
 * Pins:
 *  - the area (pA·min) and the area share reach the hover tooltip, with the
 *    report's own unit strings;
 *  - a DECLARED-null area renders an explicit gap, never 0;
 *  - `markerTooltipFields` (a declared binding) selects and orders the lines;
 *  - the marker's native <title> carries the same values (no pointer needed).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChromatogramView } from './ChromatogramView'

afterEach(cleanup)

const axis = Array.from({ length: 41 }, (_, i) => i)
const values = axis.map((t) => (t % 5 === 0 ? 5 : 1))

const signal = {
  id: 'AOUT-SIGNAL',
  name: 'signal_plus_baseline',
  dataKind: 'signal',
  inlineValue: { axis, values, axis_units: 'min', value_units: 'pA' },
}

const COLUMNS = [
  { name: 'peak', units: null },
  { name: 'rt_min', units: 'min' },
  { name: 'height_pa', units: 'pA' },
  { name: 'area_pa_min', units: 'pA*min' },
  { name: 'width_min', units: 'min' },
  { name: 'area_percent', units: '% of reported total' },
  { name: 'saturated', units: null },
  { name: 'flags', units: null },
  { name: 'start_min', units: 'min' },
  { name: 'end_min', units: 'min' },
]

const peakArtifact = {
  id: 'AOUT-PEAKS',
  name: 'peak_table',
  dataKind: 'table',
  inlineValue: {
    columns: COLUMNS,
    rows: [
      { peak: 1, rt_min: 10, height_pa: 512.4, area_pa_min: 12.5, width_min: 0.31, area_percent: 11.2, saturated: false, flags: [], start_min: 9.8, end_min: 10.4 },
      // An unresolved area: the integration declares it null, it is NOT zero.
      { peak: 2, rt_min: 20, height_pa: 44.1, area_pa_min: null, width_min: null, area_percent: null, saturated: true, flags: ['SATURATED'], start_min: 19.9, end_min: 20.1 },
    ],
  },
}

/** jsdom has no layout: give the svg + its wrapper a real box so the marker
 *  hit test maps. Returns the element to hover. */
function mount(bindings?: Record<string, unknown>) {
  render(<ChromatogramView artifact={signal} markerArtifact={peakArtifact} showMarkerTable={false} {...(bindings ? { bindings } : {})} />)
  const svg = screen.getByTestId('chromatogram-svg')
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 300, width: 800, height: 300, toJSON: () => ({}) } as DOMRect
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ ...box, bottom: 240, height: 240 } as DOMRect)
  const wrapper = svg.parentElement as HTMLElement
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(box)
  return svg
}

/** Hover the plot at a retention time (the marker hit test is ±8 svg units). */
function hover(svg: Element, rtMin: number) {
  const viewBoxWidth = Number(svg.getAttribute('viewBox')?.split(' ')[2] ?? 720)
  const hostWidth = 800
  const plotFraction = rtMin / 40
  const x = (72 + plotFraction * (viewBoxWidth - 72 - 14)) * (hostWidth / viewBoxWidth)
  fireEvent.mouseMove(svg, { clientX: x, clientY: 100 })
}

describe('ChromatogramView — peak tooltip carries the integrated values', () => {
  it('shows the area (with the artifact-declared units) and the area share', () => {
    const svg = mount()
    hover(svg, 10)

    const tip = screen.getByTestId('chromatogram-peak-tooltip')
    expect(tip.textContent).toContain('RT 10 min')
    expect(tip.textContent).toContain('area_pa_min (pA*min): 12.5')
    expect(tip.textContent).toContain('area_percent (% of reported total): 11.2')
    expect(tip.textContent).toContain('height_pa (pA): 512.4')
    expect(tip.textContent).toContain('start_min (min): 9.8')
    // The marker keeps the same values on its native title.
    expect(screen.getByTestId('chromatogram-marker-0').querySelector('title')?.textContent).toContain('area_pa_min (pA*min) 12.5')
  })

  it('a DECLARED-null area renders an explicit gap — never 0', () => {
    const svg = mount()
    hover(svg, 20)

    const tip = screen.getByTestId('chromatogram-peak-tooltip')
    expect(tip.textContent).toContain('area_pa_min (pA*min): —')
    expect(tip.textContent).toContain('area_percent (% of reported total): —')
    expect(tip.textContent).not.toContain('area_pa_min (pA*min): 0')
    // Saturation and flags are words, not colour alone.
    expect(tip.textContent).toContain('SATURATED')
  })

  it('a declared markerTooltipFields binding selects and orders the lines', () => {
    const svg = mount({ markerTooltipFields: ['area_pa_min', 'height_pa'] })
    hover(svg, 10)

    const tip = screen.getByTestId('chromatogram-peak-tooltip')
    expect(tip.textContent).toContain('area_pa_min (pA*min): 12.5')
    expect(tip.textContent).toContain('height_pa (pA): 512.4')
    // A column the binding does not name is not rendered.
    expect(tip.textContent).not.toContain('width_min')
  })

  it('no tooltip without a peak under the cursor', () => {
    const svg = mount()
    hover(svg, 15)
    expect(screen.queryByTestId('chromatogram-peak-tooltip')).toBeNull()
  })

  it('renders OUTSIDE the chart pane (portalled to the body) so the scrolling pane and the chat column cannot clip it', () => {
    const svg = mount()
    hover(svg, 10)

    const tip = screen.getByTestId('chromatogram-peak-tooltip')
    // Not a descendant of the chart (its pane is overflow:auto) — the tooltip
    // must escape that clipping box entirely.
    const chart = screen.getByTestId('view-spec-chromatogram')
    expect(chart.contains(tip)).toBe(false)
    expect(tip.parentElement).toBe(document.body)
    // Fixed to the cursor, on the top of the stacking order (above the chat).
    expect(tip.className).toContain('chromatogram__peak-tooltip--fixed')
    expect(Number(tip.style.left.replace('px', ''))).toBeGreaterThan(0)
  })
})
