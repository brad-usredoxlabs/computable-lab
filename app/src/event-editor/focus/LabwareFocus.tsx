import {inspectionWellStatuses} from '../protocol/inspectionView'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useEventEditor } from '../EventEditorContext'
import { getPlatformManifest, getVariantManifest } from '../../shared/lib/platformRegistry'
import { computeLabwareStates, getWellState,getWellEvents } from '../../graph/lib/eventGraph'
import { buildCompositionStyles, wellCompositionSignature, type WellHueStyle } from '../../graph/lib/wellSignature'
import { eventsWithPreviewState, labwareMapWithPreviewState, occupiedWellsForLabware, tubeWellsForLabware } from './wellStateProjection'
import type { Labware } from '../../types/labware'
import { LABWARE_TYPE_ICONS, LABWARE_TYPE_LABELS, isTubeRack } from '../../types/labware'
import { labwareFootprintAspect } from '../../types/labwareFootprint'
import { generateEventId } from '../../types/events'
import type { WellId } from '../../types/plate'
import { WellGrid, wellIdFromContextMenuEvent } from './WellGrid'
import { WellTooltip } from './WellTooltip'
import { resolveOrientation, validatePlacement } from '../lib/placementRules'
import { findLabwareNameConflict } from '../labwareHandles'
import {
  expandMultichannelSelection,
  expandRangeSelection,
  resolveActivePipette,
} from '../lib/pipetteSelection'
import { ContextMenu, type ContextMenuItem } from '../menus/ContextMenu'
import { buildWellMenuItems } from '../menus/wellMenuItems'
import { useFocusModals } from './FocusModalsProvider'
import {
  buildPreviewWellIndex,
  previewWellsForLabware,
  previewStepStatusForLabware,
} from '../lib/previewProjection'
import { ReadPlateModal } from '../rail/ReadPlateModal'
import { RecordedPlateMeaning } from '../rail/RecordedPlateMeaning'
import { InstrumentFocus } from './InstrumentFocus'
import { EquipmentFocus } from './EquipmentFocus'
import type { LabwareOrientation, WellSelection } from '../types'

import { useSurfaceChatSession } from '../../agent/SurfaceChatSessionContext'

const MIN_FOCUS_SIZE_PX = 120

function DesignSelection({name, wells}: {name:string; wells:ReadonlySet<string>}) {
  const session = useSurfaceChatSession()
  if (!session || !wells.size) return null
  return <button type="button" className="focus__btn" onClick={() => {
    const text = 'Selected wells on ' + JSON.stringify(name) + ': ' + [...wells].join(', ')
    session.setPrompt(previous => [previous,text].filter(Boolean).join('\n'))
  }}>Add {wells.size} {wells.size === 1 ? 'well' : 'wells'} to chat</button>
}

