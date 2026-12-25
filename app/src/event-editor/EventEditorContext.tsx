import type {ProtocolReplayProjection} from './protocol/protocolReplay'
import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { apiClient } from '../shared/api/client'
import { isRunDeckLock, writeRunDeckMemory, loadAcceptedEventGraph, type RunDeckMemory, type SavedEventGraphCommit } from './eventGraphPersistence'
import { visibleLabwares, assignVisibleLabwareHandle, assignVisibleLabwareHandles, findLabwareNameConflict } from './labwareHandles'
import { EMPTY_HISTORY, withEditorHistory, type EditorHistory, type UndoableSnapshot } from './editorHistory'
import { persistEditorHistory, loadEditorHistory, snapshotFingerprint } from './editorHistoryStorage'
import type { PlatformManifest } from '../types/platformRegistry'
import { defaultVariantForPlatform, getPlatformManifest, getVariantManifest } from '../shared/lib/platformRegistry'
import type { Labware } from '../types/labware'
import { isLawnOnlyLabwareType } from '../types/labware'
import type { Equipment } from '../types/equipment'
import type {
  EventEditorPlacement,
  LabwareOrientation,
  PlacementLocation,
  TipState,
  WellSelection,
} from './types'
import type { WellId } from '../types/plate'
import type { AiAlsoPlace, AiEquipmentRequirement, AiGraphLemurRevisionEntry, AiRecordCreation, AiResolvedLabware, AiLabwareAddition, AiLabwareRequirement, AiProtocolCandidateSummary, AiSourcePdfSummary, DraftOntologyBinding } from '../types/ai'
import type { DraftTermRow } from './right-pane/ai/TermPanel'
import type { AddMaterialDetails, PlateEvent } from '../types/events'
import { generateEventId } from '../types/events'
import type { Ref } from '../types/ref'
import { groundMaterialRef } from './lib/groundMaterialRef'
import { resolvePlacementIdentity } from './lib/eventWellIndex'
import {
  applyPlateRailPatch,
  DEFAULT_PLATE_RAIL_DRAFT,
  type PlateRailDraft,
  type PlateRailPatch,
} from './rail/state'

export type LoadState = 'idle' | 'loading' | 'ready' | 'error' | 'missing'

/**
 * A staged proposal from the AI dock, layered on top of committed state. The
 * deck and well grids render preview placements with a ghost treatment and
 * preview events as well-level overlays until the user clicks Accept (which
 * commits the preview) or Discard (which clears it).
 *
 * `previewLabwares` carries Labware definitions for previewPlacements that
 * aren't yet in `labwares` — committed labwares stay in the main map.
 */
export interface EventEditorGraphLemurIngestSummary {
  requestedUrl: string
  resolvedPdfUrl: string
  resolution: 'direct' | 'landing_page'
  artifactPath: string
  candidatePath?: string
  pageCount: number
  sectionCount: number
  tableCount: number
  stepCount: number
}

export interface EventEditorGraphLemurSource {
  sourceProtocolCandidate?: AiProtocolCandidateSummary
  sourcePdf?: AiSourcePdfSummary
  implementationContext?: string
  ingest?: EventEditorGraphLemurIngestSummary
}

export interface EventEditorPreview {
  stepPlans?: Record<string, import('./protocol/stepPlan').PlanOrigin>
  /** Viewer-only references from the project compiler. These are never events. */
  designReferences?: Record<string, {
    wells: ReadonlySet<string>
    contents: string[]
    inspection?: {
      points: ReadonlyMap<string, number>
      sources?: ReadonlyMap<string, string>
      mixtures: ReadonlyMap<string, import('../graph/lib/eventGraph').WellComputedState>
    }
  }>
  previewLabwares: Record<string, Labware>
  /** First-class bench equipment proposed by a draft — ghosted as instrument
   *  silhouettes on the lawn, never labware geometry. OPTIONAL: most previews
   *  propose no equipment, and requiring every preview constructor (and every
   *  test) to spell `{}` is noise — absent means "no equipment proposed". Read
   *  it as `preview.previewEquipments?.[id]`. */
  previewEquipments?: Record<string, Equipment>
  previewPlacements: EventEditorPlacement[]
  previewEvents: PlateEvent[]
  /**
   * The draft's TERM MANIFEST — what each material/labware/equipment it adds
   * matched (local-record / ontology / vendor / minted), classified server-side
   * (draftTermManifest). Rendered by the review modal's collapsible term panel.
   * Absent on older previews → the panel simply does not render.
   */
  termManifest?: DraftTermRow[]
  /**
   * The user prompt that produced this preview. Travels with the preview so
   * downstream consumers (Fix-it seed, audit log) don't need to reach back
   * into the dock's chat history.
   */
  sourcePrompt?: string
  /**
   * Labware additions the precompile validated away as unplaceable (skipped
   * during preview construction). Kept here so Fix-it has the same hints
   * the dock shows under the chat bubble.
   */
  sourceSkips?: string[]
  /** Proposed generic/constrained labware requirements that produced preview labware. */
  labwareRequirements?: AiLabwareRequirement[]
  /** Bench equipment the draft proposed (bench-only; never a deck slot). */
  equipmentRequirements?: AiEquipmentRequirement[]
  /** Records the draft proposed to CREATE (materialized on Accept). */
  recordCreations?: AiRecordCreation[]
  /** Place the created record on the bench in the same turn (explicit). */
  alsoPlace?: AiAlsoPlace
  /** Proposed concrete labware additions that produced preview labware. */
  labwareAdditions?: AiLabwareAddition[]
  /**
   * L2-SUITE-A-uifix2 A: the draft's resolved placement offers — the
   * labware hints the compile bound against REAL inventory records. The
   * preview path's resolved arm already consumes these to PLACE the ghost
   * (keyed by recordId); the deck's event-well index reads the SAME field to
   * ATTRIBUTE the draft's well-bearing-but-unbound events (an add_material
   * with `details.wells` and no `labwareId`) to the offered vessel — so the
   * staged (preview) arm marks the tile's wells, not just the ghost. Absent
   * on previews that carried no offers.
   */
  resolvedLabwares?: AiResolvedLabware[]
  /** Ontology terms proposed during draft compile; draftOnly entries materialize on Accept. */
  ontologyBindings?: DraftOntologyBinding[]
  /** Vendor protocol candidate GraphLemur used as source material for this preview. */
  sourceProtocolCandidate?: AiProtocolCandidateSummary
  /** Source PDF metadata for a vendor-protocol-backed preview. */
  sourcePdf?: AiSourcePdfSummary
  /** PDF ingest and extraction provenance for a vendor-protocol-backed preview. */
  ingest?: EventEditorGraphLemurIngestSummary
  /** User correction prompts that led to the current replacement preview. */
  revisionHistory?: AiGraphLemurRevisionEntry[]
}

/**
 * Frozen snapshot of "the moment the user reported a problem" — captured
 * once when the Fix-it panel opens so the diagnosis conversation has a
 * stable referent even as the underlying state continues to change.
 *
 * Includes the failing prompt, what the precompile produced, and the deck
 * context the user was looking at.
 */
export interface FixItSeed {
  prompt: string
  draft: {
    events: PlateEvent[]
    placements: EventEditorPlacement[]
    labwares: Record<string, Labware>
    /** Labware-additions the precompile validated away as unplaceable. */
    skips: string[]
  }
  deckContext: {
    platformId: string
    platformLabel: string | null
    variantId: string
    variantTitle: string | null
    /** Committed placements at the moment of capture (not the ghosts). */
    committedPlacements: Array<{
      slotId: string | null
      lawn: { xMm: number; yMm: number } | null
      labwareName: string
      labwareType: string
    }>
  }
  /**
   * Stable id so server-side caching / logging can correlate every chat
   * turn for a given fix-it session.
   */
  fixItSessionId: string
}

export interface FixItChatMessage {
  role: 'user' | 'assistant'
  content: string
  /** Hidden reasoning content from the model, streamed separately from content. */
  reasoning?: string
}

/**
 * Workflow stage for the Fix-it panel. Drives which pane is visible:
 *   chatting   — diagnosis chat with the AI
 *   spec-ready — spec + fixture YAML have been synthesized; user editing
 *   applying   — coder agent is running (Phase 2 wiring)
 *   done       — apply succeeded; show commit hash + touched files
 *   failed     — apply failed; show error and let user retry
 */
export type FixItStage = 'chatting' | 'spec-ready' | 'applying' | 'done' | 'failed'

export interface FixItSpec {
  specId: string
  specYaml: string
  fixtureYaml: string
  fixturePath: string
}

export interface FixItCriticSummary {
  verdict: 'pass' | 'block' | 'revision'
  message: string
  criteriaMet: string[]
  criteriaFailed: string[]
  revisionFeedback?: string
  /** True when the senior coder (architect endpoint) was the one that ran. */
  seniorRetryRan: boolean
}

export interface FixItApplyResult {
  status: 'applied' | 'blocked' | 'failed' | 'skipped' | 'stale' | 'needs-human' | 'needs-revision' | 'canceled'
  message: string
  touchedFiles: string[]
  job?: {
    id: string
    worktreePath?: string
    artifactRoot: string
  }
  commit?: string
  critic?: FixItCriticSummary
}

/**
 * One entry in the per-session fix history. Pushed each time apply
 * completes (regardless of success/failure) so the user can see the chain
 * of attempts.
 */
export interface FixItHistoryEntry {
  specId: string
  title: string
  status: FixItApplyResult['status']
  commit?: string
  criticVerdict?: FixItCriticSummary['verdict']
  ts: string
}

