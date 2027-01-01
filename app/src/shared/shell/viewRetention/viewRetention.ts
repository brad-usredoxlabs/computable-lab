/**
 * Workspace tab continuity — in-memory view-retention store + PDF resource cache.
 *
 * Two lifetimes, kept explicit:
 *  - the SERVER owns accepted scientific work (analysis jobs, records);
 *  - the BROWSER workspace owns short-lived view state and reusable read
 *    results (snapshots, downloaded PDF bytes).
 *
 * This module is deliberately a plain in-memory store: no persistence, no
 * service worker, no worker queue, no browser storage of scientific data.
 * Activation is a read — `retain` once (on deactivate), `read` on every
 * activation; revalidation happens asynchronously above the store and may
 * invalidate surgically when the underlying identity changes (sample set,
 * standard, plot window, pinned revision). Closing a view evicts its memory
 * but can never reach into accepted server work — there is no cancel surface.
 *
 * Scoping: every key carries the signed-in `identity`. A user switch or an
 * access denial calls `clearIdentity`/`invalidate` and protected state goes
 * with it; snapshots are never served across identities.
 */

/** Stable string key for a record key object (field order fixed per surface). */
function keyString(fields: ReadonlyArray<string | number | null | undefined>): string {
  return fields.map((f) => (f == null ? '\u0000' : String(f))).join('\u0001')
}

export interface GcViewKey {
  surface: 'gc-analysis'
  identity: string
  conversationId: string
  actionId: string
  runId: string
}

export interface PaperViewKey {
  surface: 'paper-intake'
  identity: string
  /** Null while a draft has no server id yet (fresh upload in progress). */
  draftId: string | null
  /** The revision the reader is pinned to; null = latest visible. */
  pinnedRevision: string | null
}

export type ViewKey = GcViewKey | PaperViewKey

function viewKeyString(key: ViewKey): string {
  return key.surface === 'gc-analysis'
    ? keyString(['gc', key.identity, key.conversationId, key.actionId, key.runId])
    : keyString(['paper', key.identity, key.draftId, key.pinnedRevision])
}

export interface RetentionStore {
  /** Last-write-wins per key. */
  retain(key: ViewKey, snapshot: unknown): void
  /** Pure read — activation paints this synchronously, then revalidates. */
  read(key: ViewKey): unknown
  /** Surgical invalidation (changed sample set / standard / window / revision). */
  invalidate(key: ViewKey): void
  /** Evict memory for one view. Never cancels accepted server work. */
  close(key: ViewKey): void
  /** Drop every protected snapshot for one identity (user switch / denial). */
  clearIdentity(identity: string): void
  size(): number
}

/**
 * Create an isolated retention store. The app uses the default singleton
 * exported as `viewRetention`; tests create their own to stay hermetic.
 */
export function createRetentionStore(): RetentionStore {
  const snapshots = new Map<string, { key: ViewKey; snapshot: unknown }>()
  return {
    retain(key, snapshot) {
      snapshots.set(viewKeyString(key), { key, snapshot })
    },
    read(key) {
      return snapshots.get(viewKeyString(key))?.snapshot
    },
    invalidate(key) {
      snapshots.delete(viewKeyString(key))
    },
    close(key) {
      snapshots.delete(viewKeyString(key))
    },
    clearIdentity(identity) {
      for (const [k, entry] of snapshots) {
        if (entry.key.identity === identity) snapshots.delete(k)
      }
    },
    size() {
      return snapshots.size
    },
  }
}

/** Default store for the signed-in workspace. */
export const viewRetention = createRetentionStore()

// ── PDF resource cache ─────────────────────────────────────────────────────

export interface PdfCacheKey {
  identity: string
  /** Review/artifact id (e.g. the paper review record id). */
  artifactId: string
  /** Pinned revision id — a changed revision is a distinct entry. */
  revision: string
}

function pdfKeyString(key: PdfCacheKey): string {
  return keyString(['pdf', key.identity, key.artifactId, key.revision])
}

export interface PdfCacheOptions {
  /** Maximum number of PDF bytes held simultaneously (documented cap). */
  maxEntries: number
  /** Maximum total bytes held simultaneously (documented cap). */
  maxBytes: number
}

export interface PdfCache {
  /** Store bytes for a key; evicts LRU entries to respect both caps. */
  put(key: PdfCacheKey, bytes: Uint8Array): void
  /** Warm-return read; refreshes LRU order. Undefined on miss. */
  get(key: PdfCacheKey): Uint8Array | undefined
  /** Number of misses since creation (test/observability hook). */
  missCount(): number
  /** Drop every revision of one artifact (revision-change invalidation). */
  invalidateArtifact(key: PdfCacheKey): void
  /** Drop every entry for one identity (user switch / denial). */
  clearIdentity(identity: string): void
  size(): number
  bytes(): number
}

