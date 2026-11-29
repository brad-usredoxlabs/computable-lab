// @vitest-environment jsdom
/**
 * ChromatogramCanvas — the view must never trap the scientist.
 *
 * Pins:
 *  - drag-to-zoom works and the view range actually narrows;
 *  - the view can ALWAYS be reset (Reset view is mounted and enabled whenever
 *    zoomed — it is never a control that disappears);
 *  - Zoom back steps one level out of a zoom;
 *  - Escape and double-click reset the view;
 *  - an exclusion gesture drops the mode back to zoom, so a following drag
 *    cannot silently create a second (mistaken) exclusion region;
 *  - dragging off the plot CANCELS, never commits a surprise region.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChromatogramCanvas, type ChromatogramPeak } from './ChromatogramCanvas'

const VIEW_W = 920
const PAD_L = 64
const PAD_R = 18
const PLOT_W = VIEW_W - PAD_L - PAD_R

function mkTrace(): { timeMin: number[]; signalPa: number[] } {
  const timeMin: number[] = []
  const signalPa: number[] = []
  for (let t = 0; t <= 40; t += 0.1) {
    timeMin.push(Number(t.toFixed(2)))
    signalPa.push(100 + Math.abs(Math.sin(t / 3)) * 500)
  }
  return { timeMin, signalPa }
}

const PEAKS: ChromatogramPeak[] = [
  {
    peak: 1,
    rtMin: 8.5,
    startMin: 8.2,
    endMin: 8.8,
    heightPa: 400,
    areaPaMin: 12,
    areaPaS: 720,
    areaPercent: 40,
    widthMin: 0.03,
    symmetry: 1,
    saturated: false,
    flags: [],
  },
]

/** clientX that maps to a given retention time in the CURRENT view. */
function clientXFor(minX: number, maxX: number, t: number): number {
  const plotFrac = (t - minX) / (maxX - minX)
  const svgX = PAD_L + plotFrac * PLOT_W
  return (svgX / VIEW_W) * VIEW_W
}

function renderCanvas(overrides: Partial<React.ComponentProps<typeof ChromatogramCanvas>> = {}) {
  const trace = mkTrace()
  const onAddSolventExclusion = vi.fn()
  const props: React.ComponentProps<typeof ChromatogramCanvas> = {
    timeMin: trace.timeMin,
    signalPa: trace.signalPa,
    peaks: PEAKS,
    selectedPeak: null,
    onSelectPeak: vi.fn(),
    solventExclusions: [],
    onAddSolventExclusion,
    t0Min: 0,
    tEndMin: 40,
    ...overrides,
  }
  const utils = render(<ChromatogramCanvas {...props} />)
  return { ...utils, onAddSolventExclusion }
}

function drag(svg: Element, fromT: number, toT: number, minX = 0, maxX = 40) {
  fireEvent.mouseDown(svg, { clientX: clientXFor(minX, maxX, fromT), button: 0 })
  fireEvent.mouseMove(svg, { clientX: clientXFor(minX, maxX, toT) })
  fireEvent.mouseUp(svg, { clientX: clientXFor(minX, maxX, toT) })
}

function shownRange(): string {
  const hint = screen.getByText(/Showing .* min · FID response/)
  return hint.textContent ?? ''
}

