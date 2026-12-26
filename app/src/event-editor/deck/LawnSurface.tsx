import { separateTiles } from './benchLayout'
import {inspectionWellStatuses} from '../protocol/inspectionView'
import { useLayoutEffect, useCallback, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { usePhysicalEditor } from '../WorkspaceView'
import { getPlatformManifest, getVariantManifest } from '../../shared/lib/platformRegistry'
import { resolveOrientation, validatePlacement } from '../lib/placementRules'
import { equipmentFootprintMm, labwareFootprintMm, LAWN_TILE_LANDSCAPE_PX, LAWN_TILE_PORTRAIT_PX, MM_PER_PIXEL_PRIMARY, MM_PER_PIXEL_SIDE } from '../../types/labwareFootprint'
import { AddToDeckDialog } from './AddToDeckDialog'
import { EquipmentTile } from './EquipmentTile'
import { LabwareTile } from './LabwareTile'
import {
  buildPreviewWellIndex,
  previewLawnPlacements,
} from '../lib/previewProjection'
import { buildEventWellIndex } from '../lib/eventWellIndex'
import type { Labware } from '../../types/labware'
import type { WellId } from '../../types/plate'
import type { LawnSurfaceId, EventEditorPlacement } from '../types'
import { DEFAULT_LAWN_SURFACE_ID } from '../types'

const EMPTY_WELL_SET: ReadonlySet<WellId> = new Set()

interface LawnSurfaceProps {
  widthMm: number
  heightMm: number
  title: string
  primary?: boolean
  fit?: boolean
  /** Which freebench surface this is; lawn placements are scoped to it. */
  surfaceId?: LawnSurfaceId
}

// Fixed-size tiles remain available for robot side strips and design previews.
const LAWN_TILE_LANDSCAPE = LAWN_TILE_LANDSCAPE_PX
const LAWN_TILE_PORTRAIT = LAWN_TILE_PORTRAIT_PX

export function LawnSurface({ widthMm, heightMm, title, fit = false, primary = false, surfaceId = DEFAULT_LAWN_SURFACE_ID }: LawnSurfaceProps) {
  const { state, actions } = usePhysicalEditor()
  const design = state.preview?.designReferences
  const frame = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!fit || !frame.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setAvailable({ width: contentRect.width, height: contentRect.height })
    })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [fit])

  // Fit the whole physical surface, including unoccupied space for new placements.
  const scale = fit && available.width && available.height
    ? Math.max(widthMm / available.width, heightMm / available.height)
    : primary ? MM_PER_PIXEL_PRIMARY : MM_PER_PIXEL_SIDE
  function sizeFor(orientation: string, footprint: { length: number; width: number }) {
    if (!fit) return orientation === 'portrait' ? LAWN_TILE_PORTRAIT : LAWN_TILE_LANDSCAPE
    return { w: Math.round(footprint.length / scale), h: Math.round(footprint.width / scale) }
  }
  const widthPx = Math.round(widthMm / scale)
  const heightPx = Math.round(heightMm / scale)
  const gridPx = Math.round(50 / scale)

  const surfaceRef = useRef<HTMLDivElement>(null)
  const [dialogState, setDialogState] = useState<{ open: boolean; xMm: number; yMm: number }>({
    open: false,
    xMm: 0,
    yMm: 0,
  })
  const [isDragOver, setDragOver] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const platform = getPlatformManifest(state.platforms, state.platformId)
  const variant = getVariantManifest(state.platforms, state.platformId, state.variantId)

  // Only this surface's own lawn placements. Without scoping, every lawn would
  // render every lawn placement (double-render with two coexisting benches).
  const lawnPlacements = useMemo(
    () =>
      state.placements.filter(
        (p): p is EventEditorPlacement & { location: { kind: 'lawn'; xMm: number; yMm: number; surfaceId?: LawnSurfaceId } } =>
          p.location.kind === 'lawn' && (p.location.surfaceId ?? DEFAULT_LAWN_SURFACE_ID) === surfaceId,
      ),
    [state.placements, surfaceId],
  )

  const previewIndex = useMemo(() => buildPreviewWellIndex(state.preview, [...new Set(state.placements.map((p) => p.labwareId))]), [state.preview, state.placements])
  // L2-SUITE-A-uifix1 D4: the per-well footprint data source (committed +
  // preview events' details.wells) — the lawn tiles mark the actual wells
  // the events touch, staged OR accepted (same index as the slot surface).
  const eventWellIndex = useMemo(
    () =>
      buildEventWellIndex(
        state.inspection&&!state.inspection.diagnostics.length?state.inspection.displayEvents:state.events,
        state.preview,
        state.committedOfferByEvent,
        // L2-SUITE-A-uifix2 FIX2 (D2): the deck's placed vessels — the
        // attribution fallback for a well-bearing committed event that names
        // no labware and carries no offer binding (same index as the slot
        // surface).
        [...new Set(state.placements.map((p) => p.labwareId))],
        // L2-SUITE-A-uifix2 FIX3 (advc1 defect 3): the per-batch AMBIGUOUS
        // marker — a batch that offered MORE THAN ONE distinct vessel
        // forbids the placed-vessel fallback (never guess its target).
        state.committedOfferAmbiguousByEvent,
      ),
    [state.events, state.preview,state.inspection, state.committedOfferByEvent, state.placements, state.committedOfferAmbiguousByEvent],
  )
  const ghostLawnPlacements = useMemo(
    () =>
      previewLawnPlacements(state.preview).filter(
        (p): p is EventEditorPlacement & { location: { kind: 'lawn'; xMm: number; yMm: number; surfaceId?: LawnSurfaceId } } =>
          p.location.kind === 'lawn' && (p.location.surfaceId ?? DEFAULT_LAWN_SURFACE_ID) === surfaceId,
      ),
    [state.preview, surfaceId],
  )

  const [exact, showExact] = useState(false)
  const offsets = useMemo(() => {
    if (!fit || design || ghostLawnPlacements.length) return new Map<string, {left:number; top:number}>()
    const tiles = lawnPlacements.flatMap(p => {
      const equipment = state.equipments[p.equipmentId ?? p.labwareId]
      const labware = state.labwares[p.labwareId]
      const footprint = p.entityKind === 'equipment'
        ? equipment && equipmentFootprintMm(equipment,p.orientation,primary ? 'primary' : 'side')
        : labware && labwareFootprintMm(labware,p.orientation === 'portrait' ? 'portrait' : 'landscape')
      if (!footprint) return []
      return [{id:p.placementId,left:Math.round(p.location.xMm/scale),top:Math.round(p.location.yMm/scale),
        w:Math.round(footprint.length/scale),h:Math.round(footprint.width/scale)}]
    })
    return separateTiles(tiles,widthPx,heightPx)
  }, [fit,design,ghostLawnPlacements,lawnPlacements,state.equipments,state.labwares,primary,scale,widthPx,heightPx])

  const screenToLawnMm = useCallback(
    (clientX: number, clientY: number): { xMm: number; yMm: number } | null => {
      const surface = surfaceRef.current
      if (!surface) return null
      const rect = surface.getBoundingClientRect()
      const xPx = clientX - rect.left
      const yPx = clientY - rect.top
      const xMm = Math.round(xPx * scale)
      const yMm = Math.round(yPx * scale)
      return { xMm, yMm }
    },
    [scale],
  )

  function clampToLawn(xMm: number, yMm: number, tileWmm: number, tileHmm: number) {
    return {
      xMm: Math.max(0, Math.min(widthMm - tileWmm, xMm)),
      yMm: Math.max(0, Math.min(heightMm - tileHmm, yMm)),
    }
  }

  /** Build a lawn location carrying this surface's id (placement is scoped to it). */
  function lawnLoc(xMm: number, yMm: number): { kind: 'lawn'; xMm: number; yMm: number; surfaceId: LawnSurfaceId } {
    return { kind: 'lawn', xMm, yMm, surfaceId }
  }

  function handleSurfaceClick(event: MouseEvent<HTMLDivElement>) {
    // Ignore clicks that bubbled up from a tile.
    if ((event.target as HTMLElement).closest('.tile')) return
    const coords = screenToLawnMm(event.clientX, event.clientY)
    if (!coords) return
    setDialogState({ open: true, xMm: coords.xMm, yMm: coords.yMm })
  }

  function handlePick(picked: Labware) {
    if (!platform || !variant) return
    // Lawn validation is position-independent (no-op); resolve the placement
    // orientation FIRST so the clamp can reserve the footprint as it will
    // actually sit (portrait swaps the axes, non-SBS labware its real size).
    const preliminary = validatePlacement({
      platform,
      variant,
      location: lawnLoc(dialogState.xMm, dialogState.yMm),
      labware: picked,
    })
    if (!preliminary.ok) {
      setError(preliminary.errors.join(' '))
      return
    }
    const orientation = resolveOrientation(preliminary, undefined, picked)
    const fp = labwareFootprintMm(picked, orientation)
    const clamped = clampToLawn(
      dialogState.xMm - fp.length / 2,
      dialogState.yMm - fp.width / 2,
      fp.length,
      fp.width,
    )
    actions.placeNewLabware(
      picked,
      lawnLoc(clamped.xMm, clamped.yMm),
      orientation,
    )
    setError(null)
  }

  /** Place a minted instrument at a staggered top-left bench spot (no click needed). */

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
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
    if (!platform || !variant) return
    const placementId = event.dataTransfer.getData('application/x-event-editor-placement')
    if (!placementId) return
    const moving = state.placements.find((p) => p.placementId === placementId)
    if (!moving) return
    const coords = screenToLawnMm(event.clientX, event.clientY)
    if (!coords) return
    // Equipment carries settings, not vendor dimensions yet, so its bench
    // footprint resolves through equipmentFootprintMm (stamped class dims, else
    // the rendered tile as an explicit screen stand-in) — the same helper the
    // preview uses, so a drag and a draft agree on where things fit.
    if (moving.entityKind === 'equipment') {
      const equipment = state.equipments[moving.equipmentId ?? moving.labwareId]
      if (!equipment) return
      const fp = equipmentFootprintMm(equipment, moving.orientation, primary ? 'primary' : 'side')
      const clamped = clampToLawn(coords.xMm - fp.length / 2, coords.yMm - fp.width / 2, fp.length, fp.width)
      actions.movePlacement(moving.placementId, lawnLoc(clamped.xMm, clamped.yMm), moving.orientation)
      setError(null)
      return
    }
    const movingLabware = state.labwares[moving.labwareId]
    if (!movingLabware) return
    // Clamp against the footprint the placement actually occupies — stamped
    // vendor dims, definition data, or pitch derivation (see labwareFootprint).
    const fp = labwareFootprintMm(movingLabware, moving.orientation === 'portrait' ? 'portrait' : 'landscape')
    const clamped = clampToLawn(coords.xMm - fp.length / 2, coords.yMm - fp.width / 2, fp.length, fp.width)
    const validation = validatePlacement({
      platform,
      variant,
      location: lawnLoc(clamped.xMm, clamped.yMm),
      labware: movingLabware,
      desiredOrientation: moving.orientation,
    })
    if (!validation.ok) {
      setError(validation.errors.join(' '))
      return
    }
    const orientation = resolveOrientation(validation, moving.orientation, movingLabware)
    // Stamping `lawnLoc(... )` (this surfaceId) is what MOVES a placement from
    // one bench to another: the same placementId now belongs to the drop surface.
    actions.movePlacement(
      moving.placementId,
      lawnLoc(clamped.xMm, clamped.yMm),
      orientation,
    )
    setError(null)
  }

  return (
    <section className={`lawn${primary ? ' lawn--primary' : ''}`} aria-label={title}>
      <div className="lawn__title">
        <span>{title}</span>
        {offsets.size > 0 && <button type="button" className="bench-layout-toggle"
          title="Separate overlapping tiles without changing saved positions"
          onClick={() => showExact(!exact)}>{exact ? 'Separate overlaps' : 'Show saved positions'}</button>}
      </div>
      <div ref={frame} className={fit ? 'bench-frame' : undefined} style={fit ? { '--bench-aspect': widthMm / heightMm } as React.CSSProperties : { display: 'contents' }}>
      <div
        ref={surfaceRef}
        className="lawn__surface"
        data-dragover={isDragOver ? 'true' : 'false'}
        style={{
          width: widthPx,
          height: heightPx,
          ['--cl-lawn-grid' as unknown as string]: `${gridPx}px`,
        }}
        onClick={design ? undefined : handleSurfaceClick}
        onDragOver={design ? undefined : handleDragOver}
        onDragLeave={design ? undefined : handleDragLeave}
        onDrop={design ? undefined : handleDrop}
      >
        {design && !ghostLawnPlacements.length ? (
          <div className="lawn__hint">Choose a container grid in chat to see it on the deck.</div>
        ) : !design && lawnPlacements.length === 0 ? (
          <div className="lawn__hint">
            {widthMm}×{heightMm} mm · click anywhere to place labware
          </div>
        ) : null}
        {lawnPlacements.map((placement) => {
          // First-class bench equipment is NOT labware: no wells, no geometry.
          // It resolves from `state.equipments` and renders the instrument tile.
          if (placement.entityKind === 'equipment') {
            const equipment = state.equipments[placement.equipmentId ?? placement.labwareId]
            if (!equipment) return null
            const tileSize = sizeFor(placement.orientation, equipmentFootprintMm(equipment, placement.orientation, primary ? 'primary' : 'side'))
            return (
              <div
                key={placement.placementId}
                className="lawn__tile-anchor"
                style={(!exact && offsets.get(placement.placementId)) || {
                  left: Math.round(placement.location.xMm / scale),
                  top: Math.round(placement.location.yMm / scale),
                }}
              >
                <EquipmentTile
                  equipment={equipment}
                  placement={placement}
                  orientation={placement.orientation}
                  variant="lawn"
                  width={tileSize.w}
                  height={tileSize.h}
                  onRemove={() => actions.removePlacement(placement.placementId)}
                  onFocus={() => actions.setFocus(placement.placementId)}
                />
              </div>
            )
          }
          const labware = state.labwares[placement.labwareId]
          if (!labware) return null
          const tileSize = sizeFor(placement.orientation, labwareFootprintMm(labware, placement.orientation === 'portrait' ? 'portrait' : 'landscape'))
          const leftPx = Math.round(placement.location.xMm / scale)
          const topPx = Math.round(placement.location.yMm / scale)
          const affected = previewIndex.byLabware.has(placement.labwareId)
          const affectedWells = eventWellIndex.get(placement.labwareId) ?? EMPTY_WELL_SET
          return (
            <div
              key={placement.placementId}
              className="lawn__tile-anchor"
              style={(!exact && offsets.get(placement.placementId)) || { left: leftPx, top: topPx }}
            >
              <LabwareTile
                labware={labware}
                placement={placement}
                orientation={placement.orientation}
                variant="lawn"
                width={tileSize.w}
                height={tileSize.h}
                affected={affected}
                affectedWells={affectedWells}
                protocolStepStatus={inspectionWellStatuses(state.inspection,labware)}
                onRemove={() => actions.removePlacement(placement.placementId)}
                onFocus={() => actions.setFocus(placement.placementId)}
                onRotate={() => {
                  const next = placement.orientation === 'portrait' ? 'landscape' : 'portrait'
                  if (!platform || !variant) return
                  const validation = validatePlacement({
                    platform,
                    variant,
                    location: placement.location,
                    labware,
                    desiredOrientation: next,
                  })
                  if (!validation.ok) {
                    setError(validation.errors.join(' '))
                    return
                  }
                  actions.movePlacement(
                    placement.placementId,
                    placement.location,
                    resolveOrientation(validation, next, labware),
                  )
                }}
              />
            </div>
          )
        })}
        {ghostLawnPlacements.map((placement) => {
          // A proposed equipment ghost (AI draft) renders the instrument tile
          // marked "Proposed", never a well grid.
          if (placement.entityKind === 'equipment') {
            const equipment = state.preview?.previewEquipments?.[placement.equipmentId ?? placement.labwareId]
            if (!equipment) return null
            const tileSize = sizeFor(placement.orientation, equipmentFootprintMm(equipment, placement.orientation, primary ? 'primary' : 'side'))
            return (
              <div
                key={`ghost-${placement.placementId}`}
                className="lawn__tile-anchor"
                style={{
                  left: Math.round(placement.location.xMm / scale),
                  top: Math.round(placement.location.yMm / scale),
                }}
              >
                <EquipmentTile
                  equipment={equipment}
                  placement={placement}
                  orientation={placement.orientation}
                  variant="lawn"
                  width={tileSize.w}
                  height={tileSize.h}
                  ghost
                  onFocus={() => actions.setFocus(placement.placementId)}
                />
              </div>
            )
          }
          const labware = state.preview?.previewLabwares[placement.labwareId]
            ?? state.labwares[placement.labwareId]
            ?? null
          if (!labware) return null
          const tileSize = sizeFor(placement.orientation, labwareFootprintMm(labware, placement.orientation === 'portrait' ? 'portrait' : 'landscape'))
          const leftPx = Math.round(placement.location.xMm / scale)
          const topPx = Math.round(placement.location.yMm / scale)
          const ghostAffectedWells = design?.[placement.labwareId]?.wells ?? eventWellIndex.get(placement.labwareId) ?? EMPTY_WELL_SET
          return (
            <div
              key={`ghost-${placement.placementId}`}
              className="lawn__tile-anchor"
              style={{ left: leftPx, top: topPx }}
            >
              <LabwareTile
                labware={labware}
                placement={placement}
                orientation={placement.orientation}
                variant="lawn"
                width={tileSize.w}
                height={tileSize.h}
                ghost
                affectedWells={ghostAffectedWells}
                onFocus={() => actions.setFocus(placement.placementId)}
              />
            </div>
          )
        })}
        {error ? (
          <div
            className="lawn__error"
            onClick={(e) => {
              e.stopPropagation()
              setError(null)
            }}
          >
            {error}
          </div>
        ) : null}
      </div>
      </div>
      {!design && <AddToDeckDialog
        open={dialogState.open}
        contextLabel={`${title} (${dialogState.xMm}, ${dialogState.yMm} mm)`}
        surfaceKind="lawn"
        onClose={() => setDialogState((s) => ({ ...s, open: false }))}
        onPick={handlePick}
      />}
    </section>
  )
}
