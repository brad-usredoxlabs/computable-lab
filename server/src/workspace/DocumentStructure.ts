// Deterministic, conservative plain-text page structure analysis.
// Input is plain text only (pages as { pageNumber, text }); no extraction,
// no OCR, no layout inference. Every emitted item is traceable to an exact
// page number and 1-based line index. Nothing is renumbered: sparse or
// out-of-order pages keep their own numbers and line ranges.

export type StructurePage = { pageNumber: number; text: string }

export type Heading = {
  pageNumber: number
  line: number
  text: string
  // true when the line only weakly matches heading shape (e.g. a numbered
  // line that could be a body paragraph). Ambiguous candidates are reported
  // as flags, never resolved into confident headings.
  ambiguous: boolean
}

export type TableRegion = {
  pageNumber: number
  // 1-based inclusive line span on the page.
  startLine: number
  endLine: number
}

export type RepeatedLine = {
  pageNumber: number
  line: number
  text: string
}

export type PageStructure = {
  pageNumber: number
  // 1-based inclusive source line span of the page text, or null when the
  // page holds no lines at all.
  range: { startLine: number; endLine: number } | null
  headings: Heading[]
  tableRegions: TableRegion[]
  repeatedHeaders: RepeatedLine[]
  repeatedFooters: RepeatedLine[]
}

export type DocumentStructureResult = {
  pages: PageStructure[]
}

// A line is column-ish when it shows at least two separators: repeated
// pipes, a tab, or runs of 3+ spaces. The separator count is the column
// shape used for grouping; regions require consistent shape across lines.
function columnCount(line: string): number {
  const pipes = line.split('|').length - 1
  if (pipes >= 2) return pipes + 1
  const tabs = line.split('\t').length - 1
  if (tabs >= 1) return tabs + 1
  const runs = line.match(/ {3,}/g)?.length ?? 0
  if (runs >= 2) return runs + 1
  return 0
}

