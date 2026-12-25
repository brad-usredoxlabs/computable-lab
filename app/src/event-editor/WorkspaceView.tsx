import { createContext, useContext, useState, type ReactNode } from 'react'
import { useEventEditor } from './EventEditorContext'
import { planMove, workspaceAt } from './physicalWorkspace'
import { homeOf, isLocation, readMove, type Location } from '../../../server/src/workspace/locations'

type Editor = ReturnType<typeof useEventEditor>
const View = createContext<Editor | null>(null)
const FocusHost = createContext<string | undefined>(undefined)
export function useFocusHost() {
  return useContext(FocusHost)
}
export function usePhysicalEditor() {
  const editor = useEventEditor()
  return useContext(View) ?? editor
}

export function PhysicalWorkspace({ children }: { children: ReactNode }) {
  const editor = useEventEditor()
  const { state, actions } = editor
  const [cursor, seek] = useState<number | null>(null)
  const [selection, select] = useState('')
  const [message, report] = useState('')
  const saved = state.events ?? []
  const proposed = state.preview?.previewEvents ?? []
  const events = [...saved, ...proposed]
  const active = !state.preview && !state.inspection
  const through = active && cursor !== null ? Math.min(cursor, saved.length) : events.length
  const history = through < events.length
  const staged = state.preview
  const anchors = state.placements ?? []
  const all = {
    ...state,
    placements: [...anchors, ...(staged?.previewPlacements ?? [])],
    labwares: { ...state.labwares, ...staged?.previewLabwares },
    equipments: { ...state.equipments, ...staged?.previewEquipments },
  }
  const view = workspaceAt(all, events, through)
  const vessels = anchors.filter((p) => p.entityKind !== 'equipment' && state.labwares?.[p.labwareId])
  const focus = anchors.find((p) => p.placementId === state.focusPlacementId)
  const equipmentId =
    focus?.entityKind === 'equipment'
      ? state.equipments[focus.equipmentId ?? focus.labwareId]?.recordId
      : undefined
  const current = vessels.find((p) => p.labwareId === selection) ?? vessels[0]
  const from = current && view.positions.get(current.labwareId)
  const moved = events.some((e) => e.event_type === 'move_labware')
  const visible = new Map(view.placements.map((p) => [p.placementId, p]))
  function propose(id: string, to: Location) {
    if (!active || history) {
      report('Return to the current plan and finish any open review first.')
      return
    }
    const origin = view.positions.get(id)
    if (!origin || origin === to) return
    const draft = planMove(id, origin, to)
    const next = workspaceAt(state, [...saved, ...draft.previewEvents])
    if (next.errors.length) {
      report(next.errors.join(' '))
      return
    }
    report('')
    actions.setFocus(null)
    actions.setPreview(draft)
  }
  const projected: Editor = {
    ...editor,
    state: {
      ...state,
      events: history ? saved.slice(0, through) : saved,
      placements: anchors.flatMap((p) => visible.get(p.placementId) ?? (p === focus ? [p] : [])),
      preview:
        staged && moved
          ? {
              ...staged,
              previewPlacements: (staged.previewPlacements ?? []).flatMap(
                (p) => visible.get(p.placementId) ?? [],
              ),
            }
          : staged,
    },
    actions: {
      ...actions,
      movePlacement(id, location, orientation) {
        const anchor = anchors.find((p) => p.placementId === id)
        if (anchor && anchor.entityKind !== 'equipment') {
          const target = homeOf({ ...anchor, location })
          if (target !== view.positions.get(anchor.labwareId)) return propose(anchor.labwareId, target)
          if (target !== homeOf(anchor)) {
            report(
              'This position comes from a planned move. Use the location menu to change its destination.',
            )
            return
          }
        }
        actions.movePlacement(id, location, orientation)
      },
      removePlacement(id) {
        const p = anchors.find((p) => p.placementId === id)
        const record = p && state.equipments?.[p.equipmentId ?? p.labwareId]?.recordId
        if (
          p &&
          events.some((event) => {
            const m = readMove(event)
            return (
              m && (m.labwareId === p.labwareId || (record && [m.from, m.to].includes(`equipment:${record}`)))
            )
          })
        ) {
          report('This item is referenced by a move in the plan.')
          return
        }
        actions.removePlacement(id)
      },
    },
  }
  if (state.inspection) return <>{children}</>
  const host = focus && view.positions.get(focus.labwareId)
  return (
    <View.Provider value={projected}>
      <FocusHost.Provider value={host ? view.label(host) : undefined}>
        {(current || moved || saved.length > 0) && (
          <div className="workspace-nav">
            {current && from && active && !history && !focus && (
              <>
                <select
                  aria-label="Labware to move"
                  value={current.labwareId}
                  onChange={(e) => {
                    select(e.target.value)
                    report('')
                  }}
                >
                  {vessels.map((p) => (
                    <option key={p.placementId} value={p.labwareId}>
                      {state.labwares[p.labwareId]!.name} · {view.label(view.positions.get(p.labwareId)!)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Plan a move"
                  value=""
                  onChange={(e) => {
                    const to = e.target.value
                    if (isLocation(to)) propose(current.labwareId, to)
                  }}
                >
                  <option value="" disabled>
                    Move to…
                  </option>
                  {[...view.destinations].map(([key, label]) => (
                    <option key={key} value={key} disabled={key === from}>
                      {label}
                    </option>
                  ))}
                </select>
              </>
            )}
            {active && saved.length > 0 && (
              <>
                <input
                  type="range"
                  aria-label="Workspace after event"
                  min={0}
                  max={saved.length}
                  value={through}
                  onChange={(e) => {
                    actions.setFocus(null)
                    report('')
                    seek(Number(e.target.value) === saved.length ? null : Number(e.target.value))
                  }}
                />
                <span>{history ? (through ? 'After #' + through : 'Initial layout') : 'Current plan'}</span>
                {history && <button onClick={() => seek(null)}>Return to plan</button>}
              </>
            )}
            {equipmentId && (
              <span>
                Occupants ·{' '}
                {[...view.positions.values()].filter((loc) => loc === 'equipment:' + equipmentId).length}
              </span>
            )}
            {view.offBench
              .filter((p) => !equipmentId || view.positions.get(p.labwareId) === 'equipment:' + equipmentId)
              .map((p) => (
                <button
                  key={p.placementId}
                  disabled={history || !anchors.includes(p)}
                  onClick={() => actions.setFocus(p.placementId)}
                >
                  {all.labwares[p.labwareId]?.name} · {view.label(view.positions.get(p.labwareId)!)}
                </button>
              ))}
            {proposed.map((event) => {
              const m = readMove(event)
              return m ? (
                <span key={event.eventId}>
                  Proposed · {all.labwares[m.labwareId]?.name ?? m.labwareId} · {view.label(m.from)} →{' '}
                  {view.label(m.to)}
                </span>
              ) : null
            })}
            {(message || view.errors.length > 0) && (
              <span role="alert" onClick={() => report('')}>
                {message || view.errors.join(' ')}
              </span>
            )}
          </div>
        )}
        <div
          style={{ display: 'contents' }}
          ref={(el) => {
            if (el) el.inert = history
          }}
        >
          {children}
        </div>
      </FocusHost.Provider>
    </View.Provider>
  )
}
