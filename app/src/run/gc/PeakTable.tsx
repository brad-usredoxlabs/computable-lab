/**
 * PeakTable — linked candidate-peak table beneath ChromatogramCanvas.
 * Clicking a row selects the peak on the plot; shows both pA*s (ChemStation
 * native) and pA*min so units are always explicit.
 */
import type { ChromatogramPeak } from './ChromatogramCanvas'

interface PeakTableProps {
  peaks: ChromatogramPeak[]
  selectedPeak: number | null
  onSelectPeak: (peakNumber: number | null) => void
}

function fmt(val: number | null, digits = 2): string {
  return val === null || !Number.isFinite(val) ? '—' : val.toFixed(digits)
}

export function PeakTable({ peaks, selectedPeak, onSelectPeak }: PeakTableProps) {
  if (peaks.length === 0) {
    return (
      <p className="gc-workflow__hint" data-testid="gc-peak-table-empty">
        No candidate peaks detected with the current threshold and exclusion settings.
      </p>
    )
  }

  return (
    <div className="gc-peak-table-wrap" data-testid="gc-peak-table">
      <table className="gc-peak-table">
        <thead>
          <tr>
            <th>#</th>
            <th>RT (min)</th>
            <th>Window (min)</th>
            <th>Height (pA)</th>
            <th>Area (pA·s)</th>
            <th>Area (pA·min)</th>
            <th>Area %</th>
            <th>Width (min)</th>
            <th>Flags</th>
          </tr>
        </thead>
        <tbody>
          {peaks.map((p) => {
            const isSel = selectedPeak === p.peak
            return (
              <tr
                key={p.peak}
                className={isSel ? 'gc-peak-table__row--selected' : ''}
                onClick={() => onSelectPeak(isSel ? null : p.peak)}
              >
                <td>{p.peak}</td>
                <td>{fmt(p.rtMin, 3)}</td>
                <td>
                  {fmt(p.startMin, 2)}–{fmt(p.endMin, 2)}
                </td>
                <td>{fmt(p.heightPa, 1)}</td>
                <td>{fmt(p.areaPaS, 1)}</td>
                <td>{fmt(p.areaPaMin, 2)}</td>
                <td>{fmt(p.areaPercent, 2)}</td>
                <td>{fmt(p.widthMin, 3)}</td>
                <td>{p.flags.length > 0 ? p.flags.join(', ') : p.saturated ? 'SATURATED' : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
