import type { ContextMenuItem } from './ContextMenu'
import type { Labware } from '../../types/labware'
import { isTubeRack, defaultTubeForLabware } from '../../types/labware'
import type { WellId } from '../../types/plate'
import type { TipState } from '../types'
import type { EventEditorActions } from '../EventEditorContext'
import { generateEventId } from '../../types/events'
import { formatVolume, getWellState, type LabwareStates } from '../../graph/lib/eventGraph'

interface BuildArgs {
  labware: Labware
  labwareStates: LabwareStates
  targetWells: WellId[]
  tip: TipState
  actions: EventEditorActions
  onClearSelection: () => void
  onInspect?: (wellId: WellId) => void
  /**
   * Open the structured Add Material modal for the given wells. The
   * modal handles search → configure → applyAddMaterial itself; this
   * callback just signals "open it now". Replaces the prior pair of
   * window.prompt() calls.
   */
  onAddMaterial?: (wells: WellId[]) => void
  /**
   * Begin a "move tube" gesture from the given well: the caller arms a
   * pending state and commits a move_tube on the next destination click.
   */
  onBeginMoveTube?: (fromWell: WellId) => void
  /** Plate-level actions (labware-wide, not well-specific): rotate + read. */
  onRotate?: () => void
  onReadPlate?: () => void
  /**
   * Build the menu for the plate itself rather than for specific wells — used
   * when the user right-clicks the plate away from any well and nothing is
   * selected. Every well-specific entry (aspirate/dispense/add material/mix/
   * tube/inspect/clear) is omitted because there are no wells to act on; only
   * the labware-wide block is emitted.
   */
  plateOnly?: boolean
}

