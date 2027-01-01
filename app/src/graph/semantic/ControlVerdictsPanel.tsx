/**
 * ControlVerdictsPanel — per-observable control verdicts in the results UI
 * (Controls Plan 2, M3).
 *
 * Compact section grouped by observable/channel: role, subject/wells,
 * verdict badge (Supports / Refutes / Inconclusive), and a concise
 * quantitative summary (e.g. "3.2x over vehicle · CV 8% · n=8"). Progressive
 * disclosure reveals the derived CTX-* provenance, the comparator
 * breakdown, pinned CAL-/readout refs, and the explicit Save/publish action
 * for the native EVD-* record (or the saved EVD-* revisions).
 *
 * Consent boundary (Principle 14): the preview endpoint is read-only — the
 * panel issues zero writes on open/expand. Saving EVD-* is an explicit
 * user action.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  apiClient,
  type ControlEvaluationView,
  type MaterialRefInput,
  type MeasurementContextRecord,
  type WellRoleAssignmentRecord,
} from '../../shared/api/client'

export interface ControlVerdict {
  assignment: WellRoleAssignmentRecord
  evaluation: ControlEvaluationView
  versions: Record<string, string>
  evidenceId?: string
}

export interface ControlVerdictsPanelProps {
  /** Measurement contexts whose control declarations are evaluated. */
  contexts: MeasurementContextRecord[]
  /** Control-family WRA records (role_family === 'control'). */
  assignments: WellRoleAssignmentRecord[]
  title?: string
  /** Optional run linkage forwarded as evidence metadata is out of scope;
   * reserved for future run-scoped grouping. */
  runId?: string
}

const VERDICT_STYLES: Record<ControlEvaluationView['assessment'], string> = {
  supports: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  refutes: 'bg-rose-100 text-rose-800 border-rose-300',
  inconclusive: 'bg-slate-100 text-slate-700 border-slate-300',
}

const VERDICT_LABELS: Record<ControlEvaluationView['assessment'], string> = {
  supports: 'Supports',
  refutes: 'Refutes',
  inconclusive: 'Inconclusive',
}

function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  // Trim trailing zeros without ever collapsing an integral value to ''.
  const fixed = value.toFixed(digits)
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') || '0' : fixed
}

/** Quantitative summary: "3.3x over vehicle · CV 61% · n=2". */
function quantitativeSummary(evaluation: ControlEvaluationView): string {
  const parts: string[] = []
  if (evaluation.foldChange !== null) {
    const direction = evaluation.foldChange >= 1 ? 'over' : 'under'
    parts.push(`${formatNumber(evaluation.foldChange)}x ${direction} ${evaluation.comparator?.roleType?.replace(/_/g, ' ') ?? 'comparator'}`)
  }
  if (evaluation.subject?.cvPercent !== null && evaluation.subject?.cvPercent !== undefined) {
    parts.push(`CV ${Math.round(evaluation.subject.cvPercent)}%`)
  }
  if (evaluation.subject) parts.push(`n=${evaluation.subject.n}`)
  return parts.join(' · ') || 'No quantitative summary yet'
}

function roleLabel(roleType?: string): string {
  return (roleType ?? 'control').replace(/_/g, ' ')
}

