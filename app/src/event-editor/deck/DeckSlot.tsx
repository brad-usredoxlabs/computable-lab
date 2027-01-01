import {inspectionWellStatuses} from '../protocol/inspectionView'
import { useMemo, useState, type DragEvent } from 'react'
import { getDeckSlotLockedOrientation, getPlatformManifest, getVariantManifest } from '../../shared/lib/platformRegistry'
import type { PlatformSlotManifest } from '../../types/platformRegistry'
import type { WellId } from '../../types/plate'
import { usePhysicalEditor } from '../WorkspaceView'
import { resolveOrientation, validatePlacement } from '../lib/placementRules'
import { AddToDeckDialog } from './AddToDeckDialog'
import { LabwareTile } from './LabwareTile'
import {
  buildPreviewWellIndex,
  previewPlacementForSlot,
} from '../lib/previewProjection'
import { buildEventWellIndex } from '../lib/eventWellIndex'
import type { EventEditorPlacement, LabwareOrientation } from '../types'
import type { Labware } from '../../types/labware'

const EMPTY_WELL_SET: ReadonlySet<WellId> = new Set()

interface DeckSlotProps {
  slot: PlatformSlotManifest
}

export function DeckSlot({ slot }: DeckSlotProps) {
  const { state, actions } = usePhysicalEditor()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [isDragOver, setDragOver] = useState(false)
  const [dropError, setDropError] = useState<string | null>(null)

  const orientationLock = getDeckSlotLockedOrientation(slot)
  const reachable = slot.reachable !== false
  const isStaging = slot.stagingOnly === true
  const isTrash = slot.kind === 'trash'
  const canHoldLabware = !isTrash && reachable && slot.kind !== 'special'
  const isSinglePlateSlot = slot.id === 'PLATE'

  const placement = state.placements.find(
    (p): p is EventEditorPlacement & { location: { kind: 'slot'; slotId: string } } =>
      p.location.kind === 'slot' && p.location.slotId === slot.id,
  )
  const labware = placement ? state.labwares[placement.labwareId] : null

  const platform = getPlatformManifest(state.platforms, state.platformId)
  const variant = getVariantManifest(state.platforms, state.platformId, state.variantId)

  const previewPlacement = previewPlacementForSlot(state.preview, slot.id)
  const previewLabware = previewPlacement
    ? state.preview?.previewLabwares[previewPlacement.labwareId]
      ?? state.labwares[previewPlacement.labwareId]
      ?? null
    : null
  const previewIndex = useMemo(() => buildPreviewWellIndex(state.preview, [...new Set(state.placements.map((p) => p.labwareId))]), [state.preview, state.placements])
  const committedAffected =
    placement != null && previewIndex.byLabware.has(placement.labwareId)
  // L2-SUITE-A-uifix1 D4: the per-well footprint DATA source — committed
  // events AND the staged preview's events (buildEventWellIndex), so the
  // tile marks the actual wells the event touches (staged OR accepted),
  // not just a binary "some preview event touches this labware" flag.
  const eventWellIndex = useMemo(
    () =>
      buildEventWellIndex(
        state.inspection&&!state.inspection.diagnostics.length?state.inspection.displayEvents:state.events,
        state.preview,
        state.committedOfferByEvent,
        // L2-SUITE-A-uifix2 FIX2 (D2): the deck's placed vessels — the
        // attribution fallback for a well-bearing committed event that names
        // no labware and carries no offer binding (the real committed shape
        // of an accepted add_material onto an already-placed plate).
        [...new Set(state.placements.map((p) => p.labwareId))],
        // L2-SUITE-A-uifix2 FIX3 (advc1 defect 3): the per-batch AMBIGUOUS
        // marker — a batch that offered MORE THAN ONE distinct vessel
        // forbids the placed-vessel fallback (never guess its target).
        state.committedOfferAmbiguousByEvent,
      ),
    [state.events, state.preview,state.inspection, state.committedOfferByEvent, state.placements, state.committedOfferAmbiguousByEvent],
  )
  const affectedWells = placement
    ? eventWellIndex.get(placement.labwareId) ?? EMPTY_WELL_SET
    : undefined
  const ghostAffectedWells = previewPlacement
    ? eventWellIndex.get(previewPlacement.labwareId) ?? EMPTY_WELL_SET
    : undefined

  const title = [
    `Slot ${slot.id}`,
    slot.label,
    orientationLock ? `orientation: ${orientationLock} (locked)` : null,
    isStaging ? 'staging — gripper only' : null,
    !canHoldLabware && !isTrash && !isStaging ? 'not pipette-reachable' : null,
  ]
    .filter(Boolean)
    .join(' · ')

  function handleClick() {
    if (!canHoldLabware || placement) return
    setDialogOpen(true)
  }

  function handlePick(picked: Labware) {
    if (!platform || !variant) return
    const validation = validatePlacement({
      platform,
      variant,
      location: { kind: 'slot', slotId: slot.id },
      labware: picked,
    })
    if (!validation.ok) {
      setDropError(validation.errors.join(' '))
      return
    }
    const orientation = resolveOrientation(validation, undefined, picked)
    actions.placeNewLabware(picked, { kind: 'slot', slotId: slot.id }, orientation)
    setDropError(null)
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    if (!canHoldLabware) return
    if (!event.dataTransfer.types.includes('application/x-event-editor-placement')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDragOver(true)
  }

  function handleDragLeave() {
    setDragOver(false)
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    if (!platform || !variant || !canHoldLabware) return
    const placementId = event.dataTransfer.getData('application/x-event-editor-placement')
    if (!placementId) return
    const moving = state.placements.find((p) => p.placementId === placementId)
    if (!moving) return
    if (moving.location.kind === 'slot' && moving.location.slotId === slot.id) return
    const movingLabware = state.labwares[moving.labwareId]
    if (!movingLabware) return
    const validation = validatePlacement({
      platform,
      variant,
      location: { kind: 'slot', slotId: slot.id },
      labware: movingLabware,
      desiredOrientation: moving.orientation,
    })
    if (!validation.ok) {
      setDropError(validation.errors.join(' '))
      return
    }
    const orientation = resolveOrientation(validation, moving.orientation, movingLabware)
    actions.movePlacement(moving.placementId, { kind: 'slot', slotId: slot.id }, orientation)
    setDropError(null)
  }

  function handleRemove() {
    if (placement) actions.removePlacement(placement.placementId)
  }

  function handleRotate() {
    if (!placement || !labware || !platform || !variant) return
    const next: LabwareOrientation = placement.orientation === 'portrait' ? 'landscape' : 'portrait'
    const validation = validatePlacement({
      platform,
      variant,
      location: { kind: 'slot', slotId: slot.id },
      labware,
      desiredOrientation: next,
    })
    if (!validation.ok) {
      setDropError(validation.errors.join(' '))
      return
    }
    const orientation = resolveOrientation(validation, next, labware)
    actions.movePlacement(placement.placementId, placement.location, orientation)
  }

  return (
    <div
      className="slot"
      data-kind={slot.kind}
      data-staging={isStaging ? 'true' : 'false'}
      data-reachable={reachable ? 'true' : 'false'}
      data-orientation={slot.orientationMode ?? 'flippable'}
      data-occupied={placement ? 'true' : 'false'}
      data-dragover={isDragOver ? 'true' : 'false'}
      data-preview={previewPlacement && !placement ? 'true' : 'false'}
      data-layout={isSinglePlateSlot ? 'single-plate' : undefined}
      style={{ gridRow: slot.row, gridColumn: slot.col }}
      title={title}
      onClick={handleClick}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <span className="slot__id">{slot.id}</span>
      {placement && labware ? (
        <LabwareTile
          labware={labware}
          placement={placement}
          orientation={placement.orientation}
          variant="slot"
          affected={committedAffected}
          affectedWells={affectedWells}
          protocolStepStatus={inspectionWellStatuses(state.inspection,labware)}
          onRemove={handleRemove}
          onRotate={!orientationLock ? handleRotate : undefined}
          onFocus={() => actions.setFocus(placement.placementId)}
        />
      ) : previewPlacement && previewLabware ? (
        <LabwareTile
          labware={previewLabware}
          placement={previewPlacement}
          orientation={previewPlacement.orientation}
          variant="slot"
          ghost
          affectedWells={ghostAffectedWells}
          onFocus={() => actions.setFocus(previewPlacement.placementId)}
        />
      ) : (
        <>
          <span className="slot__label">
            {canHoldLabware ? (
              isSinglePlateSlot ? (
                <span className="slot__add slot__add--single-plate">
                  {slot.label ?? 'Click to choose labware'}
                </span>
              ) : (
                <span className="slot__add">+ add</span>
              )
            ) : slot.label ?? slot.kind}
          </span>
          {isStaging ? <span className="slot__badge">staging</span> : null}
          {orientationLock === 'portrait' ? <span className="slot__badge">portrait</span> : null}
        </>
      )}
      {dropError ? (
        <div className="slot__error" onAnimationEnd={() => setDropError(null)}>
          {dropError}
        </div>
      ) : null}
      <AddToDeckDialog
        open={dialogOpen}
        contextLabel={`Slot ${slot.id}`}
        surfaceKind="slot"
        onClose={() => setDialogOpen(false)}
        onPick={handlePick}
      />
    </div>
  )
}
