// @vitest-environment jsdom
/**
 * ChromatogramView — declared integration-off regions.
 *
 * Pins the two things the Identify-Peaks board must do with the solvent region
 * declared on the previous step: SHADE it, and EXCLUDE it from the y autoscale
 * (otherwise the solvent front flattens every analyte peak).
 *
 * Also pins the herringbone: neighbouring peak labels take different rows, so
 * fatty-acid names never print on top of each other.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { ChromatogramView } from './ChromatogramView'

afterEach(cleanup)

const axis = Array.from({ length: 41 }, (_, i) => i)
// A huge solvent front at 3 min (1000) and small analyte peaks (5) elsewhere.
const values = axis.map((t) => (t === 3 ? 1000 : t % 5 === 0 ? 5 : 1))

const signal = { id: 'AOUT-SIGNAL', name: 'signal_plus_baseline', dataKind: 'signal', inlineValue: { axis, values, axis_units: 'min', value_units: 'pA' } }

function peakRow(peak: number, rt: number) {
  return { peak, rt_min: rt, height_pa: 5, area_pa_min: 1, saturated: false, flags: [] }
}
const peakArtifact = {
  id: 'AOUT-PEAKS',
  name: 'peak_table',
  dataKind: 'table',
  inlineValue: { columns: [{ name: 'peak' }, { name: 'rt_min' }], rows: [peakRow(1, 10), peakRow(2, 15), peakRow(3, 20), peakRow(4, 25), peakRow(5, 30)] },
}

describe('ChromatogramView — declared solvent region', () => {
  it('shades the region and keeps the analyte peaks visible (y excludes it)', () => {
    render(
      <ChromatogramView
        artifact={signal}
        markerArtifact={peakArtifact}
        showMarkerTable={false}
        excludeRegions={[{ startMin: 2, endMin: 4 }]}
      />,
    )
    expect(screen.getByTestId('chromatogram-excluded-0')).toBeTruthy()
    // The top y tick must be near the analyte peak height, not the 1000 pA front.
    const labels = Array.from(document.querySelectorAll('.chromatogram__ticklabel')).map((node) => Number(node.textContent))
    const maxTick = Math.max(...labels.filter((value) => Number.isFinite(value)))
    expect(maxTick).toBeLessThan(60)
  })

  it('uses the full range when no region is declared', () => {
    render(<ChromatogramView artifact={signal} markerArtifact={peakArtifact} showMarkerTable={false} />)
    const labels = Array.from(document.querySelectorAll('.chromatogram__ticklabel')).map((node) => Number(node.textContent))
    expect(Math.max(...labels.filter((value) => Number.isFinite(value)))).toBeGreaterThan(500)
    expect(screen.queryByTestId('chromatogram-excluded-0')).toBeNull()
  })

  it('prints NO peak labels on the trace — the identity is a hover tooltip', async () => {
    const { fireEvent } = await import('@testing-library/react')
    render(<ChromatogramView artifact={signal} markerArtifact={peakArtifact} showMarkerTable={false} />)
    // No printed labels at all (they crowded the trace).
    expect(document.querySelectorAll('.chromatogram__markerlabel')).toHaveLength(0)
    expect(document.querySelectorAll('.chromatogram__leader')).toHaveLength(0)
    const svg = screen.getByTestId('chromatogram-svg')
    // jsdom has no layout: give the svg a real box so the hit test maps.
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 240, width: 800, height: 240, toJSON: () => ({}) } as DOMRect)
    const wrapper = svg.parentElement as HTMLElement
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 300, width: 800, height: 300, toJSON: () => ({}) } as DOMRect)
    // Hover the marker at RT 20 min (peak 3).
    const svgWidth = Number(svg.getAttribute('viewBox')?.split(' ')[2] ?? 720)
    const hostWidth = 800
    const plotFraction = (20 - 0) / 40
    const x = (64 + plotFraction * (svgWidth - 64 - 18)) * (hostWidth / svgWidth)
    fireEvent.mouseMove(svg, { clientX: x, clientY: 100 })
    const tooltip = await screen.findByTestId('chromatogram-peak-tooltip')
    expect(tooltip).toHaveTextContent('3')
    expect(tooltip).toHaveTextContent(/RT 20/)
    fireEvent.mouseLeave(svg)
    expect(screen.queryByTestId('chromatogram-peak-tooltip')).toBeNull()
  })
})
