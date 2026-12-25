import { apiClient } from '../shared/api/client'
import { normalizeEventGraphEventsForSave } from '../editor/lib/serialDilutionPlan'
import { boundInstruments, buildPreviewFromDraft } from './right-pane/ai/draftPreview'
import { getPlatformManifest, getVariantManifest } from '../shared/lib/platformRegistry'
import { INSTRUMENT_KINDS } from '../types/labware'
import type { Labware } from '../types/labware'
import type { PlateEvent } from '../types/events'
import type { ProtocolMethodInstance } from '../types/protocolLibrary'
import type { Equipment } from '../types/equipment'
import type { EventEditorPlacement, LabwareOrientation, PlacementLocation } from './types'

export interface EventEditorLayoutSnapshot {
  surface: 'event-editor/v1'
  equipments?: Equipment[]
  placements: EventEditorPlacement[]
}

export interface RunDeckLock {
  placementRequestId?: string
  locked: true
  platformId: string
  variantId: string
  source: 'first-edit' | 'method-attach' | 'template' | 'manual-replace'
  lockedAt: string
}

/**
 * The run's remembered deck — a mutable memory of the platform/variant the
 * user last left the run on. NOT the authoritative lock (that is
 * methodDeckLock, enforced at graph save); this only drives reload UX.
 */
export interface RunDeckMemory {
  platformId: string
  variantId: string
}

export interface AcceptedEventGraphPayload {
  events: PlateEvent[]
  methodInstances?: ProtocolMethodInstance[]
  labwares: Labware[]
  runId?: string
  name: string
  links?: { runId?: string }
  status: 'inbox' | 'filed'
  editorLayout: EventEditorLayoutSnapshot
}

export interface SavedEventGraphCommit {
  sha: string
  message: string
  timestamp: string
}

export interface PersistAcceptedEventGraphResult {
  eventGraphId: string
  commit?: SavedEventGraphCommit
}

export class RunDeckLockConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RunDeckLockConflictError'
  }
}

export interface PersistAcceptedEventGraphInput {
  placementRequestId?: string
  eventGraphId: string | null
  creationId?: string
  expectedSha?: string
  runId: string | null
  events: PlateEvent[]
  methodInstances?: ProtocolMethodInstance[]
  labwares: Record<string, Labware>
  equipments?: Record<string, Equipment>
  placements: EventEditorPlacement[]
  platformId?: string
  variantId?: string
  /**
   * Optional last AI-thread user message that produced this committed graph.
   * When present, a best-effort (fire-and-forget, never awaited) corpus POST is
   * triggered after the durable save succeeds — one anonymized event-editor
   * training pair for the moat. Omitting it skips the corpus seam entirely.
   */
  corpusUserPrompt?: string
}

interface LoadEventGraphResult {
  id: string
  events?: unknown[]
  methodInstances?: ProtocolMethodInstance[]
  labwares?: unknown[]
  runId?: string
  name?: string
  editorLayout?: unknown
  deckLayout?: unknown
}

interface SaveEventGraphResult {
  record?: { id?: string; recordId?: string }
  commit?: SavedEventGraphCommit
  validation?: {
    valid?: boolean
    errors?: Array<{ path?: string; message?: string }>
  }
}

type SaveEventGraphFn = (
  eventGraphId: string | null,
  payload: AcceptedEventGraphPayload,
) => Promise<SaveEventGraphResult>

type EnsureRunDeckLockFn = (
  input: Pick<PersistAcceptedEventGraphInput, 'runId' | 'platformId' | 'variantId' | 'placementRequestId'>,
) => Promise<RunDeckLock | null>

type LoadEventGraphFn = (eventGraphId: string) => Promise<LoadEventGraphResult>
type GetRecordFn = typeof apiClient.getRecord
type UpdateRecordFn = typeof apiClient.updateRecord

type CorpusSaveFn = typeof apiClient.saveCorpusEntry

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isOrientation(value: unknown): value is LabwareOrientation {
  return value === 'portrait' || value === 'landscape'
}

function parseLocation(value: unknown): PlacementLocation | null {
  if (!isRecord(value)) return null
  if (value.kind === 'slot' && typeof value.slotId === 'string') {
    return { kind: 'slot', slotId: value.slotId }
  }
  if (value.kind === 'lawn' && typeof value.xMm === 'number' && typeof value.yMm === 'number') {
    return { kind: 'lawn', xMm: value.xMm, yMm: value.yMm,
      ...(value.surfaceId === 'side' || value.surfaceId === 'primary' ? { surfaceId: value.surfaceId } : {}) }
  }
  return null
}

