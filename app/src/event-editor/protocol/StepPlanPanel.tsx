import { FormulaPanel } from '../../knowledge/FormulaPanel'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useOptionalEventEditor } from '../EventEditorContext'
import { getEventSummary, type PlateEvent } from '../../types/events'
import { getLabwareWellIds } from '../../types/labware'
import type { ProtocolIdentityRef, ProtocolStepSummary } from './ProtocolSelectionContext'
import { linkStep, planOrigin, relatedProcedures, type PlanOrigin } from './stepPlan'
import { useProposalOrigin } from './useProposalOrigin'
import { useProtocolSelection } from './ProtocolSelectionContext'
import './StepPlanPanel.css'

interface Props {
  protocol: ProtocolIdentityRef
  step: ProtocolStepSummary
  steps: ProtocolStepSummary[]
  runId: string
}

export function StepPlanPanel(props: Props) {
  const editor = useOptionalEventEditor()
  const [params] = useSearchParams()
  if (
    !editor?.ready ||
    editor.state.runId !== props.runId ||
    (!editor.state.eventGraphId && !editor.state.preview) ||
    !props.protocol.revisionRef ||
    props.step.realizationMode === 'documentation-only' ||
    params.get('mode') === 'execute'
  )
    return null
  return <StepLinks {...props} editor={editor} />
}

