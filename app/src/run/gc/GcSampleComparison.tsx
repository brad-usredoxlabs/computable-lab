/**
 * GcSampleComparison — compare a sample's chromatogram against the reviewed
 * standard, READ-ONLY.
 *
 * This is the scientist's next question after the standard is reviewed: which
 * sample peaks correspond to the named standard components, and how big are
 * they relative to each other? It answers that with the SAME declared
 * integration settings the standard was reviewed with (solvent exclusions and
 * area reject), runs them through the ephemeral preview engine (no records,
 * no drafts), and reports the matches — plus everything it could not match.
 *
 * Nothing here is a saved analysis and nothing is a calibrated quantity.
 */
import { useState } from 'react'
import { apiClient } from '../../shared/api/client'
import type { GcAssignment } from './gcReviewClient'
import type { GcCompoundClass } from '../../shared/api/client'
import type { ChromatogramPeak } from './ChromatogramCanvas'
import { StackedChromatograms } from './StackedChromatograms'

interface Device { id: string; label: string; default?: boolean }
interface Entry { name: string; path: string; isDirectory: boolean }

export interface SampleComparisonProps {
  deviceId: string
  /** The standard's own acquisition, so both traces can be stacked on one time axis. */
  standardAcquisition?: { deviceId: string; directoryKey: string }
  /** The exact settings the standard was integrated with. */
  timedEvents: Array<{
    at_min: number
    integration: 'on' | 'off'
    /** Regional overrides declared on the standard's integration. */
    slope_sensitivity?: number
    peak_width_s?: number
    area_reject_pa_min?: number
    height_reject_pa?: number
  }>
  areaRejectPaMin?: number
  /** The reviewed standard's named peaks (identity + measured RT). */
  assignments: GcAssignment[]
  /** The DECLARED standard library, so the table can show the full component
   *  name (chain · name · CAS · certified fraction) rather than whatever short
   *  label was stored on the assignment. */
  library?: GcCompoundClass | null
  disabled?: boolean
}

interface MatchRow {
  label: string
  compoundId: string
  standardRtMin: number
  sampleRtMin: number | null
  deltaRtMin: number | null
  standardAreaPaS: number | null
  areaPaS: number | null
  /** sample area ÷ standard area — an AREA RATIO, not a calibrated amount. */
  ratioToStandard: number | null
  /** this peak ÷ the matched FAME area of the sample (the named subset). */
  shareOfMatchedPct: number | null
  /** this peak ÷ ALL integrated sample area (unmatched peaks included). */
  shareOfTotalSamplePct: number | null
  state: 'matched' | 'outside-window'
}