export type FixItApplyStage =
  | 'writing_fixture'
  | 'writing_spec'
  | 'coder_running'
  | 'critic_running'
  | 'senior_retry'

export interface FixItApplyProgressEntry {
  source: 'server' | 'coder' | 'critic'
  phase: string
  message: string
  details?: Record<string, unknown>
  ts: string
}

export interface FixItState {
  isOpen: boolean
  seed: FixItSeed | null
  chat: FixItChatMessage[]
  streaming: boolean
  stage: FixItStage
  /** Server error message when synthesis/apply fails. */
  error: string | null
  /** Spec + fixture YAML once synthesized. User may edit before applying. */
  spec: FixItSpec | null
  /** Coarse pipeline stage while stage === 'applying'. */
  applyStage: FixItApplyStage | null
  /** Fine-grained apply progress streamed from the server/coder/critic. */
  applyProgress: FixItApplyProgressEntry[]
  /** Raw reasoning text accumulated during the apply phase. */
  applyReasoning: string
  /** Coder agent result once apply completes. */
  applyResult: FixItApplyResult | null
  /** Audit trail of every apply attempt during this session. */
  fixHistory: FixItHistoryEntry[]
  /**
   * When set, the dock will replay this prompt through its draft pipeline
   * (deterministic-only mode) on the next render and clear it. Used by the
   * Fix-it panel's "Retry prompt" button to hand the original failing
   * prompt back to the dock without coupling the two components directly.
   */
  pendingRetryPrompt: string | null
}

export type FixItSessionSnapshot = Pick<
  FixItState,
  | 'seed'
  | 'chat'
  | 'stage'
  | 'error'
  | 'spec'
  | 'applyStage'
  | 'applyProgress'
  | 'applyReasoning'
  | 'applyResult'
  | 'fixHistory'
  | 'pendingRetryPrompt'
>

export interface EventEditorState {
  savedEditEvents?: PlateEvent[]
  inspection?:ProtocolReplayProjection|null
  loadState: LoadState
  loadError: string | null
  /** danglingplan (L2-SUBPROTOCOL-EXPAND-1): graph id whose read 404'd (stale pointer, not a transport
   *  failure). Optional so existing full-state fixtures compile; load_start/load_error/load_success clear it. */
  missingGraphId?: string | null
  platforms: PlatformManifest[]
  platformId: string
  variantId: string
  vocabPackId: string
  toolTypeId: string | null
  assistPipetteId: string | null
  runId: string | null
  runDeck: RunDeckMemory | null
  eventGraphId: string | null
  eventGraphSave: SavedEventGraphCommit | null
  labwares: Record<string, Labware>
  equipments: Record<string, Equipment>
  placements: EventEditorPlacement[]
  focusPlacementId: string | null
  selection: WellSelection | null
  events: PlateEvent[]
  methodInstances?:import('../types/protocolLibrary').ProtocolMethodInstance[]
  tipState: TipState
  preview: EventEditorPreview | null
  /**
   * L2-SUITE-A-uifix2 A: the resolved-labware offer of the turn whose events
   * were MOST RECENTLY COMMITTED (the just-accepted arm). A committed event
   * that carries wells but no explicit labware reference (the compiled
   * add_material) cannot attribute itself — the offer the pipeline bound it
   * against is not in the record. So the deck's event-well index reads this
   * binding for the committed arm.
   *
   * L2-SUITE-A-uifix2-fix1 [D1]: the binding is PER-BATCH (keyed by eventId),
   * not one offer applied to every committed event. A second accepted turn
   * used to OVERWRITE the single top-level field and re-route (or erase) the
   * first turn's footprints — the exact failure the pre-fix comment claimed
   * was prevented. Each committed event now carries the offer recordId that
   * was live when ITS batch was staged (`commit_preview` merges
   * `committedBindingForPreview` into the running map, never resetting the
   * map); a later turn commits a NEW batch over the old one without touching
   * the earlier binding. Cleared only on a deck load (the offer is not a
   * record field — the accepted-then-reloaded arm rides defect 5 / the
   * deck-variant item). NOT part of the undo/redo snapshot (turn-scoped, not
   * a deck mutation the user can undo).
   *
   * OPTIONAL (house state-field pattern): older reducer snapshots / test
   * state literals predate the field, so absent means "no committed event is
   * bound to an offer" — read it as `state.committedOfferByEvent ?? {}`.
   *
   * L2-SUITE-A-uifix2 FIX4 (advc2 cycle-2, defect 2): a map ENTRY may also be
   * an EXPLICIT null (the legacy /pre-fix sentinel — the old capture wrote
   * `null` for BOTH zero and multiple offers). eventWellIndex classifies an
   * explicit null as AMBIGUOUS (the placed-vessel fallback is FORBIDDEN —
   * never guess); only an ABSENT entry is "no offer" (the fallback allowed).
   * The current capture never writes null — it writes the recordId for the
   * single-offer case and NOTHING for the zero-offer case — so the binding
   * map and the marker map cannot drift.
   */
  committedOfferByEvent?: Record<string, string | null>
  /**
   * L2-SUITE-A-uifix2 FIX3 (advc1 defect 3): the per-batch AMBIGUOUS-OFFER
   * marker, keyed by eventId — true when THAT event's batch offered MORE
   * THAN ONE distinct vessel. `committedOfferByEvent` is tri-state: a
   * recordId = the batch's single offer, an absent entry = the batch
   * carried no offer (the deck's placed-vessel fallback is allowed), and
   * this marker = the batch was genuinely ambiguous (the fallback is
   * FORBIDDEN — the placed-vessel guess is exactly what the never-guess
   * note at eventWellIndex.ts forbids). Captured at the same instant as
   * `committedOfferByEvent` (commit time, when the batch's resolvedLabwares
   * are still visible) and cleared with it. Same optionality contract.
   */
  committedOfferAmbiguousByEvent?: Record<string, boolean>
  graphLemurSource: EventEditorGraphLemurSource | null
  fixIt: FixItState
  /**
   * Phase 3 single-plate workflow rail draft state, keyed by placementId
   * so the rail survives well-selection changes and focus-view toggles.
   * The sidecar tracks well groups, notes, and readout intent.
   */
  plateRail: Record<string, PlateRailDraft>
  /** Undo/redo stacks, maintained by the withEditorHistory reducer wrapper. */
  history: EditorHistory
}

/**
 * Deck setup (platform + variant + vocab pack) is a START-OF-RUN decision: it
 * defines the slot space, so changing it mid-run would invalidate every
 * placement. Once the run declares its deck (method load) or the editor holds
 * any deck content, the trio is fixed. Tool + tip stay in-run controls.
 */
export function isDeckSetupLocked(state: EventEditorState): boolean {
  return (
    state.runDeck !== null ||
    (state.placements?.length ?? 0) > 0 ||
    (state.events?.length ?? 0) > 0
  )
}

export function addMaterialRefDetails(ref: Ref): Pick<
  AddMaterialDetails,
  | 'material_ref'
  | 'material_spec_ref'
  | 'aliquot_ref'
  | 'material_instance_ref'
  | 'vendor_product_ref'
> {
  if (ref.kind === 'ontology') {
    return { material_ref: ref }
  }
  if (ref.type === 'material-spec') {
    return { material_spec_ref: ref }
  }
  if (ref.type === 'aliquot') {
    return { aliquot_ref: ref }
  }
  if (ref.type === 'material-instance') {
    return { material_instance_ref: ref }
  }
  if (ref.type === 'vendor-product') {
    return { vendor_product_ref: ref }
  }
  return { material_ref: ref }
}

