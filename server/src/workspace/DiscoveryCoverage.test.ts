import { describe, expect, it } from 'vitest'
import { scanChunk } from './ScientificWorkspace.js'
import type { SourceDocument } from '../ingestion/SourceFamilyExtractor.js'

/**
 * D7 — Independent benchmark for the exported `scanChunk` (pure function, no DB/network).
 *
 * Fixture: synthetic 500-page printer manual. Each page carries
 *  - a unique page marker line,
 *  - 3 distinct heading lines, one per selected category (protocol/formulation/instrument),
 *  - a bare model-number line that matches ZERO patterns (negative control),
 *  - neutral filler.
 *
 * ACCEPTANCE TARGET: a full scan of this 500-page manual must yield 1500 findings
 * (3 per page x 500 pages) with `truncated === false`.
 *
 */

const SELECTED = ['protocol', 'formulation', 'instrument']
const NEGATIVE_MARKER = 'MN-42B'

// Structural mirrors of the private types in ScientificWorkspace.ts.
type Finding = { category: string; page: number; text: string; status: 'provisional' }
type Scan = { page: number; offset: number; findings: Finding[]; truncated: boolean }

const freshScan = (): Scan => ({ page: 0, offset: 0, findings: [], truncated: false })

/** Synthetic office manual: `pages` normal pages plus one optional ~70k-char page. */
function makeManual(pages = 500, oversizedPage = false): SourceDocument {
  const built = []
  for (let n = 1; n <= pages; n++) {
    built.push({
      pageNumber: n,
      text: [
        `<PAGE-${n}> section marker`,
        `Protocol ${n}: quarterly servicing routine`,
        `Formulation ${n}: cleaning solution 5 percent`,
        `Instrument ${n}: fuser assembly calibration`,
        `Model unit: ${NEGATIVE_MARKER} (bare reference, no category keyword)`,
        `Section ${n} general notes and safety reminders.`,
      ].join('\n'),
    })
  }
  if (oversizedPage) {
    // ~70k chars forces the offset path (32k chunk constant) and the 256-char
    // lookback overlap. Headings sit near the top so no chunk boundary lands
    // inside a heading line; boundaries only split neutral filler lines.
    const lines = [
      `<PAGE-${pages + 1}> oversized section marker`,
      `Protocol ${pages + 1}: extended servicing routine`,
      `Formulation ${pages + 1}: extended cleaning solution 5 percent`,
      `Instrument ${pages + 1}: extended fuser assembly calibration`,
      `Model unit: ${NEGATIVE_MARKER} (bare reference, no category keyword)`,
    ]
    let i = 0
    let len = lines.join('\n').length
    while (len < 70000) {
      const line = `Filler line ${i}: neutral pagination content, no category keywords.`
      lines.push(line)
      len += line.length + 1
      i++
    }
    built.push({ pageNumber: pages + 1, text: lines.join('\n') })
  }
  return { id: 'd7-fixture', title: 'Synthetic Printer Manual', fileName: 'manual.txt', pages: built }
}

/** Drive the scan loop exactly as the discovery job does, until every page is walked. */
function runFullScan(doc: SourceDocument, selected: string[], initial?: Scan): Scan {
  const scan = initial ?? freshScan()
  let guard = 0
  while (scan.page < doc.pages.length) {
    if (++guard > doc.pages.length * 4 + 16) throw new Error('scan did not advance')
    scanChunk(doc, scan, selected)
  }
  return scan
}

const dedupKey = (f: Finding) => `${f.page}\u0000${f.category}\u0000${f.text}`

function expectNoDuplicateKeys(findings: Finding[]) {
  const keys = findings.map(dedupKey)
  expect(new Set(keys).size).toBe(keys.length)
}

/**
 * Reusable acceptance regression assertion for the D7 target:
 * `count` findings, covering every page `pages` of the manual, not truncated,
 * no duplicates, negative control absent.
 */
function expectFullCoverage(findings: Finding[], count: number, pages: number) {
  expect(findings.length).toBe(count)
  const covered = new Set(findings.map((f) => f.page))
  for (let n = 1; n <= pages; n++) expect(covered.has(n)).toBe(true)
  expect(covered.size).toBe(pages)
  expectNoDuplicateKeys(findings)
  expect(findings.every((f) => !f.text.includes(NEGATIVE_MARKER))).toBe(true)
}

