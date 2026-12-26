import { expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { buildAliasIndex, findAliasMatches } from './DocumentAliases.js'
import { documentStructure } from './DocumentStructure.js'
import { DocumentOccurrences } from './DocumentOccurrences.js'

it('reopens catalog spans in repeated document sections without conflating ambiguous entries', () => {
  const db = new Database(':memory:')
  try {
    const store = new DocumentOccurrences(db)
    const pages = Array.from({ length: 500 }, (_, i) => ({
      pageNumber: i + 1,
      text: 'Camera handbook\n# Chapter ' + (i + 1) + '\nCamera XR500\nDesk copy',
    }))
    const catalog = buildAliasIndex([
      { name: 'Camera', id: 'camera' },
      { name: 'Camera XR500', id: 'camera-xr500' },
    ])
    const layout = documentStructure(pages)
    expect(layout.pages.at(-1)?.headings).toContainEqual(expect.objectContaining({ line: 2 }))
    for (const page of pages) {
      const matches = findAliasMatches(page.text, catalog)
      const spans = matches.map((hit) => ({
        page: page.pageNumber,
        start: hit.start,
        end: hit.end,
        snippet: page.text.slice(hit.start, hit.end),
      }))
      expect(store.index('alice', 'manual', 'r1', spans)).toBe(3)
      expect(store.index('alice', 'manual', 'r1', spans)).toBe(0)
    }
    const rows = []
    let cursor: string | undefined
    do {
      const batch = store.list('alice', 'manual', 'r1', { cursor, limit: 87 })
      rows.push(...batch.rows)
      cursor = batch.nextCursor
    } while (cursor)
    expect(rows).toHaveLength(1500)
    expect(rows.at(-1)).toMatchObject({ page: 500, snippet: 'Camera XR500' })
    for (const row of rows) expect(pages[row.page - 1]!.text.slice(row.start, row.end)).toBe(row.snippet)
    expect(store.list('bob', 'manual', 'r1').rows).toHaveLength(0)
    expect(store.list('alice', 'manual', 'r2').rows).toHaveLength(0)
  } finally {
    db.close()
  }
})