export function LabwareFocus() {
  const { state, actions } = useEventEditor()
  const { openAddMaterial } = useFocusModals()
  const design = state.preview?.designReferences
  const placementId = state.focusPlacementId
  // Look for the focused placement in committed state first, then in the
  // current preview so a click on a ghost tile drills into the proposed
  // labware just like a committed one would.
  const placement =
    (placementId
      ? state.placements.find((p) => p.placementId === placementId)
        ?? state.preview?.previewPlacements.find((p) => p.placementId === placementId)
      : null) ?? null
  const isPreviewPlacement =
    placement != null && !state.placements.includes(placement)
  // First-class bench equipment lives in `state.equipments`, NOT `state.labwares`
  // (never labware geometry). Resolve it so a focused equipment tile shows its
  // capabilities pane instead of a blank focus.
  const equipment = placement?.entityKind === 'equipment'
    ? state.equipments[placement.equipmentId ?? placement.labwareId]
      ?? state.preview?.previewEquipments?.[placement.equipmentId ?? placement.labwareId]
      ?? null
    : null
  const labware: Labware | null = placement
    ? state.labwares[placement.labwareId]
      ?? state.preview?.previewLabwares[placement.labwareId]
      ?? null
    : null

  const platform = getPlatformManifest(state.platforms, state.platformId)
  const variant = getVariantManifest(state.platforms, state.platformId, state.variantId)

  // `pinned` distinguishes a hover that's stuck because the user tapped
  // (touch UX, no hover) from a hover that follows the mouse. Pinned
  // tooltips ignore mouseleave-driven clears and auto-dismiss on a timer.
  const [hover, setHover] = useState<{ wellId: WellId; clientX: number; clientY: number; pinned?: boolean } | null>(null)
  const [menu, setMenu] = useState<{
    open: boolean
    x: number
    y: number
    targetWells: WellId[]
  }>({ open: false, x: 0, y: 0, targetWells: [] })
  // When set, the next well click commits a move_tube from this position into
  // the clicked destination (within the focused rack).
  const [moveTubeFrom, setMoveTubeFrom] = useState<WellId | null>(null)
  const canvasRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  // Rendered size of the well-grid SVG. Tracks the actual width/height of
  // `.focus__stage` (whose max-width is driven by `--cl-focus-size`) so
  // the SVG shrinks smoothly with the viewport on mobile and stays at
  // 720 on desktop.
  const [focusSize, setFocusSize] = useState(MIN_FOCUS_SIZE_PX)
  const focusOrientation = placement?.orientation ?? 'landscape'

  // Phase 13: AddMaterialModal is hosted by FocusModalsProvider so the
  // right-pane Details tab can trigger the same modal instance. The
  // well-context-menu here calls openAddMaterial(wells) instead of
  // setting a local open-state. ReadPlateModal still lives here because
  // it's only triggered from the header's "Read plate" button.
  const [readPlateOpen, setReadPlateOpen] = useState(false)
  const [meaningOpen, setMeaningOpen] = useState(false)
  // Inline rename of the focused labware. `null` = not editing; otherwise the
  // working draft of the name shown in the header input.
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  // Duplicate display names break the AI's labware-ref repair (it requires
  // a unique name match), so renames are validated against committed AND
  // preview-ghost labwares before dispatch.
  const renameConflict = useCallback((): Labware | null => {
    if (!labware || nameDraft === null) return null
    return findLabwareNameConflict(
      nameDraft,
      [
        ...Object.values(state.labwares),
        ...Object.values(state.preview?.previewLabwares ?? {}),
      ],
      labware.labwareId,
    )
  }, [labware, nameDraft, state.labwares, state.preview])

  // Auto-dismiss a pinned tooltip after a few seconds — touch users
  // don't have a "move pointer away" gesture to clear it themselves.
  useEffect(() => {
    if (!hover?.pinned||state.inspection) return
    const timer = window.setTimeout(() => setHover(null), 4000)
    return () => window.clearTimeout(timer)
  }, [hover,state.inspection])

  useEffect(() => {
    const el = stageRef.current
    if (!el || !labware) return
    const update = () => {
      const cs = window.getComputedStyle(el)
      const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
      const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
      const w = el.clientWidth - padX
      const h = el.clientHeight - padY
      if (w <= 0 || h <= 0) return
      // Fit the object's REAL proportions into the stage (long-edge ratio from
      // the resolved physical footprint), not a hardcoded SBS plate. Otherwise
      // the zoom-in frame would be 127:85 for every labware — a 220×77 mm tube
      // rack included — and the object would visibly change shape on click.
      const frameAspect = labwareFootprintAspect(labware)
      const long = focusOrientation === 'portrait'
        ? Math.min(h, w * frameAspect)
        : Math.min(w, h * frameAspect)
      const next = Math.max(MIN_FOCUS_SIZE_PX, long)
      setFocusSize((prev) => (Math.abs(prev - next) < 1 ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [focusOrientation, labware])

  const activePipette = useMemo(
    () => resolveActivePipette(state.toolTypeId, state.assistPipetteId),
    [state.toolTypeId, state.assistPipetteId],
  )

  const labwareStates = useMemo(() => {
    if (!labware) return null
    const states = computeLabwareStates(
      eventsWithPreviewState(state.events, state.preview,state.inspection),
      labwareMapWithPreviewState(state.labwares, state.preview,state.inspection),
    )
    const mixtures = design?.[labware.labwareId]?.inspection?.mixtures
    if (mixtures?.size && !state.inspection && !state.preview?.previewEvents.length) {
      const wells = new Map(states.get(labware.labwareId))
      for (const [id, mixture] of mixtures) {
        if (!wells.has(id)) wells.set(id, { ...getWellState(states, labware.labwareId, id), ...mixture })
      }
      states.set(labware.labwareId, wells)
    }
    return states
  }, [labware, state.labwares, state.events, state.preview,state.inspection, design])

  const afterStates=useMemo(()=>state.inspection&&!state.inspection.diagnostics.length?computeLabwareStates(state.inspection.afterEvents,new Map(Object.entries(state.labwares))):null,[state.inspection,state.labwares])
  const previewIndex = useMemo(() => buildPreviewWellIndex(state.preview, [...new Set(state.placements.map((p) => p.labwareId))]), [state.preview, state.placements])
  const previewWells = useMemo(
    () =>
      labware ? design?.[labware.labwareId]?.wells ?? new Set<WellId>(previewWellsForLabware(previewIndex, labware.labwareId)) : EMPTY_SET,
    [previewIndex, labware, design],
  )
  const protocolStepStatus=useMemo(()=>state.inspection?inspectionWellStatuses(state.inspection,labware??undefined):(labware?previewStepStatusForLabware(previewIndex,labware.labwareId):undefined),[state.inspection,labware,previewIndex])
  const beforeStates=useMemo(()=>state.inspection&&!state.inspection.diagnostics.length?computeLabwareStates(state.inspection.beforeEvents,new Map(Object.entries(state.labwares))):null,[state.inspection,state.labwares])
  const occupiedWellIds = useMemo(
    () => occupiedWellsForLabware(labwareStates, labware?.labwareId),
    [labwareStates, labware],
  )
  const tubeWellIds = useMemo(
    () => tubeWellsForLabware(labwareStates, labware?.labwareId),
    [labwareStates, labware],
  )

  // Per-well fill/stroke keyed on a composition signature: replicates share a
  // hue, distinct conditions get distinct hues. Hue is further modulated by
  // knowledge-layer group membership (vivid when grouped). Selection is layered
  // on top by the grid as an amber ring.
  const compositionStyles = useMemo(() => {
    if (!labware || !labwareStates) return EMPTY_STYLE_MAP
    const groupWells = new Set<WellId>()
    const rail = placementId ? state.plateRail[placementId] : undefined
    for (const group of rail?.knowledge.groups ?? []) {
      for (const well of group.wells) groupWells.add(well)
    }
    const wellOrder = [...occupiedWellIds].sort()
    return buildCompositionStyles(
      wellOrder,
      (wellId) =>
        wellCompositionSignature(getWellState(labwareStates, labware.labwareId, wellId)),
      groupWells,
    )
  }, [labware, labwareStates, occupiedWellIds, placementId, state.plateRail])

  // ESC: clear a pinned tooltip first (touch-only state); then selection;
  // then exit focus. Each press peels one layer of context.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (moveTubeFrom) {
        setMoveTubeFrom(null)
        return
      }
      if (hover?.pinned) {
        setHover(null)
        return
      }
      if (state.selection && state.selection.wells.length > 0) {
        actions.clearSelection()
      } else {
        actions.setFocus(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [actions, hover, state.selection, moveTubeFrom])

  const selectedSet = useMemo(() => {
    if (!state.selection || !labware || state.selection.labwareId !== labware.labwareId) {
      return EMPTY_SET
    }
    return new Set<WellId>(state.selection.wells)
  }, [state.selection, labware])

  // Selection feedback (e.g. a multichannel pipette expanding a single click
  // across its channels) is shown as a transient overlay over the plate, not a
  // persistent footer — the plate owns the full focus height.
  const [selectionWarning, setSelectionWarning] = useState<string | null>(null)

  // Auto-dismiss a transient selection warning after a beat; it is a toast,
  // not a persistent footer.
  useEffect(() => {
    if (!selectionWarning) return
    const t = setTimeout(() => setSelectionWarning(null), 2600)
    return () => clearTimeout(t)
  }, [selectionWarning])

  const handleWellRangeSelect = useCallback(
    (anchorWellId: WellId, targetWellId: WellId) => {
      if (!labware) return
      const wells = expandRangeSelection(labware, anchorWellId, targetWellId)
      actions.setSelection({ labwareId: labware.labwareId, wells, anchor: anchorWellId })
      setSelectionWarning(null)
    },
    [actions, labware],
  )

  const handleWellClick = useCallback(
    (wellId: WellId, event: React.MouseEvent) => {
      if (!labware) return
      if(state.inspection){setHover({wellId,clientX:event.clientX,clientY:event.clientY,pinned:true});return}
      // Complete a pending "move tube" gesture: the click is the destination.
      if (moveTubeFrom) {
        const labwareId = labware.labwareId
        if (wellId !== moveTubeFrom) {
          actions.appendEvent({
            eventId: generateEventId(),
            event_type: 'move_tube',
            details: {
              source: { labwareId, well: moveTubeFrom },
              target: { labwareId, well: wellId },
            },
          })
        }
        setMoveTubeFrom(null)
        return
      }
      // Pin the tooltip on tap. Desktop already shows it on hover but
      // pinning is harmless there; on touch this is the only way to see
      // a well's metadata.
      setHover({ wellId, clientX: event.clientX, clientY: event.clientY, pinned: true })
      const labwareId = labware.labwareId
      const existing: WellSelection | null =
        state.selection && state.selection.labwareId === labwareId ? state.selection : null

      // Cmd/Ctrl-click: toggle a single well in the current selection.
      if (event.metaKey || event.ctrlKey) {
        const current = new Set(existing?.wells ?? [])
        if (current.has(wellId)) current.delete(wellId)
        else current.add(wellId)
        const wells = Array.from(current)
        actions.setSelection(
          wells.length === 0
            ? null
            : { labwareId, wells, anchor: existing?.anchor ?? wellId },
        )
        setSelectionWarning(null)
        return
      }

      // Shift-click: extend from current anchor to the clicked well (range).
      if (event.shiftKey && existing?.anchor) {
        const wells = expandRangeSelection(labware, existing.anchor, wellId)
        actions.setSelection({ labwareId, wells, anchor: existing.anchor })
        setSelectionWarning(null)
        return
      }

      // Plain click: replace selection. If a multichannel pipette is active,
      // expand to its channel pattern; otherwise just the single well.
      if (activePipette) {
        const expansion = expandMultichannelSelection(
          activePipette,
          labware,
          placement?.orientation ?? 'landscape',
          wellId,
        )
        actions.setSelection({
          labwareId,
          wells: expansion.wells,
          anchor: wellId,
        })
        setSelectionWarning(expansion.warning)
        return
      }
      actions.setSelection({ labwareId, wells: [wellId], anchor: wellId })
      setSelectionWarning(null)
    },
    [actions, activePipette, labware, placement, state.selection, moveTubeFrom,state.inspection],
  )

  // One opener shared by every route into the plate menu (right-click on a
  // well, right-click on the plate, or the header Actions button), so the
  // "what does this menu act on" rule lives in exactly one place:
  //   well under the pointer that is already selected → the whole selection
  //   any other well under the pointer              → just that well
  //   no well at all                                → the current selection
  const openWellMenu = useCallback(
    (clientX: number, clientY: number, wellId: WellId | null) => {
      if (design) return
      const targetWells = wellId
        ? selectedSet.has(wellId)
          ? Array.from(selectedSet)
          : [wellId]
        : Array.from(selectedSet)
      setMenu({ open: true, x: clientX, y: clientY, targetWells })
    },
    [selectedSet, design],
  )

  // Right-click anywhere on the plate opens the menu. WellGrid already handles
  // the exact-well case (and touch long-press); this stage-level handler is
  // what stops a near-miss — the gap between wells, the frame, the plate
  // background — from falling through to the browser's own context menu while
  // a selection is standing. With no well and no selection the menu is
  // plate-scoped (rotate / read).
  const handleStageContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      openWellMenu(
        event.clientX,
        event.clientY,
        wellIdFromContextMenuEvent(event, stageRef.current),
      )
    },
    [openWellMenu],
  )

  if (!placement) return null

  function handleBackdropClick(event: React.MouseEvent<HTMLDivElement>) {
    if (canvasRef.current && canvasRef.current.contains(event.target as Node)) {
      return
    }
    setHover(null)
    actions.clearSelection()
    actions.setFocus(null)
  }

  function handleRotate() {
    if (!placement || !labware || !platform || !variant) return
    const next: LabwareOrientation = placement.orientation === 'portrait' ? 'landscape' : 'portrait'
    const validation = validatePlacement({
      platform,
      variant,
      location: placement.location,
      labware,
      desiredOrientation: next,
    })
    if (!validation.ok) return
    actions.movePlacement(
      placement.placementId,
      placement.location,
      resolveOrientation(validation, next, labware),
    )
  }

  const draftInspection = labware && design?.[labware.labwareId]?.inspection
  const wellState = hover && labwareStates && labware
    ? getWellState(labwareStates, labware.labwareId, hover.wellId)
    : null

  const locationLabel =
    placement.location.kind === 'slot'
      ? `slot ${placement.location.slotId}`
      : `lawn (${placement.location.xMm}, ${placement.location.yMm} mm)`

  // First-class bench equipment is NOT well-addressable — show its capabilities
  // pane (settings + accepted labware from the equipment-class) instead of a
  // well grid. This also gives an explicit Close so the user returns to the deck.
  if (equipment) {
    return (
      <EquipmentFocus
        equipment={equipment}
        locationLabel={locationLabel}
        onClose={() => actions.setFocus(null)}
        onUpdateSettings={(equipmentId, settings) =>
          actions.updateEquipmentSettings(equipmentId, settings)}
      />
    )
  }

  if (!labware) return null

  // A bench instrument is not well-addressable — show a compact equipment detail
  // pane instead of the well grid + context menu. Zoom-in still works (the tile
  // focus resolves to this pane); it just has no wells to show.
  if (labware.labwareType === 'instrument') {
    return (
      <InstrumentFocus
        labware={labware}
        locationLabel={locationLabel}
        onClose={() => actions.setFocus(null)}
      />
    )
  }

  return (
    <div className="focus" onClick={handleBackdropClick}>
      <div className={`focus__canvas${meaningOpen ? ' focus__canvas--meaning' : ''}`} ref={canvasRef} onClick={(e) => e.stopPropagation()}>
        <header className="focus__header">
          <span className="focus__icon" aria-hidden>{LABWARE_TYPE_ICONS[labware.labwareType]}</span>
          <div className="focus__title-block">
            <div className="focus__name">
              {nameDraft !== null ? (
                <input
                  ref={nameInputRef}
                  className="focus__name-input"
                  value={nameDraft}
                  autoFocus
                  onChange={(e) => {
                    setNameDraft(e.target.value)
                    setNameError(null)
                  }}
                  onFocus={(e) => e.target.select()}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={() => {
                    // Click-away with a conflicting draft reverts silently —
                    // don't trap focus on a transient error.
                    if (!renameConflict()) {
                      actions.renameLabware(labware.labwareId, nameDraft)
                    }
                    setNameDraft(null)
                    setNameError(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const conflict = renameConflict()
                      if (conflict) {
                        setNameError(`Name already used by “${conflict.name}”`)
                        return
                      }
                      nameInputRef.current?.blur()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setNameDraft(null)
                      setNameError(null)
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="focus__name-btn"
                  disabled={isPreviewPlacement}
                  onClick={() => setNameDraft(labware.name)}
                  title={isPreviewPlacement ? undefined : 'Click to rename'}
                >
                  {labware.name}
                </button>
              )}
              {isPreviewPlacement ? <span className="focus__preview-tag">Proposed</span> : null}
            </div>
            {nameError ? (
              <div className="focus__name-error" role="alert">{nameError}</div>
            ) : null}
            <div className="focus__meta">
              {design ? ['Design draft', ...design[labware.labwareId]?.contents ?? [],
                previewWells.size ? previewWells.size + ' positions referenced' : 'Positions unassigned'].join(' · ')
                : [LABWARE_TYPE_LABELS[labware.labwareType],locationLabel,placement.orientation].join(' · ')}
              {activePipette ? ` · tool: ${activePipette.label}` : ''}
            </div>
          </div>
          {design ? <DesignSelection name={labware.name} wells={selectedSet} /> : <button
            type="button"
            className="focus__btn"
            data-testid="focus-actions"
            disabled={selectedSet.size === 0}
            title={selectedSet.size === 0 ? 'Select wells for well actions · right-click the plate for plate actions' : `Actions for ${selectedSet.size} selected well${selectedSet.size === 1 ? '' : 's'}`}
            onClick={(event) => {
              if (selectedSet.size === 0) return
              const rect = event.currentTarget.getBoundingClientRect()
              openWellMenu(rect.left, rect.bottom + 4, null)
            }}
          >Actions ▾</button>}
          <button
            type="button"
            className="focus__btn focus__btn--ghost"
            onClick={() => actions.setFocus(null)}
            title="Close (Esc)"
          >{state.inspection ? 'Bench' : 'Close'}</button>
        </header>
        <div className={`focus__body${meaningOpen ? ' focus__body--meaning' : ''}`}>
        <div className="focus__stage" ref={stageRef} onContextMenu={handleStageContextMenu}>
          <WellGrid
            labware={labware}
            orientation={placement.orientation}
            size={focusSize}
            hoveredWellId={hover?.wellId ?? null}
            selectedWellIds={selectedSet}
            previewWellIds={previewWells}
            draftPoints={draftInspection?.points}
            protocolStepStatus={protocolStepStatus}
            occupiedWellIds={occupiedWellIds}
            tubeWellIds={tubeWellIds}
            compositionStyles={compositionStyles}
            onHover={(wellId, event) => {
              if (!wellId || !event) {
                // Mouseleave shouldn't dismiss a tooltip that the user
                // explicitly pinned by tapping. They'll clear it via
                // tap-elsewhere, the auto-dismiss timer, or Escape.
                setHover((prev) => (prev?.pinned ? prev : null))
                return
              }
              setHover({ wellId, clientX: event.clientX, clientY: event.clientY })
            }}
            onWellInspect={state.inspection || draftInspection ?(wellId,position)=>setHover({wellId,...position,pinned:true}):undefined}
            onWellClick={handleWellClick}
            onWellRangeSelect={handleWellRangeSelect}
            onWellContextMenu={(wellId, event) => {
              if(!state.inspection)openWellMenu(event.clientX, event.clientY, wellId)
            }}
          />
          {hover && wellState ? (
            <WellTooltip wellId={hover.wellId} state={afterStates?getWellState(afterStates,labware!.labwareId,hover.wellId):wellState} {...(beforeStates?{beforeState:getWellState(beforeStates,labware!.labwareId,hover.wellId),inspectionLabel:state.inspection!.stepId,currentEvents:getWellEvents(state.inspection!.currentEvents,labware!.labwareId,hover.wellId,new Map(Object.entries(state.labwares)))}: {})} isTubeRack={labware ? isTubeRack(labware) : false} clientX={hover.clientX} clientY={hover.clientY} />
          ) : null}
        </div>
        {!isPreviewPlacement ? <details className="focus__meaning" onToggle={event => setMeaningOpen(event.currentTarget.open)}>
          <summary>Group meaning and readout</summary>
          {meaningOpen ? <RecordedPlateMeaning placementId={placement.placementId} selectedWells={[...selectedSet]}
            drafts={state.plateRail[placement.placementId]?.knowledge.groups ?? []} /> : null}
        </details> : null}
        {menu.open && labware && labwareStates ? (
          (() => {
            const built = buildWellMenuItems({
              labware,
              labwareStates,
              targetWells: menu.targetWells,
              plateOnly: menu.targetWells.length === 0,
              tip: state.tipState,
              actions,
              onClearSelection: () => actions.clearSelection(),
              onAddMaterial: (wells) => {
                setMenu((m) => ({ ...m, open: false }))
                openAddMaterial(wells)
              },
              onBeginMoveTube: (fromWell) => {
                setMenu((m) => ({ ...m, open: false }))
                setMoveTubeFrom(fromWell)
              },
              onRotate: () => {
                setMenu((m) => ({ ...m, open: false }))
                handleRotate()
              },
              onReadPlate: () => {
                setMenu((m) => ({ ...m, open: false }))
                setReadPlateOpen(true)
              },
            })
            const items: ContextMenuItem[] = built.items
            return (
              <ContextMenu
                open={menu.open}
                x={menu.x}
                y={menu.y}
                items={items}
                title={built.title}
                onClose={() => setMenu((m) => ({ ...m, open: false }))}
              />
            )
          })()
        ) : null}
        {moveTubeFrom ? (
          <div className="focus__move-hint" role="status">
            Moving tube from {moveTubeFrom} — click a destination well · esc to cancel
          </div>
        ) : null}
        {selectionWarning ? <div className="focus__toast" role="status">{selectionWarning}</div> : null}
        </div>
      </div>
      <ReadPlateModal
        isOpen={readPlateOpen && Boolean(labware) && Boolean(placement)}
        placementId={placement.placementId}
        labware={labware!}
        rail={state.plateRail}
        events={state.events}
        onClose={() => setReadPlateOpen(false)}
      />
    </div>
  )
}

const EMPTY_SET: ReadonlySet<WellId> = new Set()
const EMPTY_STYLE_MAP: ReadonlyMap<WellId, WellHueStyle> = new Map()