function parseEditorLayoutPlacements(value: unknown): EventEditorPlacement[] {
  if (!isRecord(value) || !Array.isArray(value.placements)) return []
  return value.placements.flatMap((entry): EventEditorPlacement[] => {
    if (!isRecord(entry)) return []
    const location = parseLocation(entry.location)
    if (!location) return []
    if (typeof entry.placementId !== 'string' || typeof entry.labwareId !== 'string') return []
    if (!isOrientation(entry.orientation)) return []
    return [{
      placementId: entry.placementId,
      labwareId: entry.labwareId,
      location,
      orientation: entry.orientation,
    }]
  })
}

function parseDeckLayoutPlacements(value: unknown): EventEditorPlacement[] {
  if (!isRecord(value) || !Array.isArray(value.placements)) return []
  const orientations = isRecord(value.labwareOrientations) ? value.labwareOrientations : {}
  return value.placements.flatMap((entry): EventEditorPlacement[] => {
    if (!isRecord(entry) || typeof entry.labwareId !== 'string' || typeof entry.slotId !== 'string') return []
    const orientation = orientations[entry.labwareId]
    return [{
      placementId: `pl-${entry.labwareId}`,
      labwareId: entry.labwareId,
      location: { kind: 'slot', slotId: entry.slotId },
      orientation: isOrientation(orientation) ? orientation : 'portrait',
    }]
  })
}

function labwareRecord(labwares: unknown[] | undefined): Record<string, Labware> {
  const out: Record<string, Labware> = {}
  for (const item of labwares ?? []) {
    if (!isRecord(item) || typeof item.labwareId !== 'string') continue
    out[item.labwareId] = item as unknown as Labware
  }
  return out
}

export function buildEditorLayoutSnapshot(placements: EventEditorPlacement[], equipments?: Record<string, Equipment>): EventEditorLayoutSnapshot {
  return {
    surface: 'event-editor/v1',
    ...(equipments ? { equipments: placements.flatMap(p => {
      const item = equipments[p.equipmentId ?? p.labwareId]
      if (p.entityKind !== 'equipment' || !item) return []
      const { proposedRecord: _draft, ...snapshot } = item
      return [snapshot]
    }) } : {}),
    placements: placements.map((placement) => ({
      placementId: placement.placementId,
      labwareId: placement.labwareId,
      location: { ...placement.location },
      orientation: placement.orientation,
    })),
  }
}

export function hydrateEventEditorGraph(graph: LoadEventGraphResult): {
  eventGraphId: string
  runId: string | null
  events: PlateEvent[]
  methodInstances?: ProtocolMethodInstance[]
  labwares: Record<string, Labware>
  equipments: Record<string, Equipment>
  placements: EventEditorPlacement[]
} {
  const editorPlacements = parseEditorLayoutPlacements(graph.editorLayout)
  const equipments: Record<string, Equipment> = {}
  const saved = isRecord(graph.editorLayout) ? graph.editorLayout.equipments : undefined
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (!isRecord(item) || typeof item.equipmentId !== 'string' || typeof item.name !== 'string'
          || !INSTRUMENT_KINDS.some(k => k === item.instrumentKind)) continue
      const placement = editorPlacements.find(p => p.labwareId === item.equipmentId && p.location.kind === 'lawn')
      if (!placement || item.equipmentId === '__proto__') continue
      placement.entityKind = 'equipment'
      placement.equipmentId = item.equipmentId
      equipments[item.equipmentId] = item as unknown as Equipment
    }
  }
  return {
    eventGraphId: graph.id,
    runId: graph.runId ?? null,
    events: Array.isArray(graph.events) ? graph.events as PlateEvent[] : [],
    ...(graph.methodInstances ? { methodInstances: graph.methodInstances } : {}),
    labwares: labwareRecord(graph.labwares),
    equipments,
    placements: editorPlacements.length > 0 ? editorPlacements : parseDeckLayoutPlacements(graph.deckLayout),
  }
}

