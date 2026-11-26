import {FormProposalField} from '../../shared/ai/FormProposal'
/**
 * CompoundAssignmentPanel — Stage 3 of the standard review: confirm compound
 * identities against the DECLARED standard library.
 *
 * Discipline this panel keeps:
 *  - the library's composition is declared data (never inferred from a
 *    filename, a peak count or a line order);
 *  - "Apply suggested order" is an ASSUMPTION the panel states out loud and
 *    every suggested row stays `provisional` until the scientist confirms it;
 *  - a component that cannot be determined (C4:0 under solvent interference)
 *    is shown as NOT DETERMINED with its reason — never as a zero or a
 *    silently missing row;
 *  - nothing is committed here. The draft is committed only through the
 *    page's explicit identification/calibration actions.
 */
import type { GcCompoundClass } from '../../shared/api/client'
import type { ChromatogramPeak } from './ChromatogramCanvas'

export type AssignmentState = 'suggested' | 'confirmed' | 'ambiguous' | 'unidentified'

export interface DraftAssignment {
  peak: number
  compoundId: string
  label: string
  state: AssignmentState
  evidence: string
  rtWindowMin: number
}

export interface UnavailableComponent {
  label: string
  reason: string
  note?: string
}

interface CompoundAssignmentPanelProps {
  library: GcCompoundClass | null
  libraries: GcCompoundClass[]
  onSelectLibrary: (libraryId: string) => void
  peaks: ChromatogramPeak[]
  selectedPeak: number | null
  onSelectPeak: (peak: number | null) => void
  assignments: DraftAssignment[]
  onAssignmentsChange: (next: DraftAssignment[]) => void
  unavailable: UnavailableComponent[]
  disabled?: boolean
  /** Concentration the row would carry once a calibration is approved. */
  proposalPath?:string
  previousNames?:Record<string,string>
  concentrationFor?: (compoundId: string) => string | null
}

function issueFor(assignment: DraftAssignment | undefined, peaks: ChromatogramPeak[]): string {
  if (!assignment) return '—'
  if (assignment.state === 'ambiguous') return 'Ambiguous identity — needs review'
  if (assignment.state === 'unidentified') return 'Unidentified'
  if (!assignment.compoundId) return 'Missing concentration basis (identity not chosen)'
  const peak = peaks.find((p) => p.peak === assignment.peak)
  if (peak?.saturated) return 'Saturated peak — area unusable'
  const duplicates = peaks.length
  return duplicates > 0 ? '—' : '—'
}

