/**
 * Turn an AI draft result into an EventEditorPreview so the workspace deck
 * ghosts proposed labware/events and the floating Accept bar can commit or
 * discard them — the same behavior the standalone event-editor dock has.
 * Mirrors the dock's buildPreviewFromDraft (cla-lab-ai-overlay) using the
 * host's own placement/labware utilities.
 */

import type { EventEditorPreview } from '../../EventEditorContext'
import type { EventEditorPlacement, PlacementLocation } from '../../types'
import type { PlateEvent } from '../../../types/events'
import { expandEventWells } from '../../lib/wellRange'
import {
  labwareDefinitionRecordToEditorLabware,
  labwareDefinitionRecordToPayload,
  labwareRecordToEditorLabware,
  type Labware,
  type LabwareRecordPayload,
} from '../../../types/labware'
import { createLabwareFromRequirement } from '../../../types/labwareRequirement'
import { createEquipmentFromRequirement } from '../../../types/equipmentRequirement'
import type { Equipment } from '../../../types/equipment'
import { equipmentFootprintMm, labwareFootprintMm } from '../../../types/labwareFootprint'
import type { AiActiveDeckScope, AiAlsoPlace, AiEquipmentRequirement, AiLabwareAddition, AiLabwareRequirement, AiRecordCreation, AiResolvedLabware } from '../../../types/ai'
import type { PlatformManifest, PlatformVariantManifest } from '../../../types/platformRegistry'
import { assignVisibleLabwareHandle } from '../../labwareHandles'
import { resolveOrientation, validatePlacement } from '../../lib/placementRules'
import { bindReturnedPlacementEvents, existingReferences } from '../../deck/returnedPlacementEvents'

