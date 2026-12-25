import { StepPlanPanel } from '../../protocol/StepPlanPanel'
import {getCurrentUserId} from '../../../shared/api/base'
import type { AssistAttachedProtocol } from '../ai/assistStream'
import { ProcedureList, type Evidence } from '../../../run/ProcedureList'
import {LocalMethodSummary} from '../../../shared/protocol/LocalMethodSummary'
/**
 * ProtocolNavPanel — the left navigation rail of the three-pane agent harness.
 *
 * Renders the protocol's step CONCEPTS (from ProtocolSelectionContext — the
 * shared source of truth ProtocolTabPanel publishes) as the scientist's
 * navigation: click a step to FOCUS its realization on the deck (single-step
 * investigate mode). A step with a cached sub-graph carries a realization
 * badge; the currently focused step is highlighted. This is the "what are we
 * realizing / which step am I on" rail — the conversational subject, not more
 * chrome (plan §9: Left = navigate related work + inspect provenance).
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useProtocolSelection } from '../../protocol/ProtocolSelectionContext'
import type { LabwareBindingMap, ProtocolRoleSummary, ProtocolStepSummary } from '../../protocol/ProtocolSelectionContext'
import { AttachProtocolPanel } from './AttachProtocolPanel'
import { ProtocolIdentity } from './ProtocolIdentity'
import { ProtocolStepEditModal } from './ProtocolStepEditModal'
import { apiClient } from '../../../shared/api/client'
import { deleteProtocolStep, stepSummaries } from './protocolStepEditing'
import { primeContentLockedStates } from '../../../shared/records/contentLockedStatesCache'
import './AttachProtocolPanel.css'
import './ProtocolNavPanel.css'

export interface ProtocolNavPanelProps {
  reference?: AssistAttachedProtocol
  referenceTitle?: string
  workingStepId?: string | undefined
  evidence?:Evidence | undefined
  /** Surface label to lead the rail (e.g. the run title). */
  title?: string
  /** The run this rail belongs to — needed to attach a protocol when none is. */
  runId?: string
  /** The run's study — scopes the protocol search. */
  studyId?: string
}

/** A hover/focus step with its anchor rect (viewport coords) for the fixed tooltip. */
interface StepTip {
  stepId: string
  text: string
  x: number
  y: number
}

