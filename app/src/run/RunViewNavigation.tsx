import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useEventEditor, type EventEditorState } from '../event-editor/EventEditorContext'
import { LABWARE_CATEGORIES } from '../types/labware'
import { workspaceAt } from '../event-editor/physicalWorkspace'

export function visiblePlates(state: EventEditorState) {
  const preview = state.preview
  const labwares = { ...state.labwares, ...preview?.previewLabwares }
  const all = {
    ...state,
    labwares,
    equipments: { ...state.equipments, ...preview?.previewEquipments },
    placements: [...state.placements, ...(preview?.previewPlacements ?? [])],
  }
  return workspaceAt(all, [...state.events, ...(preview?.previewEvents ?? [])]).placements.filter((p) => {
    const item = labwares[p.labwareId]
    return (
      p.entityKind !== 'equipment' &&
      item &&
      (item.renderProfile === 'plate' || LABWARE_CATEGORIES[item.labwareType] === 'plate')
    )
  })
}

// Apply once after loading. Subsequent clicks on the bench remain authoritative.
export function RunViewNavigation() {
  const { state, actions } = useEventEditor()
  const { state: routeState, search } = useLocation()
  const view = new URLSearchParams(search).get('runView')
  const key = view + ':' + (routeState?.viewRequest ?? 'initial')
  const applied = useRef<string>()
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!view) {
      applied.current = undefined
      return
    }
    if (state.loadState !== 'ready' || applied.current === key) return
    applied.current = key
    setNotice('')
    if (view === 'plate') {
      const plates = visiblePlates(state)
      const selected =
        plates.find((p) => p.placementId === state.focusPlacementId) ??
        plates.find((p) => p.labwareId === state.selection?.labwareId) ??
        (plates.length === 1 ? plates[0] : undefined)
      actions.setFocus(selected?.placementId ?? null)
      if (!selected)
        setNotice(
          plates.length
            ? 'Choose a plate on the bench to open it.'
            : 'There is no plate on this work surface yet. Showing the overview.',
        )
      return
    }
    if (!['bench', 'deck', 'timeline'].includes(view)) return
    actions.setFocus(null)
    let openedTimeline: HTMLDetailsElement | undefined
    const frame = requestAnimationFrame(() => {
      const host = document.querySelector('.event-editor__stage-host')
      const element = host?.querySelector<HTMLElement>(
        view === 'timeline' ? '.labware-operations details' : view === 'bench' ? '.lawn' : '.deck',
      )
      if (element instanceof HTMLDetailsElement && !element.open) {
        openedTimeline = element
        element.open = true
      }
      element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (openedTimeline) openedTimeline.open = false
      applied.current = undefined
    }
  }, [view, key, state.loadState])
  return view && notice && !state.focusPlacementId ? <div role="status">{notice}</div> : null
}
