// @vitest-environment jsdom
/**
 * GcSampleComparison — the stacked standard/sample view.
 *
 * Pins the two things a scientist checks first: both traces are drawn on the
 * SAME time axis (else peak positions are not comparable), and the comparison
 * is read-only (preview engine only — no drafts, no records).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GcSampleComparison } from './GcSampleComparison'
import { apiClient } from '../../shared/api/client'

vi.mock('../../shared/api/client', () => ({
  apiClient: {
    listStorageDevices: vi.fn(),
    browseStorage: vi.fn(),
    getGcTrace: vi.fn(),
    previewGcIntegration: vi.fn(),
  },
}))

const assignment = {
  label: 'Methyl decanoate',
  compound_ref: { kind: 'ontology', id: 'FAME-LOCAL:methyl-decanoate-n10', namespace: 'FAME-LOCAL', label: 'Methyl decanoate' },
  expected_rt_min: 10.05,
  rt_window_min: 0.15,
  assignment_state: 'verified',
  provenance: { source_run_ref: { id: 'ANR-1' }, source_peak_label: '1' },
}

beforeEach(() => {
  vi.mocked(apiClient.listStorageDevices).mockResolvedValue({ devices: [{ id: 'gc-fid-nas', label: 'GC NAS', kind: 'local-mount', default: true }] })
  vi.mocked(apiClient.browseStorage).mockResolvedValue({
    success: true, deviceId: 'gc-fid-nas', path: 'machine1',
    entries: [{ name: 'KERRYGOLD.D', path: 'machine1/KERRYGOLD.D', isDirectory: true }],
  })
  vi.mocked(apiClient.getGcTrace).mockImplementation(async (_device, directoryKey) => ({
    success: true,
    nPoints: 3,
    returnedPoints: 3,
    t0Min: 0,
    tEndMin: 40,
    axisUnits: 'min',
    signalUnits: 'pA',
    yMinPa: 0,
    yMaxPa: 10,
    timeMin: [0, 10, 20, 30, 40],
    signalPa: directoryKey.includes('KERRYGOLD') ? [0, 6, 0, 3, 0] : [0, 9, 0, 1, 0],
  }))
  const peak = (rtMin: number, areaPaS: number) => ({ peak: Math.round(rtMin), rtMin, startMin: rtMin - 0.1, endMin: rtMin + 0.1, heightPa: areaPaS / 10, areaPaMin: areaPaS / 60, areaPaS, areaPercent: 0, widthMin: 0.2, symmetry: 1, saturated: false, flags: [] })
  vi.mocked(apiClient.previewGcIntegration).mockImplementation(async (input) => {
    const isStandard = String(input.directoryKey).includes('RESTEK')
    const peaks = isStandard
      // The standard: one component at 10.05 min with area 120.
      ? [peak(10.05, 120)]
      // The sample: the matching component (area 60) plus an UNMATCHED peak (area 40).
      : [peak(10.1, 60), peak(20, 40)]
    return {
      success: true,
      peaks,
      summary: { peakCount: peaks.length, totalAreaPaMin: 0, totalAreaPaS: peaks.reduce((sum, p) => sum + p.areaPaS, 0) },
      effectiveParams: { areaRejectPaS: 0, areaRejectPaMin: 0, heightRejectPa: 0, baselineWindowS: 12, peakWidthS: 12, slopeSensitivity: 0.001, solventExclusions: [] },
    }
  })
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

describe('GcSampleComparison — stacked view', () => {
  it('preserves the previous comparison and sample choice when standard assignments are revised',async()=>{
    const props={deviceId:'gc-fid-nas',timedEvents:[],assignments:[assignment as never]}
    const {rerender}=render(<GcSampleComparison {...props}/>)
    fireEvent.click(screen.getByRole('button',{name:'Browse'}))
    fireEvent.click(await screen.findByRole('button',{name:/KERRYGOLD\.D/}))
    fireEvent.click(screen.getByRole('button',{name:/Compare/}))
    await screen.findByTestId('gc-compare-summary')
    const calls=vi.mocked(apiClient.previewGcIntegration).mock.calls.length
    rerender(<GcSampleComparison {...props} assignments={[{...assignment,label:'Revised compound',compound_ref:{...assignment.compound_ref,id:'FAME-LOCAL:revised'}} as never]}/>)
    expect(screen.getByTestId('gc-comparison-needs-review')).toBeVisible()
    expect(screen.getByText('Methyl decanoate')).toBeVisible()
    expect(apiClient.previewGcIntegration).toHaveBeenCalledTimes(calls)
    fireEvent.click(screen.getByRole('button',{name:/Compare.*KERRYGOLD/}))
    await waitFor(()=>expect(screen.queryByTestId('gc-comparison-needs-review')).toBeNull())
    expect(screen.getByText('Revised compound')).toBeVisible()
  })
  it('draws the standard and the sample on the same time axis', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        standardAcquisition={{ deviceId: 'gc-fid-nas', directoryKey: 'machine1/RESTEK.D' }}
        timedEvents={[{ at_min: 2.76, integration: 'off' }, { at_min: 6.79, integration: 'on' }]}
        areaRejectPaMin={1.666667}
        assignments={[assignment as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    const sample = await screen.findByRole('button', { name: /KERRYGOLD\.D/ })
    fireEvent.click(sample)
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    await screen.findByTestId('gc-stack')
    // Both traces are fetched and both canvases are drawn.
    expect(apiClient.getGcTrace).toHaveBeenCalledWith('gc-fid-nas', 'machine1/KERRYGOLD.D', 4000)
    expect(apiClient.getGcTrace).toHaveBeenCalledWith('gc-fid-nas', 'machine1/RESTEK.D', 4000)
    // ONE figure: a single shared time axis for both traces (one svg, one zoom).
    expect(screen.getAllByTestId('gc-stack-svg')).toHaveLength(1)
    expect(screen.getByText(/shared time axis/)).toBeTruthy()
    // Read-only: the comparison never compiles a draft or writes a record.
    // Two preview calls (sample + the standard's own areas), both ephemeral.
    expect(apiClient.previewGcIntegration).toHaveBeenCalledTimes(2)
    const call = vi.mocked(apiClient.previewGcIntegration).mock.calls[0]![0] as Record<string, unknown>
    // The declared events (including the solvent window) are sent as timedEvents.
    expect(call.timedEvents).toEqual([
      { atMin: 2.76, integration: 'off' },
      { atMin: 6.79, integration: 'on' },
    ])
    // The sample carries its OWN minimum peak area (defaulting to the standard's).
    expect(call.areaRejectPaS).toBe(100)
  })

  it('keeps the comparison table readable: compact by default, with a text-size control', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        timedEvents={[]}
        assignments={[{ ...assignment, label: 'Methyl decanoate with a long descriptive name' } as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    const wrap = await screen.findByTestId('gc-compare-table')
    // Compact default so the component name and percentage fit together.
    expect(wrap.style.fontSize).toBe('0.72rem')
    // The pinned (sticky) component column is the scroll anchor.
    const firstCell = wrap.querySelector('tbody td:first-child')
    expect(firstCell?.textContent).toMatch(/Methyl decanoate/)
    fireEvent.click(screen.getByTestId('gc-compare-font-smaller'))
    expect(screen.getByTestId('gc-compare-table').style.fontSize).toBe('0.68rem')
    fireEvent.click(screen.getByTestId('gc-compare-font-larger'))
    fireEvent.click(screen.getByTestId('gc-compare-font-larger'))
    expect(screen.getByTestId('gc-compare-table').style.fontSize).toBe('0.76rem')
  })

  it('reports the area ratio and BOTH composition denominators, and says what each means', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        standardAcquisition={{ deviceId: 'gc-fid-nas', directoryKey: 'machine1/RESTEK.D' }}
        timedEvents={[]}
        assignments={[assignment as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    await screen.findByTestId('gc-compare-definitions')
    const cells = Array.from(screen.getByTestId('gc-compare-table').querySelectorAll('tbody tr:first-child td')).map((td) => td.textContent)
    // Component | Std RT | Sample RT | ΔRT | Std area | Sample area | ratio | share of matched | of total sample
    expect(cells[4]).toBe('120.0')
    expect(cells[5]).toBe('60.0')
    expect(cells[6]).toBe('0.500×')   // 60 / 120 — an area ratio, NOT a calibrated amount
    expect(cells[7]).toBe('100.00')  // 60 / matched FAME area (60)
    expect(cells[8]).toBe('60.00')   // 60 / ALL sample area (60 + 40 unmatched)
    // The denominators are stated on the board.
    expect(screen.getByTestId('gc-compare-definitions')).toHaveTextContent(/Share of matched divides by the sample's matched FAME area/)
    expect(screen.getByTestId('gc-compare-definitions')).toHaveTextContent(/Of total sample divides by ALL/)
  })

  it('shows a hover tooltip naming the peak under the cursor', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        standardAcquisition={{ deviceId: 'gc-fid-nas', directoryKey: 'machine1/RESTEK.D' }}
        timedEvents={[]}
        assignments={[assignment as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    const svg = await screen.findByTestId('gc-stack-svg')
    // jsdom has no layout: give the figure a real box so the hit test maps.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 920, bottom: 430, width: 920, height: 430, toJSON: () => ({}) } as DOMRect)
    // x for RT 10.05 min on the shared 0..40 axis, in the STANDARD panel (top).
    const x = 64 + (10.05 / 40) * (920 - 64 - 18)
    fireEvent.mouseMove(svg, { clientX: x, clientY: 60 })
    const tooltip = await screen.findByTestId('gc-stack-tooltip')
    expect(tooltip).toHaveTextContent(/Standard · peak/)
    expect(tooltip).toHaveTextContent(/RT 10\.050 min/)
    expect(tooltip).toHaveTextContent(/Identity Methyl decanoate/)
    fireEvent.mouseLeave(svg)
    expect(screen.queryByTestId('gc-stack-tooltip')).toBeNull()
  })

  it('shows the chain designation in the row and the full Restek record in the tooltip', async () => {
    const library = {
      id: 'restek-35077',
      name: 'Restek 35077 Food Industry FAME Mix',
      gcLibrary: true,
      candidates: [
        { compoundId: 'FAME-LOCAL:methyl-decanoate-n10', name: 'Methyl decanoate — C10:0', chain: 'C10:0', cas: '110-42-9', fractionPercent: 4, concentrationMgPerMl: 40, referenceRtMin: 24.5 },
      ],
    }
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        timedEvents={[]}
        assignments={[assignment as never]}
        library={library as never}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    const cell = await screen.findByTestId('gc-compare-component-FAME-LOCAL:methyl-decanoate-n10')
    // The structural nomenclature is part of the label itself…
    expect(cell.textContent).toBe('Methyl decanoate — C10:0')
    // …and the full Restek record rides the tooltip.
    expect(cell.getAttribute('title')).toBe('Methyl decanoate — C10:0 · CAS 110-42-9 · 40 mg/mL · supplier tR 24.50 min')
  })

  it('integrates the SAMPLE under the standard\'s declared regional settings', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        standardAcquisition={{ deviceId: 'gc-fid-nas', directoryKey: 'machine1/RESTEK.D' }}
        timedEvents={[
          { at_min: 2.76, integration: 'off' },
          { at_min: 6.79, integration: 'on' },
          // The late-region regime the scientist declared on the standard.
          { at_min: 40, integration: 'on', slope_sensitivity: 0.002, peak_width_s: 30, area_reject_pa_min: 5 },
        ]}
        assignments={[assignment as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    await screen.findByTestId('gc-compare-summary')
    const sampleCall = vi.mocked(apiClient.previewGcIntegration).mock.calls[0]![0] as Record<string, any>
    // The SAMPLE request carries the regional events — not just the solvent band.
    expect(sampleCall.timedEvents).toHaveLength(3)
    expect(sampleCall.timedEvents[2]).toMatchObject({ atMin: 40, integration: 'on', slopeSensitivity: 0.002, peakWidthS: 30, areaRejectPaMin: 5 })
    expect(sampleCall.solventExclusions).toBeUndefined()
    // The standard preview gets the same regime.
    const standardCall = vi.mocked(apiClient.previewGcIntegration).mock.calls[1]![0] as Record<string, any>
    expect(standardCall.timedEvents).toHaveLength(3)
  })

  it('matches a named standard component to the nearest sample peak inside the window', async () => {
    render(
      <GcSampleComparison
        deviceId="gc-fid-nas"
        timedEvents={[]}
        assignments={[assignment as never]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Browse' }))
    fireEvent.click(await screen.findByRole('button', { name: /KERRYGOLD\.D/ }))
    fireEvent.click(screen.getByRole('button', { name: /Compare/ }))
    await waitFor(() => expect(screen.getByTestId('gc-compare-summary')).toHaveTextContent(/1 of 1 named standard components matched/))
    expect(screen.getByText('Methyl decanoate')).toBeTruthy()
  })
})