export function ProtocolNavPanel({ title, runId, studyId, evidence, reference, referenceTitle, workingStepId }: ProtocolNavPanelProps) {
  const navigate = useNavigate()
  const selection = useProtocolSelection()
  const sel = reference ? undefined : selection
  const steps: ProtocolStepSummary[] = reference?.steps ?? sel?.steps ?? []
  const resources = sel?.resources ?? { labwares: reference?.labwareRoles ?? [], equipment: reference?.instrumentRoles ?? [] }
  // What THIS run bound to the declared labware roles (read-only, PROTO-AI-10).
  // Empty in protocol-only context — the rail then shows role identities only.
  const labwareBindings = sel?.labwareBindings ?? {}
  // Declared resources start COLLAPSED and sit above the step list: with a
  // 17-step protocol an expanded resource list buries the navigation, while a
  // header with its count is visible at a glance and one click away.
  const [labwareOpen, setLabwareOpen] = useState(false)
  const [equipmentOpen, setEquipmentOpen] = useState(false)
  const [reading, setReading] = useState<ProtocolStepSummary | null>(null)
  // A dashboard return can mount the run before the conversation restores.
  // Remember only the reading position, never a binding or preview.
  const identity = reference ?? sel?.protocol
  const pin = identity?.revisionRef?.id ?? identity?.sha
  const positionKey = runId && identity && pin
    ? JSON.stringify(['protocol-position',getCurrentUserId(),runId,identity.recordId,pin]) : undefined
  const [position, setPosition] = useState<{key:string;stepId:string} | null>(null)
  useEffect(() => {
    if (!positionKey) return
    try {
      if (workingStepId) sessionStorage.setItem(positionKey, workingStepId)
      const stepId = sessionStorage.getItem(positionKey)
      setPosition(stepId ? {key:positionKey,stepId} : null)
    } catch { /* The current task still works without storage. */ }
  }, [positionKey,workingStepId])
  const workingId = workingStepId ?? (position?.key === positionKey ? position?.stepId : undefined)
  const working = steps.find(step => step.stepId === workingId)
  const focusedStep = (reference ? reading : sel?.focusedStep) ?? working
  const setFocusedStep = sel?.setFocusedStep ?? setReading
  const activeRow = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (workingId) activeRow.current?.scrollIntoView?.({block:'nearest'})
  }, [workingId, evidence?.[workingId ?? '']?.quote])
  const stepGraphs = sel?.stepGraphs ?? {}
  const visibleSteps = sel?.visibleSteps ?? new Set<string>()
  const [tip, setTip] = useState<StepTip | null>(null)
  // The rail owns BOTH attach (empty state) and change (footer, D4) — the
  // right-pane Protocol tab's picker is retired, so this is the only place a
  // protocol can be swapped once one is attached.
  const canChange = Boolean(!reference && runId && studyId && !sel?.protocol?.revisionRef)
  const [changing, setChanging] = useState(false)
  const [editingStep, setEditingStep] = useState<{ step: ProtocolStepSummary; mode: 'edit' | 'before' | 'after' } | null>(null)
  const [saving, setSaving] = useState(false)
  const [stepError, setStepError] = useState<string | null>(null)
  const [undo, setUndo] = useState<{ protocolId: string; payload: Record<string, unknown>; expectedSha: string } | null>(null)
  useEffect(() => {
    setEditingStep(null)
    setUndo(null)
    setStepError(null)
  }, [sel?.protocol?.recordId])
  // Hold the anchor element so keyboard focus we can recompute the rect when
  // the rail scrolls (reposition), and so we can ignore stale mouse events.
  const anchorRef = useRef<HTMLElement | null>(null)

  const showTip = useCallback((el: HTMLElement, text: string) => {
    const rect = el.getBoundingClientRect()
    anchorRef.current = el
    setTip({ stepId: el.getAttribute('data-stepid') ?? '', text, x: rect.left, y: rect.bottom + 6 })
  }, [])

  const hideTip = useCallback(() => {
    anchorRef.current = null
    setTip(null)
  }, [])

  const handleStepClick = useCallback(
    (step: ProtocolStepSummary) => {
      // Toggle: clicking the already-focused step clears focus (restore flat
      // ghosting); clicking any other step focuses its realization.
      const next = focusedStep?.stepId === step.stepId ? null : step
      setFocusedStep(next)
    },
    [focusedStep?.stepId, setFocusedStep],
  )

  function openStepEditor(step: ProtocolStepSummary, mode: 'edit' | 'before' | 'after') {
    hideTip()
    setStepError(null)
    setEditingStep({ step, mode })
  }

  /**
   * "Bind step graph" (M2 protocol-spine seams): focus the step's realization
   * on the deck through the EXISTING focus channel and open the step's
   * investigation surface — the one existing picker/write path that pins the
   * step's subGraphRef ('cl:protocol-step-bind' → ProtocolTabPanel expands it).
   * No second writer is added here.
   */
  function bindStepGraph(step: ProtocolStepSummary) {
    if (!sel) return
    hideTip()
    setFocusedStep(step)
    sel.setActiveStepId(step.stepId)
    window.dispatchEvent(new CustomEvent('cl:protocol-step-bind', {
      detail: { runId, protocolId: sel.protocol?.recordId, stepId: step.stepId },
    }))
  }

  function publishSteps(next: ProtocolStepSummary[]) {
    if (!sel) return
    sel.setSteps(next)
    const ids = new Set(next.map(step => step.stepId))
    sel.setVisibleSteps([...visibleSteps].filter(id => ids.has(id)))
    if (focusedStep) sel.setFocusedStep(next.find(step => step.stepId === focusedStep.stepId) ?? null)
    if (sel.activeStepId && !ids.has(sel.activeStepId)) sel.setActiveStepId(null)
    if (sel.currentStepId && !ids.has(sel.currentStepId)) sel.setCurrentStepId(null)
  }

  async function removeStep(step: ProtocolStepSummary) {
    if (!sel?.protocol || saving) return
    hideTip()
    setSaving(true)
    setStepError(null)
    try {
      const protocolId = sel.protocol.recordId
      const record = await apiClient.getRecord(protocolId)
      const expectedSha = record.meta?.contentSha ?? record.meta?.commitSha
      if (!expectedSha) throw new Error('The protocol has no save token. Reload it before editing.')
      const payload = record.payload as Record<string, unknown>
      // Prime the lock-status cache before the sync gate fires inside deleteProtocolStep.
      const lockLid = typeof payload.lifecycleId === 'string' ? payload.lifecycleId : undefined
      if (lockLid) await primeContentLockedStates(lockLid)
      const updated = deleteProtocolStep(payload, step.stepId)
      const result = await apiClient.updateRecord(protocolId, updated, { expectedSha })
      if (!result.record) throw new Error('The step could not be deleted.')
      const savedSha = result.record.meta?.contentSha ?? result.record.meta?.commitSha
      setUndo(savedSha ? { protocolId, payload, expectedSha: savedSha } : null)
      publishSteps(stepSummaries(updated))
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
    } catch (error) { setStepError(error instanceof Error ? error.message : String(error)) }
    finally { setSaving(false) }
  }

  async function undoDelete() {
    if (!undo || saving) return
    setSaving(true)
    setStepError(null)
    try {
      const result = await apiClient.updateRecord(undo.protocolId, undo.payload, { expectedSha: undo.expectedSha })
      if (!result.record) throw new Error('The step could not be restored.')
      publishSteps(stepSummaries(result.record.payload as Record<string, unknown>))
      setUndo(null)
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
    } catch (error) { setStepError(error instanceof Error ? error.message : String(error)) }
    finally { setSaving(false) }
  }

  if (steps.length === 0) {
    // The rail has no step concepts to render. A protocol record requires at
    // least one step (schema/workflow/protocol.schema.yaml:320 minItems: 1), so
    // "identity known AND steps empty" can ONLY mean the steps are still in
    // flight or their read failed — never a genuinely step-less protocol. The
    // attach surface is therefore reserved for runs with NO known protocol; a
    // run that already carries a protocol must not show a live "Attach to run"
    // that could replace it (G3-D3).
    const proto = sel?.protocol
    if (!proto && sel?.stepsPending) {
      // Resolve window (d1railpending2): the loader published the pending flag
      // before its first await, so identity is still unknown while resolution
      // runs. "No identity and no steps" can ONLY be resolving — the rail must
      // not claim "no protocol" (or expose a live attach door) mid-resolve.
      return (
        <aside className="protocol-nav" data-testid="protocol-nav">
          {title ? <header className="protocol-nav__head">{title}</header> : null}
          <p className="protocol-nav__empty" data-testid="protocol-nav-pending">
            Resolving this run's protocol…
          </p>
        </aside>
      )
    }
    if (proto && sel?.stepsPending) {
      return (
        <aside className="protocol-nav" data-testid="protocol-nav">
          {title ? <header className="protocol-nav__head">{title}</header> : null}
          <div className="protocol-nav__identity">
            <ProtocolIdentity protocolId={proto.recordId} fallbackTitle={proto.title ?? null} />
          </div>
          <p className="protocol-nav__empty" data-testid="protocol-nav-pending">
            Loading steps for {proto.title ?? proto.recordId}…
          </p>
        </aside>
      )
    }
    if (proto) {
      return (
        <aside className="protocol-nav" data-testid="protocol-nav">
          {title ? <header className="protocol-nav__head">{title}</header> : null}
          <div className="protocol-nav__identity">
            <ProtocolIdentity protocolId={proto.recordId} fallbackTitle={proto.title ?? null} />
          </div>
          <p className="protocol-nav__error" data-testid="protocol-nav-read-error">
            The attached protocol's steps could not be read — open the run
            workspace to retry.
          </p>
        </aside>
      )
    }
    // No protocol on this run → the rail has nothing to rail. This is the ONE
    // place a biologist can attach one from the run workspace (the right-pane
    // Protocol tab that used to host the picker is not rendered by the
    // three-pane harness), so render the find-&-attach surface — not a dead end.
    if (runId && studyId) {
      return (
        <aside className="protocol-nav" data-testid="protocol-nav">
          {title ? <header className="protocol-nav__head">{title}</header> : null}
          {/* The lifecycle starts here: a run with no protocol yet can IMPORT
              one from a source (vendor PDF, …) through the protocol workbench
              — a visible door, not a URL the biologist would have to know. */}
          <button
            type="button"
            className="protocol-nav__change"
            data-testid="protocol-nav-import"
            style={{ marginBottom: 8, width: '100%' }}
            onClick={() => navigate(`/runs/${encodeURIComponent(runId)}/protocol`)}
            title="Import a protocol from a source document (PDF, …) into this run"
          >
            Import a protocol from a source…
          </button>
          <AttachProtocolPanel
            runId={runId}
            studyId={studyId}
            onAttached={() => {
              // After attaching, the step rail refills: attaching writes the
              // run's plannedRunRef, so the loader re-resolves on this event.
              window.dispatchEvent(new CustomEvent('cl:records-changed'))
            }}
          />
        </aside>
      )
    }
    return (
      <aside className="protocol-nav" data-testid="protocol-nav">
        {title ? <header className="protocol-nav__head">{title}</header> : null}
        <p className="protocol-nav__empty">
          Attach a protocol to see its steps here — each step is a concept you
          can focus on the deck.
        </p>
      </aside>
    )
  }

  // Change-protocol mode: reuse the same find-&-attach surface, in replace mode.
  if (changing && runId && studyId) {
    return (
      <aside className="protocol-nav" data-testid="protocol-nav">
        {title ? <header className="protocol-nav__head">{title}</header> : null}
        <AttachProtocolPanel
          runId={runId}
          studyId={studyId}
          alreadyAttached
          onCancel={() => setChanging(false)}
          onAttached={() => {
            setChanging(false)
            window.dispatchEvent(new CustomEvent('cl:records-changed'))
          }}
        />
      </aside>
    )
  }

  return (
    <aside className={reference ? 'protocol-nav journey-reference' : 'protocol-nav'} data-testid="protocol-nav">
      {reference && <strong>{referenceTitle}</strong>}
      {title ? <header className="protocol-nav__head">{title}</header> : null}
      {/* WHICH protocol this is: the run's attached protocol by name, with its
          record metadata (ID, parent artifact, created…) on hover. The header
          above names the RUN; this names the protocol being realized. */}
      {sel?.protocol ? (
        <div className="protocol-nav__identity">
          {sel.protocol.revisionRef ? <span>{sel.protocol.title ?? sel.protocol.recordId} <a href={`/record/${encodeURIComponent(sel.protocol.revisionRef.id)}`}>Saved revision</a></span> : <ProtocolIdentity
            protocolId={sel.protocol.recordId}
            fallbackTitle={sel.protocol.title ?? null}
          />}
        </div>
      ) : null}
      {sel?.protocol?.localMethod&&<LocalMethodSummary method={sel.protocol.localMethod} />}
      {stepError ? <p className="protocol-nav__error" role="alert">{stepError}</p> : null}
      {undo ? <div className="protocol-nav__notice" role="status">Step deleted.{' '}
        <button type="button" disabled={saving} onClick={() => void undoDelete()}>Undo</button>
      </div> : null}
      <ResourceSection
        testId="protocol-nav-labware"
        title="Labware"
        roles={resources.labwares}
        bindings={labwareBindings}
        open={labwareOpen}
        onToggle={() => setLabwareOpen((o) => !o)}
      />
      <ResourceSection
        testId="protocol-nav-equipment"
        title="Equipment"
        roles={resources.equipment}
        open={equipmentOpen}
        onToggle={() => setEquipmentOpen((o) => !o)}
      />
      {reference?.sourceContext?.text && <details className="protocol-nav__source"><summary>View source</summary><div>{reference.sourceContext.text}</div></details>}
      <details className="protocol-readiness">
        <summary>Readiness</summary>
        {steps.map(step=>{
          const realization=sel?.inspection?.steps.find(row=>row.stepId===step.stepId)
          const documentationOnly=step.realizationMode==='documentation-only'
          const stepStatus = documentationOnly ? 'Documentation-only' : step.bound ? 'Executable (bound)' : 'Executable (unbound)'
          return <div key={step.stepId}>{step.ordinal}. {step.label}

                <span
                  className={`protocol-nav__step-status protocol-nav__step-status--${documentationOnly ? 'doc' : step.bound ? 'bound' : 'unbound'}`}
                  data-testid={`protocol-nav-status-${step.stepId}`}
                >
                  {stepStatus}
                </span>
                {realization&&<small className="protocol-nav__readiness">{realization.status.replace(/-/g,' ')}</small>}
          </div>
        })}
      </details>
      <ProcedureList attached steps={steps} evidence={evidence} focused={focusedStep?.stepId} render={(step) => {
          const focused = focusedStep?.stepId === step.stepId
          const realization=sel?.inspection?.steps.find(row=>row.stepId===step.stepId)
          const hasRealization = realization?realization.status==='reviewed':Boolean(stepGraphs[step.stepId])
          const visible = !!reference || visibleSteps.has(step.stepId)
          // M2 spine badge: the step's realization STATE, straight from the step
          // record (declared realizationMode + pinned subGraphRef). Never inferred
          // from inspection status — that stays the separate readiness chip.
          const documentationOnly = step.realizationMode === 'documentation-only'
          const source = evidence?.[step.stepId]
          const tip = source && focused ? undefined : source ? 'Page '+source.page+' · '+source.quote : step.description?.trim()
          return (
            <>
              <button
                type="button"
                className="protocol-nav__step"
                data-testid={`protocol-nav-step-${step.stepId}`}
                data-stepid={step.stepId}
                ref={focused ? activeRow : null}
                aria-current={focused ? 'step' : undefined}
                aria-pressed={focused}
                aria-describedby={tip ? "protocol-nav-tooltip" : undefined}
                onMouseEnter={(e) => {
                  const desc = tip
                  if (desc) showTip(e.currentTarget, desc)
                }}
                onMouseLeave={hideTip}
                onFocus={(e) => {
                  const desc = tip
                  if (desc) showTip(e.currentTarget, desc)
                }}
                onBlur={hideTip}
                onClick={() => { hideTip(); handleStepClick(step) }}
                onKeyDown={event=>{if(event.key==='Escape')hideTip()}}
              >
                <span className="protocol-nav__ordinal">{step.ordinal}</span>
                <span className="protocol-nav__label">{step.label}</span>
                {hasRealization ? <span className="protocol-nav__realized" title="Has a committed realization">✓</span> : null}
                {!visible ? <span className="protocol-nav__hidden" title="Hidden from deck">⊘</span> : null}
              </button>

              {focused && runId && sel?.protocol?.revisionRef && <StepPlanPanel key={JSON.stringify([runId,sel.protocol.recordId,sel.protocol.revisionRef.id,step.stepId])} protocol={sel.protocol} step={step} steps={steps} runId={runId} />}
              {sel?.protocol && !sel.protocol.revisionRef ? (
                <div className="protocol-nav__actions">
                {!documentationOnly && !step.bound ? (
                  <button type="button" className="protocol-nav__action protocol-nav__action--bind"
                    data-testid={`protocol-nav-bind-${step.stepId}`}
                    aria-label={`Bind step graph for step ${step.ordinal}`}
                    title="Focus this step on the deck and open its graph-binding surface"
                    disabled={saving}
                    onClick={() => bindStepGraph(step)}>
                    Bind step graph
                  </button>
                ) : null}
                <button type="button" className="protocol-nav__action"
                  data-testid={`protocol-nav-edit-${step.stepId}`}
                  aria-label={`Edit step ${step.ordinal}`}
                  title="Edit step"
                  disabled={saving}
                  onClick={() => openStepEditor(step, 'edit')}>
                  <StepActionIcon action="edit" />
                </button>
                <button type="button" className="protocol-nav__action" disabled={saving}
                  aria-label={`Add step before step ${step.ordinal}`} title="Add step before"
                  onClick={() => openStepEditor(step, 'before')}>
                  <StepActionIcon action="before" />
                </button>
                <button type="button" className="protocol-nav__action" disabled={saving}
                  aria-label={`Add step after step ${step.ordinal}`} title="Add step after"
                  onClick={() => openStepEditor(step, 'after')}>
                  <StepActionIcon action="after" />
                </button>
                <button type="button" className="protocol-nav__action protocol-nav__action--delete"
                  disabled={saving || steps.length === 1}
                  aria-label={`Delete step ${step.ordinal}`}
                  title={steps.length === 1 ? 'A protocol needs at least one step' : 'Delete step'}
                  onClick={() => void removeStep(step)}>
                  <StepActionIcon action="delete" />
                </button>
                </div>
              ) : null}
            </>
          )
        }} />
      {editingStep && sel?.protocol ? (
        <ProtocolStepEditModal protocolId={sel.protocol.recordId} step={editingStep.step} mode={editingStep.mode}
          onClose={() => setEditingStep(null)}
          onSaved={(updated, next) => {
            setUndo(null)
            publishSteps(next)
            if (editingStep.mode !== 'edit') {
              sel.setStepVisibility(updated.stepId, true)
              sel.setFocusedStep(updated)
            }
          }} />
      ) : null}
      {canChange ? (
        <footer className="protocol-nav__footer">
          <button
            type="button"
            className="protocol-nav__change"
            data-testid="protocol-nav-change"
            onClick={() => setChanging(true)}
            title="Attach a different protocol to this run"
          >
            Change protocol
          </button>
        </footer>
      ) : null}
      {tip && !(tip.stepId === focusedStep?.stepId && evidence?.[tip.stepId]) ? (
        <div
          id="protocol-nav-tooltip"
          role="tooltip"
          data-testid="protocol-nav-tooltip"
          className="protocol-nav__tooltip"
          style={{ left: tip.x, top: tip.y }}
        >
          {tip.text}
        </div>
      ) : null}
    </aside>
  )
}