/**
 * Bounded LRU cache of downloaded PDF bytes, keyed
 * {identity, artifactId, revision}. Caps are enforced on put: the oldest
 * (least-recently-read) entries are evicted until the new entry fits. A
 * single entry larger than maxBytes is never stored (the caller falls back to
 * a normal download).
 */
export function createPdfCache(options: PdfCacheOptions): PdfCache {
  const { maxEntries, maxBytes } = options
  // Map preserves insertion order; get() re-inserts to mark recency.
  const entries = new Map<string, { key: PdfCacheKey; bytes: Uint8Array }>()
  let totalBytes = 0
  let misses = 0
  const evictToFit = (incoming: number) => {
    while (
      entries.size > 0 &&
      (entries.size >= maxEntries || totalBytes + incoming > maxBytes)
    ) {
      const oldest = entries.keys().next()
      if (oldest.done) break
      const entry = entries.get(oldest.value)!
      totalBytes -= entry.bytes.byteLength
      entries.delete(oldest.value)
    }
  }
  return {
    put(key, bytes) {
      if (bytes.byteLength > maxBytes) return
      const k = pdfKeyString(key)
      const existing = entries.get(k)
      if (existing) {
        totalBytes -= existing.bytes.byteLength
        entries.delete(k)
      }
      evictToFit(bytes.byteLength)
      entries.set(k, { key, bytes })
      totalBytes += bytes.byteLength
    },
    get(key) {
      const k = pdfKeyString(key)
      const entry = entries.get(k)
      if (!entry) {
        misses++
        return undefined
      }
      // refresh recency
      entries.delete(k)
      entries.set(k, entry)
      return entry.bytes
    },
    missCount() {
      return misses
    },
    invalidateArtifact(key) {
      for (const [k, entry] of entries) {
        if (entry.key.identity === key.identity && entry.key.artifactId === key.artifactId) {
          totalBytes -= entry.bytes.byteLength
          entries.delete(k)
        }
      }
    },
    clearIdentity(identity) {
      for (const [k, entry] of entries) {
        if (entry.key.identity === identity) {
          totalBytes -= entry.bytes.byteLength
          entries.delete(k)
        }
      }
    },
    size() {
      return entries.size
    },
    bytes() {
      return totalBytes
    },
  }
}

/**
 * Default PDF cache for the signed-in workspace. Caps: 4 artifacts, 32 MiB —
 * generous for a couple of papers, bounded so a long session cannot grow
 * without limit. Documented in EVIDENCE-INDEX (M5 bounds receipt).
 */
export const pdfCache = createPdfCache({ maxEntries: 4, maxBytes: 32 * 1024 * 1024 })

// ── Task-view cache (stale-while-revalidate for warm tab returns) ─────────

/** Identity-scoped cache key: the same conversation id under two users must
 *  never share a cached view. */
export function taskViewKey(identity: string, conversationId: string): string {
  return keyString(['taskview', identity, conversationId])
}

export interface TaskViewCache<V> {
  put(identity: string, conversationId: string, view: V): void
  get(identity: string, conversationId: string): V | undefined
  /** Drop every cached view for one identity (user switch / access denial). */
  clearIdentity(identity: string): void
  size(): number
}

/**
 * Bounded LRU cache of recently-adopted conversation views. A warm tab
 * return adopts the cached view synchronously (the surface paints its
 * retained snapshot immediately) while AgentTaskProvider revalidates with a
 * background GET and adopts the fresh revision when it lands. In memory
 * only; entries are navigation metadata, never durable scientific data.
 */
export function createTaskViewCache<V>(options: { maxEntries: number }): TaskViewCache<V> {
  const { maxEntries } = options
  const entries = new Map<string, V>()
  return {
    put(identity, conversationId, view) {
      const k = taskViewKey(identity, conversationId)
      if (entries.has(k)) entries.delete(k)
      entries.set(k, view)
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next()
        if (oldest.done) break
        entries.delete(oldest.value)
      }
    },
    get(identity, conversationId) {
      const k = taskViewKey(identity, conversationId)
      const view = entries.get(k)
      if (view === undefined) return undefined
      // refresh recency
      entries.delete(k)
      entries.set(k, view)
      return view
    },
    clearIdentity(identity) {
      const prefix = keyString(['taskview', identity]) + '\u0001'
      for (const k of Array.from(entries.keys())) {
        if (k.startsWith(prefix)) entries.delete(k)
      }
    },
    size() {
      return entries.size
    },
  }
}

// Note: no module-level default — the cache is scoped to the AgentTaskProvider
// instance (a ref), so a user switch (full reload) and per-test providers can
// never inherit another session's cached views.