export type EventEditorAction =
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load_start' }
  | { type: 'load_error'; error: string }
  | { type: 'load_graph_missing'; eventGraphId: string }
  | { type: 'load_success'; platforms: PlatformManifest[]; initialPlatformId?: string }
  | {
      type: 'load_event_graph_success'
      preservePreview?: boolean
      methodInstances?:import('../types/protocolLibrary').ProtocolMethodInstance[]
      eventGraphId: string
      runId: string | null
      events: PlateEvent[]
      labwares: Record<string, Labware>
      equipments: Record<string, Equipment>
      placements: EventEditorPlacement[]
    }
  | { type: 'set_platform'; platformId: string }
  | { type: 'set_variant'; variantId: string }
  | { type: 'set_vocab'; vocabPackId: string }
  | { type: 'set_tool'; toolTypeId: string | null; assistPipetteId: string | null }
  | { type: 'set_run'; runId: string | null }
  | { type: 'set_run_deck'; deck: RunDeckMemory | null }
  | { type: 'hydrate_history'; history: EditorHistory }
  | {
      type: 'place_new_labware'
      labware: Labware
      location: PlacementLocation
      orientation: LabwareOrientation
    }
  | { type: 'place_equipment'; equipment: Equipment; location: PlacementLocation; orientation: LabwareOrientation }
  | { type: 'update_equipment_settings'; equipmentId: string; settings: Record<string, unknown> }
  | {
      type: 'move_placement'
      placementId: string
      location: PlacementLocation
      orientation: LabwareOrientation
      // If location is a slot, displace any existing occupant to the lawn.
      displaceTo?: { xMm: number; yMm: number }
    }
  | { type: 'remove_placement'; placementId: string }
  | { type: 'rename_labware'; labwareId: string; name: string }
  | { type: 'set_focus'; placementId: string | null }
  | { type: 'set_selection'; selection: WellSelection | null }
  | { type: 'saved_edit'; graphId:string; before:PlateEvent[]; events:PlateEvent[] }
  | { type: 'link_plan'; before: PlateEvent; event: PlateEvent }
  | { type: 'append_event'; event: PlateEvent }
  | { type: 'set_tip'; tipState: TipState }
  | { type: 'dispense_commit'; destLabwareId: string; destWells: WellId[] }
  | { type: 'set_inspection'; inspection:ProtocolReplayProjection }
  | { type: 'clear_inspection'; scopeKey:string }
  | { type: 'set_preview'; preview: EventEditorPreview }
  | { type: 'clear_preview' }
  | { type: 'set_graph_lemur_source'; source: EventEditorGraphLemurSource | null }
  | { type: 'commit_preview'; previewEvents?: PlateEvent[]; eventGraphId?: string; eventGraphCommit?: SavedEventGraphCommit }
  | { type: 'open_fixit'; seed: FixItSeed }
  | { type: 'open_fixit_without_seed' }
  | { type: 'close_fixit' }
  | { type: 'append_fixit_chat'; message: FixItChatMessage }
  | { type: 'update_last_fixit_assistant'; content: string; reasoning?: string }
  | { type: 'append_last_fixit_reasoning'; delta: string }
  | { type: 'set_fixit_streaming'; streaming: boolean }
  | { type: 'set_fixit_spec'; spec: FixItSpec }
  | { type: 'edit_fixit_spec'; specYaml: string; fixtureYaml: string }
  | { type: 'clear_fixit_spec' }
  | { type: 'continue_fixit_feedback' }
  | { type: 'restore_fixit_session'; snapshot: FixItSessionSnapshot }
  | { type: 'set_fixit_stage'; stage: FixItStage; error?: string | null }
  | { type: 'set_fixit_apply_result'; result: FixItApplyResult }
  | { type: 'set_fixit_apply_stage'; applyStage: FixItApplyStage | null }
  | { type: 'append_fixit_apply_progress'; entry: Omit<FixItApplyProgressEntry, 'ts'> }
  | { type: 'append_fixit_apply_reasoning'; delta: string }
  | { type: 'append_fixit_apply_reasoning'; delta: string }
  | { type: 'request_retry_prompt'; prompt: string }
  | { type: 'consume_retry_prompt' }
  | { type: 'update_plate_rail'; placementId: string; patch: PlateRailPatch }

type Action = EventEditorAction

const DEFAULT_PLATFORM_ID = 'manual'

const initialState: EventEditorState = {
  loadState: 'idle',
  loadError: null,
  missingGraphId: null,
  platforms: [],
  platformId: DEFAULT_PLATFORM_ID,
  variantId: '',
  vocabPackId: 'liquid-handling/v1',
  toolTypeId: null,
  assistPipetteId: null,
  runId: null,
  runDeck: null,
  eventGraphId: null,
  eventGraphSave: null,
  labwares: {},
  equipments: {},
  placements: [],
  focusPlacementId: null,
  selection: null,
  events: [],
  tipState: { kind: 'empty' },
  preview: null,
  inspection:null,
  committedOfferByEvent: {},
  committedOfferAmbiguousByEvent: {},
  graphLemurSource: null,
  fixIt: {
    isOpen: false,
    seed: null,
    chat: [],
    streaming: false,
    stage: 'chatting',
    error: null,
    spec: null,
    applyStage: null,
    applyProgress: [],
    applyReasoning: '',
    applyResult: null,
    fixHistory: [],
    pendingRetryPrompt: null,
  },
  plateRail: {},
  history: EMPTY_HISTORY,
}

function pickDefaultsForPlatform(
  platforms: PlatformManifest[],
  platformId: string,
): { variantId: string; vocabPackId: string; toolTypeId: string | null } {
  const manifest = getPlatformManifest(platforms, platformId)
  const variantId = defaultVariantForPlatform(platforms, platformId)
  const vocabPackId = manifest?.allowedVocabIds[0] ?? 'liquid-handling/v1'
  const toolTypeId = manifest?.toolTypeIds[0] ?? null
  return { variantId, vocabPackId, toolTypeId }
}

let placementIdCounter = 0
function nextPlacementId(): string {
  placementIdCounter += 1
  return `pl-${Date.now().toString(36)}-${placementIdCounter.toString(36)}`
}

/**
 * Pull the `title:` field out of a YAML spec without instantiating a full
 * YAML parser inside the reducer. Good enough for synthesized specs which
 * always emit `title:` on its own line; returns null otherwise.
 */
