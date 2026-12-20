/**
 * MarkAsControlPopover — the low-friction, channel-bound “Mark as Control”
 * fast path (specifications/controls-and-empirical-qms.md §3.1).
 *
 * One click from the plate selection: pick a control role, bind it to an
 * acquisition channel (readout_def_ref), preview the deterministically
 * derived well context, optionally state why / expected response, and save.
 *
 * Friction laws honored here:
 *  - Opening, previewing, or dismissing performs ZERO record writes (the
 *    preview is a GET; cancel just closes).
 *  - Why / expected response are optional; leaving them blank saves and the
 *    server records an explicit unresolved gap instead of blocking.
 *  - No channel is ever invented: with no measurement context or no
 *    readout, a clear prompt replaces the channel selector.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiClient, type ControlPattern, type ControlTranslationProposal, type MeasurementContextRecord, type MaterialRefInput, type WellContextPreviewResponse } from '../../shared/api/client'
import { CONTROL_ROLE_OPTIONS } from './RoleAssignmentPanel'

const PRIMARY_ROLES = ['positive_control', 'negative_control', 'vehicle_control', 'blank']
const SECONDARY_ROLES = ['no_template_control', 'housekeeping_control', 'reference']

const EXPECTED_BEHAVIOR_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Not specified' },
  { value: 'increase', label: 'Expected increase' },
  { value: 'decrease', label: 'Expected decrease' },
  { value: 'present', label: 'Expected present' },
  { value: 'absent', label: 'Expected absent' },
  { value: 'stable', label: 'Expected stable' },
  { value: 'range', label: 'Expected in range' },
]

export interface MarkAsControlPopoverProps {
  labwareId: string
  selectedWells: string[]
  contexts: MeasurementContextRecord[]
  /** Called after a successful save so the plate can refresh its badges. */
  onSaved: () => void | Promise<void>
}

function wellSubjectRef(labwareId: string, wellId: string): MaterialRefInput {
  return { kind: 'record', id: `${labwareId}#${wellId}`, type: 'well-selection', label: wellId }
}

function roleLabel(roleType: string): string {
  return [...CONTROL_ROLE_OPTIONS].find(option => option.value === roleType)?.label ?? roleType.replace(/_/g, ' ')
}