/**
 * The ONE structural guard for a valid run deck lock — the shape both the
 * persist path (ensureRunDeckLock) and the route-load deck resolution
 * (EventEditorContext's set_run_deck effect) must agree on. Exported so the
 * guard lives here exactly once (L2-CHAT-1 regatefix2-fix1 D3: it was
 * hand-copied inline in the provider — two copies of a guardrail predicate
 * that must stay byte-consistent).
 */
export function isRunDeckLock(value: unknown): value is RunDeckLock {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && (value as { locked?: unknown }).locked === true
    && typeof (value as { platformId?: unknown }).platformId === 'string'
    && typeof (value as { variantId?: unknown }).variantId === 'string'
}

export async function ensureRunDeckLock(
  input: Pick<PersistAcceptedEventGraphInput, 'runId' | 'platformId' | 'variantId' | 'placementRequestId'>,
  getRecord: GetRecordFn = apiClient.getRecord,
  updateRecord: UpdateRecordFn = apiClient.updateRecord,
  now: () => string = () => new Date().toISOString(),
): Promise<RunDeckLock | null> {
  if (!input.runId || !input.platformId || !input.variantId) return null
  const run = await getRecord(input.runId)
  const payload = (run.payload ?? {}) as Record<string, unknown>
  const existing = payload.methodDeckLock
  if (isRunDeckLock(existing)) {
    if (existing.platformId !== input.platformId || existing.variantId !== input.variantId) {
      throw new RunDeckLockConflictError(
        'Run ' + input.runId + ' is locked to ' + existing.platformId + '/' + existing.variantId
          + '; explicit layout replacement is required before saving ' + input.platformId + '/' + input.variantId + '.',
      )
    }
    return existing
  }
  const lock: RunDeckLock = {
    locked: true,
    platformId: input.platformId,
    variantId: input.variantId,
    source: 'first-edit',
    ...(input.placementRequestId?{placementRequestId:input.placementRequestId}:{}),
    lockedAt: now(),
  }
  await updateRecord(input.runId, {
    ...payload,
    methodDeckLock: lock,
    methodPlatform: input.platformId,
    updatedAt: lock.lockedAt,
  })
  return lock
}

/**
 * Persist the run's current deck (platform/variant) back to the run record so
 * a reload remembers where the user left it — deliberately NOT a lock, just
 * deck memory (see RunDeckMemory). Reads the record first and merges, so
 * unrelated run fields survive; skips the write when the record already
 * remembers this exact deck. Assumes platform/variant are valid (the switcher
 * only offers manifest variants).
 */
export async function writeRunDeckMemory(
  input: { runId: string | null } & RunDeckMemory,
  getRecord: GetRecordFn = apiClient.getRecord,
  updateRecord: UpdateRecordFn = apiClient.updateRecord,
): Promise<void> {
  if (!input.runId || !input.platformId || !input.variantId) return
  const run = await getRecord(input.runId)
  const payload = (run.payload ?? {}) as Record<string, unknown>
  if (payload.methodPlatform === input.platformId && payload.methodVariantId === input.variantId) {
    return
  }
  await updateRecord(input.runId, {
    ...payload,
    methodPlatform: input.platformId,
    methodVariantId: input.variantId,
  })
}

export function buildAcceptedEventGraphPayload(input: Omit<PersistAcceptedEventGraphInput, 'eventGraphId'>): AcceptedEventGraphPayload {
  const runId = input.runId || undefined
  return {
    events: normalizeEventGraphEventsForSave(input.events),
    ...(input.methodInstances ? { methodInstances: input.methodInstances } : {}),
    labwares: Object.values(input.labwares),
    runId,
    name: runId ? `Event Graph for ${runId}` : 'Event Editor Draft',
    ...(runId ? { links: { runId } } : {}),
    status: runId ? 'filed' : 'inbox',
    editorLayout: buildEditorLayoutSnapshot(input.placements, input.equipments),
  }
}

export function assertSavedEventGraphValid(result: SaveEventGraphResult): void {
  if (result.validation?.valid !== false) return
  const message = result.validation.errors
    ?.map((error) => [error.path, error.message].filter(Boolean).join(': '))
    .filter(Boolean)
    .join('; ')
  throw new Error(message ? `Event graph validation failed: ${message}` : 'Event graph validation failed')
}

export function extractSavedEventGraphId(
  result: SaveEventGraphResult,
  fallback: string | null,
): string {
  const savedId = result.record?.id || result.record?.recordId || fallback
  if (!savedId) throw new Error('Event graph save succeeded but no record ID was returned')
  return savedId
}

