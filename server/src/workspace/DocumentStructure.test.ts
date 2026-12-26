import { describe, expect, it } from 'vitest'
import { documentStructure } from './DocumentStructure.js'
import type { StructurePage } from './DocumentStructure.js'

// Disposable synthetic office-manual fixtures. Plain text only.

const HEADER = 'FACILITIES COPIER MANUAL'

function manualPage(body: string[], footerNumber: number): StructurePage {
  return {
    pageNumber: 0,
    text: [HEADER, '', ...body, '', `Page ${footerNumber} of 8`].join('\n'),
  }
}

describe('documentStructure: noisy synthetic office manuals', () => {
  const pages: StructurePage[] = []
  for (let i = 1; i <= 7; i += 1) {
    const page = manualPage(
      i % 2 === 0
        ? ['Clear any jammed paper before restarting the unit.', 'Report toner levels to facilities.']
        : ['Load paper into tray one and align the guides.', 'The control panel shows status messages.'],
      i,
    )
    page.pageNumber = i
    pages.push(page)
  }
  // Late footer-only page: no header, only a noisy page number line.
  const last: StructurePage = { pageNumber: 8, text: 'Page 8 of 8' }
  pages.push(last)

  it('detects the truly repeated header and never the noisy page-number footer', () => {
    const result = documentStructure(pages)
    // Header repeats on the 7 content pages (>= 3 pages, >= 2/3 coverage).
    for (const pageNumber of [1, 2, 3, 4, 5, 6, 7]) {
      const entry = result.pages.find((p) => p.pageNumber === pageNumber)!
      expect(entry.repeatedHeaders).toEqual([{ pageNumber, line: 1, text: HEADER }])
      expect(entry.repeatedFooters).toEqual([])
    }
    // The footer-only late page creates no false repeat, header or footer.
    const tail = result.pages.find((p) => p.pageNumber === 8)!
    expect(tail.repeatedHeaders).toEqual([])
    expect(tail.repeatedFooters).toEqual([])
    expect(tail.range).toEqual({ startLine: 1, endLine: 1 })
  })

  it('preserves exact page numbers and source ranges with no renumbering', () => {
    const result = documentStructure(pages)
    expect(result.pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(result.pages.map((p) => p.range)).toEqual(
      pages.map((p) => ({ startLine: 1, endLine: p.text.split('\n').length })),
    )
  })

  it('reports header line indices traceable to the exact source lines', () => {
    const result = documentStructure(pages)
    for (const page of pages.slice(0, 7)) {
      expect(page.text.split('\n')[0]).toBe(HEADER)
      const entry = result.pages.find((p) => p.pageNumber === page.pageNumber)!
      const headerLine = entry.repeatedHeaders[0]!
      expect(page.text.split('\n')[headerLine.line - 1]).toBe(headerLine.text)
    }
  })
})

describe('documentStructure: ambiguous headings', () => {
  const pages: StructurePage[] = [
    {
      pageNumber: 1,
      text: [
        '# Section One',
        '3.1 Setup',
        '1. Open the tray and load the paper.',
        'WARNING',
        'This line is ordinary prose and should never be a heading.',
      ].join('\n'),
    },
  ]

  it('flags ambiguous candidates and only asserts confident boundaries', () => {
    const result = documentStructure(pages)
    const headings = result.pages[0]!.headings
    expect(headings).toEqual([
      { pageNumber: 1, line: 1, text: 'Section One', ambiguous: false },
      { pageNumber: 1, line: 2, text: '3.1 Setup', ambiguous: true },
      { pageNumber: 1, line: 4, text: 'WARNING', ambiguous: false },
    ])
    // Numbered body sentence and prose lines are excluded entirely.
    expect(headings.some((h) => /load the paper/.test(h.text))).toBe(false)
    expect(headings.some((h) => /ordinary prose/.test(h.text))).toBe(false)
  })
})

describe('documentStructure: table-like regions', () => {
  const pages: StructurePage[] = [
    {
      pageNumber: 2,
      text: [
        'Item\tUnit Price',
        'Toner cartridge\t$89',
        'Drum unit\t$142',
        'Roller kit\t$17',
        '',
        'The price list excludes taxes and delivery.',
        'Total\t\t$248',
      ].join('\n'),
    },
  ]

  it('claims only consistent multi-line column runs, not single aligned lines', () => {
    const result = documentStructure(pages)
    expect(result.pages[0]!.tableRegions).toEqual([{ pageNumber: 2, startLine: 1, endLine: 4 }])
    // The lone aligned line ("Total\t\t$248") is not claimed.
  })

  it('ignores indented prose', () => {
    const prose: StructurePage[] = [
      {
        pageNumber: 3,
        text: ['   The copier requires regular maintenance by', '   trained facilities staff only.'].join(
          '\n',
        ),
      },
    ]
    const result = documentStructure(prose)
    expect(result.pages[0]!.tableRegions).toEqual([])
    expect(result.pages[0]!.headings).toEqual([])
  })
})

describe('documentStructure: late pages, gaps and blanks', () => {
  const pages: StructurePage[] = [
    { pageNumber: 40, text: 'Late appendix starts here.' },
    { pageNumber: 41, text: '' },
    { pageNumber: 45, text: 'Page 45\n\nRevision history ends.' },
  ]

  it('keeps sparse late page numbers and exact ranges without off-by-one', () => {
    const result = documentStructure(pages)
    expect(result.pages.map((p) => p.pageNumber)).toEqual([40, 41, 45])
    expect(result.pages.map((p) => p.range)).toEqual([
      { startLine: 1, endLine: 1 },
      null,
      { startLine: 1, endLine: 3 },
    ])
    // Trailing single-word page: the footer-ish line is not a repeated
    // footer (only one page), and ranges stay exact.
    expect(result.pages[2]!.repeatedFooters).toEqual([])
  })
})

describe('documentStructure: determinism and purity', () => {
  it('is deterministic across runs and never mutates the input', () => {
    const pages: StructurePage[] = [
      {
        pageNumber: 1,
        text: ['HANDLING MANUAL', '1. Read before use', 'A\tB\tC', 'x\ty\tz', 'End of page'].join('\n'),
      },
      { pageNumber: 2, text: ['HANDLING MANUAL', '2. Store upright', 'End of page'].join('\n') },
      { pageNumber: 3, text: ['HANDLING MANUAL', '3. Return to office', 'End of page'].join('\n') },
    ]
    const before = JSON.stringify(pages)
    const first = documentStructure(pages)
    const second = documentStructure(pages)
    expect(second).toEqual(first)
    expect(JSON.stringify(pages)).toBe(before)
  })
})
