/**
 * CalibrationReviewPanel — Stage 4 of the standard review: validate and
 * approve the quantitative calibration.
 *
 * Two DISTINCT outcomes, per the 2026 workflow manual:
 *  - "Keep identification draft" preserves names without concentrations.
 *  - "Approve quantitative calibration" requires the quantitative inputs.
 *
 * The arithmetic is shown, not hidden:
 *   concentration_i = C x component fraction_i / D
 * A missing input stays missing — nothing is renormalized to hide a gap and
 * a zero is never substituted for "not determined".
 */
import type { GcCompoundClass } from '../../shared/api/client'
import type { DraftAssignment } from './CompoundAssignmentPanel'

export interface CalibrationInputs {
  stockValue: string
  stockUnit: string
  fractionBasis: string
  lot: string
  certificate: string
  dilutionFactor: string
}

export const EMPTY_CALIBRATION: CalibrationInputs = {
  stockValue: '',
  stockUnit: '',
  fractionBasis: 'percent-by-weight',
  lot: '',
  certificate: '',
  dilutionFactor: '1',
}

interface CalibrationReviewPanelProps {
  library: GcCompoundClass | null
  assignments: DraftAssignment[]
  unavailable: Array<{ label: string; reason: string }>
  inputs: CalibrationInputs
  onChange: (patch: Partial<CalibrationInputs>) => void
  disabled?: boolean
}

function parseNumber(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/** The declared per-component final concentration, or null when not computable. */
export function componentConcentration(
  library: GcCompoundClass | null,
  compoundId: string,
  inputs: CalibrationInputs,
): { value: number; unit: string; arithmetic: string } | null {
  if (!library) return null
  const stock = parseNumber(inputs.stockValue)
  const dilution = parseNumber(inputs.dilutionFactor)
  if (stock === null || dilution === null || dilution <= 0) return null
  if (!inputs.stockUnit.trim()) return null
  if (inputs.fractionBasis !== 'percent-by-weight') return null
  const candidate = library.candidates.find((c) => c.compoundId === compoundId)
  const fraction = candidate?.fractionPercent
  if (typeof fraction !== 'number') return null
  const value = (stock * fraction) / 100 / dilution
  return {
    value,
    unit: inputs.stockUnit.trim(),
    arithmetic: `${stock} x ${fraction}% / ${dilution} = ${value}`,
  }
}

export function CalibrationReviewPanel({
  library,
  assignments,
  unavailable,
  inputs,
  onChange,
  disabled = false,
}: CalibrationReviewPanelProps) {
  const stock = parseNumber(inputs.stockValue)
  const dilution = parseNumber(inputs.dilutionFactor)
  const quantitativeReady = stock !== null && stock > 0 && inputs.stockUnit.trim() !== '' && dilution !== null && dilution > 0
  const confirmed = assignments.filter((a) => a.state === 'confirmed')

  const issues: string[] = []
  if (assignments.length === 0) issues.push('No peaks have been assigned an identity.')
  if (confirmed.length < assignments.length) {
    issues.push(
      `${assignments.length - confirmed.length} assignment(s) are still suggested/ambiguous — confirm them before quantitative approval.`,
    )
  }
  if (library && assignments.length > library.candidates.length) {
    issues.push('More identities are assigned than the declared standard has components.')
  }
  if (stock === null || stock <= 0) issues.push('Certified stock concentration is missing.')
  if (!inputs.stockUnit.trim()) issues.push('Stock concentration has no unit.')
  if (dilution === null || dilution <= 0) issues.push('Dilution factor is missing or not positive.')
  if (!inputs.lot.trim()) issues.push('Standard lot is not recorded (traceability gap, not a blocker).')
  if (unavailable.length > 0) {
    issues.push(
      `Excluded from the quantitative denominator: ${unavailable.map((c) => c.label).join(', ')} (not determined).`,
    )
  }

  return (
    <section className="gc-calibration" data-testid="gc-calibration-panel">
      <h2>4. Validate and approve calibration</h2>
      <p className="gc-workflow__hint">
        The calibration is approved for its <em>stated scope</em>. Keeping the identification draft
        preserves names without quantities; approving quantities is a separate, explicit act.
      </p>

      <div className="gc-calibration__grid">
        <label>
          Certified stock concentration
          <input
            type="number"
            min={0}
            step="any"
            value={inputs.stockValue}
            disabled={disabled}
            placeholder="e.g. 1000"
            onChange={(e) => onChange({ stockValue: e.target.value })}
          />
        </label>
        <label>
          Unit
          <input
            value={inputs.stockUnit}
            disabled={disabled}
            placeholder="e.g. µg/mL"
            onChange={(e) => onChange({ stockUnit: e.target.value })}
          />
        </label>
        <label>
          Fraction basis
          <select
            value={inputs.fractionBasis}
            disabled={disabled}
            onChange={(e) => onChange({ fractionBasis: e.target.value })}
          >
            <option value="percent-by-weight">percent by weight</option>
            <option value="percent-by-volume">percent by volume</option>
            <option value="unknown">unknown</option>
          </select>
        </label>
        <label>
          Dilution factor
          <input
            type="number"
            min={0}
            step="any"
            value={inputs.dilutionFactor}
            disabled={disabled}
            onChange={(e) => onChange({ dilutionFactor: e.target.value })}
          />
        </label>
        <label>
          Lot
          <input
            value={inputs.lot}
            disabled={disabled}
            placeholder="certificate lot"
            onChange={(e) => onChange({ lot: e.target.value })}
          />
        </label>
        <label>
          Certificate
          <input
            value={inputs.certificate}
            disabled={disabled}
            placeholder="certificate id / reference"
            onChange={(e) => onChange({ certificate: e.target.value })}
          />
        </label>
      </div>

      {library && quantitativeReady ? (
        <div className="gc-calibration__arithmetic">
          <h3>Derived component concentrations</h3>
          <p className="gc-workflow__hint" style={{ marginTop: 0 }}>
            concentration_i = C x fraction_i / D ({inputs.stockValue} {inputs.stockUnit.trim()} x
            fraction / {inputs.dilutionFactor})
          </p>
          <div className="gc-assign__table-wrap">
            <table className="gc-peak-table">
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Fraction</th>
                  <th>Final concentration</th>
                  <th>Arithmetic</th>
                </tr>
              </thead>
              <tbody>
                {library.candidates.map((candidate) => {
                  const concentration = componentConcentration(
                    library,
                    candidate.compoundId,
                    inputs,
                  )
                  const isUnavailable = unavailable.some((u) => u.label === candidate.name)
                  return (
                    <tr key={candidate.compoundId}>
                      <td>{candidate.name}</td>
                      <td>
                        {typeof candidate.fractionPercent === 'number'
                          ? `${candidate.fractionPercent}%`
                          : '—'}
                      </td>
                      <td>
                        {isUnavailable ? (
                          <em>not determined</em>
                        ) : concentration ? (
                          `${concentration.value.toPrecision(4)} ${concentration.unit}`
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="gc-assign__evidence">
                        {isUnavailable ? 'excluded from denominator' : concentration?.arithmetic ?? '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="gc-calibration__issues" data-testid="gc-calibration-issues">
        <h3>Validation</h3>
        {issues.length === 0 ? (
          <p className="gc-workflow__hint" style={{ margin: 0 }}>
            No blocking issues for a quantitative approval within the declared scope.
          </p>
        ) : (
          <ul>
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