export async function persistAcceptedEventGraph(
  input: PersistAcceptedEventGraphInput,
  saveEventGraph: SaveEventGraphFn = (id, payload) => apiClient.saveEventGraph(id, payload, true, {
    ...(input.creationId ? { creationId: input.creationId } : {}),
    ...(input.expectedSha ? { expectedSha: input.expectedSha } : {}),
  }),
  ensureDeckLock: EnsureRunDeckLockFn = ensureRunDeckLock,
  corpusSave: CorpusSaveFn = apiClient.saveCorpusEntry,
): Promise<PersistAcceptedEventGraphResult> {
  try {
    await ensureDeckLock(input)
  } catch (error) {
    if (error instanceof RunDeckLockConflictError) throw error
    console.warn('Run deck lock could not be persisted; continuing with event graph save.', error)
  }
  const payload = buildAcceptedEventGraphPayload(input)
  const result = await saveEventGraph(input.eventGraphId, payload)
  assertSavedEventGraphValid(result)

  // Auto-capture seam: once the durable save succeeds, fire-and-forget ONE
  // anonymized (prompt → accepted graph) pair to the corpus (best-effort; never
  // block the app save, never await). Only when the caller supplied the prompt
  // that produced this committed graph. NEVER posts the preview ghost — this is
  // the persisted/committed graph.
  if (input.corpusUserPrompt && input.corpusUserPrompt.trim().length > 0) {
    const committedGraph = {
      events: input.events as unknown as Record<string, unknown>[],
      labwares: Object.values(input.labwares) as unknown as Record<string, unknown>[],
    }
    const entry = {
      source: 'event-editor' as const,
      sourceType: 'app' as const,
      prompt: { user: input.corpusUserPrompt },
      acceptedGraph: commitSnapshotToPlain(committedGraph),
      confirmedBy: 'accepted-EVG' as const,
    }
    void corpusSave(entry).then((res) => {
      if (!res.ok && res.error !== 'corpus.disabled') {
        console.warn('corpus:not-posted', res.error)
      }
    })
  }

  return {
    eventGraphId: extractSavedEventGraphId(result, input.eventGraphId),
    ...(result.commit ? { commit: result.commit } : {}),
  }
}

/**
 * Deep-copy a committed graph into plain JSON-safe objects so the corpus seam
 * never shares a live reference with the editor state.
 */
function commitSnapshotToPlain(graph: {
  events: Record<string, unknown>[]
  labwares: Record<string, unknown>[]
}): Record<string, unknown> {
  return {
    events: graph.events.map((e) => ({ ...e })),
    labwares: graph.labwares.map((w) => ({ ...w })),
  }
}

export async function loadAcceptedEventGraph(
  eventGraphId: string,
  loadEventGraph: LoadEventGraphFn = apiClient.loadEventGraph,
): Promise<ReturnType<typeof hydrateEventEditorGraph>> {
  const graph = await loadEventGraph(eventGraphId)
  if ('roleTemplate' in graph && graph.roleTemplate) throw new Error('Bind this reusable method to the run before opening it as a concrete event graph.')
  const loaded = hydrateEventEditorGraph(graph)
  // Legacy snapshots discarded the equipment collection. Reconstruct the display
  // only on a verified run bench. An explicit empty collection stays empty.
  if (!loaded.runId || (isRecord(graph.editorLayout) && Array.isArray(graph.editorLayout.equipments))
    || !boundInstruments(loaded.events).length) return loaded
  try {
    const [run, platforms] = await Promise.all([apiClient.getRecord(loaded.runId), apiClient.getPlatforms()])
    const lock = (run.payload as Record<string, unknown>).methodDeckLock
    if (!isRunDeckLock(lock)) return loaded
    const platform = getPlatformManifest(platforms, lock.platformId)
    const variant = getVariantManifest(platforms, lock.platformId, lock.variantId)
    if (!variant?.surface && !variant?.sideLawn) return loaded
    const { preview } = buildPreviewFromDraft({
      platform, variant, events: loaded.events, labwareAdditions: [], labwareRequirements: [],
      existingLabwares: loaded.labwares, existingPlacements: loaded.placements,
    })
    loaded.equipments = preview.previewEquipments ?? {}
    loaded.placements.push(...preview.previewPlacements)
  } catch (error) {
    console.warn('Unable to restore legacy bench equipment', error)
  }
  return loaded
}