describe('D7 scanChunk benchmark — synthetic 500-page manual', () => {
  it('walks every page and records count/coverage', () => {
    const doc = makeManual(500)
    const scan = freshScan()
    while (scan.page < doc.pages.length) scanChunk(doc, scan, SELECTED)
    const covered = new Set(scan.findings.map((f) => f.page))
    expect(scan.page).toBe(500)
    expect(covered.size).toBe(500)
    console.log(
      `[D7] coverage: findings=${scan.findings.length} truncated=${scan.truncated} pagesWalked=${scan.page}/500 pagesWithFindings=${covered.size}`,
    )
  })

  it('negative control: the bare model number never produces a finding', () => {
    const doc = makeManual(500)
    const scan = runFullScan(doc, SELECTED)
    // Every finding must come from a heading line, never the model-number line.
    expect(scan.findings.length).toBeGreaterThan(0)
    for (const f of scan.findings) {
      expect(f.text).not.toContain(NEGATIVE_MARKER)
      expect(f.text).not.toMatch(/Model unit/i)
    }
    // And each kept finding must trace back to a heading line of the claimed page.
    for (const f of scan.findings) {
      const pageText = doc.pages[f.page - 1]!.text
      expect(pageText.split('\n').some((line) => line.includes(f.text))).toBe(true)
      expect(SELECTED).toContain(f.category)
    }
  })

  it('checkpoint replay (JSON round-trip) matches an uninterrupted run exactly', () => {
    // Mirrors the discovery job: save(...) serializes the scan; restart restores
    // it with JSON.parse(job.checkpoint) merged over a fresh scan.
    const doc = makeManual(500)
    const uninterrupted = runFullScan(doc, SELECTED)

    const partial = freshScan()
    const K = 120 // checkpoint mid-document
    while (partial.page < K) scanChunk(doc, partial, SELECTED)
    const restored: Scan = JSON.parse(JSON.stringify(partial))
    const replayed = runFullScan(doc, SELECTED, restored)

    expect(replayed).toEqual(uninterrupted)
    expect(replayed.page).toBe(500)
    // No duplicated or lost findings from the lookback overlap around the checkpoint.
    expectNoDuplicateKeys(replayed.findings)
  })

  it('resuming a checkpoint mid-chunk on a 70k page completes without duplicates', () => {
    // Exercises the 32k offset path and the 256-char lookback overlap.
    const doc = makeManual(0, true) // single ~70k-char page (pageNumber 1)
    const scan = freshScan()
    scanChunk(doc, scan, SELECTED) // first 32k chunk only
    expect(scan.page).toBe(0)
    expect(scan.offset).toBeGreaterThan(0)
    const restored: Scan = JSON.parse(JSON.stringify(scan))
    const done = runFullScan(doc, SELECTED, restored)
    expect(done.page).toBe(1)
    expectNoDuplicateKeys(done.findings)
    expect(done.findings.length).toBeGreaterThanOrEqual(3)
  })

  it('deduplication: rescanning the same page adds no duplicate (text, category, page)', () => {
    const doc = makeManual(3)
    const scan = freshScan()
    scanChunk(doc, scan, SELECTED) // page 1
    const firstPageFindings = scan.findings.length
    expect(firstPageFindings).toBe(3) // one heading per selected category
    scan.page = 0 // rewind and rescan the same page (worst case for dedup)
    scan.offset = 0
    scanChunk(doc, scan, SELECTED)
    expect(scan.findings.length).toBe(firstPageFindings)
    expectNoDuplicateKeys(scan.findings)
  })

  it('repeated full runs are deterministic and identical', () => {
    const doc = makeManual(500)
    const a = runFullScan(doc, SELECTED)
    const b = runFullScan(doc, SELECTED)
    expect(b).toEqual(a)
  })

  it('timing: full 500-page run stays well under a loose 10s bound', () => {
    const doc = makeManual(500)
    const started = performance.now()
    const scan = runFullScan(doc, SELECTED)
    const elapsedMs = performance.now() - started
    console.log(`[D7] timing: full 500-page scan in ${elapsedMs.toFixed(1)}ms`)
    expect(scan.page).toBe(500)
    expect(elapsedMs).toBeLessThan(10000) // benchmark bound, deliberately loose
  })

  it('acceptance: full scan yields 1500 findings across 500 pages, truncated=false', () => {
    const doc = makeManual(500)
    const scan = runFullScan(doc, SELECTED)
    expect(scan.truncated).toBe(false)
    expectFullCoverage(scan.findings, 1500, 500)
  })
})
