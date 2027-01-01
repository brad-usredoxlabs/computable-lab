/**
 * Workspace tab continuity — retention contract tests.
 *
 * These tests are the M1 failing regressions: they pin the semantics the
 * retention store / PDF cache must satisfy so that a warm return to the GC
 * working analysis or Paper Intake is a read (paint snapshot, revalidate
 * async) instead of a cold remount. They stay red until M2–M4 land the
 * module they import; the envelope command
 *   npm run test:unit -w app -- … workspaceTabContinuity
 * must be green at M6.
 *
 * Semantics under test (IMPLEMENTATION-PLAN.md "Architecture decision"):
 *  - activation is a read: retain once, read repeatedly, identical payload,
 *    no side effects between reads;
 *  - deactivate pauses polling / close evicts memory but never cancels
 *    accepted server work (the store has no cancel surface at all);
 *  - identity change / access denial clears protected state;
 *  - surgical invalidation per sample / standard / window / revision;
 *  - PDF resource cache is bounded (entries + bytes) and keyed
 *    {identity, artifactId, revision} so a warm return re-downloads nothing.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  createRetentionStore,
  createPdfCache,
  createTaskViewCache,
  type GcViewKey,
  type PaperViewKey,
  type PdfCacheKey,
} from './viewRetention'

const ID_A = 'USR-A'
const ID_B = 'USR-B'

const gcKey = (over: Partial<GcViewKey> = {}): GcViewKey => ({
  surface: 'gc-analysis',
  identity: ID_A,
  conversationId: 'CNV-1',
  actionId: 'ACT-1',
  runId: 'RUN-1',
  ...over,
})

const paperKey = (over: Partial<PaperViewKey> = {}): PaperViewKey => ({
  surface: 'paper-intake',
  identity: ID_A,
  draftId: 'DRAFT-1',
  pinnedRevision: 'REV-1',
  ...over,
})

const pdfKey = (over: Partial<PdfCacheKey> = {}): PdfCacheKey => ({
  identity: ID_A,
  artifactId: 'PSR-1',
  revision: 'REV-1',
  ...over,
})

describe('GC view retention path', () => {
  let store: ReturnType<typeof createRetentionStore>
  beforeEach(() => { store = createRetentionStore() })

  it('retains a GC snapshot and reads it back identically (warm return is a read)', () => {
    const snapshot = {
      stage: 'view',
      selectedSampleIds: ['sample-1', 'sample-2', 'sample-3'],
      selectedPeakId: 'peak-7',
      plotWindow: { from: 0.5, to: 12.5 },
      scroll: 240,
      evidenceKey: 'EV-1',
    }
    store.retain(gcKey(), snapshot)
    expect(store.read(gcKey())).toEqual(snapshot)
  })

  it('repeated activation returns the identical snapshot with no side effects', () => {
    const snapshot = { stage: 'view', selectedPeakId: 'peak-1' }
    store.retain(gcKey(), snapshot)
    const first = store.read(gcKey())
    const second = store.read(gcKey())
    const third = store.read(gcKey())
    expect(first).toEqual(snapshot)
    expect(second).toEqual(first)
    expect(third).toEqual(first)
  })

  it('duplicate retention for the same key is last-write-wins with a single entry', () => {
    store.retain(gcKey(), { stage: 'select' })
    store.retain(gcKey(), { stage: 'view', selectedPeakId: 'peak-9' })
    expect(store.read(gcKey())).toEqual({ stage: 'view', selectedPeakId: 'peak-9' })
    expect(store.size()).toBe(1)
  })

  it('invalidation is surgical: a changed sample/window/revision misses, siblings survive', () => {
    store.retain(gcKey(), { stage: 'view', selectedPeakId: 'peak-1' })
    store.retain(gcKey({ conversationId: 'CNV-2' }), { stage: 'view', selectedPeakId: 'peak-2' })
    // sample set changed -> the GC view must revalidate, not paint the stale snapshot
    store.invalidate(gcKey())
    expect(store.read(gcKey())).toBeUndefined()
    // a different conversation on the same run keeps its own snapshot
    expect(store.read(gcKey({ conversationId: 'CNV-2' }))).toEqual({ stage: 'view', selectedPeakId: 'peak-2' })
  })

  it('close evicts memory but exposes no cancel surface (accepted server work survives)', () => {
    store.retain(gcKey(), { stage: 'view' })
    store.close(gcKey())
    expect(store.read(gcKey())).toBeUndefined()
    // the store API has no cancel/abort operation at all — closing a tab can
    // never reach into accepted work; asserted structurally below.
    expect(Object.keys(store)).not.toContain('cancel')
  })

  it('scopes snapshots to the signed-in identity', () => {
    store.retain(gcKey(), { stage: 'view', selectedPeakId: 'peak-secret' })
    expect(store.read(gcKey({ identity: ID_B }))).toBeUndefined()
  })

  it('clears all protected state for an identity on user switch / access denial', () => {
    store.retain(gcKey(), { stage: 'view' })
    store.retain(paperKey(), { draft: { text: 'unsaved' } })
    store.retain(gcKey({ identity: ID_B }), { stage: 'view' })
    store.clearIdentity(ID_A)
    expect(store.read(gcKey())).toBeUndefined()
    expect(store.read(paperKey())).toBeUndefined()
    expect(store.read(gcKey({ identity: ID_B }))).toEqual({ stage: 'view' })
  })
})

describe('Paper Intake retention path', () => {
  let store: ReturnType<typeof createRetentionStore>
  beforeEach(() => { store = createRetentionStore() })

  it('retains draft fields, unsaved text, and reader position together', () => {
    const snapshot = {
      draft: { title: 'PPARα ROS review', unsavedText: 'partial finding…' },
      selections: ['SEL-1'],
      reader: { page: 2, zoom: 1.25, scroll: 310 },
      preparedAttachment: { findingId: 'F-1', revision: 'REV-1' },
    }
    store.retain(paperKey(), snapshot)
    expect(store.read(paperKey())).toEqual(snapshot)
    // unsaved text survives a deactivate/activate cycle (read-only semantics)
    store.read(paperKey())
    expect(store.read(paperKey())).toEqual(snapshot)
  })

  it('pins the reader to the revision: a pinned-revision change misses the old snapshot', () => {
    store.retain(paperKey(), { reader: { page: 2 } })
    expect(store.read(paperKey({ pinnedRevision: 'REV-2' }))).toBeUndefined()
    // invalidating the revision key forces revalidation, never a stale paint
    store.invalidate(paperKey())
    expect(store.read(paperKey())).toBeUndefined()
  })

  it('discards late responses for a superseded draft (paper B over paper A)', () => {
    // scientist opens paper A, then paper B; a late paper-A response must not
    // clobber paper B's retained state.
    store.retain(paperKey({ draftId: 'DRAFT-B', pinnedRevision: 'REV-B' }), { draft: { title: 'B' } })
    // a late retain for A under a DIFFERENT key must not touch B
    store.retain(paperKey({ draftId: 'DRAFT-A' }), { draft: { title: 'A' } })
    expect(store.read(paperKey({ draftId: 'DRAFT-B', pinnedRevision: 'REV-B' }))).toEqual({ draft: { title: 'B' } })
  })
})

describe('PDF resource cache path', () => {
  const bytes = (n: number) => new Uint8Array(n).fill(n % 251)

  it('serves a warm return from cache with zero re-download', () => {
    const cache = createPdfCache({ maxEntries: 4, maxBytes: 1024 * 1024 })
    cache.put(pdfKey(), bytes(512))
    const hit = cache.get(pdfKey())
    expect(hit).toBeDefined()
    expect(hit!.length).toBe(512)
    expect(cache.missCount()).toBe(0)
  })

  it('keys by revision: a changed revision is a miss (revision-change invalidation)', () => {
    const cache = createPdfCache({ maxEntries: 4, maxBytes: 1024 * 1024 })
    cache.put(pdfKey({ revision: 'REV-1' }), bytes(100))
    expect(cache.get(pdfKey({ revision: 'REV-2' }))).toBeUndefined()
    cache.invalidateArtifact(pdfKey())
    expect(cache.get(pdfKey({ revision: 'REV-1' }))).toBeUndefined()
  })

  it('evicts least-recently-used entries at the entry cap', () => {
    const cache = createPdfCache({ maxEntries: 2, maxBytes: 1024 * 1024 })
    cache.put(pdfKey({ artifactId: 'A' }), bytes(10))
    cache.put(pdfKey({ artifactId: 'B' }), bytes(10))
    cache.get(pdfKey({ artifactId: 'A' })) // A becomes most-recent
    cache.put(pdfKey({ artifactId: 'C' }), bytes(10)) // evicts B
    expect(cache.get(pdfKey({ artifactId: 'A' }))).toBeDefined()
    expect(cache.get(pdfKey({ artifactId: 'B' }))).toBeUndefined()
    expect(cache.get(pdfKey({ artifactId: 'C' }))).toBeDefined()
  })

  it('enforces the byte cap', () => {
    const cache = createPdfCache({ maxEntries: 10, maxBytes: 100 })
    cache.put(pdfKey({ artifactId: 'A' }), bytes(60))
    cache.put(pdfKey({ artifactId: 'B' }), bytes(60)) // over cap -> evict oldest
    expect(cache.bytes()).toBeLessThanOrEqual(100)
  })

  it('scopes cache entries to the identity', () => {
    const cache = createPdfCache({ maxEntries: 4, maxBytes: 1024 })
    cache.put(pdfKey(), bytes(10))
    expect(cache.get(pdfKey({ identity: ID_B }))).toBeUndefined()
    cache.clearIdentity(ID_A)
    expect(cache.get(pdfKey())).toBeUndefined()
  })
})

describe('task-view cache (warm tab return)', () => {
  it('serves a warm return from cache and keeps it bounded (LRU)', () => {
    const cache = createTaskViewCache<{ revision: number }>({ maxEntries: 2 })
    cache.put(ID_A, 'CNV-1', { revision: 1 })
    cache.put(ID_A, 'CNV-2', { revision: 2 })
    cache.get(ID_A, 'CNV-1') // CNV-1 most recent
    cache.put(ID_A, 'CNV-3', { revision: 3 }) // evicts CNV-2
    expect(cache.get(ID_A, 'CNV-1')).toEqual({ revision: 1 })
    expect(cache.get(ID_A, 'CNV-2')).toBeUndefined()
    expect(cache.get(ID_A, 'CNV-3')).toEqual({ revision: 3 })
    expect(cache.size()).toBe(2)
  })

  it('never serves a cached view across identities', () => {
    const cache = createTaskViewCache<{ revision: number }>({ maxEntries: 4 })
    cache.put(ID_A, 'CNV-1', { revision: 1 })
    expect(cache.get(ID_B, 'CNV-1')).toBeUndefined()
  })

  it('clearIdentity drops every cached view for one identity only', () => {
    const cache = createTaskViewCache<{ revision: number }>({ maxEntries: 4 })
    cache.put(ID_A, 'CNV-1', { revision: 1 })
    cache.put(ID_A, 'CNV-2', { revision: 2 })
    cache.put(ID_B, 'CNV-1', { revision: 9 })
    cache.clearIdentity(ID_A)
    expect(cache.get(ID_A, 'CNV-1')).toBeUndefined()
    expect(cache.get(ID_A, 'CNV-2')).toBeUndefined()
    expect(cache.get(ID_B, 'CNV-1')).toEqual({ revision: 9 })
  })
})

describe('async handoff', () => {
  it('a snapshot retained during revalidation is immediately readable (activation is a read)', () => {
    const store = createRetentionStore()
    // simulate: view deactivated while a revalidation flight is in progress;
    // the completed flight retains its snapshot; the next activation reads it
    // synchronously without awaiting the flight.
    const flight = Promise.resolve({ stage: 'view', selectedPeakId: 'peak-late' })
    void flight.then((s) => store.retain(gcKey(), s))
    expect(store.read(gcKey())).toBeUndefined() // not yet retained
    return flight.then(() => {
      expect(store.read(gcKey())).toEqual({ stage: 'view', selectedPeakId: 'peak-late' })
    })
  })
})
