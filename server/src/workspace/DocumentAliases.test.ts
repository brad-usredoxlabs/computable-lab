import { describe, it, expect } from 'vitest'
import {
  buildAliasIndex,
  findAliasMatches,
  suggestAliases,
  type AliasEntry,
  type AliasSuggestion,
} from './DocumentAliases'

// Generic office-catalog vocabulary for printer and camera equipment only.
// All fixtures are disposable in-memory literals; no disk, network, or model
// access is involved anywhere in this suite.
const PRINTER_ENTRIES: AliasEntry[] = [
  { name: 'LaserJet 4000', synonyms: ['LJ4000'], id: 'printer-lj4000' },
  { name: 'HP 4000' },
  { name: 'laser printer', synonyms: ['LP', 'Printer'] },
  { name: 'toner cartridge', synonyms: ['toner'] },
  { name: 'Paper Jam Recovery Kit', id: 'kit-pjrk' },
]

const CAMERA_ENTRIES: AliasEntry[] = [
  { name: 'Canon EOS', synonyms: ['EOS body'], id: 'cam-eos' },
  { name: 'Canon', id: 'cam-canon' },
  { name: 'digital camera', synonyms: ['camera', 'DC'] },
  { name: 'battery grip' },
]

const printerIndex = buildAliasIndex(PRINTER_ENTRIES)
const cameraIndex = buildAliasIndex(CAMERA_ENTRIES)

function spanOf(text: string, suggestion: AliasSuggestion): string {
  return text.slice(suggestion.start, suggestion.end)
}