function extractYamlTitle(yamlText: string): string | null {
  const match = yamlText.match(/^title:\s*(.+?)\s*$/m)
  if (!match) return null
  const raw = match[1]!
  return raw.replace(/^['"]|['"]$/g, '')
}

function isSameFixItThread(current: FixItSeed | null, next: FixItSeed): boolean {
  if (!current) return false
  if (current.fixItSessionId === next.fixItSessionId) return true
  return current.prompt.trim() === next.prompt.trim()
    && current.deckContext.platformId === next.deckContext.platformId
    && current.deckContext.variantId === next.deckContext.variantId
}

const FIXIT_APPLY_CONTEXT_PREFIX = 'Apply attempt context:'

function appendApplyContextMessage(
  chat: FixItChatMessage[],
  result: FixItApplyResult | null,
): FixItChatMessage[] {
  if (!result) return chat
  const last = chat[chat.length - 1]
  if (last?.role === 'assistant' && last.content.startsWith(FIXIT_APPLY_CONTEXT_PREFIX)) {
    return chat
  }
  const critic = result.critic
  const lines = [
    FIXIT_APPLY_CONTEXT_PREFIX,
    `Status: ${result.status}`,
    result.commit ? `Commit: ${result.commit}` : null,
    result.message ? `Message: ${result.message}` : null,
    critic ? `Critic verdict: ${critic.verdict}` : null,
    critic?.criteriaFailed.length
      ? `Failed criteria: ${critic.criteriaFailed.join(' | ')}`
      : null,
    result.touchedFiles.length
      ? `Touched files: ${result.touchedFiles.join(', ')}`
      : null,
  ].filter((line): line is string => Boolean(line))
  return [...chat, { role: 'assistant', content: lines.join('\n') }]
}

function findPlacementAtSlot(
  placements: EventEditorPlacement[],
  slotId: string,
): EventEditorPlacement | null {
  return placements.find((p) => p.location.kind === 'slot' && p.location.slotId === slotId) ?? null
}

function isSinglePlateSlotLocation(location: PlacementLocation): boolean {
  return location.kind === 'slot' && location.slotId === 'PLATE'
}

function omitKey<V>(record: Record<string, V>, key: string): Record<string, V> {
  if (!(key in record)) return record
  const next = { ...record }
  delete next[key]
  return next
}

function normalizePreviewPlacementLocations(
  state: EventEditorState,
  preview: EventEditorPreview,
): EventEditorPreview {
  const variant = getVariantManifest(state.platforms, state.platformId, state.variantId)
  if (!variant || variant.surface || variant.sideLawn) return preview

  const occupiedSlots = new Set(
    state.placements.flatMap((p) => (p.location.kind === 'slot' ? [p.location.slotId] : [])),
  )
  const nextSlot = (): string | null => {
    const slot = variant.slots.find((entry) => (
      entry.kind !== 'trash'
      && entry.kind !== 'special'
      && entry.reachable !== false
      && !occupiedSlots.has(entry.id)
    ))
    if (!slot) return null
    occupiedSlots.add(slot.id)
    return slot.id
  }

  let changed = false
  const previewPlacements = preview.previewPlacements.map((placement) => {
    if (placement.location.kind !== 'lawn') return placement
    // Lawn-only bench equipment must never be promoted onto an automation slot.
    const labware = preview.previewLabwares[placement.labwareId] ?? state.labwares[placement.labwareId]
    if (labware && isLawnOnlyLabwareType(labware.labwareType)) return placement
    const slotId = nextSlot()
    if (!slotId) return placement
    changed = true
    return { ...placement, location: { kind: 'slot' as const, slotId } }
  })

  return changed ? { ...preview, previewPlacements } : preview
}

/** L2-SUITE-A-uifix2 FIX3 (advc1 defect 3) + FIX4 (advc2 cycle-2, defects
 *  1-2): the per-batch offer capture for the events of ONE preview — the
 *  TRI-STATE, with ONE representation per fact (the binding map and the
 *  marker map cannot drift — this capture is the ONLY producer of both):
 *    - the batch's SINGLE distinct vessel -> binding[ev] = that recordId;
 *    - NO vessel (zero offers)            -> NO binding entry AND no marker
 *      (absent = no offer: the placed-vessel fallback is ALLOWED). FIX4: the
 *      legacy `binding[ev] = null` sentinel is GONE — the old shape wrote
 *      null for BOTH zero and multiple offers, and the index now classifies
 *      an explicit null as AMBIGUOUS, so writing it for the zero case would
 *      have forbidden the D2 fallback.
 *    - MORE THAN ONE distinct vessel      -> NO binding entry AND
 *      ambiguous[ev] = true (the explicit ambiguous marker: the batch's
 *      target is genuinely ambiguous, so the placed-vessel fallback is
 *      FORBIDDEN — never guess; the batch's real target may be a vessel
 *      that is not even placed yet). FIX4: the legacy `binding[ev] = null`
 *      written alongside the marker is GONE — the marker ALONE carries the
 *      ambiguity.
 *  Both maps ride the committed events (merged into the running state maps
 *  at commit time), so a later turn cannot re-route (or erase) them. */
function committedOfferCapturesForPreview(
  events: PlateEvent[],
  preview: {
    resolvedLabwares?: AiResolvedLabware[]
    /** L2-P1-PLACE-AND-MINT-1 u3wellfix [D1/AC3]: the preview's labware map —
     *  needed to resolve a single definition offer to the PLACEMENT identity
     *  it places (the same resolvePlacementIdentity the staged arm uses), so
     *  the committed binding and the tile key are ONE key. */
    previewLabwares?: Record<string, Labware>
  },
): { binding: Record<string, string>; ambiguous: Record<string, boolean> } {
  const ids = (preview.resolvedLabwares ?? [])
    .map((offer) => offer.recordId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
  const distinct = new Set(ids)
  const isAmbiguous = distinct.size > 1
  const binding: Record<string, string> = {}
  const ambiguous: Record<string, boolean> = {}
  for (const event of events) {
    // Single-offer case ONLY writes a binding entry (the recordId). The
    // zero-offer case writes NOTHING (absent = no offer) and the
    // multi-offer case writes ONLY the marker — never a null sentinel, so
    // the two maps describe the same fact and cannot disagree.
    if (!isAmbiguous && distinct.size === 1) {
      // L2-P1-PLACE-AND-MINT-1 u3wellfix [D1/AC3]: the binding value is the
      // PLACEMENT identity of the offered vessel when EXACTLY ONE
      // previewLabwares entry carries its sourceRecordId (a definition offer
      // re-keyed its labware to its own placement identity — u2), so the
      // committed arm and the staged arm attribute to the SAME key the deck
      // tile reads. Zero-or-many matches keep the recordId (the pre-u3wellfix
      // value) — never guess. Vessel offers are the identity map
      // (labwareId === recordId), so their bindings are byte-identical.
      // The value rides per-batch — a later rebuild must not re-route
      // earlier events (uifix2-fix1 D1 contract, kept).
      binding[event.eventId] = resolvePlacementIdentity(
        ids[0] as string,
        preview.previewLabwares ?? {},
      )
    }
    if (isAmbiguous) ambiguous[event.eventId] = true
  }
  return { binding, ambiguous }
}

/** L2-SUITE-A-uifix2-fix1 [D1]: merge a per-batch committed offer binding
 *  INTO the running state binding, keeping each event's OWN entry. A new
 *  batch's events are bound to the offer live when THAT batch was staged; an
 *  earlier turn's events keep the binding captured when THEY were staged —
 *  a later turn neither re-routes nor erases them. */
function mergeCommittedOfferBinding(
  prev: Record<string, string | null>,
  added: Record<string, string | null>,
): Record<string, string | null> {
  const next: Record<string, string | null> = { ...prev }
  for (const [eventId, recordId] of Object.entries(added)) next[eventId] = recordId
  return next
}

/** danglingplan: strict NOT_FOUND test for a 404 record read (ApiError message is `<code>: <msg>`, e.g.
 *  `NOT_FOUND: Record not found: <id>`); anything else is a genuine failure. */
export function isGraphNotFound(message: string): boolean {
  return /\bNOT_FOUND\b/.test(message) || /\bRecord not found:/.test(message) || /\b404\b/.test(message)
}

function reducer(state: EventEditorState, action: Action): EventEditorState {
  switch (action.type) {
    case 'load_start':
      return { ...state, loadState: 'loading', loadError: null, missingGraphId: null }
    case 'load_error':
      return { ...state, loadState: 'error', loadError: action.error, missingGraphId: null }
    case 'load_graph_missing':
      // A 404 on the graph id is a stale pointer, not a transport failure: name the
      // missing graph instead of painting the red load_error splash.
      return { ...state, loadState: 'missing', loadError: null, missingGraphId: action.eventGraphId }
    case 'load_success': {
      const platforms = action.platforms
      const fallbackPlatformId =
        platforms.find((p) => p.id === DEFAULT_PLATFORM_ID)?.id ?? platforms[0]?.id ?? DEFAULT_PLATFORM_ID
      const platformId = state.runDeck?.platformId ?? action.initialPlatformId ?? fallbackPlatformId
      const defaults = pickDefaultsForPlatform(platforms, platformId)
      return {
        ...state,
        loadState: 'ready',
        loadError: null,
        missingGraphId: null,
        platforms,
        platformId,
        variantId: state.runDeck?.variantId ?? defaults.variantId,
        vocabPackId: defaults.vocabPackId,
        toolTypeId: defaults.toolTypeId,
        assistPipetteId: null,
      }
    }
    case 'load_event_graph_success':
      return {
        ...state,
        loadError: null,
        eventGraphId: action.eventGraphId,
        eventGraphSave: null,
        runId: action.runId,
        events: action.events,
        methodInstances: action.methodInstances??[],
        labwares: action.labwares,
        equipments: action.equipments,
        placements: action.placements,
        focusPlacementId: null,
        selection: null,
        preview: action.preservePreview?state.preview:null,
        // L2-SUITE-A-uifix2 A: a fresh deck load has no offer binding (the
        // offer is not a record field) — the accepted-then-reloaded arm rides
        // defect 5 / the deck-variant item, so the per-batch binding is
        // cleared (a different graph's events are not bound to a stale offer).
        // L2-SUITE-A-uifix2 FIX3 (advc1 defect 3): the ambiguous marker is
        // part of the same per-batch capture — cleared with it.
        committedOfferByEvent: {},
        committedOfferAmbiguousByEvent: {},
        graphLemurSource: null,
        tipState: { kind: 'empty' },
      }
    case 'set_platform': {
      if (action.platformId === state.platformId) return state
      const defaults = pickDefaultsForPlatform(state.platforms, action.platformId)
      // Switching platforms wipes placements — slot IDs aren't comparable across decks.
      return {
        ...state,
        platformId: action.platformId,
        variantId: defaults.variantId,
        vocabPackId: defaults.vocabPackId,
        toolTypeId: defaults.toolTypeId,
        assistPipetteId: null,
        labwares: {},
        placements: [],
        focusPlacementId: null,
        selection: null,
        events: [],
        tipState: { kind: 'empty' },
        preview: null,
        graphLemurSource: null,
        fixIt: {
          isOpen: false,
          seed: null,
          chat: [],
          streaming: false,
          stage: 'chatting',
          error: null,
          spec: null,
          applyStage: null,
          applyProgress: [],
          applyReasoning: '',
          applyResult: null,
          fixHistory: [],
          pendingRetryPrompt: null,
        },
        plateRail: {},
      }
    }
    case 'set_variant':
      // Variant change keeps labwares but drops slot placements that no longer exist.
      // We don't know the new variant's slots here, so the DeckStage will reconcile —
      // for now, keep placements; orphaned ones simply won't render.
      return { ...state, variantId: action.variantId }
    case 'set_vocab':
      return { ...state, vocabPackId: action.vocabPackId }
    case 'set_tool':
      return {
        ...state,
        toolTypeId: action.toolTypeId,
        assistPipetteId: action.assistPipetteId,
      }
    case 'set_run':
      return { ...state, runId: action.runId }
    case 'hydrate_history':
      // Restore a persisted undo/redo stack after a reload. The wrapper leaves
      // this through (not undoable, not a reset), so the field is adopted as-is.
      return { ...state, history: action.history }
    case 'set_run_deck': {
      const defaults = action.deck ? pickDefaultsForPlatform(state.platforms, action.deck.platformId) : null
      return {
        ...state,
        runDeck: action.deck,
        ...(action.deck
          ? {
              platformId: action.deck.platformId,
              variantId: action.deck.variantId,
              ...(defaults ? { vocabPackId: defaults.vocabPackId, toolTypeId: defaults.toolTypeId } : {}),
            }
          : {}),
      }
    }
    case 'place_new_labware': {
      const labware = assignVisibleLabwareHandle(action.labware, Object.values(state.labwares))
      const placement: EventEditorPlacement = {
        placementId: nextPlacementId(),
        labwareId: labware.labwareId,
        location: action.location,
        orientation: action.orientation,
      }
      // If dropping onto an occupied slot, displace the existing occupant to the lawn.
      let placements = state.placements
      let plateRail = state.plateRail
      const singlePlateSlot = isSinglePlateSlotLocation(action.location)
      if (singlePlateSlot) {
        const displaced = placements.filter((p) => isSinglePlateSlotLocation(p.location))
        placements = placements.filter((p) => !isSinglePlateSlotLocation(p.location))
        for (const p of displaced) plateRail = omitKey(plateRail, p.placementId)
      } else if (action.location.kind === 'slot') {
        const existing = findPlacementAtSlot(placements, action.location.slotId)
        if (existing) {
          placements = placements.map((p) =>
            p.placementId === existing.placementId
              ? { ...p, location: { kind: 'lawn', xMm: 20, yMm: 20 } }
              : p,
          )
        }
      }
      return {
        ...state,
        labwares: { ...state.labwares, [labware.labwareId]: labware },
        placements: [...placements, placement],
        plateRail,
        ...(singlePlateSlot ? { focusPlacementId: placement.placementId } : {}),
      }
    }
    case 'place_equipment': {
      const placement: EventEditorPlacement = {
        placementId: nextPlacementId(),
        entityKind: 'equipment',
        equipmentId: action.equipment.equipmentId,
        labwareId: action.equipment.equipmentId,
        location: action.location,
        orientation: action.orientation,
      }
      return {
        ...state,
        equipments: { ...state.equipments, [action.equipment.equipmentId]: action.equipment },
        placements: [...state.placements, placement],
      }
    }
    case 'update_equipment_settings': {
      const current = state.equipments[action.equipmentId]
      if (!current) return state
      return {
        ...state,
        equipments: {
          ...state.equipments,
          [action.equipmentId]: { ...current, settings: action.settings },
        },
      }
    }
    case 'move_placement': {
      const moving = state.placements.find((p) => p.placementId === action.placementId)
      if (!moving) return state
      let placements = state.placements

      if (action.location.kind === 'slot') {
        const occupant = findPlacementAtSlot(placements, action.location.slotId)
        if (occupant && occupant.placementId !== action.placementId) {
          // Swap: occupant goes to displaceTo (lawn) or to moving's previous slot if it was a slot.
          const occupantNextLocation: PlacementLocation =
            moving.location.kind === 'slot'
              ? { kind: 'slot', slotId: moving.location.slotId }
              : action.displaceTo
                ? { kind: 'lawn', xMm: action.displaceTo.xMm, yMm: action.displaceTo.yMm }
                : { kind: 'lawn', xMm: 20, yMm: 20 }
          placements = placements.map((p) =>
            p.placementId === occupant.placementId
              ? { ...p, location: occupantNextLocation }
              : p,
          )
        }
      }
      placements = placements.map((p) =>
        p.placementId === action.placementId
          ? { ...p, location: action.location, orientation: action.orientation }
          : p,
      )
      return { ...state, placements }
    }
    case 'remove_placement': {
      const target = state.placements.find((p) => p.placementId === action.placementId)
      if (!target) return state
      const placements = state.placements.filter((p) => p.placementId !== action.placementId)
      const stillReferenced = placements.some((p) => p.labwareId === target.labwareId)
      const labwares = { ...state.labwares }
      if (!stillReferenced) delete labwares[target.labwareId]
      const focusPlacementId = state.focusPlacementId === action.placementId ? null : state.focusPlacementId
      const plateRail = omitKey(state.plateRail, action.placementId)
      return { ...state, placements, labwares, focusPlacementId, plateRail }
    }
    case 'rename_labware': {
      const target = state.labwares[action.labwareId]
      const name = action.name.trim()
      // Ignore no-op / empty renames; the label is just a display handle, so an
      // unknown id or a blank string leaves the existing name untouched.
      if (!target || !name || name === target.name) return state
      // Duplicate names break the AI's labware-ref repair (it requires a
      // unique name match), so reject them here too — the rename UI shows
      // the error; this guard is defense in depth.
      if (findLabwareNameConflict(name, Object.values(visibleLabwares(state.labwares)), action.labwareId)) return state
      return {
        ...state,
        labwares: { ...state.labwares, [action.labwareId]: { ...target, name } },
      }
    }
    case 'set_focus': {
      // Drop selection when focus changes — selection is labware-scoped and a
      // different focus means a different (or no) labware.
      const focusedPlacement = action.placementId
        ? state.placements.find((p) => p.placementId === action.placementId)
        : null
      const focusedLabwareId = focusedPlacement?.labwareId ?? null
      const keepSelection =
        state.selection !== null &&
        focusedLabwareId !== null &&
        state.selection.labwareId === focusedLabwareId
      return {
        ...state,
        focusPlacementId: action.placementId,
        selection: keepSelection ? state.selection : null,
      }
    }
    case 'set_selection':
      return { ...state, selection: action.selection }
    case 'saved_edit':
      if (state.eventGraphId!==action.graphId || state.events!==action.before) return state
      return {...state, events:action.events, savedEditEvents:action.events, eventGraphSave:null}
    case 'link_plan':
      if (!state.events.includes(action.before) || action.before.eventId !== action.event.eventId) return state
      return {...state, events:state.events.map(e => e === action.before ? action.event : e)}
    case 'append_event':
      return { ...state, events: [...state.events, action.event] }
    case 'set_tip':
      return { ...state, tipState: action.tipState }
    case 'dispense_commit': {
      const tip = state.tipState
      if (tip.kind !== 'loaded') return state
      const transferEvent: PlateEvent = {
        eventId: generateEventId(),
        event_type: 'transfer',
        details: {
          source_labwareId: tip.sourceLabwareId,
          source_wells: tip.sourceWells,
          dest_labwareId: action.destLabwareId,
          dest_wells: action.destWells,
          volume: { value: tip.volume_uL, unit: 'uL' },
        },
      }
      return {
        ...state,
        events: [...state.events, transferEvent],
        tipState: { kind: 'empty' },
      }
    }
    case 'set_inspection': return {...state,inspection:action.inspection}
    case 'clear_inspection': return state.inspection?.scopeKey===action.scopeKey?{...state,inspection:null}:state
    case 'set_preview': {
      const normalizedPreview = normalizePreviewPlacementLocations(state, action.preview)
      const preview = {
        ...normalizedPreview,
        previewLabwares: assignVisibleLabwareHandles(normalizedPreview.previewLabwares, Object.values(state.labwares)),
      }
      // Replace any existing preview — a fresh draft supersedes the old one.
      // If the user was drilled into a labware that belonged to the *previous*
      // preview, drop the focus so the stale ghost doesn't render orphaned.
      const droppedFocus =
        state.preview != null
        && state.focusPlacementId != null
        && state.preview.previewPlacements.some((p) => p.placementId === state.focusPlacementId)
          && !preview.previewPlacements.some((p) => p.placementId === state.focusPlacementId)
      return {
        ...state,
        preview,
        // L2-SUITE-A-uifix2-fix1 [D1]: a fresh draft does NOT touch the
        // committed per-batch binding. The committed events from the prior
        // turn keep the offer captured when THEY were staged (the pre-fix code
        // cleared the single global field here, which ERASED the prior turn's
        // footprints the moment a new draft was staged — half of the D1
        // re-route/erase defect). The new preview's own events are attributed
        // via the staged arm (preview.resolvedLabwares), independent of the
        // committed binding.
        ...(droppedFocus ? { focusPlacementId: null, selection: null } : {}),
      }
    }
    case 'set_graph_lemur_source':
      return { ...state, graphLemurSource: action.source }
    case 'clear_preview': {
      // If the user was drilled into a ghost labware, leave focus mode —
      // otherwise LabwareFocus would render an empty pane.
      const focusedOnPreview =
        state.focusPlacementId != null
        && state.preview != null
        && state.preview.previewPlacements.some((p) => p.placementId === state.focusPlacementId)
      return {
        ...state,
        preview: null,
        ...(focusedOnPreview ? { focusPlacementId: null, selection: null } : {}),
      }
    }
    case 'commit_preview': {
      const preview = state.preview
      if (!preview) return state
      // After commit, preview placements live in state.placements under the
      // same placementIds, so focus stays valid without further fixup.
      const committedEvents = action.previewEvents ?? preview.previewEvents
      // L2-SUITE-A-uifix2 A: the just-accepted arm. The committed events from
      // this preview keep the offer binding that was LIVE when they were
      // staged (the preview's OWN resolvedLabwares) so the deck's event-well
      // index can attribute a well-bearing-but-unbound event (the compiled
      // add_material) to the vessel the pipeline bound it against. NOT
      // persisted — a reloaded deck has no binding (the accepted-then-reloaded
      // arm rides defect 5 / the deck-variant item).
      // L2-SUITE-A-uifix2-fix1 [D1]: the binding is PER-BATCH (keyed by
      // eventId) and MERGED into the running map — each committed event is
      // bound to the single-vessel offer of ITS OWN batch (this preview). An
      // earlier turn's events keep the binding captured when THEY were staged,
      // so this turn neither re-routes them onto this turn's vessel nor erases
      // them (the pre-fix single top-level field OVERWROTE the binding on every
      // commit and applied it to ALL committed events — the exact re-route the
      // pre-fix comment claimed was prevented).
      // L2-SUITE-A-uifix2 FIX3 (advc1 defect 3) + FIX4 (advc2 cycle-2): the
      // capture is TRI-STATE with ONE representation per fact — a batch that
      // offered MORE THAN ONE distinct vessel is genuinely ambiguous, so its
      // events carry ONLY the ambiguous marker (the deck's placed-vessel
      // fallback must NOT guess their target — it may be a vessel that is
      // not even placed yet); a zero-offer batch writes NO binding entry
      // (absent = no offer: the fallback stays allowed); the marker rides
      // the batch, merged like the binding.
      const { binding: committedBinding, ambiguous: committedAmbiguous } =
        committedOfferCapturesForPreview(committedEvents, preview)
      return {
        ...state,
        labwares: { ...state.labwares, ...preview.previewLabwares },
        equipments: { ...state.equipments, ...(preview.previewEquipments ?? {}) },
        placements: [...state.placements, ...preview.previewPlacements],
        events: [...state.events, ...committedEvents],
        eventGraphId: action.eventGraphId ?? state.eventGraphId,
        eventGraphSave: action.eventGraphCommit ?? state.eventGraphSave,
        preview: null,
        committedOfferByEvent: mergeCommittedOfferBinding(
          state.committedOfferByEvent ?? {},
          committedBinding,
        ),
        // Per-event merge, keeping each event's OWN marker (an earlier
        // turn's ambiguity is never erased by a later commit — the same
        // per-batch discipline as the binding).
        committedOfferAmbiguousByEvent: {
          ...(state.committedOfferAmbiguousByEvent ?? {}),
          ...committedAmbiguous,
        },
      }
    }
    case 'open_fixit': {
      // Reopening the exact same seed should restore the panel. Reopening a
      // retry of the same prompt/platform should keep the repair conversation
      // but refresh the seed so new pass outputs are available to the AI.
      const sameSeed = isSameFixItThread(state.fixIt.seed, action.seed)
      const reopenedRetryAfterDone =
        sameSeed
        && state.fixIt.seed?.fixItSessionId !== action.seed.fixItSessionId
        && state.fixIt.stage === 'done'
      return {
        ...state,
        fixIt: {
          isOpen: true,
          seed: action.seed,
          chat: sameSeed
            ? reopenedRetryAfterDone
              ? appendApplyContextMessage(state.fixIt.chat, state.fixIt.applyResult)
              : state.fixIt.chat
            : [],
          streaming: false,
          stage: sameSeed && !reopenedRetryAfterDone ? state.fixIt.stage : 'chatting',
          error: sameSeed ? state.fixIt.error : null,
          spec: sameSeed ? state.fixIt.spec : null,
          applyStage: sameSeed ? state.fixIt.applyStage : null,
          applyProgress: sameSeed ? state.fixIt.applyProgress : [],
          applyReasoning: sameSeed ? state.fixIt.applyReasoning : '',
          applyResult: sameSeed ? state.fixIt.applyResult : null,
          fixHistory: sameSeed ? state.fixIt.fixHistory : [],
          pendingRetryPrompt: sameSeed ? state.fixIt.pendingRetryPrompt : null,
        },
      }
    }
    case 'open_fixit_without_seed':
      // Reopening the panel without a fresh seed — used by the floating
      // launcher button after a page refresh so the user can view running
      // jobs and restore a session from a job card.
      return {
        ...state,
        fixIt: { ...state.fixIt, isOpen: true },
      }
    case 'close_fixit':
      // Keep seed + chat + spec around so reopening the same session
      // restores it; a new seed will clear them via `open_fixit` above.
      return {
        ...state,
        fixIt: { ...state.fixIt, isOpen: false, streaming: false },
      }
    case 'append_fixit_chat':
      return {
        ...state,
        fixIt: { ...state.fixIt, chat: [...state.fixIt.chat, action.message] },
      }
    case 'update_last_fixit_assistant': {
      const chat = state.fixIt.chat
      const last = chat[chat.length - 1]
      if (!last || last.role !== 'assistant') return state
      const next = chat.slice(0, -1).concat({
        role: 'assistant',
        content: action.content,
        reasoning: action.reasoning !== undefined ? action.reasoning : last.reasoning,
      })
      return { ...state, fixIt: { ...state.fixIt, chat: next } }
    }
    case 'append_last_fixit_reasoning': {
      const chat = state.fixIt.chat
      const last = chat[chat.length - 1]
      if (!last || last.role !== 'assistant') return state
      const currentReasoning = last.reasoning ?? ''
      const next = chat.slice(0, -1).concat({
        ...last,
        reasoning: currentReasoning + action.delta,
      })
      return { ...state, fixIt: { ...state.fixIt, chat: next } }
    }
    case 'set_fixit_streaming':
      return { ...state, fixIt: { ...state.fixIt, streaming: action.streaming } }
    case 'set_fixit_spec':
      return {
        ...state,
        fixIt: { ...state.fixIt, spec: action.spec, stage: 'spec-ready', error: null },
      }
    case 'edit_fixit_spec': {
      if (!state.fixIt.spec) return state
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          spec: {
            ...state.fixIt.spec,
            specYaml: action.specYaml,
            fixtureYaml: action.fixtureYaml,
          },
        },
      }
    }
    case 'clear_fixit_spec':
      return {
        ...state,
        fixIt: { ...state.fixIt, spec: null, stage: 'chatting', error: null, applyResult: null },
      }
    case 'continue_fixit_feedback':
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          chat: appendApplyContextMessage(state.fixIt.chat, state.fixIt.applyResult),
          stage: 'chatting',
          error: null,
          streaming: false,
        },
      }
    case 'restore_fixit_session':
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          ...action.snapshot,
          isOpen: true,
          streaming: false,
        },
      }
    case 'set_fixit_stage':
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          stage: action.stage,
          error: action.error !== undefined ? action.error : state.fixIt.error,
          ...(action.stage === 'applying' ? { applyProgress: [], applyReasoning: '' } : {}),
        },
      }
    case 'set_fixit_apply_result': {
      const specId = state.fixIt.spec?.specId ?? '(no-spec)'
      const title = extractYamlTitle(state.fixIt.spec?.specYaml ?? '') ?? specId
      const historyEntry: FixItHistoryEntry = {
        specId,
        title,
        status: action.result.status,
        ts: new Date().toISOString(),
        ...(action.result.commit ? { commit: action.result.commit } : {}),
        ...(action.result.critic?.verdict
          ? { criticVerdict: action.result.critic.verdict }
          : {}),
      }
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          applyResult: action.result,
          stage: action.result.status === 'applied' ? 'done' : 'failed',
          applyStage: null,
          fixHistory: [...state.fixIt.fixHistory, historyEntry],
        },
      }
    }
    case 'set_fixit_apply_stage':
      return { ...state, fixIt: { ...state.fixIt, applyStage: action.applyStage } }
    case 'append_fixit_apply_progress':
      return {
        ...state,
        fixIt: {
          ...state.fixIt,
          // Was capped at 40 entries (slice(-39) + 1). With ~3-4 events per
          // turn (turn_started, tool_started, tool_finished, optional
          // model_reasoning) a 60-turn round generates ~250 entries; the cap
          // silently dropped the early-round investigation the user might
          // want to scroll back to. Bumped to 2000 — effectively unlimited
          // for one job, still bounded against runaway memory.
          applyProgress: [
            ...state.fixIt.applyProgress.slice(-1999),
            { ...action.entry, ts: new Date().toISOString() },
          ],
        },
      }
    case 'append_fixit_apply_reasoning':
      return { ...state, fixIt: { ...state.fixIt, applyReasoning: state.fixIt.applyReasoning + action.delta } }
    case 'request_retry_prompt':
      return { ...state, fixIt: { ...state.fixIt, pendingRetryPrompt: action.prompt } }
    case 'consume_retry_prompt':
      return { ...state, fixIt: { ...state.fixIt, pendingRetryPrompt: null } }
    case 'update_plate_rail': {
      const current = state.plateRail[action.placementId] ?? DEFAULT_PLATE_RAIL_DRAFT
      return {
        ...state,
        plateRail: {
          ...state.plateRail,
          [action.placementId]: applyPlateRailPatch(current, action.patch),
        },
      }
    }
    default:
      return state
  }
}