/**
 * A collapsible section of DECLARED roles (labware / equipment) in the rail.
 *
 * The roles are what the protocol needs before a run binds concrete instances,
 * so the rows are read-only context — the only interactive element is the
 * disclosure header. A protocol that declares none renders no section at all
 * (an empty accordion is chrome without content).
 *
 * When `bindings` carries a run's `LabwareBinding` map (PROTO-AI-10), a role
 * with a MATCHING roleId additionally shows the concrete instance THIS run
 * bound — `instanceRef.label ?? instanceRef.id`, the rail's compact
 * `label ?? id` ref read (same convention as KnowledgeRailSection.refId; the
 * full `describeRef` form rides in the title). Unmatched roles render exactly
 * as today: role identity only, zero guessing.
 */
function ResourceSection({
  testId,
  title,
  roles,
  bindings,
  open,
  onToggle,
}: {
  testId: string
  title: string
  roles: ProtocolRoleSummary[]
  /** roleId → bound instance (this run). Omitted/empty → role-only rows. */
  bindings?: LabwareBindingMap
  open: boolean
  onToggle: () => void
}) {
  if (roles.length === 0) return null
  return (
    <section className="protocol-nav__section" data-testid={testId}>
      <button
        type="button"
        className="protocol-nav__section-head"
        aria-expanded={open}
        onClick={onToggle}
        data-testid={`${testId}-toggle`}
      >
        <span
          className={open ? 'protocol-nav__chevron protocol-nav__chevron--open' : 'protocol-nav__chevron'}
          aria-hidden="true"
        >
          ▸
        </span>
        <span className="protocol-nav__section-title">{title}</span>
        <span className="protocol-nav__section-count">{roles.length}</span>
      </button>
      {open ? (
        <ul className="protocol-nav__roles" data-testid={`${testId}-list`}>
          {roles.map((role) => {
            const instance = bindings?.[role.roleId]?.instanceRef
            const instanceLabel = instance ? instance.label ?? instance.id : null
            return (
              <li key={role.roleId} className="protocol-nav__role" title={role.description ?? role.roleId}>
                <span className="protocol-nav__role-id">{role.roleId}</span>
                {role.description ? <span className="protocol-nav__role-desc">{role.description}</span> : null}
                {instance ? (
                  <span
                    className="protocol-nav__role-bound"
                    data-testid={`${testId}-bound-${role.roleId}`}
                    // The compact line is `label ?? id`; the concrete record id
                    // always rides in the title (describeRef's id, rail-compact).
                    title={instance.id}
                  >
                    {instanceLabel}
                  </span>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}

function StepActionIcon({ action }: { action: 'edit' | 'before' | 'after' | 'delete' }) {
  return <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {action === 'edit' ? <path d="M12 4l4 4M3 17l1-5L14 2l4 4L8 16z" /> : action === 'delete' ? <>
      <path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6M12 8v6" />
    </> : <>
      <rect x="3" y={action === 'before' ? 11 : 2} width="14" height="6" rx="1" />
      <path d={action === 'before' ? 'M7 5h6M10 2v6' : 'M7 14h6M10 11v6'} />
    </>}
  </svg>
}