function labwareRecordFallbackPayload(recordId: string): LabwareRecordPayload {
  const label = recordId
    .replace(/^lbw-/, '')
    .replace(/^def:/, '')
    .replace(/[/:@_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const haystack = `${recordId} ${label}`.toLowerCase()
  const format = haystack.includes('384')
    ? { rows: 16, cols: 24, wellCount: 384 }
    : haystack.includes('reservoir') && haystack.includes('12')
      ? { rows: 1, cols: 12, wellCount: 12 }
      : haystack.includes('reservoir') && haystack.includes('8')
        ? { rows: 1, cols: 8, wellCount: 8 }
        : haystack.includes('tube')
          ? { rows: 1, cols: 1, wellCount: 1 }
          : { rows: 8, cols: 12, wellCount: 96 }
  const labwareType = haystack.includes('reservoir')
    ? 'reservoir'
    : haystack.includes('deep')
      ? 'deepwell'
      : haystack.includes('tube')
        ? 'tube'
        : 'plate'

  return {
    kind: 'labware',
    recordId,
    name: label || recordId,
    labwareType,
    format,
  }
}

function labwarePayloadForAddition(addition: AiLabwareAddition): LabwareRecordPayload {
  return labwareDefinitionRecordToPayload(addition.recordId)
    ?? labwareRecordFallbackPayload(addition.recordId)
}

function normalizeDeckSlot(slot: string | undefined): string | null {
  if (!slot) return null
  const normalized = slot.trim().toUpperCase()
  return /^[A-Z][0-9]+$/.test(normalized) ? normalized : null
}

let previewPlacementCounter = 0
function nextPreviewPlacementId(): string {
  previewPlacementCounter += 1
  return `pl-preview-${Date.now().toString(36)}-${previewPlacementCounter.toString(36)}`
}

/**
 * L2-P1-PLACE-AND-MINT-1 u2: the placement identity of a vessel a resolved
 * DEFINITION offer places. The definition record id may back MANY vessels
 * (it names the GEOMETRY); the placement needs its OWN identity so a second
 * "place a plate" request is not read as "already there" by the placement
 * dedupe in the shared loop below. The record identity stays where the mint
 * reads it: sourceRecordId (the chosen store record) + definitionId
 * (the geometry) — the three identities keep their distinct truths.
 */
function nextPlacementIdentity(): string {
  return `lbw-placed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * THE DISCRIMINATOR (u2): does the resolved offer's record hydrate through
 * the definition mapper — i.e. carry topology+capacity (a labware-definition
 * record)? That is the RECORD-level truth, and it is deliberately NOT the
 * ghost's `definitionSource`: a vessel ghost ALSO reads 'registry' once its
 * legacy type resolves through the registry (labwareDefinition.ts BY_LEGACY
 * TYPE), which is exactly why the D5 vessel must NOT be re-keyed.
 *
 * A DEFINITION record names GEOMETRY and may back many vessels => the ghost
 * gets its OWN placement identity (nextPlacementIdentity). A VESSEL record
 * has exactly ONE placement => keep the record-id key and let the dedupe
 * below reuse it (L2-SUITE-A-uifix1 D5).
 */
function isDefinitionRecordPayload(record: LabwareRecordPayload): boolean {
  return labwareDefinitionRecordToEditorLabware(record, record.recordId) != null
}

export interface BuildPreviewArgs {
  platform: PlatformManifest | null | undefined
  variant: PlatformVariantManifest | null | undefined
  events: PlateEvent[]
  labwareAdditions: AiLabwareAddition[]
  labwareRecords?: Record<string, LabwareRecordPayload>
  labwareRequirements: AiLabwareRequirement[]
  /** Hints the compile resolved against REAL inventory records — offered as
   *  PLACEMENTS of the existing records (never authored; see the resolved arm
   *  below and submitSuggestionTool.ts:311). */
  resolvedLabwares?: AiResolvedLabware[]
  /** Bench equipment the draft wants placed on the bench (never a deck slot). */
  equipmentRequirements?: AiEquipmentRequirement[]
  /** Records the draft wants CREATED (written only on Accept). */
  recordCreations?: AiRecordCreation[]
  /** Place the created record on the bench in the same turn (explicit). */
  alsoPlace?: AiAlsoPlace
  existingEquipments?: Record<string, Equipment>
  existingLabwares: Record<string, Labware>
  activeDeckScope?: AiActiveDeckScope
  existingPlacements?: EventEditorPlacement[]
}

export interface BuildPreviewResult {
  preview: EventEditorPreview
  skips: string[]
}

function scopeAllowsPreviewPlacement(location: PlacementLocation, scope?: AiActiveDeckScope): boolean {
  if (!scope?.locked) return true
  if (location.kind === 'lawn') return scope.allowedSurfaces.includes('lawn')
  return scope.allowedSurfaces.includes('slot') && scope.allowedSlots.includes(location.slotId)
}

function scopeSkipReason(label: string, location: PlacementLocation, scope: AiActiveDeckScope): string {
  const requested = location.kind === 'lawn' ? 'lawn' : 'slot ' + location.slotId
  const slots = scope.allowedSlots.length > 0 ? scope.allowedSlots.join(', ') : 'none'
  return label + ': requested ' + requested + ', but run ' + (scope.runId ?? '')
    + ' is locked to ' + scope.platformId + '/' + scope.variantId + ' (allowed slots: ' + slots + ')'
}

// Physical tile footprint (mm) — resolved per-labware via
// types/labwareFootprint.ts (stamped → definition → pitch derivation →
// legacy SBS fallback; matches LawnSurface.tsx). Labware tiles render at
// fixed pixel size, but positions are in real-world mm.
const LAWN_FALLBACK_STEP_W_MM = 127
const LAWN_FALLBACK_STEP_H_MM = 85
// Minimum gap between adjacent lawn tiles (mm) so new items don't land on
// existing ones when the AI omits explicit positions.
const LAWN_GAP_MM = 16

/** Footprint of a labware as it will sit on a lawn surface (orientation-aware). */
function lawnTileFootprint(labware: Labware): { wMm: number; hMm: number } {
  const addr = labware.addressing
  const portrait = addr && addr.rows && addr.columns && addr.rows > addr.columns
  const fp = labwareFootprintMm(labware, portrait ? 'portrait' : 'landscape')
  return { wMm: fp.length, hMm: fp.width }
}

/** Resolve the footprint of an EXISTING lawn placement, if its labware is known. */
function existingFootprintFor(
  placement: EventEditorPlacement,
  labwaresById: Record<string, Labware>,
): { wMm: number; hMm: number } {
  const labware = labwaresById[placement.labwareId]
  if (labware) {
    const fp = labwareFootprintMm(labware, placement.orientation === 'portrait' ? 'portrait' : 'landscape')
    return { wMm: fp.length, hMm: fp.width }
  }
  // No labware payload for this placement — legacy landscape tile as a safe
  // over-estimate.
  return { wMm: LAWN_FALLBACK_STEP_W_MM, hMm: LAWN_FALLBACK_STEP_H_MM }
}

/**
 * Compute a non-overlapping lawn position for a new labware.
 * Scans existing lawn placements plus placements we've already positioned
 * in this batch, then returns the next free grid slot. Occupied rects and the
 * candidate grid both use RESOLVED physical footprints (see labwareFootprint).
 */
export function nextLawnPosition(
  footprint: { wMm: number; hMm: number },
  existing: EventEditorPlacement[],
  placed: Array<{ x: number; y: number; w: number; h: number }>,
  labwaresById: Record<string, Labware>,
  bounds?: {widthMm:number;heightMm:number},
): { kind: 'lawn'; xMm: number; yMm: number } {
  const { wMm, hMm } = footprint

  // Collect all occupied rectangles (existing + items we already placed).
  const occupied: Array<{ x: number; y: number; w: number; h: number }> = []

  for (const p of existing) {
    if (p.location.kind === 'lawn') {
      const fp = existingFootprintFor(p, labwaresById)
      occupied.push({
        x: p.location.xMm,
        y: p.location.yMm,
        w: fp.wMm,
        h: fp.hMm,
      })
    }
  }
  for (const r of placed) {
    occupied.push(r)
  }

  // Simple grid search: try positions in a regular grid until we find one
  // that doesn't overlap any existing tile.
  const startX = LAWN_GAP_MM
  const startY = LAWN_GAP_MM
  for (let col = 0; col < 20; col += 1) {
    for (let row = 0; row < 20; row += 1) {
      const x = startX + col * (wMm + LAWN_GAP_MM)
      const y = startY + row * (hMm + LAWN_GAP_MM)
      if (bounds && (x+wMm>bounds.widthMm || y+hMm>bounds.heightMm)) continue
      const candidate = { x, y, w: wMm, h: hMm }
      const overlap = occupied.some((o) => {
        return (
          candidate.x < o.x + o.w &&
          candidate.x + candidate.w > o.x &&
          candidate.y < o.y + o.h &&
          candidate.y + candidate.h > o.y
        )
      })
      if (!overlap) {
        return { kind: 'lawn', xMm: x, yMm: y }
      }
    }
  }
  if (bounds) return {kind:"lawn",xMm:bounds.widthMm,yMm:bounds.heightMm}
  // Fallback: last resort position (shouldn't happen in practice).
  return { kind: 'lawn', xMm: LAWN_FALLBACK_STEP_W_MM + LAWN_GAP_MM + placed.length * (LAWN_FALLBACK_STEP_W_MM + LAWN_GAP_MM), yMm: LAWN_FALLBACK_STEP_H_MM + LAWN_GAP_MM }
}

/**
 * A labware ghost for a record the draft wants created. It carries only what the
 * proposal stated — the id is minted for the editor, and `proposedRecord` marks it so
 * the review pane (and Accept) can tell it from something the lab owns.
 */
function createLabwareFromCreation(creation: AiRecordCreation): Labware {
  const wellCount = creation.format?.wellCount
    ?? ((creation.format?.rows && creation.format?.cols) ? creation.format.rows * creation.format.cols : undefined)
  const rows = creation.format?.rows ?? (wellCount === 96 ? 8 : wellCount === 384 ? 16 : 1)
  const columns = creation.format?.cols ?? (wellCount === 96 ? 12 : wellCount === 384 ? 24 : wellCount ?? 1)
  const labwareId = `lbw-proposed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const labware = {
    labwareId,
    labwareType: (creation.labwareType ?? 'plate') as Labware['labwareType'],
    name: creation.name,
    recordId: undefined,
    proposedRecord: true,
    attribution: creation.source,
    addressing: { type: 'grid' as const, rows, columns },
    geometry: { wellSpacing_mm: 9 },
    definitionId: undefined,
  } as unknown as Labware
  return labware
}

/**
 * Where a created record lands when the draft asked for `alsoPlace`. A slot placement
 * is honoured verbatim; otherwise the bench packs it like any other ghost.
 */
function placementForAlsoPlace(
  alsoPlace: AiAlsoPlace,
  footprint: { wMm: number; hMm: number },
  existing: EventEditorPlacement[],
  placed: Array<{ x: number; y: number; w: number; h: number }>,
  labwaresById: Record<string, Labware>,
): PlacementLocation | null {
  if (alsoPlace.surface === 'slot' && alsoPlace.slotId) {
    return { kind: 'slot', slotId: alsoPlace.slotId }
  }
  return nextLawnPosition(footprint, existing, placed, labwaresById)
}

// Only a bound inventory id can place an existing instrument. Method names,
// free text, and protocol roles are never equipment records.
export function boundInstruments(events: PlateEvent[]): AiEquipmentRequirement[] {
  const records = new Map<string, AiEquipmentRequirement>()
  for (const event of events) {
    const details = event.details as { instrument?: unknown; instrument_label?: unknown } | undefined
    const id = details?.instrument
    if (typeof id !== 'string' || !/^EQP-[a-zA-Z0-9_.-]+$/.test(id)) continue
    const label = details?.instrument_label
    records.set(id, { recordId: id, handle: typeof label === 'string' && label.trim() ? label : id })
  }
  return [...records.values()]
}

export function buildPreviewFromDraft({
  platform,
  variant,
  events,
  labwareAdditions,
  labwareRecords = {},
  labwareRequirements,
  resolvedLabwares = [],
  equipmentRequirements = [],
  existingEquipments = {},
  recordCreations = [],
  alsoPlace,
  existingLabwares,
  activeDeckScope,
  existingPlacements = [],
}: BuildPreviewArgs): BuildPreviewResult {
  const previewLabwares: Record<string, Labware> = {}
  const previewEquipments: Record<string, Equipment> = {}
  const allocatedLabwares: Labware[] = Object.values(existingLabwares)
  const previewPlacements: EventEditorPlacement[] = []
  const skips: string[] = []
  // Track lawn rectangles we've placed in this batch for collision avoidance.
  const lawnPlaced: Array<{ x: number; y: number; w: number; h: number }> = []

  // A misfiled equipment request must never collapse into labware (the silent
  // `tubeset_24` fallback in labwareRequirement.ts). Equipment kinds, `EQP-`
  // instances and `EQC-` classes all belong in `equipmentRequirements`.
  const isEquipmentToken = (token: string | undefined): boolean =>
    !!token && (/^equipment:/i.test(token) || /^EQ[PC]-/i.test(token))
  const usableLabwareRequirements = labwareRequirements.filter((requirement) => {
    if (!isEquipmentToken(requirement.classCurie)) return true
    skips.push(
      `${requirement.classCurie}: bench equipment, not labware — it belongs in equipmentRequirements`,
    )
    return false
  })

  // Resolution lists noun bindings. Multiple names for the same record and
  // destination describe one placement; explicit additions still carry count.
  const layout = {labwares: existingLabwares, placements: existingPlacements}
  const reuse = existingReferences(events, layout)
  const resolvedDestinations = new Set<string>()
  const proposedLabware = [
    ...usableLabwareRequirements.map((requirement) => ({
      label: requirement.classCurie,
      deckSlot: requirement.deckSlot,
      labware: createLabwareFromRequirement(requirement),
    })),
    ...labwareAdditions.filter(addition => {
      const returned = labwareRecords[addition.recordId]?.productBinding?.creationRequest
      return !returned || !resolvedLabwares.some(resolved => resolved.recordId === addition.recordId)
    }).map((addition) => ({
      label: addition.recordId,
      deckSlot: addition.deckSlot,
      labware: labwareRecordToEditorLabware(labwareRecords[addition.recordId] ?? labwarePayloadForAddition(addition)),
    })),
    // The RESOLVED arm: a hint bound against a REAL inventory record is a
    // PLACEMENT of the record the lab already owns, never a re-creation
    // (submitSuggestionTool.ts:311). labwareRecordToEditorLabware keys the
    // editor labware BY THE RECORD ID and never sets proposedRecord —
    // authoring lives ONLY in the recordCreations arm below.
    //
    // L2-P1-PLACE-AND-MINT-1 u2: the record id may name a DEFINITION (it
    // names the GEOMETRY and may back many vessels) or a VESSEL (exactly
    // one placement). isDefinitionRecordPayload (the record-level gate —
    // topology+capacity, NOT the ghost's definitionSource) keys a
    // definition-backed ghost by its OWN placement identity (the mint reads
    // the record identity from sourceRecordId/definitionId —
    // labwareInstanceMint.ts resolution), so the placement dedupe below
    // compares PLACEMENT identity, never definition id. Vessel offers keep
    // the record-id key and reuse their existing placement (L2-SUITE-A-uifix1 D5).
    // Payload stays the same honest best-effort the additions arm ships
    // (definition catalog, else fallback geometry); the title rides as the
    // name so the ghost shows the record's REAL title (conditional spread —
    // exactOptionalPropertyTypes, never name: undefined).
    ...resolvedLabwares.flatMap((resolved, index) => {
      if (reuse.has(resolved.recordId) && !resolved.deckSlot &&
          !labwareRecords[resolved.recordId]?.productBinding?.creationRequest &&
          !labwareAdditions.some(a => a.recordId === resolved.recordId) &&
          !events.some(e => e.event_type === 'create_container')) return []
      const destination = JSON.stringify([resolved.recordId, normalizeDeckSlot(resolved.deckSlot)])
      if (resolvedDestinations.has(destination)) return []
      resolvedDestinations.add(destination)
      const payload: LabwareRecordPayload = {
        ...(labwareRecords[resolved.recordId] ?? labwarePayloadForAddition(resolved)),
        ...(resolved.title ? { name: resolved.title } : {}),
      }
      const vessel = labwareRecordToEditorLabware(payload)
      const creationRequest = vessel.productBinding?.creationRequest
      // Keep the original index so alias removal cannot change another
      // placement's durable identity when a held preview is retried.
      const placementRequest = creationRequest??(vessel.placementRequestId?`${vessel.placementRequestId}-${index}`:undefined)
      return [{
        label: resolved.recordId,
        deckSlot: resolved.deckSlot,
        // A definition offer places a NEW vessel (own placement identity);
        // a vessel offer reuses its record-id placement (D5 dedupe).
        labware: isDefinitionRecordPayload(payload)
          ? { ...vessel,...(placementRequest?{placementRequestId:placementRequest}:{}), labwareId: placementRequest ? `lbw-placed-${placementRequest}` : nextPlacementIdentity() }
          : vessel,
      }]
    }),
  ]

  for (let index = 0; index < proposedLabware.length; index += 1) {
    const proposal = proposedLabware[index]!
    const labware = assignVisibleLabwareHandle(proposal.labware, allocatedLabwares)
    allocatedLabwares.push(labware)
    // L2-SUITE-A-uifix1 D5: an offer whose labwareId ALREADY has a placement
    // REUSES that placement — never a second tile of the same physical
    // vessel. The resolved arm (and the additions arm) mints a ghost + a
    // placement per resolved labware offer EVEN WHEN the deck already
    // carries one, because the offer is a hint the pipeline bound against a
    // record the lab ALREADY OWNS (the arm's own header) and the events'
    // labwareId already resolves to the existing placement. Repeated drafts
    // therefore stacked placements of the deck's own plate (the gate: three
    // placements of lbw-seed-plate-96-flat, the tile relabelled plate2).
    // Withholding the duplicate placement also withholds the shadowing
    // preview labware (the "plate2" relabel's source): the record already
    // exists — previewLabwares must not shadow it with a renamed copy. The
    // deliverable (the EVENT) still mounts — the ghost is the event, not a
    // duplicate tile. Reusing the existing placement is NOT a skip.
    //
    // Scoped to EXISTING (committed) placements, deliberately NOT to
    // placements created earlier in this batch: two `labwareAdditions` of
    // the same record with no pre-existing placement are TWO NEW VESSELS
    // ("add two plates" — draftPreview.test.ts lawn-packing pin), and the
    // shared loop must keep placing them. A resolved offer for a record the
    // lab already owns (a pre-existing placement) is a duplicate.
    if (existingPlacements.some((p) => p.labwareId === labware.labwareId)) {
      continue
    }
    const slotId = normalizeDeckSlot(proposal.deckSlot)
    const implicitSingleSlot = !slotId
      && activeDeckScope?.locked
      && !activeDeckScope.allowedSurfaces.includes('lawn')
      && activeDeckScope.allowedSlots.length === 1
        ? activeDeckScope.allowedSlots[0]
        : null
    let location: PlacementLocation
    if (slotId) {
      location = { kind: 'slot', slotId }
    } else if (implicitSingleSlot) {
      location = { kind: 'slot', slotId: implicitSingleSlot }
    } else {
      location = nextLawnPosition(lawnTileFootprint(labware), existingPlacements, lawnPlaced, existingLabwares)
      const { wMm, hMm } = lawnTileFootprint(labware)
      lawnPlaced.push({ x: location.xMm, y: location.yMm, w: wMm, h: hMm })
    }

    if (!platform || !variant) {
      skips.push(`${proposal.label}: deck not loaded`)
      continue
    }

    if (activeDeckScope && !scopeAllowsPreviewPlacement(location, activeDeckScope)) {
      skips.push(scopeSkipReason(proposal.label, location, activeDeckScope))
      continue
    }

    const validation = validatePlacement({ platform, variant, location, labware })
    if (!validation.ok) {
      skips.push(`${proposal.label}: ${validation.errors.join(' ')}`)
      continue
    }
    const orientation = resolveOrientation(validation, undefined, labware)
    previewLabwares[labware.labwareId] = labware
    previewPlacements.push({
      placementId: labware.placementRequestId||labware.productBinding?.creationRequest ? `pl-${labware.placementRequestId??labware.productBinding?.creationRequest}` : nextPreviewPlacementId(),
      labwareId: labware.labwareId,
      location,
      orientation,
    })
  }

  // Bench equipment: minted as Equipment (never labware geometry) and placed on
  // the bench. Equipment is bench-only by construction — a deck slot is not a
  // valid destination even under a locked run scope, because the reducer refuses
  // to slot-promote equipment (EventEditorContext place_equipment guard).
  const placedRecords = new Set(existingPlacements.flatMap(p => {
    const id = existingEquipments[p.equipmentId ?? p.labwareId]?.recordId
    return id ? [id] : []
  }))
  const inferred = (variant?.surface || variant?.sideLawn) && (!activeDeckScope || activeDeckScope.allowedSurfaces.includes('lawn'))
    ? boundInstruments(events) : []
  for (const requirement of [...equipmentRequirements, ...inferred]) {
    if (requirement.recordId && placedRecords.has(requirement.recordId)) continue
    if (requirement.recordId) placedRecords.add(requirement.recordId)
    const label = requirement.handle ?? requirement.recordId ?? requirement.classCurie ?? 'equipment'
    // A record the user named beats a generic kind: the stand-in must never win.
    const token = requirement.recordId ?? requirement.classCurie
    if (!token) {
      skips.push(`${label}: no equipment record or class given`)
      continue
    }
    const equipment = createEquipmentFromRequirement(token, requirement.handle, requirement.settings)
    const footprint = equipmentFootprintMm(equipment, 'landscape')
    const lawnRect = { wMm: footprint.length, hMm: footprint.width }
    const location = nextLawnPosition(lawnRect, existingPlacements, lawnPlaced, existingLabwares)
    lawnPlaced.push({ x: location.xMm, y: location.yMm, w: lawnRect.wMm, h: lawnRect.hMm })
    previewEquipments[equipment.equipmentId] = equipment
    previewPlacements.push({
      placementId: nextPreviewPlacementId(),
      entityKind: 'equipment',
      equipmentId: equipment.equipmentId,
      // Existing id-based consumers (focus, removal, persisted records) key off
      // labwareId, so the equipment id travels in both fields.
      labwareId: equipment.equipmentId,
      location,
      orientation: 'landscape',
    })
  }

  // The ADD: records the lab does not have yet. Nothing is written here — each is
  // minted as a ghost flagged `proposedRecord` (with its attribution) and is
  // materialized into a record only when the user accepts. A creation is PLACED only
  // when the draft asked for it (`alsoPlace`): creating and placing are two decisions.
  for (const creation of recordCreations) {
    if (creation.kind === 'material') {
      // A material has no bench position, so it is never placed: it is a record
      // proposal, shown in the review pane and materialized on Accept.
      continue
    }
    if (creation.kind === 'labware') {
      // A new vessel: mint the labware the deck can ghost, flagged as a proposal.
      const labware = createLabwareFromCreation(creation)
      const footprint = lawnTileFootprint(labware)
      const location = alsoPlace
        ? placementForAlsoPlace(alsoPlace, footprint, existingPlacements, lawnPlaced, existingLabwares)
        : null
      if (!location) {
        // The record is still proposed (it is the user's ask); only the PLACEMENT is
        // withheld, and the review pane says so.
        previewLabwares[labware.labwareId] = { ...labware, proposedRecord: true } as Labware
        continue
      }
      if (location.kind === 'lawn') {
        lawnPlaced.push({ x: location.xMm, y: location.yMm, w: footprint.wMm, h: footprint.hMm })
      }
      previewLabwares[labware.labwareId] = { ...labware, proposedRecord: true } as Labware
      previewPlacements.push({
        placementId: nextPreviewPlacementId(),
        labwareId: labware.labwareId,
        location,
        orientation: 'landscape',
      })
      continue
    }
    // No kind and no class record is legitimate: the user may have named an
    // instrument we know nothing else about, and inventing a kind would be worse than
    // an honest "class unknown" proposal.
    // Same rule for a creation: an existing class RECORD beats a generic kind.
    const token = creation.classRecordId ?? creation.classKind
    const equipment = createEquipmentFromRequirement(token, creation.name, creation.settings)
    const minted: Equipment = {
      ...equipment,
      proposedRecord: true,
      ...(creation.source ? { attribution: creation.source } : {}),
    }
    previewEquipments[minted.equipmentId] = minted
    const footprint = equipmentFootprintMm(minted, 'landscape')
    const lawnRect = { wMm: footprint.length, hMm: footprint.width }
    const location = alsoPlace
      ? placementForAlsoPlace(alsoPlace, lawnRect, existingPlacements, lawnPlaced, existingLabwares)
      : null
    if (!location) continue
    if (location.kind === 'lawn') {
      lawnPlaced.push({ x: location.xMm, y: location.yMm, w: lawnRect.wMm, h: lawnRect.hMm })
    }
    previewPlacements.push({
      placementId: nextPreviewPlacementId(),
      entityKind: 'equipment',
      equipmentId: minted.equipmentId,
      labwareId: minted.equipmentId,
      location,
      orientation: 'landscape',
    })
  }

  // An adjacent bench is the default free surface when a robot owns the primary grid.
  if (variant?.sideLawn && !variant.surface) {
    for (const p of previewPlacements) if (p.location.kind==='lawn') p.location.surfaceId='side'
  }
  const previewEvents = bindReturnedPlacementEvents(events.map(expandEventWells), previewLabwares, previewPlacements, layout)

  return {
    preview: {
      previewLabwares,
      previewEquipments,
      ...(recordCreations.length > 0 ? { recordCreations } : {}),
      ...(alsoPlace ? { alsoPlace } : {}),
      // L2-SUITE-A-uifix2 A: carry the draft's resolved offers WITH the
      // preview so the deck's event-well index can attribute the staged
      // (preview) arm's well-bearing-but-unbound events to the offered
      // vessel (the staged arm must mark the tile's wells, not just the
      // ghost). Absent when the draft offered nothing (exactOptional).
      ...(resolvedLabwares.length > 0 ? { resolvedLabwares } : {}),
      previewPlacements,
      // Expand any compact well ranges the AI emitted ("A1:H12") into literal
      // wells, so committed events keep the existing per-well format.
      previewEvents,
    },
    skips,
  }
}