export function buildWellMenuItems({
  labware,
  labwareStates,
  targetWells,
  tip,
  actions,
  onClearSelection,
  onInspect,
  onAddMaterial,
  onBeginMoveTube,
  onRotate,
  onReadPlate,
  plateOnly = false,
}: BuildArgs): { title: string; items: ContextMenuItem[] } {
  const labwareId = labware.labwareId

  // ---- Plate-level actions (labware-wide, before any well-specific items) ----
  // The compact plate view gives the whole focus to the plate; plate-wide
  // commands (rotate, read) live here in the right-click menu instead of a
  // header toolbar.
  const plateActions: ContextMenuItem[] = []
  if (onRotate) plateActions.push({ id: 'plate-rotate', label: 'Rotate', icon: '⟲', onSelect: onRotate })
  if (onReadPlate) plateActions.push({ id: 'plate-read', label: 'Read plate…', icon: '📖', onSelect: onReadPlate })

  // Plate-scoped menu: the caller right-clicked the plate away from any well
  // and holds no selection. No well entries apply — an empty menu would read
  // as "the menu is broken", so an explicit disabled row stands in its place.
  if (plateOnly) {
    const plateItems: ContextMenuItem[] =
      plateActions.length > 0
        ? plateActions
        : [{ id: 'plate-none', label: 'No plate actions available', icon: '∅', disabled: true }]
    return { title: `${labware.name} · plate`, items: plateItems }
  }

  const single = targetWells.length === 1
  const title = single
    ? `Well ${targetWells[0]}`
    : `${targetWells.length} wells (${targetWells[0]}…${targetWells[targetWells.length - 1]})`

  // Cumulative volume across target wells (informs aspirate visibility).
  let anyHasVolume = false
  let firstNonEmptyLabel: string | null = null
  let firstNonEmptyVolume = 0
  let anyHasTube = false
  let singleWellHasTube = false
  for (const wellId of targetWells) {
    const wellState = getWellState(labwareStates, labwareId, wellId)
    if (wellState.volume_uL > 0) {
      anyHasVolume = true
      if (firstNonEmptyLabel === null) {
        firstNonEmptyLabel = wellState.materials[0]?.materialRef ?? 'liquid'
        firstNonEmptyVolume = wellState.volume_uL
      }
    }
    if (wellState.tube) {
      anyHasTube = true
      if (single) singleWellHasTube = true
    }
  }

  const tubeRack = isTubeRack(labware)

  const items: ContextMenuItem[] = []

  if (plateActions.length > 0) {
    items.push(...plateActions)
    items.push({ id: 'sep-plate', label: '', separator: true })
  }

  // ---- Aspirate (tip empty, well(s) have volume) ----
  items.push({
    id: 'aspirate',
    label: 'Aspirate…',
    icon: '🩸',
    detail: tip.kind === 'loaded' ? 'tip loaded' : !anyHasVolume ? 'empty' : undefined,
    disabled: tip.kind === 'loaded' || !anyHasVolume,
    onSelect: () => {
      const fallback = firstNonEmptyVolume > 0 ? String(firstNonEmptyVolume) : '50'
      const input = window.prompt(`Aspirate volume (µL) from ${title}:`, fallback)
      if (input === null) return
      const volume_uL = Number(input)
      if (!Number.isFinite(volume_uL) || volume_uL <= 0) return
      actions.applyAspirate({
        labwareId,
        wells: targetWells,
        volume_uL,
        sourceLabel: firstNonEmptyLabel
          ? `${formatVolume(volume_uL)} ${firstNonEmptyLabel}`
          : formatVolume(volume_uL),
      })
    },
  })

  // ---- Dispense (tip loaded) ----
  items.push({
    id: 'dispense',
    label: tip.kind === 'loaded' ? `Dispense ${formatVolume(tip.volume_uL)}` : 'Dispense',
    icon: '⬇️',
    detail: tip.kind === 'loaded' ? tip.sourceLabel : 'tip empty',
    disabled: tip.kind !== 'loaded',
    onSelect: () => {
      actions.applyDispense({ destLabwareId: labwareId, destWells: targetWells })
    },
  })

  // ---- Add material ----
  // Hands off to the structured `AddMaterialModal` (search local DB →
  // ontology → pick → configure → applyAddMaterial). The legacy two-
  // prompt fallback was removed entirely; if the caller didn't wire up
  // onAddMaterial the entry is disabled rather than silently breaking.
  items.push({
    id: 'add-material',
    label: single ? 'Add material…' : 'Add material to all…',
    icon: '💧',
    disabled: !onAddMaterial,
    ...(onAddMaterial
      ? {}
      : { detail: 'modal not wired' }),
    onSelect: () => {
      onAddMaterial?.(targetWells)
    },
  })

  // ---- Mix ----
  items.push({
    id: 'mix',
    label: single ? 'Mix' : 'Mix all',
    icon: '🔄',
    onSelect: () => {
      actions.appendEvent({
        eventId: `evt-${Date.now()}-mix`,
        event_type: 'mix',
        details: { labwareId, wells: targetWells },
      })
    },
  })

  // ---- Wash ----
  // A wash is its own operation family (removal + replacement, N cycles) — a
  // single buffer ADD cannot stand in for washing (the plate-event.wash
  // schema declares cycles / washVolume / buffer identity for exactly this).
  // The prompt flow collects the cycle count, per-cycle volume and buffer so
  // the realized event carries the full wash domain model.
  items.push({
    id: 'wash',
    label: single ? 'Wash…' : 'Wash all…',
    icon: '🚿',
    onSelect: () => {
      const cyclesRaw = window.prompt(`Wash cycles for ${title}:`, '2')
      if (cyclesRaw === null) return
      const cycles = Number(cyclesRaw)
      if (!Number.isInteger(cycles) || cycles < 1) return
      const volumeRaw = window.prompt(`Wash volume per cycle (µL) for ${title}:`, '100')
      if (volumeRaw === null) return
      const volume = Number(volumeRaw)
      if (!Number.isFinite(volume) || volume <= 0) return
      const buffer = window.prompt(`Wash buffer (e.g. Lab 1× DPBS):`, 'Lab 1× DPBS')
      if (buffer === null) return
      actions.appendEvent({
        eventId: `evt-${Date.now()}-wash`,
        event_type: 'wash',
        details: {
          labwareId,
          wells: targetWells,
          cycles,
          volume: { value: volume, unit: 'uL' },
          remove_after: true,
          ...(buffer.trim() ? { buffer_label: buffer.trim(), buffer_ref: buffer.trim() } : {}),
        },
      })
    },
  })

  // ---- Tube actions (tube racks only) ----
  if (tubeRack) {
    items.push({ id: 'sep-tube', label: '', separator: true })

    // One "Place {size} tube" item per size the rack offers (its tubeOptions,
    // or a single derived default). Placement is permissive — these are
    // convenience sizes, not a constraint.
    const sizes = labware.tubeOptions && labware.tubeOptions.length > 0
      ? labware.tubeOptions
      : [defaultTubeForLabware(labware)]
    for (const size of sizes) {
      if (!size) continue
      items.push({
        id: `place-tube-${size.sizeLabel}`,
        label: single ? `Place ${size.sizeLabel} tube` : `Place ${size.sizeLabel} tubes`,
        icon: '🧪',
        ...(anyHasTube ? { detail: 'replaces tube' } : {}),
        onSelect: () => {
          actions.appendEvent({
            eventId: generateEventId(),
            event_type: 'place_tube',
            details: {
              labwareId,
              wells: targetWells,
              tube: {
                sizeLabel: size.sizeLabel,
                maxVolume_uL: size.maxVolume_uL,
                ...(size.wellShape ? { wellShape: size.wellShape } : {}),
              },
            },
          })
        },
      })
    }

    // ---- Move tube (single well that holds a tube) ----
    if (single && singleWellHasTube && onBeginMoveTube) {
      items.push({
        id: 'move-tube',
        label: 'Move tube to…',
        icon: '↪️',
        onSelect: () => onBeginMoveTube(targetWells[0] as WellId),
      })
    }

    // ---- Remove tube ----
    items.push({
      id: 'remove-tube',
      label: single ? 'Remove tube' : 'Remove tubes',
      icon: '🗑️',
      destructive: true,
      disabled: !anyHasTube,
      ...(anyHasTube ? {} : { detail: 'no tube' }),
      onSelect: () => {
        if (anyHasVolume && !window.confirm('Remove tube(s) and discard their contents?')) return
        actions.appendEvent({
          eventId: generateEventId(),
          event_type: 'remove_tube',
          details: { labwareId, wells: targetWells },
        })
      },
    })

    items.push({ id: 'sep-tube-end', label: '', separator: true })
  }

  // ---- Inspect (single only) ----
  if (single && onInspect) {
    items.push({
      id: 'inspect',
      label: 'Inspect well',
      icon: '🔍',
      onSelect: () => onInspect(targetWells[0] as WellId),
    })
  }

  // ---- Multi-well only: planned but not yet wired ----
  if (!single) {
    items.push({
      id: 'repeat-dispense',
      label: 'Repeat dispense from…',
      icon: '🔁',
      detail: 'coming soon',
      disabled: true,
    })
    items.push({
      id: 'serial-dilution',
      label: 'Serial dilution',
      icon: '⚙️',
      detail: 'coming soon',
      disabled: true,
    })
  }

  items.push({
    id: 'clear-selection',
    label: 'Clear selection',
    icon: '✕',
    onSelect: onClearSelection,
  })

  return { title, items }
}