beforeEach(() => {
  // jsdom has no layout: give the SVG a real box so clientX→time maps linearly.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: VIEW_W,
    bottom: 320,
    width: VIEW_W,
    height: 320,
    toJSON: () => ({}),
  } as DOMRect)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('ChromatogramCanvas — zoom is escapable', () => {
  it('zooms to the dragged range, then Reset view returns to the full range', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')
    expect(shownRange()).toContain('0.00')
    expect(shownRange()).toContain('40.00')

    drag(svg, 10, 20)
    expect(shownRange()).toContain('10.00')
    expect(shownRange()).toContain('20.00')

    const reset = screen.getByTestId('gc-canvas-zoom-reset')
    expect((reset as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(reset)

    expect(shownRange()).toContain('0.00')
    expect(shownRange()).toContain('40.00')
    expect((screen.getByTestId('gc-canvas-zoom-reset') as HTMLButtonElement).disabled).toBe(true)
  })

  it('Zoom back steps one level out of nested zooms', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')
    drag(svg, 5, 30)
    drag(svg, 10, 15, 5, 30)
    expect(shownRange()).toContain('10.00')

    fireEvent.click(screen.getByTestId('gc-canvas-zoom-out'))
    expect(shownRange()).toContain('5.00')
    expect(shownRange()).toContain('30.00')

    fireEvent.click(screen.getByTestId('gc-canvas-zoom-out'))
    expect(shownRange()).toContain('0.00')
    expect(shownRange()).toContain('40.00')
  })

  it('Escape resets the view', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')
    drag(svg, 12, 18)
    expect(shownRange()).toContain('12.00')
    fireEvent.keyDown(svg, { key: 'Escape' })
    expect(shownRange()).toContain('0.00')
  })

  it('double-click resets the view', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')
    drag(svg, 12, 18)
    fireEvent.doubleClick(svg)
    expect(shownRange()).toContain('40.00')
  })

  it('Reset view is mounted even when NOT zoomed (never a vanishing control)', () => {
    renderCanvas()
    const reset = screen.getByTestId('gc-canvas-zoom-reset')
    expect(reset).toBeTruthy()
    expect((reset as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('ChromatogramCanvas — exclusion gestures', () => {
  it('commits exactly one exclusion and drops back to zoom mode', () => {
    const { onAddSolventExclusion } = renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')

    fireEvent.click(screen.getByTestId('gc-canvas-mode-exclude'))
    drag(svg, 1.5, 6.5)
    expect(onAddSolventExclusion).toHaveBeenCalledTimes(1)
    expect(onAddSolventExclusion).toHaveBeenCalledWith({ startMin: 1.5, endMin: 6.5 })

    // The mode reverted: a following drag ZOOMS instead of creating a second
    // (mistaken) exclusion region.
    drag(svg, 10, 20)
    expect(onAddSolventExclusion).toHaveBeenCalledTimes(1)
    expect(shownRange()).toContain('10.00')
  })

  it('dragging off the plot cancels instead of committing a surprise region', () => {
    const { onAddSolventExclusion } = renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')

    fireEvent.click(screen.getByTestId('gc-canvas-mode-exclude'))
    fireEvent.mouseDown(svg, { clientX: clientXFor(0, 40, 2), button: 0 })
    fireEvent.mouseMove(svg, { clientX: clientXFor(0, 40, 5) })
    fireEvent.mouseLeave(svg)
    fireEvent.mouseUp(svg, { clientX: clientXFor(0, 40, 5) })

    expect(onAddSolventExclusion).not.toHaveBeenCalled()
    expect(shownRange()).toContain('0.00')
    expect(shownRange()).toContain('40.00')
  })
})

describe('ChromatogramCanvas — peak tooltip carries the INTEGRATED values', () => {
  it('hovering a peak marker shows its area in pA·s and pA·min plus the area share', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')
    expect(screen.queryByTestId('gc-canvas-tooltip')).toBeNull()

    fireEvent.mouseMove(svg, { clientX: clientXFor(0, 40, 8.5) })

    const tip = screen.getByTestId('gc-canvas-tooltip')
    expect(tip.getAttribute('role')).toBe('tooltip')
    expect(tip.textContent).toContain('Peak 1')
    // The integrated area reaches the tooltip in BOTH declared units (the
    // peak table's two area columns), never a single ambiguous number.
    expect(tip.textContent).toContain('Area 720.0 pA·s (12.00 pA·min)')
    expect(tip.textContent).toContain('Area 40.00 % of trace area')
    expect(tip.textContent).toContain('Height 400.0 pA')
    // The native <title> carries the same values (reachable without a pointer).
    expect(screen.getByTestId('gc-canvas-peak-1').querySelector('title')?.textContent).toContain('Area 720.0 pA·s')
  })

  it('the tooltip follows the cursor between peaks and disappears off any peak', () => {
    renderCanvas()
    const svg = screen.getByTestId('gc-canvas-svg')

    fireEvent.mouseMove(svg, { clientX: clientXFor(0, 40, 8.5) })
    expect(screen.getByTestId('gc-canvas-tooltip')).toBeTruthy()

    // Far from every peak: no box (an empty hover target is not a stale one).
    fireEvent.mouseMove(svg, { clientX: clientXFor(0, 40, 30) })
    expect(screen.queryByTestId('gc-canvas-tooltip')).toBeNull()

    fireEvent.mouseMove(svg, { clientX: clientXFor(0, 40, 8.5) })
    expect(screen.getByTestId('gc-canvas-tooltip')).toBeTruthy()
    fireEvent.mouseLeave(svg)
    expect(screen.queryByTestId('gc-canvas-tooltip')).toBeNull()
  })

  it('an unresolved area renders an explicit gap — never 0', () => {
    const unresolved: ChromatogramPeak = {
      ...PEAKS[0]!,
      areaPaMin: null,
      areaPaS: null,
      areaPercent: null,
      heightPa: null,
    }
    renderCanvas({ peaks: [unresolved] })
    fireEvent.mouseMove(screen.getByTestId('gc-canvas-svg'), { clientX: clientXFor(0, 40, 8.5) })

    const text = screen.getByTestId('gc-canvas-tooltip').textContent ?? ''
    expect(text).toContain('Area — pA·s (— pA·min)')
    expect(text).toContain('Area — % of trace area')
    expect(text).toContain('Height — pA')
    expect(text).not.toContain('0.0 pA·s')
  })

  it('saturation and flags are stated in words (never colour alone)', () => {
    renderCanvas({
      peaks: [{ ...PEAKS[0]!, saturated: true, flags: ['UNRECOVERABLE_SATURATED'] }],
    })
    fireEvent.mouseMove(screen.getByTestId('gc-canvas-svg'), { clientX: clientXFor(0, 40, 8.5) })

    const text = screen.getByTestId('gc-canvas-tooltip').textContent ?? ''
    expect(text).toContain('Saturated — area unrecoverable')
    expect(text).toContain('UNRECOVERABLE_SATURATED')
  })
})