/** The real reducer the provider runs — base reducer + undo/redo history. */
export const eventEditorReducer = withEditorHistory<EventEditorState, Action>(reducer)
export { initialState as eventEditorInitialState }

export interface EventEditorActions {
  undo: () => void
  redo: () => void
  setPlatform: (platformId: string) => void
  setVariant: (variantId: string) => void
  setVocab: (vocabPackId: string) => void
  setTool: (selection: { toolTypeId: string | null; assistPipetteId?: string | null }) => void
  placeNewLabware: (
    labware: Labware,
    location: PlacementLocation,
    orientation: LabwareOrientation,
  ) => void
  placeEquipment: (
    equipment: Equipment,
    location: PlacementLocation,
    orientation: LabwareOrientation,
  ) => void
  updateEquipmentSettings: (equipmentId: string, settings: Record<string, unknown>) => void
  movePlacement: (
    placementId: string,
    location: PlacementLocation,
    orientation: LabwareOrientation,
  ) => void
  removePlacement: (placementId: string) => void
  renameLabware: (labwareId: string, name: string) => void
  setFocus: (placementId: string | null) => void
  setSelection: (selection: WellSelection | null) => void
  clearSelection: () => void
  applyAddMaterial: (input: {
    labwareId: string
    wells: WellId[]
    materialRef: Ref
    volume_uL: number
    role?: string
    concentration?: AddMaterialDetails['concentration']
    compositionSnapshot?: AddMaterialDetails['composition_snapshot']
    /**
     * Cell-count payload (cells/well). Set when the picked material has
     * a `cells` composition role or is a count-first biological type; rides
     * alongside `volume_uL` so the event graph captures both the liquid and the
     * cell-level metric for replay (`AddMaterialDetails.count`).
     */
    count?: number
    /** Resolved biological-type ref (what was plated) for count-first types. */
    biological_type?: AddMaterialDetails['biological_type']
    /** Honesty layer over the seed count (mechanism + isEstimate). */
    count_estimate?: AddMaterialDetails['count_estimate']
    /** Culture-condition term refs (term.kind: condition). */
    condition_refs?: AddMaterialDetails['condition_refs']
    /** Source/counter density (count_per_volume) for derived volume math. */
    counter_density?: AddMaterialDetails['counter_density']
  }) => void
  applyAspirate: (input: {
    labwareId: string
    wells: WellId[]
    volume_uL: number
    sourceLabel: string
  }) => void
  applyDispense: (input: {
    destLabwareId: string
    destWells: WellId[]
  }) => void
  clearTip: () => void
  savedEdit: (graphId:string, before:PlateEvent[], events:PlateEvent[]) => void
  linkPlan: (before: PlateEvent, event: PlateEvent) => void
  appendEvent: (event: PlateEvent) => void
  setInspection:(inspection:ProtocolReplayProjection)=>void
  clearInspection:(scopeKey:string)=>void
  setPreview: (preview: EventEditorPreview) => void
  clearPreview: () => void
  commitPreview: (previewEvents?: PlateEvent[], eventGraphId?: string, eventGraphCommit?: SavedEventGraphCommit) => void
  setGraphLemurSource: (source: EventEditorGraphLemurSource | null) => void
  openFixIt: (seed: FixItSeed) => void
  openFixItWithoutSeed: () => void
  closeFixIt: () => void
  appendFixItChat: (message: FixItChatMessage) => void
  updateLastFixItAssistant: (content: string, reasoning?: string) => void
  appendLastFixItReasoning: (delta: string) => void
  setFixItStreaming: (streaming: boolean) => void
  setFixItSpec: (spec: FixItSpec) => void
  editFixItSpec: (specYaml: string, fixtureYaml: string) => void
  clearFixItSpec: () => void
  continueFixItFeedback: () => void
  restoreFixItSession: (snapshot: FixItSessionSnapshot) => void
  setFixItStage: (stage: FixItStage, error?: string | null) => void
  setFixItApplyResult: (result: FixItApplyResult) => void
  setFixItApplyStage: (applyStage: FixItApplyStage | null) => void
  appendFixItApplyProgress: (entry: Omit<FixItApplyProgressEntry, 'ts'>) => void
  appendFixItApplyReasoning: (delta: string) => void
  requestRetryPrompt: (prompt: string) => void
  consumeRetryPrompt: () => void
  updatePlateRail: (placementId: string, patch: PlateRailPatch) => void
}