export function CompoundAssignmentPanel({
  library,
  libraries,
  onSelectLibrary,
  peaks,
  selectedPeak,
  onSelectPeak,
  assignments,
  onAssignmentsChange,
  unavailable,
  disabled = false,
  concentrationFor,
  proposalPath="gc",
  previousNames={},
}: CompoundAssignmentPanelProps) {
  const byPeak = new Map(assignments.map((a) => [a.peak, a]))

  const alreadyAssigned = new Set(assignments.map((a) => a.compoundId))

  const applySuggestedOrder = () => {
    if (!library) return
    const order = library.suggestedElutionOrder?.length
      ? library.suggestedElutionOrder
      : library.candidates.map((c) => c.compoundId)
    const suggested: DraftAssignment[] = []
    const next = [...assignments]
    order.forEach((compoundId, index) => {
      const peak = peaks[index]
      if (!peak) return
      if (next.some((a) => a.peak === peak.peak)) return
      const candidate = library.candidates.find((c) => c.compoundId === compoundId)
      suggested.push({
        peak: peak.peak,
        compoundId,
        label: candidate?.name ?? compoundId,
        state: 'suggested',
        evidence: `Declared elution order (${library.elutionOrderAssumption ?? 'assumption'}) — verify against the trace`,
        rtWindowMin: 0.15,
      })
    })
    onAssignmentsChange([...next, ...suggested])
  }

  const setAssignment = (peak: number, patch: Partial<DraftAssignment>) => {
    const existing = byPeak.get(peak)
    if (!existing) return
    onAssignmentsChange(
      assignments.map((a) => (a.peak === peak ? { ...a, ...patch } : a)),
    )
  }

  const clearPeak = (peak: number) => {
    onAssignmentsChange(assignments.filter((a) => a.peak !== peak))
  }

  const confirmAll = () => {
    onAssignmentsChange(
      assignments.map((a) =>
        a.state === 'suggested' && a.compoundId && a.compoundId !== ''
          ? { ...a, state: 'confirmed' as AssignmentState }
          : a,
      ),
    )
  }

  const options = library?.candidates ?? []

  return (
    <section className="gc-assign" data-testid="gc-assignment-panel">
      <div className="gc-assign__head">
        <h2>3. Confirm compound identities</h2>
        <div className="gc-assign__library">
          <label>
            Standard library
            <select
              value={library?.id ?? ''}
              disabled={disabled}
              onChange={(e) => onSelectLibrary(e.target.value)}
            >
              <option value="">Choose a declared standard library…</option>
              {libraries.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <button type="button" disabled={disabled || assignments.length === 0} onClick={() => onAssignmentsChange([])} title="Clear assignments for these peaks; save the changes to persist them.">
        Clear all assignments
      </button>

      {!library ? (
        <p className="gc-workflow__hint">
          Choose a declared standard library. Its composition is data — the peak count is never
          tuned to match it.
        </p>
      ) : (
        <>
          <p className="gc-workflow__hint">
            <strong>{library.name}</strong>
            {library.standard?.fractionBasis ? ` · ${library.standard.fractionBasis}` : ''} ·{' '}
            {library.candidates.length} declared components.{' '}
            {library.elutionOrderAssumption
              ? `Elution order is a declared assumption (${library.elutionOrderAssumption}) — the certificate line order is NOT an elution order.`
              : 'No elution order has been declared for this library.'}
          </p>

          <div className="gc-assign__actions">
            <button
              type="button"
              className="gc-workflow__primary"
              disabled={disabled || peaks.length === 0}
              onClick={applySuggestedOrder}
            >
              Apply declared order ({Math.min(options.length, peaks.length)} rows)
            </button>
            <button
              type="button"
              disabled={disabled || !assignments.some(a=>a.state==='suggested'&&a.compoundId)}
              onClick={confirmAll}
            >
              Confirm all suggested
            </button>
            <span className="gc-workflow__hint" style={{ margin: 0 }}>
              {assignments.length} of {peaks.length} peaks assigned ·{' '}
              {assignments.filter((a) => a.state === 'confirmed').length} confirmed
            </span>
          </div>

          {unavailable.length > 0 && (
            <div className="gc-assign__unavailable" data-testid="gc-assign-unavailable">
              <h3>Not determined</h3>
              {unavailable.map((component) => (
                <p key={component.label}>
                  <strong>{component.label}</strong> — <em>{component.reason}</em>
                  {component.note ? ` · ${component.note}` : ''}
                </p>
              ))}
              <p className="gc-workflow__hint" style={{ margin: 0 }}>
                These components keep their row in the inventory. They are not a zero measurement
                and they are excluded from quantitative denominators.
              </p>
            </div>
          )}

          <div className="gc-assign__table-wrap">
            <table className="gc-peak-table gc-assign__table">
              <thead>
                <tr>
                  <th>Peak</th>
                  <th>Measured RT</th>
                  <th>Proposed identity</th>
                  <th>Evidence</th>
                  <th>Status</th>
                  <th>Concentration</th>
                  <th>Issue</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {peaks.map((peak) => {
                  const assignment = byPeak.get(peak.peak)
                  const isSel = selectedPeak === peak.peak
                  const concentration = assignment?.compoundId
                    ? concentrationFor?.(assignment.compoundId) ?? null
                    : null
                  return (
                    <tr
                      key={peak.peak}
                      className={isSel ? 'gc-peak-table__row--selected' : ''}
                      onClick={() => onSelectPeak(isSel ? null : peak.peak)}
                    >
                      <td>{peak.peak}</td>
                      <td>{peak.rtMin.toFixed(3)}</td>
                      <td>
                        <FormProposalField path={proposalPath+'.draftNames.'+peak.peak+'.compoundRef.label'} value={assignment?.label??''} previous={previousNames[String(peak.peak)]??''}>
                        <select
                          value={assignment?.compoundId ?? ''}
                          disabled={disabled}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const compoundId = e.target.value
                            const candidate = options.find((c) => c.compoundId === compoundId)
                            if (!assignment) {
                              if (!compoundId) return
                              onAssignmentsChange([
                                ...assignments,
                                {
                                  peak: peak.peak,
                                  compoundId,
                                  label: candidate?.name ?? compoundId,
                                  state: 'confirmed',
                                  evidence: 'Scientist-selected identity',
                                  rtWindowMin: 0.15,
                                },
                              ])
                              return
                            }
                            setAssignment(peak.peak, {
                              compoundId,
                              label: candidate?.name ?? compoundId,
                              state: compoundId ? 'confirmed' : 'unidentified',
                              evidence: compoundId
                                ? 'Scientist-selected identity'
                                : assignment.evidence,
                            })
                          }}
                        >
                          <option value="">— unassigned —</option>
                          {assignment?.compoundId&&!options.some(item=>item.compoundId===assignment.compoundId)&&<option value={assignment.compoundId}>{assignment.label} · outside the declared library</option>}
                          {options.map((c) => (
                            <option
                              key={c.compoundId}
                              value={c.compoundId}
                              disabled={alreadyAssigned.has(c.compoundId) && assignment?.compoundId !== c.compoundId}
                            >
                              {assignment?.compoundId === c.compoundId ? assignment.label : c.name}
                              {typeof c.fractionPercent === 'number' ? ` · ${c.fractionPercent}%` : ''}
                            </option>
                          ))}
                        </select>
                        </FormProposalField>
                      </td>
                      <td className="gc-assign__evidence">{assignment?.evidence ?? '—'}</td>
                      <td>
                        {assignment ? (
                          <select
                            value={assignment.state}
                            disabled={disabled}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              setAssignment(peak.peak, {
                                state: e.target.value as AssignmentState,
                              })
                            }
                          >
                            <option value="suggested">suggested</option>
                            <option value="confirmed">confirmed</option>
                            <option value="ambiguous">ambiguous</option>
                            <option value="unidentified">unidentified</option>
                          </select>
                        ) : (
                          <span className="gc-assign__muted">unassigned</span>
                        )}
                      </td>
                      <td>{concentration ?? <span className="gc-assign__muted">not calibrated</span>}</td>
                      <td className="gc-assign__issue">{issueFor(assignment, peaks)}</td>
                      <td>
                        {assignment && (
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={(e) => {
                              e.stopPropagation()
                              clearPeak(peak.peak)
                            }}
                          >
                            Clear
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  )
}