export function GcSampleComparison({ deviceId, standardAcquisition, timedEvents, areaRejectPaMin, assignments, library = null, disabled = false }: SampleComparisonProps) {
  /**
   * The full component description exactly as the declared standard carries it:
   * chain (with isomer geometry), chemical name, CAS and certified fraction.
   * Falls back to the stored assignment label when the library does not declare
   * the component (never invented).
   */
  /** Compact row name: the fatty-acid chain designation + chemical name, e.g.
   *  "C8:0 · Methyl caprylate" — the chemical assignment must be visible, not
   *  only in the tooltip. */
  const findCandidate = (compoundId: string) =>
    library?.candidates.find(
      (entry) => entry.compoundId === compoundId || (entry.aliases ?? []).includes(compoundId),
    )
  const shortComponentName = (compoundId: string, fallback: string): string => {
    const candidate = findCandidate(compoundId)
    if (!candidate) return fallback
    // The stored label already carries the nomenclature ("Methyl oleate — C18:1 (c9)").
    return candidate.name
  }

  const fullComponentName = (compoundId: string, fallback: string): string => {
    const candidate = findCandidate(compoundId)
    if (!candidate) return fallback
    const parts: string[] = [candidate.name]
    if (candidate.cas) parts.push(`CAS ${candidate.cas}`)
    if (typeof candidate.concentrationMgPerMl === 'number') parts.push(`${candidate.concentrationMgPerMl} mg/mL`)
    else if (typeof candidate.fractionPercent === 'number') parts.push(`${candidate.fractionPercent}% by weight`)
    if (typeof candidate.referenceRtMin === 'number') parts.push(`supplier tR ${candidate.referenceRtMin.toFixed(2)} min`)
    return parts.join(' · ')
  }
  const [devices, setDevices] = useState<Device[] | null>(null)
  const [selectedDevice, setSelectedDevice] = useState(deviceId)
  const [entries, setEntries] = useState<Entry[]>([])
  const [path, setPath] = useState('')
  const [sampleKey, setSampleKey] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [rows, setRows] = useState<MatchRow[] | null>(null)
  const [unmatched, setUnmatched] = useState<Array<{ rtMin: number; areaPaS: number | null }>>([])
  const [totals, setTotals] = useState<{ matchedAreaPaS: number; totalSampleAreaPaS: number } | null>(null)
  const [peakLabels, setPeakLabels] = useState<{ standard: Record<number, string>; sample: Record<number, string> }>({ standard: {}, sample: {} })
  const [windowMin, setWindowMin] = useState(0.3)
  // Both traces for the stacked view (standard above, sample below, ONE time axis).
  const [standardTrace, setStandardTrace] = useState<{ timeMin: number[]; signalPa: number[]; t0Min: number; tEndMin: number } | null>(null)
  const [standardPeaksForPlot, setStandardPeaksForPlot] = useState<ChromatogramPeak[]>([])
  const [sampleTrace, setSampleTrace] = useState<{ timeMin: number[]; signalPa: number[]; t0Min: number; tEndMin: number } | null>(null)
  const [samplePeaksForPlot, setSamplePeaksForPlot] = useState<ChromatogramPeak[]>([])
  // The sample's own minimum peak area: a standard of every-peak-is-a-fatty-acid
  // can run at 100 pA*s, while a sample is screened for faint minor constituents.
  const [sampleAreaRejectPaS, setSampleAreaRejectPaS] = useState<string>(() => (areaRejectPaMin !== undefined ? (areaRejectPaMin * 60).toFixed(2) : '0'))
  const basis=JSON.stringify({assignments,timedEvents,areaRejectPaMin,standardAcquisition,selectedDevice,sampleKey,sampleAreaRejectPaS,windowMin})
  const [resultBasis,setResultBasis]=useState('')
  const [resultSampleKey,setResultSampleKey]=useState('')
  const stale=!!rows&&resultBasis!==basis
  // The table must fit the pane: compact by default, with a size control.
  const [tableRem, setTableRem] = useState(0.72)

  const loadDevices = async () => {
    if (devices) return
    try {
      const result = await apiClient.listStorageDevices()
      setDevices(result.devices)
      if (!selectedDevice && result.devices.length) setSelectedDevice(result.devices[0]!.id)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  const browse = async (target: string) => {
    setError('')
    try {
      const result = await apiClient.browseStorage(selectedDevice, target)
      setEntries(result.entries ?? [])
      setPath(result.path ?? target)
    } catch (cause) {
      setError((cause as Error).message)
    }
  }

  /**
   * The declared timed events, WITH their regional settings. The sample must be
   * integrated under the same regime as the standard (that is the whole point of
   * a regional threshold), so these are sent as timedEvents — the solvent
   * exclusions are already among them as off/on pairs.
   */
  const declaredEvents = timedEvents.map((event) => ({
    atMin: Number(event.at_min),
    integration: event.integration,
    ...(event.slope_sensitivity !== undefined ? { slopeSensitivity: Number(event.slope_sensitivity) } : {}),
    ...(event.peak_width_s !== undefined ? { peakWidthS: Number(event.peak_width_s) } : {}),
    ...(event.area_reject_pa_min !== undefined ? { areaRejectPaMin: Number(event.area_reject_pa_min) } : {}),
    ...(event.height_reject_pa !== undefined ? { heightRejectPa: Number(event.height_reject_pa) } : {}),
  }))

  const compare = async () => {
    if (!sampleKey) return
    setBusy('Integrating the sample with the standard\'s settings…')
    setError('')
    setRows(null)
    try {
      const [preview, standardPreview, sampleSeries, standardSeries] = await Promise.all([
       apiClient.previewGcIntegration({
        deviceId: selectedDevice,
        directoryKey: sampleKey,
        ...(declaredEvents.length ? { timedEvents: declaredEvents } : {
          solventExclusions: timedEvents
            .filter((event) => event.integration === 'off')
            .map((event) => {
              const on = timedEvents.find((other) => other.integration === 'on' && other.at_min > event.at_min)
              return { startMin: event.at_min, endMin: on?.at_min ?? event.at_min }
            }),
        }),
        areaRejectPaS: Number(sampleAreaRejectPaS) || 0,
       }),
       standardAcquisition
        ? apiClient.previewGcIntegration({
           deviceId: standardAcquisition.deviceId,
           directoryKey: standardAcquisition.directoryKey,
           ...(declaredEvents.length ? { timedEvents: declaredEvents } : {
             solventExclusions: timedEvents
              .filter((event) => event.integration === 'off')
              .map((event) => {
               const on = timedEvents.find((other) => other.integration === 'on' && other.at_min > event.at_min)
               return { startMin: event.at_min, endMin: on?.at_min ?? event.at_min }
              }),
           }),
           ...(areaRejectPaMin !== undefined ? { areaRejectPaMin } : {}),
          })
        : Promise.resolve(null),
       apiClient.getGcTrace(selectedDevice, sampleKey, 4000),
       standardAcquisition
        ? apiClient.getGcTrace(standardAcquisition.deviceId, standardAcquisition.directoryKey, 4000)
        : Promise.resolve(null),
      ])
      setSampleTrace({ timeMin: sampleSeries.timeMin, signalPa: sampleSeries.signalPa, t0Min: sampleSeries.t0Min, tEndMin: sampleSeries.tEndMin })
      setSamplePeaksForPlot((preview.peaks ?? []) as ChromatogramPeak[])
      setStandardPeaksForPlot((standardPreview?.peaks ?? []) as ChromatogramPeak[])
      if (standardSeries) {
        setStandardTrace({ timeMin: standardSeries.timeMin, signalPa: standardSeries.signalPa, t0Min: standardSeries.t0Min, tEndMin: standardSeries.tEndMin })
      }
      const samplePeaks = preview.peaks ?? []
      const standardPeaks = standardPreview?.peaks ?? []
      const used = new Set<number>()
      const matched: MatchRow[] = assignments.map((assignment) => {
        const standardRt = assignment.expected_rt_min
        // A group is matched as ONE peak: its label names the co-eluting set,
        // and its id keys the row. It never pretends to be two compounds.
        // The assignment's own label is the display label (it may carry the
        // structural nomenclature); the ref id is the identity key.
        const identity = assignment.group
          ? { id: assignment.group.id, label: assignment.label }
          : { id: assignment.compound_ref?.id ?? assignment.label, label: assignment.label }
        const candidates = samplePeaks.filter((peak) => Math.abs(peak.rtMin - standardRt) <= windowMin)
        const best = candidates.sort((a, b) => Math.abs(a.rtMin - standardRt) - Math.abs(b.rtMin - standardRt))[0]
        // The standard's own measured area for this component (same settings).
        const standardPeak = standardPeaks
          .filter((peak) => Math.abs(peak.rtMin - standardRt) <= windowMin)
          .sort((a, b) => Math.abs(a.rtMin - standardRt) - Math.abs(b.rtMin - standardRt))[0]
        if (!best) {
          return {
            label: identity.label, compoundId: identity.id, standardRtMin: standardRt,
            sampleRtMin: null, deltaRtMin: null, standardAreaPaS: standardPeak?.areaPaS ?? null, areaPaS: null,
            ratioToStandard: null, shareOfMatchedPct: null, shareOfTotalSamplePct: null,
            state: 'outside-window' as const,
          }
        }
        used.add(best.peak)
        return {
          label: identity.label, compoundId: identity.id, standardRtMin: standardRt,
          sampleRtMin: best.rtMin, deltaRtMin: best.rtMin - standardRt,
          standardAreaPaS: standardPeak?.areaPaS ?? null, areaPaS: best.areaPaS,
          ratioToStandard: standardPeak?.areaPaS ? (best.areaPaS ?? 0) / standardPeak.areaPaS : null,
          shareOfMatchedPct: null, shareOfTotalSamplePct: null, state: 'matched' as const,
        }
      })
      // TWO denominators, both stated on the board:
      //  - matched FAME area: the named subset only.
      //  - total integrated sample area: every detected sample peak, identified or not.
      const totalMatched = matched.reduce((sum, row) => sum + (row.areaPaS ?? 0), 0)
      const totalSample = samplePeaks.reduce((sum, peak) => sum + (peak.areaPaS ?? 0), 0)
      for (const row of matched) {
        row.shareOfMatchedPct = row.areaPaS !== null && totalMatched > 0 ? (row.areaPaS / totalMatched) * 100 : null
        row.shareOfTotalSamplePct = row.areaPaS !== null && totalSample > 0 ? (row.areaPaS / totalSample) * 100 : null
      }
      setTotals({ matchedAreaPaS: totalMatched, totalSampleAreaPaS: totalSample })
      const standardLabels: Record<number, string> = {}
      const sampleLabels: Record<number, string> = {}
      for (const row of matched) {
        if (row.state !== 'matched') continue
        const standardPeak = standardPeaks
          .filter((peak) => Math.abs(peak.rtMin - row.standardRtMin) <= windowMin)
          .sort((a, b) => Math.abs(a.rtMin - row.standardRtMin) - Math.abs(b.rtMin - row.standardRtMin))[0]
        if (standardPeak) standardLabels[standardPeak.peak] = row.label
        const samplePeak = samplePeaks.find((peak) => peak.rtMin === row.sampleRtMin)
        if (samplePeak) sampleLabels[samplePeak.peak] = row.label
      }
      setPeakLabels({ standard: standardLabels, sample: sampleLabels })
      setRows(matched)
      setResultBasis(basis)
      setResultSampleKey(sampleKey)
      setUnmatched(samplePeaks.filter((peak) => !used.has(peak.peak)).map((peak) => ({ rtMin: peak.rtMin, areaPaS: peak.areaPaS })))
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy('')
    }
  }

  const matchedCount = rows?.filter((row) => row.state === 'matched').length ?? 0

  return (
    <section id="gc-sample-comparison" tabIndex={-1} className="gc-compare" aria-label="Compare the standard with a sample" data-testid="gc-sample-comparison">
      <h3>Single-sample preview</h3>
      <p>Optional provisional preview. Use Compare multiple samples to open GC Analysis with the saved annotated standard.</p>
      {stale&&<p role="status" className="gc-review__warn" data-testid="gc-comparison-needs-review">Comparison needs review: the standard assignments, selected source or comparison settings changed. The results below retain their previous inputs. Compare again to use the revised inputs.</p>}
      <p className="gc-workflow__hint">
        Read-only comparison: the sample is integrated with the SAME solvent exclusions and area reject as the standard
        ({timedEvents.filter((event) => event.integration === 'off').length} exclusion region(s)). Nothing is saved and no
        quantity is calibrated.
      </p>

      <div className="gc-compare__pick">
        <label>
          Storage device
          <select
            value={selectedDevice}
            disabled={disabled || !!busy}
            onFocus={() => void loadDevices()}
            onChange={(event) => { setSelectedDevice(event.target.value); setEntries([]); setPath(''); void browse('') }}
          >
            <option value={selectedDevice}>{selectedDevice || 'Choose a device'}</option>
            {(devices ?? []).filter((device) => device.id !== selectedDevice).map((device) => (
              <option key={device.id} value={device.id}>{device.label}</option>
            ))}
          </select>
        </label>
        <button type="button" disabled={disabled || !!busy} onClick={() => void loadDevices().then(() => browse(path))}>Browse</button>
        <span className="gc-compare__path">/{path}</span>
        {path && <button type="button" disabled={disabled || !!busy} onClick={() => void browse(path.split('/').slice(0, -1).join('/'))}>Up</button>}
      </div>

      {entries.length > 0 && (
        <ul className="gc-compare__entries">
          {entries.filter((entry) => entry.isDirectory).map((entry) => {
            const isDotD = entry.name.toLowerCase().endsWith('.d')
            return (
              <li key={entry.path}>
                <button
                  type="button"
                  className={sampleKey === entry.path ? 'is-selected' : ''}
                  onClick={() => { if (isDotD) setSampleKey(entry.path); else void browse(entry.path) }}
                >
                  {isDotD ? '📦 ' : '📁 '}{entry.name}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="gc-compare__run">
        <label>
          Retention matching window (min)
          <input type="number" min={0} step={0.05} value={windowMin} disabled={disabled || !!busy} onChange={(event) => setWindowMin(Math.max(0, Number(event.target.value) || 0))} />
        </label>
        <label>
          Sample minimum peak area (pA·s)
          <input
            type="number"
            min={0}
            step={1}
            value={sampleAreaRejectPaS}
            disabled={disabled || !!busy}
            onChange={(event) => setSampleAreaRejectPaS(event.target.value)}
          />
          <span className="gc-workflow__hint" style={{ margin: 0 }}>
            standard used {areaRejectPaMin !== undefined ? `${(areaRejectPaMin * 60).toFixed(0)} pA·s` : 'its own value'}
          </span>
        </label>
        <button type="button" className="gc-workflow__primary" disabled={disabled || !!busy || !sampleKey} onClick={() => void compare()}>
          {busy || (sampleKey ? `Compare ${sampleKey.split('/').pop()}` : 'Choose a sample .D folder')}
        </button>
      </div>

      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{busy}</p>}

      {rows && (standardTrace || sampleTrace) && (
        <StackedChromatograms
          standard={{
            label: standardAcquisition?.directoryKey ?? 'Integrated standard',
            timeMin: standardTrace?.timeMin ?? [],
            signalPa: standardTrace?.signalPa ?? [],
            t0Min: standardTrace?.t0Min ?? 0,
            tEndMin: standardTrace?.tEndMin ?? 1,
            peaks: standardPeaksForPlot,
            peakLabels: peakLabels.standard,
          }}
          sample={{
            label: resultSampleKey,
            timeMin: sampleTrace?.timeMin ?? [],
            signalPa: sampleTrace?.signalPa ?? [],
            t0Min: sampleTrace?.t0Min ?? 0,
            tEndMin: sampleTrace?.tEndMin ?? 1,
            peaks: samplePeaksForPlot,
            peakLabels: peakLabels.sample,
          }}
          solventExclusions={timedEvents
            .filter((event) => event.integration === 'off')
            .map((event) => {
              const on = timedEvents.find((other) => other.integration === 'on' && other.at_min > event.at_min)
              return { startMin: event.at_min, endMin: on?.at_min ?? event.at_min }
            })}
        />
      )}

      {rows && (
        <>
          <p className="gc-workflow__hint" data-testid="gc-compare-summary">
            {matchedCount} of {rows.length} named standard components matched a sample peak · {unmatched.length} sample peak(s) unmatched.
          </p>
          <div className="gc-compare__table-bar">
            <strong>Component comparison</strong>
            <span className="gc-workflow__hint" style={{ margin: 0 }}>
              The component column stays put; the numbers scroll.
            </span>
            <div className="gc-compare__font">
              <button type="button" aria-label="Smaller table text" data-testid="gc-compare-font-smaller" disabled={tableRem <= 0.6} onClick={() => setTableRem((value) => Math.max(0.6, Number((value - 0.04).toFixed(2))))}>A−</button>
              <button type="button" aria-label="Larger table text" data-testid="gc-compare-font-larger" disabled={tableRem >= 1} onClick={() => setTableRem((value) => Math.min(1, Number((value + 0.04).toFixed(2))))}>A+</button>
            </div>
          </div>
          <div className="gc-peak-table-wrap gc-compare__table-wrap" data-testid="gc-compare-table" style={{ fontSize: `${tableRem}rem` }}>
            <table className="gc-peak-table gc-compare__table">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Standard RT (min)</th>
                  <th>Sample RT (min)</th>
                  <th>Δ RT (min)</th>
                  <th>Standard area (pA·s)</th>
                  <th>Sample area (pA·s)</th>
                  <th title="sample area ÷ standard area — an area ratio, not a calibrated amount">Sample ÷ Standard</th>
                  <th title="this peak ÷ the sample's matched FAME area">Share of matched (%)</th>
                  <th title="this peak ÷ ALL integrated sample area, unmatched peaks included">Of total sample (%)</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.compoundId} className={row.state === 'outside-window' ? 'gc-compare__row--missing' : ''}>
                    <td title={fullComponentName(row.compoundId, row.label)} data-testid={`gc-compare-component-${row.compoundId}`}>
                      {shortComponentName(row.compoundId, row.label)}
                    </td>
                    <td>{row.standardRtMin.toFixed(3)}</td>
                    <td>{row.sampleRtMin === null ? '— none within window' : row.sampleRtMin.toFixed(3)}</td>
                    <td>{row.deltaRtMin === null ? '—' : row.deltaRtMin.toFixed(3)}</td>
                    <td>{row.standardAreaPaS === null ? '—' : row.standardAreaPaS.toFixed(1)}</td>
                    <td>{row.areaPaS === null ? '—' : row.areaPaS.toFixed(1)}</td>
                    <td>{row.ratioToStandard === null ? '—' : `${row.ratioToStandard.toFixed(3)}×`}</td>
                    <td>{row.shareOfMatchedPct === null ? '—' : row.shareOfMatchedPct.toFixed(2)}</td>
                    <td>{row.shareOfTotalSamplePct === null ? '—' : row.shareOfTotalSamplePct.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="gc-workflow__hint" data-testid="gc-compare-definitions">
            <strong>How these columns are computed.</strong> <em>Sample ÷ Standard</em> is an area ratio (not a
            calibrated amount). <em>Share of matched</em> divides by the sample's matched FAME area
            {totals ? ` (${totals.matchedAreaPaS.toFixed(0)} pA·s)` : ''}. <em>Of total sample</em> divides by ALL
            integrated sample area{totals ? ` (${totals.totalSampleAreaPaS.toFixed(0)} pA·s, unmatched peaks included)` : ''}.
            A peak missing from the sample keeps its row and is excluded from both denominators.
          </p>
          {unmatched.length > 0 && (
            <p className="gc-workflow__hint">
              Unmatched sample peaks: {unmatched.slice(0, 8).map((peak) => `${peak.rtMin.toFixed(2)} min`).join(', ')}
              {unmatched.length > 8 ? `, +${unmatched.length - 8} more` : ''}. They are not assigned to any standard component.
            </p>
          )}
        </>
      )}
    </section>
  )
}
