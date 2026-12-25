import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'

/**
 * DocumentOccurrences — durable text-occurrence storage for indexed documents.
 *
 * Stores character-span occurrences of matched text inside a document, scoped
 * by (actor, source, revision). Backed by better-sqlite3; the table is created
 * lazily with `CREATE TABLE IF NOT EXISTS`, so constructing this class on a
 * database that already holds occurrences is a no-op and data survives
 * process-level reopen.
 *
 * Integration API (all methods are actor-scoped in SQL — callers passing the
 * wrong actor can never read or modify another actor's rows):
 *
 *   constructor(db: Database.Database)
 *     Attach to an open better-sqlite3 handle. Creates the storage table.
 *
 *   index(actor, source, revision, occurrences): number
 *     Insert a batch of occurrences in a single transaction with
 *     `INSERT OR IGNORE`, so replaying a batch (e.g. after a crash-retry)
 *     never duplicates rows and never partially applies. Occurrences are
 *     deduped on (actor, source, revision, page, start, end).
 *     Returns the number of rows actually added.
 *
 *   list(actor, source, revision, opts?): { rows, nextCursor? }
 *     Ordered (page, start, end), cursor-paginated and bounded listing.
 *     `opts.cursor` is an opaque token from a previous call's `nextCursor`;
 *     `opts.limit` clamps page size to [1, MAX_LIMIT]. `nextCursor`
 *     is undefined when the listing is exhausted.
 *
 *   remove(actor, source, revision): number
 *     Delete every occurrence for one actor/source/revision. Returns the
 *     number of rows deleted.
 *
 *   removeAll(actor): number
 *     Delete every occurrence owned by one actor. Returns rows deleted.
 */
export type Occurrence = {
  page: number
  start: number
  end: number
  snippet?: string
}
export type OccurrenceRow = Occurrence & {
  id: string
  source: string
  revision: string
  actor: string
  created: number
}
export type ListOptions = { cursor?: string; limit?: number }
export type ListResult = { rows: OccurrenceRow[]; nextCursor?: string | undefined }

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500