export function MarkAsControlPopover({ labwareId, selectedWells, contexts, onSaved }: MarkAsControlPopoverProps) {
  const [open, setOpen] = useState(false)
  const [contextId, setContextId] = useState('')
  const [roleType, setRoleType] = useState('positive_control')
  const [showMoreRoles, setShowMoreRoles] = useState(false)
  const [readoutId, setReadoutId] = useState('')
  const [why, setWhy] = useState('')
  const [expectedBehavior, setExpectedBehavior] = useState('')
  const [preview, setPreview] = useState<WellContextPreviewResponse | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Controls Plan 3: lab-memory one-click reuse + one-sentence translation.
  const [labPatterns, setLabPatterns] = useState<ControlPattern[]>([])
  const [description, setDescription] = useState('')
  const [proposal, setProposal] = useState<ControlTranslationProposal | null>(null)
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const activeContext = useMemo(
    () => contexts.find(context => context.id === contextId) ?? contexts[0] ?? null,
    [contexts, contextId],
  )
  const readouts = activeContext?.readout_def_refs ?? []
  const selectedReadout = useMemo(
    () => readouts.find(ref => ref.id === readoutId) ?? (readouts.length === 1 ? readouts[0] : undefined),
    [readouts, readoutId],
  )

  const loadPreview = useCallback(async () => {
    if (!activeContext || selectedWells.length === 0) return
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const response = await apiClient.previewWellContext({ measurementContextRef: activeContext.id, wells: selectedWells })
      setPreview(response)
    } catch (err) {
      setPreview(null)
      setPreviewError(err instanceof Error ? err.message : 'The derived context could not be previewed.')
    } finally {
      setPreviewLoading(false)
    }
  }, [activeContext, selectedWells])

  // Opening (or changing the bound context/wells) is a GET only — no writes.
  useEffect(() => {
    if (open) void loadPreview()
  }, [open, loadPreview])

  // Lab-memory lookup (M1): GET only, same friction law as the preview.
  // The well set is keyed by content (not array identity) so the effect is
  // stable across parent re-renders — no fetch/setState loop.
  const wellsKey = selectedWells.join(',')
  const loadLabPatterns = useCallback(async () => {
    const wells = wellsKey ? wellsKey.split(',') : []
    if (!activeContext || wells.length === 0) { setLabPatterns([]); return }
    try {
      const response = await apiClient.listControlPatterns({
        measurementContextRef: activeContext.id,
        wells,
        ...(selectedReadout ? { readoutDefRef: selectedReadout.id } : {}),
      })
      setLabPatterns(prev => {
        const same = prev.length === response.patterns.length
          && prev.every((pattern, index) => pattern.assignmentId === response.patterns[index]?.assignmentId
            && pattern.signature === response.patterns[index]?.signature)
        return same ? prev : response.patterns
      })
    } catch {
      // A failed lookup never blocks authoring; the banner simply stays away.
      setLabPatterns([])
    }
  }, [activeContext, wellsKey, selectedReadout])

  useEffect(() => {
    if (open) void loadLabPatterns()
  }, [open, loadLabPatterns])

  /** One-click pre-fill from a prior accepted pattern (lab memory, §3.2).
   * A prior channel is only pre-filled when it is attached to THIS context —
   * never a channel the current plate does not have. */
  const useLabPattern = (pattern: ControlPattern) => {
    setRoleType(pattern.roleType)
    if (pattern.readoutDefRef && readouts.some(ref => ref.id === pattern.readoutDefRef!.id)) {
      setReadoutId(pattern.readoutDefRef.id)
    }
    if (pattern.expectedBehavior) setExpectedBehavior(pattern.expectedBehavior)
    if (pattern.justification) setWhy(pattern.justification)
  }

  /** Translate the one-sentence description through the deterministic
   * compiler (compile-only; zero record writes). */
  const translate = async () => {
    if (!activeContext || !description.trim()) return
    setTranslating(true)
    setTranslateError(null)
    try {
      const response = await apiClient.proposeControlTranslation({
        measurementContextRef: activeContext.id,
        wells: selectedWells,
        ...(selectedReadout ? { readoutDefRef: selectedReadout.id } : {}),
        description: description.trim(),
      })
      setProposal(response.proposal)
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'The control description could not be translated.')
    } finally {
      setTranslating(false)
    }
  }

  /** Accept the compiled card through the ordinary assignment path. */
  const acceptProposal = async () => {
    if (!activeContext || !proposal) return
    const channel = proposal.observable.channel
    if (!channel) { setError('No acquisition channel is bound to this proposal; choose one first.'); return }
    setSaving(true)
    setError(null)
    try {
      await apiClient.createWellRoleAssignment({
        measurementContextRef: { kind: 'record', id: activeContext.id, type: 'measurement-context', label: activeContext.name },
        subjectRefs: selectedWells.map(wellId => wellSubjectRef(labwareId, wellId)),
        roleFamily: proposal.role.roleFamily,
        roleType: proposal.role.roleType,
        readoutDefRef: { kind: 'record', id: channel.id, type: 'readout-definition', ...(channel.label ? { label: channel.label } : {}) },
        ...(proposal.expectedBehavior ? { expectedBehavior: proposal.expectedBehavior as 'increase' | 'decrease' | 'present' | 'absent' | 'range' | 'stable' } : {}),
        justification: proposal.description,
        epistemicSources: proposal.epistemicSources,
      })
      setOpen(false)
      setDescription('')
      setProposal(null)
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record the control.')
    } finally {
      setSaving(false)
    }
  }

  /** Reject restores the prior state exactly — zero writes. */
  const rejectProposal = () => {
    setProposal(null)
    setDescription('')
    setTranslateError(null)
  }

  // Escape closes; Tab is trapped inside the popover while it is open.
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        return
      }
      if (event.key !== 'Tab' || !containerRef.current) return
      const focusable = Array.from(containerRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )).filter(element => !element.hasAttribute('disabled'))
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [open])

  const handleSave = async () => {
    if (!activeContext || !selectedReadout || selectedWells.length === 0) return
    setSaving(true)
    setError(null)
    try {
      await apiClient.createWellRoleAssignment({
        measurementContextRef: { kind: 'record', id: activeContext.id, type: 'measurement-context', label: activeContext.name },
        subjectRefs: selectedWells.map(wellId => wellSubjectRef(labwareId, wellId)),
        roleFamily: 'control',
        roleType,
        readoutDefRef: selectedReadout,
        // Blank Why/expected must not block saving: the server records the
        // explicit unresolved gap on the derived context instead.
        ...(why.trim() ? { justification: why.trim() } : {}),
        ...(expectedBehavior ? { expectedBehavior: expectedBehavior as 'increase' | 'decrease' | 'present' | 'absent' | 'range' | 'stable' } : {}),
      })
      setOpen(false)
      setWhy('')
      setExpectedBehavior('')
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record the control.')
    } finally {
      setSaving(false)
    }
  }

  const canSave = Boolean(activeContext && selectedReadout && selectedWells.length > 0)

  return (
    <div className="mark-as-control" ref={containerRef}>
      <button
        type="button"
        data-testid="mark-as-control-trigger"
        className="mark-as-control__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={selectedWells.length === 0}
        onClick={() => setOpen(value => !value)}
      >
        Mark as Control{selectedWells.length > 0 ? ` (${selectedWells.length} well${selectedWells.length === 1 ? '' : 's'})` : ''}
      </button>

      {open ? (
        <div
          className="mark-as-control__popover"
          role="dialog"
          aria-label="Mark as Control"
          data-testid="mark-as-control-popover"
        >
          <div className="mark-as-control__header">
            <span className="mark-as-control__title">Mark as Control</span>
            <button type="button" className="mark-as-control__close" aria-label="Close" data-testid="mark-as-control-cancel" onClick={() => setOpen(false)}>✕</button>
          </div>

          {contexts.length === 0 ? (
            <p className="mark-as-control__prompt" data-testid="mark-as-control-no-context">
              Attach a measurement context with an acquisition channel first.
            </p>
          ) : (
            <>
              {contexts.length > 1 ? (
                <label className="mark-as-control__field">
                  Measurement context
                  <select
                    data-testid="mark-as-control-context"
                    value={activeContext?.id ?? ''}
                    onChange={(event) => { setContextId(event.target.value); setReadoutId('') }}
                  >
                    {contexts.map(context => (
                      <option key={context.id} value={context.id}>{context.name || context.id}</option>
                    ))}
                  </select>
                </label>
              ) : null}

              <label className="mark-as-control__field">
                Role
                <select
                  data-testid="mark-as-control-role"
                  value={roleType}
                  onChange={(event) => setRoleType(event.target.value)}
                >
                  {CONTROL_ROLE_OPTIONS.filter(option => PRIMARY_ROLES.includes(option.value)).map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                  {showMoreRoles ? CONTROL_ROLE_OPTIONS.filter(option => SECONDARY_ROLES.includes(option.value)).map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  )) : null}
                </select>
              </label>
              <button
                type="button"
                className="mark-as-control__more"
                data-testid="mark-as-control-more-roles"
                onClick={() => setShowMoreRoles(value => !value)}
              >
                {showMoreRoles ? 'Fewer control types' : 'More control types…'}
              </button>

              <label className="mark-as-control__field">
                Acquisition channel
                {readouts.length === 0 ? (
                  <span className="mark-as-control__prompt" data-testid="mark-as-control-no-channel">
                    Attach a measurement context with an acquisition channel first.
                  </span>
                ) : (
                  <select
                    data-testid="mark-as-control-channel"
                    value={selectedReadout?.id ?? ''}
                    onChange={(event) => setReadoutId(event.target.value)}
                  >
                    {readouts.map(ref => (
                      <option key={ref.id} value={ref.id}>{ref.label || ref.id}</option>
                    ))}
                  </select>
                )}
              </label>

              <div className="mark-as-control__preview" data-testid="mark-as-control-preview" aria-live="polite">
                <span className="mark-as-control__preview-title">Derived context</span>
                {previewLoading ? <span className="mark-as-control__muted">Deriving…</span> : null}
                {previewError ? <span className="mark-as-control__error">{previewError}</span> : null}
                {preview && !previewLoading ? (
                  <div className="mark-as-control__preview-body">
                    {preview.derived.contents.length === 0 && preview.derived.conditions.length === 0 ? (
                      <span className="mark-as-control__muted">No recorded events for these wells yet.</span>
                    ) : (
                      <>
                        <ul className="mark-as-control__list">
                          {preview.derived.contents.map((content, index) => (
                            <li key={`${content.event_id}-${index}`}>
                              <span className="mark-as-control__material">{content.material_ref?.label || content.name || 'Unlinked material'}</span>
                              <span className="mark-as-control__muted">
                                {content.provenance_layer}
                                {content.volume ? ` · ${content.volume.value} ${content.volume.unit}` : ''}
                                {content.concentration ? ` · ${content.concentration.value} ${content.concentration.unit}` : ''}
                                {typeof content.count === 'number' ? ` · ${content.count} cells` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                        {preview.derived.conditions.length > 0 ? (
                          <ul className="mark-as-control__list">
                            {preview.derived.conditions.map((condition, index) => (
                              <li key={`${condition.event_id}-${index}`}>
                                <span className="mark-as-control__material">{condition.kind}</span>
                                <span className="mark-as-control__muted">
                                  {condition.temperature ? ` · ${condition.temperature.value} ${condition.temperature.unit}` : ''}
                                  {condition.duration ? ` · ${condition.duration}` : ''}
                                  {condition.buffer_label ? ` · ${condition.buffer_label}` : ''}
                                  {condition.modality ? ` · ${condition.modality}` : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    )}
                    {preview.derived.heterogeneous_wells.length > 0 ? (
                      <p className="mark-as-control__warning" data-testid="mark-as-control-heterogeneous">
                        Selected wells received different events ({preview.derived.heterogeneous_wells.map(entry => entry.well_id).join(', ')}). The difference is shown, not averaged.
                      </p>
                    ) : null}
                    {preview.derived.completeness === 'partial' && preview.derived.missing.length > 0 ? (
                      <p className="mark-as-control__muted" data-testid="mark-as-control-gaps">
                        Gaps: {preview.derived.missing.join(' ')}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {labPatterns.length > 0 ? (
                <div className="mark-as-control__labmemory" data-testid="mark-as-control-labmemory-banner">
                  <span className="mark-as-control__muted">
                    Lab memory: a prior matching control exists ({labPatterns[0]!.roleType.replace(/_/g, ' ')}
                    {labPatterns[0]!.expectedBehavior ? `, expected ${labPatterns[0]!.expectedBehavior}` : ''}).
                  </span>
                  <button
                    type="button"
                    data-testid="mark-as-control-labmemory-use"
                    onClick={() => useLabPattern(labPatterns[0]!)}
                  >
                    Use lab pattern
                  </button>
                </div>
              ) : null}

              <label className="mark-as-control__field">
                Describe this control
                <input
                  data-testid="mark-as-control-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Describe this control in one sentence…"
                />
              </label>
              <button
                type="button"
                className="mark-as-control__more"
                data-testid="mark-as-control-translate"
                disabled={translating || !description.trim()}
                onClick={() => void translate()}
              >
                {translating ? 'Translating…' : 'Translate to a control card'}
              </button>
              {translateError ? <p className="mark-as-control__error" data-testid="mark-as-control-translate-error">{translateError}</p> : null}

              {proposal ? (
                <div className="mark-as-control__card" data-testid="mark-as-control-card" aria-live="polite">
                  <span className="mark-as-control__preview-title">Control card</span>
                  <p className="mark-as-control__card-line" data-testid="mark-as-control-card-role">
                    <strong>Role:</strong> {roleLabel(proposal.role.roleType)}
                    {proposal.targetTerm ? ` for ${proposal.targetTerm}` : ''}
                  </p>
                  <p className="mark-as-control__card-line" data-testid="mark-as-control-card-mechanism">
                    <strong>Mechanism:</strong> {proposal.mechanism.map(entry => entry.label).join(' · ') || 'No recorded mechanism events.'}
                  </p>
                  <p className="mark-as-control__card-line" data-testid="mark-as-control-card-observable">
                    <strong>Observable:</strong>{' '}
                    {proposal.observable.channel
                      ? `${proposal.observable.channel.label ?? proposal.observable.channel.id}${proposal.observable.channel.excitationNm !== undefined && proposal.observable.channel.emissionNm !== undefined ? ` (${proposal.observable.channel.excitationNm}/${proposal.observable.channel.emissionNm})` : ''}`
                      : 'No channel bound'}
                    {proposal.observable.indicator ? ` · indicator ${proposal.observable.indicator.name}` : ''}
                  </p>
                  <p className="mark-as-control__card-line" data-testid="mark-as-control-card-expected">
                    <strong>Expected:</strong> {proposal.expectedBehavior ?? 'not declared — explicit gap'}
                  </p>
                  {proposal.warnings.map(warning => (
                    <p key={warning.code} className="mark-as-control__warning" data-testid="mark-as-control-card-mismatch">
                      {warning.message}
                    </p>
                  ))}
                  {proposal.gaps.map(gap => (
                    <p key={gap.code} className="mark-as-control__muted" data-testid="mark-as-control-card-gap">
                      Gap: {gap.message}
                    </p>
                  ))}
                  <div className="mark-as-control__actions">
                    <button type="button" data-testid="mark-as-control-reject" onClick={rejectProposal}>Reject</button>
                    <button type="button" data-testid="mark-as-control-edit" onClick={() => setProposal(null)}>Edit</button>
                    <button
                      type="button"
                      data-testid="mark-as-control-accept"
                      disabled={saving || !proposal.observable.channel}
                      onClick={() => void acceptProposal()}
                    >
                      {saving ? 'Saving…' : 'Accept'}
                    </button>
                  </div>
                </div>
              ) : null}

              <label className="mark-as-control__field">
                Why (optional)
                <input
                  data-testid="mark-as-control-why"
                  value={why}
                  onChange={(event) => setWhy(event.target.value)}
                  placeholder="e.g. ROS induction positive control"
                />
              </label>
              <label className="mark-as-control__field">
                Expected response (optional)
                <select
                  data-testid="mark-as-control-expected"
                  value={expectedBehavior}
                  onChange={(event) => setExpectedBehavior(event.target.value)}
                >
                  {EXPECTED_BEHAVIOR_OPTIONS.map(option => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>

              {error ? <p className="mark-as-control__error" data-testid="mark-as-control-error">{error}</p> : null}

              <div className="mark-as-control__actions">
                <button type="button" data-testid="mark-as-control-dismiss" onClick={() => setOpen(false)}>Cancel</button>
                <button
                  type="button"
                  data-testid="mark-as-control-save"
                  disabled={!canSave || saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? 'Saving…' : `Mark as ${roleLabel(roleType)}`}
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      <style>{`
        .mark-as-control { position: relative; display: inline-block; }
        .mark-as-control__trigger {
          border: 1px solid #1971c2; background: #1971c2; color: #fff;
          border-radius: 6px; padding: 0.35rem 0.75rem; font-size: 0.8rem; font-weight: 600; cursor: pointer;
        }
        .mark-as-control__trigger:disabled { background: #adb5bd; border-color: #adb5bd; cursor: not-allowed; }
        .mark-as-control__popover {
          position: absolute; z-index: 60; top: calc(100% + 6px); left: 0;
          width: min(360px, calc(100vw - 24px)); max-height: 70vh; overflow-y: auto;
          background: #fff; border: 1px solid #ced4da; border-radius: 8px;
          box-shadow: 0 8px 24px rgba(0,0,0,0.15); padding: 0.75rem;
          display: flex; flex-direction: column; gap: 0.5rem;
        }
        .mark-as-control__header { display: flex; justify-content: space-between; align-items: center; }
        .mark-as-control__title { font-weight: 700; font-size: 0.9rem; }
        .mark-as-control__close { border: none; background: transparent; cursor: pointer; font-size: 0.9rem; }
        .mark-as-control__field { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.75rem; font-weight: 600; color: #495057; }
        .mark-as-control__field select, .mark-as-control__field input {
          border: 1px solid #ced4da; border-radius: 6px; padding: 0.3rem 0.5rem; font-size: 0.8rem; font-weight: 400;
        }
        .mark-as-control__more { align-self: flex-start; border: none; background: transparent; color: #1971c2; font-size: 0.72rem; cursor: pointer; padding: 0; }
        .mark-as-control__prompt { font-size: 0.75rem; color: #868e96; font-style: italic; }
        .mark-as-control__preview { border: 1px solid #e9ecef; border-radius: 6px; background: #f8f9fa; padding: 0.5rem; font-size: 0.75rem; }
        .mark-as-control__preview-title { display: block; font-weight: 700; text-transform: uppercase; font-size: 0.65rem; color: #868e96; letter-spacing: 0.04em; margin-bottom: 0.25rem; }
        .mark-as-control__list { list-style: none; margin: 0 0 0.35rem; padding: 0; display: flex; flex-direction: column; gap: 0.15rem; }
        .mark-as-control__list li { display: flex; flex-direction: column; }
        .mark-as-control__material { font-weight: 600; }
        .mark-as-control__muted { color: #868e96; }
        .mark-as-control__warning { color: #e67700; margin: 0.25rem 0 0; }
        .mark-as-control__labmemory {
          display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.75rem;
          border: 1px solid #b2f2bb; background: #ebfbee; border-radius: 6px; padding: 0.5rem;
        }
        .mark-as-control__labmemory button {
          align-self: flex-start; border: 1px solid #2b8a3e; background: #2b8a3e; color: #fff;
          border-radius: 6px; padding: 0.25rem 0.6rem; font-size: 0.72rem; font-weight: 600; cursor: pointer;
        }
        .mark-as-control__card {
          border: 1px solid #1971c2; border-radius: 6px; background: #f1f8ff; padding: 0.5rem; font-size: 0.75rem;
          display: flex; flex-direction: column; gap: 0.25rem;
        }
        .mark-as-control__card-line { margin: 0; }
        .mark-as-control__error { color: #c92a2a; margin: 0; font-size: 0.75rem; }
        .mark-as-control__actions { display: flex; justify-content: flex-end; gap: 0.5rem; }
        .mark-as-control__actions button {
          border-radius: 6px; padding: 0.35rem 0.75rem; font-size: 0.8rem; cursor: pointer;
          border: 1px solid #ced4da; background: #fff;
        }
        .mark-as-control__actions button[data-testid="mark-as-control-save"] {
          background: #1971c2; border-color: #1971c2; color: #fff; font-weight: 600;
        }
        .mark-as-control__actions button:disabled { opacity: 0.5; cursor: not-allowed; }
        @media (max-width: 480px) {
          .mark-as-control__popover { position: fixed; left: 12px; right: 12px; top: auto; bottom: 12px; width: auto; }
        }
      `}</style>
    </div>
  )
}