describe('DocumentAliases', () => {
  describe('exact source spans', () => {
    it('preserves case and exact offsets into the source text', () => {
      const text = 'The PRINTER on the 2nd floor uses a LaserJet 4000 cartridge.'
      const suggestions = findAliasMatches(text, printerIndex)
      const printer = suggestions.find((s) => s.entryName === 'laser printer')
      expect(printer).toBeDefined()
      expect(spanOf(text, printer!)).toBe('PRINTER')
      const lj = suggestions.find((s) => s.entryName === 'LaserJet 4000')
      expect(lj).toBeDefined()
      expect(spanOf(text, lj!)).toBe('LaserJet 4000')
      // Every suggestion's span slices back to one of its candidate
      // surfaces (modulo case, which is preserved from the document).
      for (const s of suggestions) {
        const slice = text.slice(s.start, s.end).toLowerCase().replace(/\s+/g, ' ')
        expect(s.candidates.map((c) => c.toLowerCase().replace(/\s+/g, ' '))).toContain(slice)
      }
    })

    it('matches multi-word names with whitespace runs in the document', () => {
      const text = 'We stock a TONER    CARTRIDGE for this unit.'
      const matches = findAliasMatches(text, printerIndex)
      const toner = matches.find((m) => m.candidates.includes('toner cartridge'))
      expect(toner).toBeDefined()
      expect(spanOf(text, toner!)).toBe('TONER    CARTRIDGE')
      // The shorter "toner" surface is preserved as its own match too.
      const short = matches.find((m) => m.start === toner!.start && m.end === 16)
      expect(short).toBeDefined()
      expect(spanOf(text, short!)).toBe('TONER')
    })
  })

  describe('model numbers and word boundaries', () => {
    it('matches model numbers only as whole words', () => {
      const text = 'Unit LJ4000 works; the LJ4000X variant does not; 4000 mAh battery included.'
      const matches = findAliasMatches(text, printerIndex)
      const ljHits = matches.filter((m) => m.entryName === 'LaserJet 4000')
      expect(ljHits).toHaveLength(1)
      expect(spanOf(text, ljHits[0]!)).toBe('LJ4000')
      // "LJ4000X" and bare "4000" must not produce LaserJet 4000 matches.
      expect(matches.some((m) => m.start === text.indexOf('4000 mAh'))).toBe(false)
    })

    it('does not substring-match entry names inside longer words', () => {
      const text = 'print and printership and cam and camcorder and camerawork'
      const matches = findAliasMatches(text, printerIndex)
      // "print" must not match "printer" entry, "Printer" surface either.
      expect(matches.filter((m) => m.entryName === 'laser printer')).toHaveLength(0)
      const camMatches = findAliasMatches(text, cameraIndex)
      expect(camMatches).toHaveLength(0)
    })

    it('treats a hyphen as a word boundary, not a substring join', () => {
      const text = 'camera-ready units'
      const matches = findAliasMatches(text, cameraIndex)
      const camera = matches.find((m) => m.entryName === 'digital camera')
      expect(camera).toBeDefined()
      expect(spanOf(text, camera!)).toBe('camera')
    })

    it('matches case variants with original-case spans', () => {
      const text = 'printer Printer PRINTER lp'
      const matches = findAliasMatches(text, printerIndex)
      const laserPrinter = matches.filter((m) => m.entryName === 'laser printer')
      expect(laserPrinter.map((m) => spanOf(text, m))).toEqual(['printer', 'Printer', 'PRINTER', 'lp'])
    })

    it('camera vocabulary respects boundaries', () => {
      const text = 'A camera and DC and cameras are here.'
      const matches = findAliasMatches(text, cameraIndex)
      const dc = matches.filter((m) => spanOf(text, m) === 'DC')
      expect(dc.length).toBeGreaterThan(0)
      expect(matches.some((m) => m.start === text.indexOf('cameras'))).toBe(false)
    })
  })

  describe('overlaps and ambiguity', () => {
    it('preserves nested matches from different entries and flags both ambiguous', () => {
      const text = 'A Canon EOS body sits on the shelf.'
      const matches = findAliasMatches(text, cameraIndex)
      const canon = matches.find((m) => m.entryName === 'Canon' && m.start === 2)
      const eos = matches.find((m) => m.entryName === 'Canon EOS' && m.start === 2)
      expect(canon).toBeDefined()
      expect(eos).toBeDefined()
      expect(spanOf(text, canon!)).toBe('Canon')
      expect(spanOf(text, eos!)).toBe('Canon EOS')
      expect(canon!.ambiguous).toBe(true)
      expect(eos!.ambiguous).toBe(true)
      expect(canon!.candidates).toEqual(expect.arrayContaining(['Canon', 'Canon EOS']))
      expect(eos!.candidates).toEqual(expect.arrayContaining(['Canon', 'Canon EOS']))
    })

    it('keeps every candidate when the same surface appears in two entries', () => {
      const entries: AliasEntry[] = [
        { name: 'Alpha Kit', synonyms: ['AK'], id: 'a' },
        { name: 'Beta Kit', synonyms: ['AK'] },
      ]
      const text = 'Order one AK today.'
      const matches = suggestAliases(text, entries)
      const ak = matches.filter((m) => m.start === 10)
      expect(ak.length).toBeGreaterThanOrEqual(1)
      expect(ak.every((m) => m.ambiguous)).toBe(true)
      const allCandidates = new Set(ak.flatMap((m) => m.candidates))
      expect(allCandidates).toContain('AK')
      const names = new Set(ak.map((m) => m.entryName))
      expect(names).toEqual(new Set(['Alpha Kit', 'Beta Kit']))
    })

    it('deterministic ordering: by start, then end', () => {
      const text = 'Canon EOS near Canon'
      const matches = findAliasMatches(text, cameraIndex)
      const starts = matches.map((m) => m.start)
      expect(starts).toEqual([...starts].sort((a, b) => a - b))
      const sameStart = matches.filter((m) => m.start === 0)
      const ends = sameStart.map((m) => m.end)
      expect(ends).toEqual([...ends].sort((a, b) => a - b))
    })
  })

  describe('optional supplied ids', () => {
    it('carries entry ids onto suggestions only', () => {
      const text = 'A LaserJet 4000 printer needs a toner cartridge and a Paper Jam Recovery Kit.'
      const matches = findAliasMatches(text, printerIndex)
      const withId = matches.filter((m) => m.id !== undefined)
      expect(withId.map((m) => m.id).sort()).toEqual(['kit-pjrk', 'printer-lj4000'])
      const noId = matches.filter((m) => m.id === undefined)
      expect(noId.length).toBeGreaterThan(0)
      // Suggestions never invent ids for entries that lack one.
      for (const m of noId) expect('id' in m).toBe(false)
    })
  })

  describe('index construction', () => {
    it('skips empty names and still matches valid entries', () => {
      const entries: AliasEntry[] = [{ name: '' }, { name: '   ' }, { name: 'Desk' }]
      const index = buildAliasIndex(entries)
      expect(index.surfaces.some((s) => s.entryName === 'Desk')).toBe(true)
      expect(index.surfaces.every((s) => s.normalized.length > 0)).toBe(true)
      const text = 'A Desk.'
      const matches = findAliasMatches(text, index)
      expect(matches.map((m) => m.entryName)).toEqual(['Desk'])
      expect(matches.every((m) => !m.ambiguous)).toBe(true)
    })

    it('returns no suggestions for text without any surface', () => {
      expect(findAliasMatches('Nothing relevant here.', cameraIndex)).toHaveLength(0)
    })
  })
})
it('keeps distinct vocabulary IDs for the same name', () => {
  const hits = suggestAliases('Camera', [
    { name: 'Camera', id: 'a' },
    { name: 'Camera', id: 'b' },
  ])
  expect(hits.map((hit) => hit.id)).toEqual(['a', 'b'])
  expect(hits.every((hit) => hit.ambiguous)).toBe(true)
})
it('does not propagate unrelated names through a chain of overlaps', () => {
  const hits = suggestAliases('Desk lamp switch', [
    { name: 'Desk' },
    { name: 'Desk lamp' },
    { name: 'lamp switch' },
  ])
  expect(hits.at(-1)?.candidates).not.toContain('Desk')
})