export class DocumentOccurrences {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS doc_occurrences(
 id TEXT PRIMARY KEY, actor TEXT NOT NULL, source TEXT NOT NULL, revision TEXT NOT NULL,
 page INTEGER NOT NULL, span_start INTEGER NOT NULL, span_end INTEGER NOT NULL,
 snippet TEXT, created INTEGER NOT NULL,
 UNIQUE(actor, source, revision, page, span_start, span_end));
 CREATE INDEX IF NOT EXISTS doc_occurrences_listing
 ON doc_occurrences(actor, source, revision, page, span_start);`)
  }
  index(actor: string, source: string, revision: string, occurrences: Occurrence[]): number {
    let added = 0
    this.db.transaction(() => {
      const insert = this.db.prepare(
        `INSERT OR IGNORE INTO doc_occurrences(id,actor,source,revision,page,span_start,span_end,snippet,created)
 VALUES(?,?,?,?,?,?,?,?,?)`,
      )
      const now = Date.now()
      for (const o of occurrences) {
        if (!Number.isSafeInteger(o.page) || !Number.isSafeInteger(o.start) || !Number.isSafeInteger(o.end))
          throw Error('Occurrence spans must be integer positions')
        if (o.page < 1 || o.start < 0 || o.end <= o.start)
          throw Error('Occurrence spans must satisfy 0 <= start < end')
        added += insert.run(
          randomUUID(),
          actor,
          source,
          revision,
          o.page,
          o.start,
          o.end,
          o.snippet ?? null,
          now,
        ).changes
      }
    })()
    return added
  }
  list(actor: string, source: string, revision: string, opts: ListOptions = {}): ListResult {
    const limit = Math.min(Math.max(Math.trunc(opts.limit ?? DEFAULT_LIMIT) || 0, 1), MAX_LIMIT)
    const after = opts.cursor ? decodeCursor(opts.cursor) : undefined
    const rows = (
      after
        ? this.db
            .prepare(
              `SELECT id,actor,source,revision,page,span_start AS start,span_end AS end,snippet,created
 FROM doc_occurrences WHERE actor=? AND source=? AND revision=?
 AND (page,span_start,span_end) > (?,?,?) ORDER BY page,start,end LIMIT ?`,
            )
            .all(actor, source, revision, after.page, after.start, after.end, limit + 1)
        : this.db
            .prepare(
              `SELECT id,actor,source,revision,page,span_start AS start,span_end AS end,snippet,created
 FROM doc_occurrences WHERE actor=? AND source=? AND revision=? ORDER BY page,start,end LIMIT ?`,
            )
            .all(actor, source, revision, limit + 1)
    ) as Array<{
      id: string
      actor: string
      source: string
      revision: string
      page: number
      start: number
      end: number
      snippet: string | null
      created: number
    }>
    const more = rows.length > limit
    const page = rows.slice(0, limit).map((r) => {
      const { snippet, ...rest } = r
      return snippet == null ? rest : { ...rest, snippet }
    })
    const last = rows[limit - 1]
    return {
      rows: page,
      ...(more && last
        ? { nextCursor: encodeCursor({ page: last.page, start: last.start, end: last.end }) }
        : {}),
    }
  }
  remove(actor: string, source: string, revision: string): number {
    return this.db
      .prepare('DELETE FROM doc_occurrences WHERE actor=? AND source=? AND revision=?')
      .run(actor, source, revision).changes
  }
  removeAll(actor: string): number {
    return this.db.prepare('DELETE FROM doc_occurrences WHERE actor=?').run(actor).changes
  }
}

// Cursor format is internal to this module; treat tokens as opaque.
type Cursor = { page: number; start: number; end: number }
const encodeCursor = (cursor: Cursor) => Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
const decodeCursor = (token: string): Cursor => {
  try {
    const parsed = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Cursor
    if (
      Number.isSafeInteger(parsed.page) &&
      Number.isSafeInteger(parsed.start) &&
      Number.isSafeInteger(parsed.end) &&
      parsed.start >= 0 &&
      parsed.end > parsed.start
    )
      return parsed
  } catch {
    // fall through
  }
  throw Error('Invalid listing cursor')
}
/** Keep provisional quotes in job order. The parent job owns the actor,
 * revision and publication state. Read only after authorizing that job. */
export type DiscoveryFinding = { page: number; category: string; text: string; status: 'provisional' }

export class DiscoveryResults {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS discovery_results(
      job TEXT NOT NULL REFERENCES work(id) ON DELETE CASCADE,
      ordinal INTEGER NOT NULL, page INTEGER NOT NULL, category TEXT NOT NULL, quote TEXT NOT NULL,
      PRIMARY KEY(job,ordinal), UNIQUE(job,page,category,quote)) WITHOUT ROWID`)
  }

  // Called in the same transaction as the job cursor. The unique key also
  // suppresses repeated headings when a chunk overlaps the preceding chunk.
  append(job: string, findings: DiscoveryFinding[]) {
    let next = (
      this.db.prepare('SELECT coalesce(max(ordinal)+1,0) n FROM discovery_results WHERE job=?').get(job) as {
        n: number
      }
    ).n
    const insert = this.db.prepare(`INSERT INTO discovery_results(job,ordinal,page,category,quote)
      VALUES(?,?,?,?,?) ON CONFLICT(job,page,category,quote) DO NOTHING`)
    for (const f of findings) next += insert.run(job, next, f.page, f.category, f.text).changes
    return next
  }

  list(job: string, offset: number, limit: number) {
    return this.db
      .prepare(
        `SELECT page,category,quote AS text,'provisional' AS status
      FROM discovery_results WHERE job=? AND ordinal>=? ORDER BY ordinal LIMIT ?`,
      )
      .all(job, offset, limit) as DiscoveryFinding[]
  }
}