function StepLinks({
  protocol,
  step,
  steps,
  editor,
}: Props & { editor: NonNullable<ReturnType<typeof useOptionalEventEditor>> }) {
  const { state, actions } = editor
  const [selected, select] = useState('')
  const preview = state.preview
  const originFor = useProposalOrigin(state.runId)
  const events = state.events
  const scoped = events.filter(
    (e) =>
      e.planOrigin?.protocolId === protocol.recordId && e.planOrigin.revisionId === protocol.revisionRef?.id,
  )
  const linked = scoped.filter((e) => e.planOrigin?.stepId === step.stepId)
  const parents = scoped.filter((e) => e.planOrigin?.childStepIds?.includes(step.stepId))
  const dependencies = scoped.filter((e) => e.planOrigin?.output?.consumerStepIds.includes(step.stepId))
  const choices = events.filter(
    (e) =>
      !e.at &&
      !e.stepId &&
      !e.planOrigin &&
      !state.methodInstances?.some((instance) => instance.steps.some((s) => s.eventIds.includes(e.eventId))),
  )
  const current = [...linked, ...choices].find((e) => e.eventId === selected) ?? linked[0]
  const groups = relatedProcedures(step, steps)
  const label = (e: PlateEvent) => {
    const id = (e.details as { labwareId?: string })?.labwareId
    const name = id && state.labwares[id]?.name
    const summary = getEventSummary(e)
    const title =
      name && id ? (summary.includes(id) ? summary.replace(id, () => name) : summary + ' · ' + name) : summary
    return events.indexOf(e) + 1 + ' · ' + title
  }
  const stepLabel = (id: string) =>
    step.procedure?.steps.find((s) => s.stepId === id)?.label ??
    steps.find((s) => s.stepId === id)?.label ??
    id
  return (
    <div className="step-plan">
      <FormulaPanel planning run={state.runId!} step={{ protocolId: protocol.recordId, revisionId: protocol.revisionRef!.id, stepId: step.stepId }} />
      {step.procedure && (
        <details>
          <summary>
            {step.procedure.title} · {step.procedure.steps.length} instructions
          </summary>
          <ol>
            {step.procedure.steps.map((s) => (
              <li key={s.stepId}>{s.label}</li>
            ))}
          </ol>
        </details>
      )}
      {preview?.previewEvents.map((event) => {
        const origin = originFor(preview.previewEvents, event)
        if (
          (event.stepId && event.stepId !== step.stepId) ||
          origin?.stepId !== step.stepId ||
          (event.event_type !== 'read' && !groups.length)
        )
          return null
        const saved = preview.stepPlans?.[event.eventId]
        return (
          <details key={JSON.stringify([event.eventId, origin.occurrenceId])}>
            <summary>
              Review proposed {getEventSummary(event)} {saved && '· updated'}
            </summary>
            <PlanForm
              event={event}
              origin={saved ?? origin}
              groups={groups}
              parents={parents}
              steps={steps}
              editor={editor}
              preview
              save={(plan) =>
                actions.setPreview({ ...preview, stepPlans: { ...preview.stepPlans, [event.eventId]: plan } })
              }
            />
          </details>
        )
      })}
      {parents.map((e) => (
        <p key={e.eventId}>
          Part of {stepLabel(e.planOrigin!.stepId)} · {label(e)}
        </p>
      ))}
      {dependencies.map((e) => (
        <p key={e.eventId}>
          Waiting for {e.planOrigin!.output!.name} from {stepLabel(e.planOrigin!.stepId)} · {label(e)}
        </p>
      ))}
      {groups.length > 0 && !current && (
        <p>Related procedure found. Select a run event to review the link.</p>
      )}
      {linked.map((e) => (
        <div key={e.eventId}>
          <strong>{label(e)}</strong>
          {e.planOrigin?.output && (
            <p>
              Awaiting measurement · {e.planOrigin.output.name} {e.planOrigin.output.unit}
            </p>
          )}
          {e.planOrigin?.childStepIds?.length ? (
            <details>
              <summary>{e.planOrigin.childStepIds.length} linked instructions</summary>
              <ol>
                {e.planOrigin.childStepIds.map((id) => (
                  <li key={id}>{stepLabel(id)}</li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ))}
      {!!(linked.length || choices.length) && (
        <details>
          <summary>{linked.length ? 'Review step links' : 'Link an existing run event'}</summary>
          <label>
            Run event
            <select value={current?.eventId ?? ''} onChange={(e) => select(e.target.value)}>
              {!linked.length && <option value="">Choose an event</option>}
              {[...linked, ...choices].map((e) => (
                <option key={e.eventId} value={e.eventId}>
                  {label(e)}
                </option>
              ))}
            </select>
          </label>
          {current && (
            <PlanForm
              key={JSON.stringify([current.eventId, current.planOrigin])}
              event={current}
              origin={current.planOrigin ?? planOrigin(protocol, step, current.eventId)}
              groups={groups}
              parents={parents}
              steps={steps}
              editor={editor}
              save={(origin) => actions.linkPlan(current, linkStep(current, origin))}
            />
          )}
        </details>
      )}
    </div>
  )
}

function PlanForm({
  event,
  origin,
  groups,
  parents,
  steps,
  editor,
  save,
  preview,
}: {
  preview?: boolean
  event: PlateEvent
  origin: PlanOrigin
  groups: ProtocolStepSummary[][]
  parents: PlateEvent[]
  steps: ProtocolStepSummary[]
  editor: NonNullable<ReturnType<typeof useOptionalEventEditor>>
  save: (origin: PlanOrigin) => void
}) {
  const [draft, setDraft] = useState(() => linkStep(event, origin).planOrigin!)
  const roles = useProtocolSelection()?.resources?.equipment ?? []
  const out = draft.output
  const labwares = editor.state.labwares
  const [source, setSource] = useState(out?.sample?.labwareId ?? '')
  const wells = labwares[source] ? getLabwareWellIds(labwares[source]!) : []
  const [well, setWell] = useState(out?.sample?.wellId ?? '')
  const change = (patch: Partial<NonNullable<PlanOrigin['output']>>) => {
    if (out) setDraft({ ...draft, output: { ...out, ...patch } })
  }
  const children = draft.childStepIds ?? []
  const locked = editor.state.events.some((e) => e.planOrigin?.parentEventId === event.eventId)
  const validSource = !source || wells.includes(well)
  const missingParent = draft.parentEventId && !parents.some((e) => e.eventId === draft.parentEventId)
  return (
    <>
      {parents.length > 0 && (
        <label>
          Parent occurrence
          <select
            value={draft.parentEventId ?? ''}
            onChange={(e) => {
              const { parentEventId, ...rest } = draft
              setDraft(e.target.value ? { ...rest, parentEventId: e.target.value } : rest)
            }}
          >
            <option value="">Independent</option>
            {parents.map((e) => (
              <option key={e.eventId} value={e.eventId}>
                {editor.state.events.indexOf(e) + 1} · {getEventSummary(e)}
              </option>
            ))}
          </select>
        </label>
      )}
      {groups.length > 0 && (
        <fieldset disabled={locked}>
          <legend>Procedure scope</legend>
          <label>
            <input
              type="radio"
              checked={!children.length}
              onChange={() => setDraft({ ...draft, childStepIds: [] })}
            />{' '}
            This step only
          </label>
          {groups.map((group) => (
            <div key={group[0]!.stepId}>
              <label>
                <input
                  type="radio"
                  checked={children[0] === group[0]!.stepId}
                  onChange={() => setDraft({ ...draft, childStepIds: group.map((s) => s.stepId) })}
                />{' '}
                Include {group.length} related instructions
              </label>
              <ol>
                {group.map((s) => (
                  <li key={s.stepId}>{s.label}</li>
                ))}
              </ol>
            </div>
          ))}
          <small>Links instructions for planning. No additional events are created.</small>
        </fieldset>
      )}
      {out && (
        <>
          <label>
            Expected measurement
            <input value={out.name} onChange={(e) => change({ name: e.target.value })} />
          </label>
          <label>
            Expected unit
            <input
              placeholder="Undecided"
              value={out.unit ?? ''}
              onChange={(e) => change({ unit: e.target.value })}
            />
          </label>
          <label>
            Sample source
            <select
              value={source}
              onChange={(e) => {
                const id = e.target.value
                setSource(id)
                const ids = id ? getLabwareWellIds(labwares[id]!) : []
                setWell(ids.length === 1 ? ids[0]! : '')
              }}
            >
              <option value="">Unassigned</option>
              {Object.values(labwares).map((l) => (
                <option key={l.labwareId} value={l.labwareId}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          {source && wells.length !== 1 && (
            <label>
              Sample location
              <select value={well} onChange={(e) => setWell(e.target.value)}>
                <option value="">Choose a location</option>
                {wells.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
          )}
          {roles.length > 0 && (
            <label>
              Expected instrument role
              <select
                value={out.instrumentRoleId ?? ''}
                onChange={(e) => change({ instrumentRoleId: e.target.value })}
              >
                <option value="">Undecided</option>
                {roles.map((role) => (
                  <option key={role.roleId} value={role.roleId}>
                    {role.description ?? role.roleId}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Instrument on deck
            <select value={out.instrumentId ?? ''} onChange={(e) => change({ instrumentId: e.target.value })}>
              <option value="">Unassigned</option>
              {Object.values(editor.state.equipments).map((i) => (
                <option key={i.equipmentId} value={i.equipmentId}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>Steps needing this result ({out.consumerStepIds.length})</summary>
            {steps
              .filter(
                (s) =>
                  s.ordinal > steps.find((x) => x.stepId === origin.stepId)!.ordinal &&
                  !children.includes(s.stepId),
              )
              .map((s) => (
                <label key={s.stepId}>
                  <input
                    type="checkbox"
                    checked={out.consumerStepIds.includes(s.stepId)}
                    onChange={(e) =>
                      change({
                        consumerStepIds: e.target.checked
                          ? [...out.consumerStepIds, s.stepId]
                          : out.consumerStepIds.filter((id) => id !== s.stepId),
                      })
                    }
                  />
                  {s.ordinal}. {s.label}
                </label>
              ))}
          </details>
          <small>Planning only. This records no transfer or measured value.</small>
        </>
      )}
      {missingParent && <p role="alert">Parent event unavailable. Review its link.</p>}
      <button
        type="button"
        disabled={!!missingParent || !validSource || (!!out && !out.name.trim())}
        onClick={() => {
          if (!out) return save(draft)
          const output: NonNullable<PlanOrigin['output']> = {
            kind: 'measurement',
            name: out.name.trim(),
            consumerStepIds: out.consumerStepIds.filter((id) => !children.includes(id)),
            ...(out.unit?.trim() ? { unit: out.unit.trim() } : {}),
            ...(source ? { sample: { labwareId: source, wellId: well } } : {}),
            ...(out.instrumentRoleId ? { instrumentRoleId: out.instrumentRoleId } : {}),
            ...(out.instrumentId ? { instrumentId: out.instrumentId } : {}),
          }
          save({ ...draft, output })
        }}
      >
        {preview ? 'Update preview' : 'Apply to run plan'}
      </button>
    </>
  )
}