export function ControlVerdictsPanel({ contexts, assignments, title = 'Control Verdicts' }: ControlVerdictsPanelProps) {
  const controlAssignments = useMemo(
    () => assignments.filter(assignment => assignment.role_family === 'control'),
    [assignments],
  )
  const contextById = useMemo(() => new Map(contexts.map(context => [context.id, context])), [contexts])

  const [verdicts, setVerdicts] = useState<Record<string, ControlVerdict>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [savedEvidence, setSavedEvidence] = useState<Record<string, string>>({})

  /** Load (read-only) the evaluation for every control declaration. */
  const refresh = useCallback(async () => {
    const next: Record<string, ControlVerdict> = {}
    for (const assignment of controlAssignments) {
      const contextRef = assignment.measurement_context_ref
      const readout = assignment.readout_def_ref ?? contextById.get(contextRef.id)?.readout_def_refs[0]
      if (!readout) continue
      try {
        const response = await apiClient.previewControlEvaluation({
          observable: {
            kind: 'raw-readout',
            measurementContextRef: contextRef,
            readoutDefRef: readout,
          },
          assignmentId: assignment.id,
        })
        next[assignment.id] = { assignment, evaluation: response.evaluation, versions: response.versions }
      } catch {
        // A failed preview stays an explicit error row, never a silent verdict.
        next[assignment.id] = {
          assignment,
          evaluation: {
            observable: { kind: 'raw-readout', measurementContextRef: contextRef, readoutDefRef: readout },
            subjects: [], channelKey: readout.id, evaluator: 'scalar-comparator',
            assessment: 'inconclusive', diagnostic: 'The control evaluation could not be loaded.',
            foldChange: null, delta: null, missingWells: [], coverage: null, sourcePins: [],
          },
          versions: {},
        }
      }
    }
    setVerdicts(next)
  }, [controlAssignments, contextById])

  useEffect(() => { void refresh() }, [refresh])

  const save = async (assignmentId: string) => {
    const verdict = verdicts[assignmentId]
    if (!verdict) return
    setBusy(previous => ({ ...previous, [assignmentId]: true }))
    setErrors(previous => ({ ...previous, [assignmentId]: '' }))
    try {
      const response = await apiClient.publishControlEvaluation({
        observable: verdict.evaluation.observable,
        assignmentId,
        sourceVersions: verdict.versions,
      })
      setSavedEvidence(previous => ({ ...previous, [assignmentId]: response.evidenceId }))
      setVerdicts(previous => ({ ...previous, [assignmentId]: { ...previous[assignmentId]!, evidenceId: response.evidenceId } }))
    } catch (error) {
      setErrors(previous => ({ ...previous, [assignmentId]: error instanceof Error ? error.message : 'Failed to publish the control evidence.' }))
    } finally {
      setBusy(previous => ({ ...previous, [assignmentId]: false }))
    }
  }

  // Group by observable/channel: same wells on different channels are
  // separate observable groups (channel isolation is visible in the UI).
  const groups = useMemo(() => {
    const byChannel = new Map<string, ControlVerdict[]>()
    for (const verdict of Object.values(verdicts)) {
      const key = `${verdict.evaluation.observable.kind}:${verdict.evaluation.channelKey}`
      const list = byChannel.get(key) ?? []
      list.push(verdict)
      byChannel.set(key, list)
    }
    return [...byChannel.entries()]
  }, [verdicts])

  if (controlAssignments.length === 0) {
    return (
      <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm" data-testid="control-verdicts-panel">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="mt-1 text-xs text-slate-600">No control declarations for this measurement yet.</p>
      </section>
    )
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm" data-testid="control-verdicts-panel" aria-label={title}>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 text-xs text-slate-600">
        Each observable (channel) is evaluated independently; previewing performs no record writes.
      </p>
      <div className="mt-3 space-y-3">
        {groups.map(([groupKey, entries]) => {
          const readoutLabel = entries[0]!.evaluation.readout?.label
            ?? entries[0]!.assignment.readout_def_ref?.label
            ?? entries[0]!.evaluation.channelKey
          return (
            <div key={groupKey} data-testid={`control-channel-group-${groupKey}`} className="rounded-md border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                Observable · {readoutLabel}
              </div>
              <ul className="divide-y divide-slate-100">
                {entries.map(verdict => {
                  const { assignment, evaluation } = verdict
                  const isOpen = !!expanded[assignment.id]
                  const evidenceId = savedEvidence[assignment.id] ?? verdict.evidenceId
                  return (
                    <li key={assignment.id} data-testid={`control-verdict-${assignment.id}`} className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${VERDICT_STYLES[evaluation.assessment]}`} data-testid={`verdict-badge-${assignment.id}`}>
                          {VERDICT_LABELS[evaluation.assessment]}
                        </span>
                        <span className="text-sm font-medium text-slate-900" data-testid={`verdict-role-${assignment.id}`}>
                          {roleLabel(evaluation.roleType ?? assignment.role_type)}
                        </span>
                        <span className="text-xs text-slate-500">
                          {evaluation.subjects.length > 0 ? evaluation.subjects.join(', ') : 'no wells yet'}
                        </span>
                        <span className="text-xs text-slate-600" data-testid={`verdict-summary-${assignment.id}`}>
                          {quantitativeSummary(evaluation)}
                        </span>
                        <button
                          type="button"
                          className="ml-auto rounded border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500"
                          aria-expanded={isOpen}
                          aria-controls={`control-details-${assignment.id}`}
                          onClick={() => setExpanded(previous => ({ ...previous, [assignment.id]: !isOpen }))}
                          data-testid={`verdict-disclosure-${assignment.id}`}
                        >
                          {isOpen ? 'Hide details' : 'Details'}
                        </button>
                      </div>
                      {errors[assignment.id] && (
                        <p className="mt-1 text-xs text-rose-700" role="alert">{errors[assignment.id]}</p>
                      )}
                      {isOpen && (
                        <div id={`control-details-${assignment.id}`} data-testid={`control-details-${assignment.id}`} className="mt-2 space-y-2 rounded-md bg-slate-50 p-2 text-xs text-slate-700">
                          <p data-testid={`verdict-diagnostic-${assignment.id}`}>{evaluation.diagnostic}</p>
                          {evaluation.comparator && (
                            <div data-testid={`verdict-comparator-${assignment.id}`}>
                              <span className="font-medium">Comparator:</span>{' '}
                              {roleLabel(evaluation.comparator.roleType)} on {evaluation.comparator.channelKey} ·{' '}
                              mean {formatNumber(evaluation.comparator.stats.mean)} · n={evaluation.comparator.stats.n}
                              {evaluation.comparator.stats.cvPercent !== null ? ` · CV ${Math.round(evaluation.comparator.stats.cvPercent)}%` : ''}
                            </div>
                          )}
                          {evaluation.contextRef && (
                            <div data-testid={`verdict-context-${assignment.id}`}>
                              <span className="font-medium">Derived context:</span>{' '}
                              <code>{evaluation.contextRef.id}</code>
                              {evaluation.readout && (
                                <span> · pinned readout <code>{evaluation.readout.id}</code></span>
                              )}
                            </div>
                          )}
                          {evaluation.missingWells.length > 0 && (
                            <p>Missing on channel: {evaluation.missingWells.join(', ')}</p>
                          )}
                          <div className="flex items-center gap-2">
                            {evidenceId ? (
                              <span data-testid={`verdict-evidence-${assignment.id}`} className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">
                                Evidence published · <code>{evidenceId}</code>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={!!busy[assignment.id]}
                                onClick={() => void save(assignment.id)}
                                className="rounded bg-sky-600 px-2 py-1 text-xs font-medium text-white hover:bg-sky-700 focus:outline-none focus:ring-2 focus:ring-sky-500 disabled:opacity-50"
                                data-testid={`verdict-save-${assignment.id}`}
                              >
                                {busy[assignment.id] ? 'Saving…' : 'Save evidence (EVD)'}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export type { MaterialRefInput }