const MARKDOWN_HEADING = /^(#{1,6})\s+(\S.*)$/
const NUMBERED_LINE = /^(\d+(?:\.\d+)*)\.?\s+(\S.*)$/
const ALL_CAPS = /^[A-Z0-9][A-Z0-9 ,:&'()/+.%-]*$/

function headingCandidate(text: string): { text: string; ambiguous: boolean } | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const markdown = MARKDOWN_HEADING.exec(trimmed)
  if (markdown) return { text: markdown[2]!.trim(), ambiguous: false }
  if (trimmed.length > 60) return null
  // All-caps short lines are treated as headings in office manuals.
  if (ALL_CAPS.test(trimmed) && /[A-Z]/.test(trimmed) && !trimmed.endsWith('.')) {
    return { text: trimmed, ambiguous: false }
  }
  // Numbered lines are ambiguous: a short numbered line without terminal
  // sentence punctuation may be a heading ("3.1 Setup"), but it may equally
  // be a body step ("3.1 Insert the paper tray."). Report, do not resolve.
  const numbered = NUMBERED_LINE.exec(trimmed)
  if (numbered && !/[.;:,!?]$/.test(trimmed) && trimmed.split(/\s+/).length <= 8) {
    return { text: trimmed, ambiguous: true }
  }
  return null
}

function nonEmptyIndexes(lines: string[]): number[] {
  const indexes: number[] = []
  for (const [index, line] of lines.entries()) if (line.trim()) indexes.push(index)
  return indexes
}

// Compare repeated-line candidates strictly: only identical trimmed text
// matches. Near-matches that differ only in pagination digits or edition
// numbers therefore fail and are not reported.
function collectRepeated(pages: StructurePage[], edge: 'first' | 'last'): RepeatedLine[] {
  type Candidate = { pageNumber: number; line: number; text: string }
  const candidates: Candidate[] = []
  for (const page of pages) {
    const lines = page.text.split(/\r?\n/)
    const nonEmpty = nonEmptyIndexes(lines)
    if (!nonEmpty.length) continue
    // Position must be consistent: first/last non-empty line, and within
    // the first/last three lines of the page.
    const candidateIdx = edge === 'first' ? nonEmpty[0]! : nonEmpty[nonEmpty.length - 1]!
    const withinEdge = edge === 'first' ? candidateIdx <= 2 : candidateIdx >= lines.length - 3
    if (!withinEdge) continue
    candidates.push({
      pageNumber: page.pageNumber,
      line: candidateIdx + 1,
      text: lines[candidateIdx]!.trim(),
    })
  }
  // Group by exact text; keep only groups spanning >= 3 pages and covering
  // at least two thirds of all pages in the document.
  const groups = new Map<string, Candidate[]>()
  for (const candidate of candidates) {
    const group = groups.get(candidate.text)
    if (group) group.push(candidate)
    else groups.set(candidate.text, [candidate])
  }
  const minPages = 3
  const minCoverage = Math.ceil((pages.length * 2) / 3)
  const matches: RepeatedLine[] = []
  for (const [, group] of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (group.length < minPages) continue
    if (group.length < Math.min(minCoverage, pages.length)) continue
    // A single page contributing more than one candidate is not a repeat.
    const distinctPages = new Set(group.map((c) => c.pageNumber)).size
    if (distinctPages !== group.length) continue
    for (const candidate of group) {
      matches.push({
        pageNumber: candidate.pageNumber,
        line: candidate.line,
        text: candidate.text,
      })
    }
  }
  // Stable ordering: by page number, then line index.
  matches.sort((a, b) => a.pageNumber - b.pageNumber || a.line - b.line)
  return matches
}

function analyzePage(page: StructurePage): PageStructure {
  const lines = page.text.split(/\r?\n/)
  const hasLines = page.text.length > 0 && !(lines.length === 1 && lines[0] === '')
  const headings: Heading[] = []
  const tableRegions: TableRegion[] = []
  if (hasLines) {
    let runStart = -1
    let runShape = 0
    const flush = (endIdx: number): void => {
      if (runStart >= 0 && endIdx - runStart + 1 >= 2) {
        tableRegions.push({
          pageNumber: page.pageNumber,
          startLine: runStart + 1,
          endLine: endIdx + 1,
        })
      }
      runStart = -1
      runShape = 0
    }
    for (const [index, line] of lines.entries()) {
      const heading = headingCandidate(line)
      if (heading)
        headings.push({
          pageNumber: page.pageNumber,
          line: index + 1,
          text: heading.text,
          ambiguous: heading.ambiguous,
        })
      const shape = line.trim() ? columnCount(line) : 0
      if (shape >= 2 && shape === runShape) continue
      flush(index - 1)
      if (shape >= 2) {
        runStart = index
        runShape = shape
      }
    }
    flush(lines.length - 1)
  }
  return {
    pageNumber: page.pageNumber,
    range: hasLines ? { startLine: 1, endLine: lines.length } : null,
    headings,
    tableRegions,
    repeatedHeaders: [],
    repeatedFooters: [],
  }
}

// Pure, deterministic: same input yields deep-equal output; the input is
// never mutated. No randomness, no clock, no locale-dependent ordering.
export function documentStructure(pages: StructurePage[]): DocumentStructureResult {
  const structures = pages.map((page) => analyzePage(page))
  const headers = collectRepeated(pages, 'first')
  const footers = collectRepeated(pages, 'last')
  const headerByPage = new Map<number, RepeatedLine[]>()
  const footerByPage = new Map<number, RepeatedLine[]>()
  for (const header of headers) {
    const list = headerByPage.get(header.pageNumber) ?? []
    list.push(header)
    headerByPage.set(header.pageNumber, list)
  }
  for (const footer of footers) {
    const list = footerByPage.get(footer.pageNumber) ?? []
    list.push(footer)
    footerByPage.set(footer.pageNumber, list)
  }
  for (const structure of structures) {
    structure.repeatedHeaders = headerByPage.get(structure.pageNumber) ?? []
    structure.repeatedFooters = footerByPage.get(structure.pageNumber) ?? []
  }
  return { pages: structures }
}