interface ContextValue {
  /** Platform manifests alone do not mean the run's saved graph has loaded. */
  ready: boolean
  state: EventEditorState
  actions: EventEditorActions
}

const EventEditorContext = createContext<ContextValue | null>(null)

interface ProviderProps {
  runId?: string
  eventGraphId?: string
  children: ReactNode
}

export function EventEditorProvider({ runId, eventGraphId, children }: ProviderProps) {
  const [state, dispatch] = useReducer(eventEditorReducer, initialState)
  const stateRef = useRef(state)
  stateRef.current = state
  // Tracks the graph key we've already attempted to rehydrate undo history for,
  // so the load-time history reset doesn't get re-persisted (clobbering the
  // saved stack) before we restore it.
  const hydratedForRef = useRef<string | null>(null)
  // Identifies the run whose remembered deck has been read. The
  // persist-on-change effect waits on this so a fresh reload
  // never overwrites the run's remembered freeform bench with the platform
  // default before the record is loaded.
  const [runDeckLoadedFor, setRunDeckLoadedFor] = useState<string | null>(null)
  const lastPersistedDeckRef = useRef<string | null>(null)
  // L2-CHAT-1 regatefix2-fix1 D2 (gate defect D2): the deck the run was
  // RESOLVED to by a DISAGREEING methodDeckLock — the route opened on the
  // LOCK, not the record's remembered deck. The persist-on-change effect
  // below suppresses the one memory write-back for that forced deck:
  // writing it back would rewrite the record's methodPlatform/
  // methodVariantId on a mere page load, clobbering the user's remembered
  // variant (the design intent regatefix2 D1a claimed: "suppress the one
  // memory write-back ... without clobbering the user's remembered
  // variant"). A deliberate deck change AWAY from the locked deck clears
  // the gate and resumes the normal write-back (the user just chose that
  // deck — persisting that memory is the point of it).
  const lockResolvedDeckRef = useRef<RunDeckMemory | null>(null)

  useEffect(() => {
    let cancelled = false
    dispatch({ type: 'load_start' })
    apiClient
      .getPlatforms()
      .then((platforms) => {
        if (cancelled) return
        dispatch({ type: 'load_success', platforms })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const message = error instanceof Error ? error.message : String(error)
        dispatch({ type: 'load_error', error: `platforms: ${message}` })
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    dispatch({ type: 'set_run', runId: runId ?? null })
  }, [runId])

  useEffect(() => {
    if (!runId) {
      setRunDeckLoadedFor(null)
      lastPersistedDeckRef.current = null
      lockResolvedDeckRef.current = null
      dispatch({ type: 'set_run_deck', deck: null })
      return
    }
    let cancelled = false
    setRunDeckLoadedFor(null)
    lastPersistedDeckRef.current = null
    lockResolvedDeckRef.current = null
    apiClient.getRecord(runId)
      .then((record) => {
        if (cancelled) return
        const payload = (record.payload ?? {}) as Record<string, unknown>
        setRunDeckLoadedFor(runId)
        const memory =
          typeof payload.methodPlatform === 'string'
          && typeof payload.methodVariantId === 'string'
            ? { platformId: payload.methodPlatform, variantId: payload.methodVariantId }
            : null
        // L2-CHAT-1 regatefix2 D1: the run's methodDeckLock is the
        // AUTHORITATIVE deck guardrail (eventGraphPersistence.ensureRunDeckLock
        // refuses any save off the lock — RunDeckLockConflictError). The
        // mutable memory (methodPlatform/methodVariantId) drives only reload
        // UX (its own doc comment says so). When a VALID lock exists and
        // DISAGREES with the memory, resolve to the LOCK: otherwise the route
        // opens on the memory's deck and every adoption save refuses
        // (the gate's silent-nothing run: memory manual_freeform, lock
        // manual_collapsed). No lock (or a matching lock) falls back to the
        // memory — today's behavior. (regatefix2-fix1 D3: the lock shape is
        // checked by the ONE exported structural guard,
        // eventGraphPersistence.isRunDeckLock — the same predicate the
        // persist path enforces; no inline copy.)
        const rawLock = payload.methodDeckLock
        const lockedDeck = isRunDeckLock(rawLock)
            ? { platformId: rawLock.platformId, variantId: rawLock.variantId }
            : null
        const deck =
          lockedDeck && memory &&
          (lockedDeck.platformId !== memory.platformId || lockedDeck.variantId !== memory.variantId)
            ? lockedDeck
            : memory
        // regatefix2-fix1 D2: a DISAGREEING lock forced the route onto the
        // locked deck — remember that, so the persist effect below suppresses
        // the one memory write-back for the forced deck (no clobber of the
        // record's remembered variant on load).
        lockResolvedDeckRef.current =
          deck === lockedDeck && lockedDeck !== null && deck !== memory ? lockedDeck : null
        dispatch({ type: 'set_run_deck', deck })
      })
      .catch(() => {
        if (!cancelled) {
          setRunDeckLoadedFor(runId)
          dispatch({ type: 'set_run_deck', deck: null })
        }
      })
    return () => {
      cancelled = true
    }
  }, [runId])

  // Persist the run's current deck (platform/variant) back to the record on
  // every change so a reload remembers it — deliberately NOT a lock, just a
  // mutable memory of the last deck the user left the run on. Assumes the
  // platform/variant are valid (the switcher only offers manifest variants).
  // regatefix2-fix1 D2 (gate defect D2): EXCEPT for the deck the route was
  // FORCED onto by a disagreeing methodDeckLock — writing that back would
  // rewrite the record's methodVariantId on a mere page load, clobbering the
  // user's remembered variant. The write-back stays suppressed while the deck
  // sits on the locked deck; a deliberate change away from it resumes it.
  useEffect(() => {
    if (!state.runId || runDeckLoadedFor !== state.runId || state.loadState !== 'ready') return
    const key = `${state.runId}:${state.platformId}:${state.variantId}`
    // Loading a run only observes its current deck. Persist subsequent
    // selections, so a read cannot invalidate a pending journey checkpoint.
    if (lastPersistedDeckRef.current === null) {
      lastPersistedDeckRef.current = key
      return
    }
    const forcedDeck = lockResolvedDeckRef.current
    if (
      forcedDeck !== null &&
      forcedDeck.platformId === state.platformId &&
      forcedDeck.variantId === state.variantId
    ) {
      return
    }
    if (lastPersistedDeckRef.current === key) return
    lastPersistedDeckRef.current = key
    void writeRunDeckMemory({
      runId: state.runId,
      platformId: state.platformId,
      variantId: state.variantId,
    }).catch((error: unknown) => {
      console.warn('Failed to persist current deck', error)
    })
  }, [state.runId, state.platformId, state.variantId, state.loadState, runDeckLoadedFor])

  useEffect(() => {
    if (!eventGraphId) return
    let cancelled = false
    loadAcceptedEventGraph(eventGraphId)
      .then((graph) => {
        if (cancelled) return
        dispatch({
          type: 'load_event_graph_success',
          eventGraphId: graph.eventGraphId,
          runId: runId ?? graph.runId,
          events: graph.events,
          methodInstances: graph.methodInstances,
          labwares: graph.labwares,
          equipments: graph.equipments,
          placements: graph.placements,
        })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const message = error instanceof Error ? error.message : String(error)
        // danglingplan: a 404 on the graph id is a stale pointer — degrade to a
        // named missing state; every other failure keeps load_error verbatim.
        if (isGraphNotFound(message)) {
          dispatch({ type: 'load_graph_missing', eventGraphId })
        } else {
          dispatch({ type: 'load_error', error: `event graph ${eventGraphId}: ${message}` })
        }
      })
    return () => {
      cancelled = true
    }
  }, [eventGraphId, runId])

  useEffect(() => {
    let cancelled = false
    const saved = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (detail?.operation !== 'instantiate-method' || detail.runId !== runId || detail.graphId !== eventGraphId) return
      void loadAcceptedEventGraph(eventGraphId!).then(graph => {
        if (!cancelled) dispatch({ type: 'load_event_graph_success', ...graph, preservePreview: true })
      }).catch((error: unknown) => {
        if (!cancelled) dispatch({ type: 'load_error', error: error instanceof Error ? error.message : String(error) })
      })
    }
    window.addEventListener('cl:protocol-method-saved', saved)
    return () => { cancelled = true; window.removeEventListener('cl:protocol-method-saved', saved) }
  }, [eventGraphId, runId])

  // Rehydrate the undo/redo stack from localStorage after a load, so undo
  // survives a page reload. Guarded by a fingerprint of the live snapshot — if
  // the loaded graph diverged from what the persisted stack was built against,
  // the stale stack is dropped rather than restored.
  useEffect(() => {
    if (state.loadState !== 'ready') return
    const key = state.eventGraphId || runId || null
    if (!key || hydratedForRef.current === key) return
    hydratedForRef.current = key
    const persisted = loadEditorHistory(key)
    if (!persisted) return
    const s = stateRef.current
    const live: UndoableSnapshot = {
      events: s.events,
      labwares: s.labwares,
      placements: s.placements,
      plateRail: s.plateRail,
      tipState: s.tipState,
    }
    if (persisted.headSig === snapshotFingerprint(live)) {
      dispatch({ type: 'hydrate_history', history: persisted.history })
    }
  }, [state.loadState, state.eventGraphId, runId])

  // Persist the stack on every history change — but only once we've passed the
  // rehydration gate for this graph, so the empty history from the load reset
  // never overwrites the saved stack before we read it.
  useEffect(() => {
    const key = state.eventGraphId || runId || null
    if (!key || hydratedForRef.current !== key) return
    const s = stateRef.current
    persistEditorHistory(key, s.history, {
      events: s.events,
      labwares: s.labwares,
      placements: s.placements,
      plateRail: s.plateRail,
      tipState: s.tipState,
    })
  }, [state.history, state.eventGraphId, runId])

  const actions = useMemo<EventEditorActions>(
    () => ({
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      setPlatform: (platformId) => dispatch({ type: 'set_platform', platformId }),
      setVariant: (variantId) => dispatch({ type: 'set_variant', variantId }),
      setVocab: (vocabPackId) => dispatch({ type: 'set_vocab', vocabPackId }),
      setTool: ({ toolTypeId, assistPipetteId }) =>
        dispatch({
          type: 'set_tool',
          toolTypeId,
          assistPipetteId: assistPipetteId ?? null,
        }),
      placeNewLabware: (labware, location, orientation) => {
        dispatch({ type: 'place_new_labware', labware, location, orientation })
      },
      placeEquipment: (equipment, location, orientation) =>
        dispatch({ type: 'place_equipment', equipment, location, orientation }),
      updateEquipmentSettings: (equipmentId, settings) =>
        dispatch({ type: 'update_equipment_settings', equipmentId, settings }),
      movePlacement: (placementId, location, orientation) => {
        dispatch({ type: 'move_placement', placementId, location, orientation })
      },
      removePlacement: (placementId) => {
        dispatch({ type: 'remove_placement', placementId })
      },
      renameLabware: (labwareId, name) => dispatch({ type: 'rename_labware', labwareId, name }),
      setFocus: (placementId) => dispatch({ type: 'set_focus', placementId }),
      setSelection: (selection) => dispatch({ type: 'set_selection', selection }),
      clearSelection: () => dispatch({ type: 'set_selection', selection: null }),
      savedEdit: (graphId,before,events) => dispatch({type:"saved_edit",graphId,before,events}),
      linkPlan: (before,event) => dispatch({type:'link_plan',before,event}),
      appendEvent: (event) => dispatch({ type: 'append_event', event }),
      applyAddMaterial: ({ labwareId, wells, materialRef, volume_uL, role, concentration, compositionSnapshot, count, biological_type, count_estimate, condition_refs, counter_density }) => {
        const emit = (ref: Ref) => dispatch({
          type: 'append_event',
          event: {
            eventId: generateEventId(),
            event_type: 'add_material',
            details: {
              labwareId,
              wells,
              ...addMaterialRefDetails(ref),
              volume: { value: volume_uL, unit: 'uL' },
              ...(role?.trim() ? { role: role.trim() } : {}),
              ...(concentration ? { concentration } : {}),
              ...(compositionSnapshot ? { composition_snapshot: compositionSnapshot } : {}),
              ...(typeof count === 'number' && Number.isFinite(count) ? { count } : {}),
              ...(biological_type ? { biological_type } : {}),
              ...(count_estimate ? { count_estimate } : {}),
              ...(condition_refs && condition_refs.length > 0 ? { condition_refs } : {}),
              ...(counter_density ? { counter_density } : {}),
            },
          },
        })
        // An ontology ref is grounded to a local material record before it lands
        // in the event (record refs dispatch synchronously, unchanged).
        if (materialRef.kind === 'ontology') {
          void groundMaterialRef(materialRef).then(emit)
        } else {
          emit(materialRef)
        }
      },
      applyAspirate: ({ labwareId, wells, volume_uL, sourceLabel }) => {
        dispatch({
          type: 'set_tip',
          tipState: {
            kind: 'loaded',
            sourceLabwareId: labwareId,
            sourceWells: wells,
            volume_uL,
            sourceLabel,
          },
        })
      },
      applyDispense: ({ destLabwareId, destWells }) =>
        dispatch({ type: 'dispense_commit', destLabwareId, destWells }),
      clearTip: () => dispatch({ type: 'set_tip', tipState: { kind: 'empty' } }),
      setInspection:inspection=>dispatch({type:'set_inspection',inspection}),
      clearInspection:scopeKey=>dispatch({type:'clear_inspection',scopeKey}),
      setPreview: (preview) => dispatch({ type: 'set_preview', preview }),
      clearPreview: () => dispatch({ type: 'clear_preview' }),
      commitPreview: (previewEvents, eventGraphId, eventGraphCommit) => dispatch({
        type: 'commit_preview',
        ...(previewEvents ? { previewEvents } : {}),
        ...(eventGraphId ? { eventGraphId } : {}),
        ...(eventGraphCommit ? { eventGraphCommit } : {}),
      }),
      setGraphLemurSource: (source) => dispatch({ type: 'set_graph_lemur_source', source }),
      openFixIt: (seed) => dispatch({ type: 'open_fixit', seed }),
      openFixItWithoutSeed: () => dispatch({ type: 'open_fixit_without_seed' }),
      closeFixIt: () => dispatch({ type: 'close_fixit' }),
      appendFixItChat: (message) => dispatch({ type: 'append_fixit_chat', message }),
      updateLastFixItAssistant: (content, reasoning) =>
        dispatch({ type: 'update_last_fixit_assistant', content, ...(reasoning !== undefined ? { reasoning } : {}) }),
      appendLastFixItReasoning: (delta) =>
        dispatch({ type: 'append_last_fixit_reasoning', delta }),
      setFixItStreaming: (streaming) => dispatch({ type: 'set_fixit_streaming', streaming }),
      setFixItSpec: (spec) => dispatch({ type: 'set_fixit_spec', spec }),
      editFixItSpec: (specYaml, fixtureYaml) =>
        dispatch({ type: 'edit_fixit_spec', specYaml, fixtureYaml }),
      clearFixItSpec: () => dispatch({ type: 'clear_fixit_spec' }),
      continueFixItFeedback: () => dispatch({ type: 'continue_fixit_feedback' }),
      restoreFixItSession: (snapshot) => dispatch({ type: 'restore_fixit_session', snapshot }),
      setFixItStage: (stage, error) => dispatch({ type: 'set_fixit_stage', stage, ...(error !== undefined ? { error } : {}) }),
      setFixItApplyResult: (result) => dispatch({ type: 'set_fixit_apply_result', result }),
      setFixItApplyStage: (applyStage) => dispatch({ type: 'set_fixit_apply_stage', applyStage }),
      appendFixItApplyProgress: (entry) => dispatch({ type: 'append_fixit_apply_progress', entry }),
      appendFixItApplyReasoning: (delta) => dispatch({ type: 'append_fixit_apply_reasoning', delta }),
      requestRetryPrompt: (prompt) => dispatch({ type: 'request_retry_prompt', prompt }),
      consumeRetryPrompt: () => dispatch({ type: 'consume_retry_prompt' }),
      updatePlateRail: (placementId, patch) =>
        dispatch({ type: 'update_plate_rail', placementId, patch }),
    }),
    [],
  )

  const ready = state.loadState === 'ready' && (!eventGraphId || state.eventGraphId === eventGraphId)
  const labwares = useMemo(() => visibleLabwares(state.labwares), [state.labwares])
  const value = useMemo<ContextValue>(() => ({
    state: labwares === state.labwares ? state : {...state, labwares}, actions, ready,
  }), [state, labwares, actions, ready])

  return <EventEditorContext.Provider value={value}>{children}</EventEditorContext.Provider>
}

// Project design is scoped to the viewer. Adoption, persistence, and the
// conversation see only the underlying editor, never this provisional graph.
export function DesignDeckProjection({preview, children}: {preview: EventEditorPreview; children: ReactNode}) {
  const editor = useEventEditor()
  const {state} = editor
  const focused = preview.previewPlacements.some(p => p.placementId === state.focusPlacementId)
  const projected = {...state, platformId:'manual', variantId:'manual_freeform', preview,
    focusPlacementId: focused ? state.focusPlacementId : null}
  return <EventEditorContext.Provider value={{...editor, state:projected}}>{children}</EventEditorContext.Provider>
}

export function useEventEditor(): ContextValue {
  const ctx = useContext(EventEditorContext)
  if (!ctx) {
    throw new Error('useEventEditor must be used inside <EventEditorProvider>')
  }
  return ctx
}

/**
 * Like useEventEditor, but returns null outside an <EventEditorProvider>.
 * For components that live in surfaces only sometimes wrapped by the editor
 * (e.g. the workspace right-pane AI tab, whose provider exists only when the
 * active tab is a deck).
 */
export function useOptionalEventEditor(): ContextValue | null {
  return useContext(EventEditorContext)
}
