import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DocumentOccurrences, type Occurrence } from './DocumentOccurrences.js'

// Synthetic office fixtures only.
const quarterly: Occurrence[] = [
  { page: 1, start: 0, end: 18, snippet: 'Quarterly Summary' },
  { page: 1, start: 40, end: 51, snippet: 'Budget Memo' },
  { page: 2, start: 12, end: 30, snippet: 'Quarterly Summary' },
  { page: 2, start: 100, end: 111, snippet: 'Budget Memo' },
  { page: 3, start: 5, end: 16, snippet: 'Headcount Plan' },
]

const fresh = () => new DocumentOccurrences(new Database(':memory:'))
const count = (occ: DocumentOccurrences, actor: string) =>
  (occ as unknown as { db: Database.Database }).db
    .prepare('SELECT COUNT(*) AS n FROM doc_occurrences WHERE actor=?')
    .get(actor) as { n: number }

describe('DocumentOccurrences', () => {
  it('indexes a batch idempotently and replays without duplicates', () => {
    const occ = fresh()
    expect(occ.index('alice', 'report', 'v1', quarterly)).toBe(5)
    // Crash-retry: replaying the same batch adds nothing.
    expect(occ.index('alice', 'report', 'v1', quarterly)).toBe(0)
    expect(count(occ, 'alice').n).toBe(5)
    // Partial overlap: only the new span is added.
    const overlap: Occurrence[] = [
      ...quarterly.slice(0, 4),
      { page: 3, start: 200, end: 210, snippet: 'Risk Log' },
    ]
    expect(occ.index('alice', 'report', 'v1', overlap)).toBe(1)
    expect(count(occ, 'alice').n).toBe(6)
    // Invalid spans are rejected atomically: nothing from the batch persists.
    expect(() =>
      occ.index('alice', 'report', 'v1', [
        { page: 4, start: 0, end: 5 },
        { page: 4, start: 9, end: 3 },
      ]),
    ).toThrow()
    expect(count(occ, 'alice').n).toBe(6)
  })

  it('keeps data durable across close and reopen of a file-backed database', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dococc-'))
    const path = join(dir, 'occ.sqlite')
    try {
      let db = new Database(path)
      new DocumentOccurrences(db).index('alice', 'memo', 'r1', quarterly)
      db.close()
      db = new Database(path)
      const occ = new DocumentOccurrences(db) // second construction on same DB is a no-op
      const { rows } = occ.list('alice', 'memo', 'r1')
      expect(rows).toHaveLength(5)
      expect(rows[0]!.snippet).toBe('Quarterly Summary')
      expect(rows.map((r) => r.page)).toEqual([1, 1, 2, 2, 3])
      // Reopen again and remove.
      db.close()
      db = new Database(path)
      const occ2 = new DocumentOccurrences(db)
      expect(occ2.remove('alice', 'memo', 'r1')).toBe(5)
      expect(occ2.list('alice', 'memo', 'r1').rows).toHaveLength(0)
      db.close()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('isolates actors from reads and deletes', () => {
    const occ = fresh()
    occ.index('alice', 'report', 'v1', quarterly)
    occ.index('bob', 'report', 'v1', quarterly)
    expect(occ.list('alice', 'report', 'v1').rows).toHaveLength(5)
    expect(occ.list('bob', 'report', 'v1').rows).toHaveLength(5)
    expect(occ.list('carol', 'report', 'v1').rows).toHaveLength(0)
    // Alice's delete changes zero of bob's rows.
    expect(occ.remove('alice', 'report', 'v1')).toBe(5)
    expect(occ.list('bob', 'report', 'v1').rows).toHaveLength(5)
    expect(occ.removeAll('bob')).toBe(5)
    expect(occ.removeAll('carol')).toBe(0)
  })

  it('lists in deterministic order with opaque bounded cursors', () => {
    const occ = fresh()
    occ.index('alice', 'report', 'v1', quarterly)
    const seen: Array<{ page: number; start: number; end: number }> = []
    let cursor: string | undefined
    do {
      const { rows, nextCursor } = occ.list('alice', 'report', 'v1', { cursor, limit: 2 })
      expect(rows.length).toBeLessThanOrEqual(2)
      seen.push(...rows.map(({ page, start, end }) => ({ page, start, end })))
      cursor = nextCursor
    } while (cursor)
    expect(seen).toEqual(
      quarterly
        .map(({ page, start, end }) => ({ page, start, end }))
        .sort((a, b) => a.page - b.page || a.start - b.start),
    )
    // Limit is clamped and exhausted listings return no cursor.
    const big = occ.list('alice', 'report', 'v1', { limit: 1000 })
    expect(big.rows).toHaveLength(5)
    expect(big.nextCursor).toBeUndefined()
    const single = occ.list('alice', 'report', 'v1', { limit: 1 })
    expect(single.rows).toHaveLength(1)
    expect(typeof single.nextCursor).toBe('string')
    expect(() => occ.list('alice', 'report', 'v1', { cursor: 'not-a-cursor' })).toThrow(
      'Invalid listing cursor',
    )
  })
})
