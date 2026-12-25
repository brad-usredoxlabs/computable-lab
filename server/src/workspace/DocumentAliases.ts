/**
 * Local document terminology suggestions.
 *
 * Standalone, pure module: matches supplied generic office-catalog names and
 * synonyms against a document string and returns suggestions carrying the
 * exact source span (start/end offsets) of each matched surface. No remote
 * lookup, no filesystem or model access, no writes.
 *
 * Semantics:
 * - Case-insensitive, whole-word matching. Multi-word names match contiguous
 *   spans, so internal whitespace in the document may differ (runs of
 *   whitespace collapse to a single space when matching).
 * - Spans always index into the original source text; the matched surface
 *   preserves the document's original case and whitespace (slicing with
 *   [start, end) returns the verbatim source substring).
 * - Overlapping matches from different entries are all preserved. A
 *   suggestion is marked ambiguous when more than one entry could have
 *   produced its span, and `candidates` lists every matched entry name.
 * - Optional supplied vocabulary `id`s are carried through to suggestions
 *   only; they are never validated, resolved, or fetched anywhere.
 */

export interface AliasEntry {
  /** Canonical office-catalog term, e.g. "laser printer". */
  name: string
  /** Additional surface forms that resolve to `name`. */
  synonyms?: string[]
  /** Optional supplied vocabulary id; surfaced on suggestions only. */
  id?: string
}

export interface AliasSuggestion {
  /** Canonical entry name this surface resolved to. */
  entryName: string
  /** Exact source span start (inclusive), into the source text. */
  start: number
  /** Exact source span end (exclusive), into the source text. */
  end: number
  /** Optional supplied vocabulary id; present only when the entry had one. */
  id?: string
  /** True when the span was matched by more than one entry name. */
  ambiguous: boolean
  /** Every entry surface that matched this span, deterministically ordered. */
  candidates: string[]
}

interface Surface {
  /** Original surface form as supplied (first-seen casing). */
  display: string
  /** Whitespace-normalized lowercase form used for matching. */
  normalized: string
  entryName: string
  id?: string
}

export interface AliasIndex {
  /** All indexed surfaces (entries plus synonyms), in insertion order. */
  readonly surfaces: readonly Surface[]
}

/**
 * Build an alias index from supplied entries.
 *
 * Duplicate surfaces (same normalized text from any entry or synonym) are
 * preserved: they represent genuine ambiguity and are reported together at
 * match time. Entries with empty names, or with no usable surface at all,
 * are skipped rather than throwing, so partial catalogs still work; callers
 * can inspect `surfaces` to see what was indexed.
 */
export function buildAliasIndex(entries: readonly AliasEntry[]): AliasIndex {
  const surfaces: Surface[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (!entry.name.trim()) continue
    const forms = [entry.name, ...(entry.synonyms ?? [])]
    for (const form of forms) {
      const normalized = normalize(form)
      if (!normalized) continue
      const key = JSON.stringify([normalized, entry.name, entry.id])
      if (seen.has(key)) continue // same surface twice within one entry
      seen.add(key)
      surfaces.push({
        display: typeof form === 'string' ? form : normalized,
        normalized,
        entryName: entry.name,
        ...(entry.id !== undefined ? { id: entry.id } : {}),
      })
    }
  }
  return { surfaces }
}

function normalize(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ')
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface MatchRecord {
  start: number
  end: number
  surface: Surface
}

/**
 * Find all alias matches in `text`, preserving every overlapping match with
 * exact source spans. Results are ordered by start, then end, then surface.
 */
export function findAliasMatches(text: string, index: AliasIndex): AliasSuggestion[] {
  const records: MatchRecord[] = []
  for (const surface of index.surfaces) {
    // Each whitespace run in the normalized surface matches one or more
    // whitespace runs in the document; word boundaries enforce whole-word
    // matching on both ends.
    const pattern = escapeRegExp(surface.normalized).replace(/ /g, '\\s+')
    const regex = new RegExp(`(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])`, 'giu')
    let match: RegExpExecArray | null
    while ((match = regex.exec(text)) !== null) {
      if (match[0].length === 0) continue // safety against empty surfaces
      records.push({ start: match.index, end: match.index + match[0].length, surface })
      if (match.index === regex.lastIndex) regex.lastIndex++
    }
  }
  records.sort(
    (a, b) => a.start - b.start || a.end - b.end || a.surface.normalized.localeCompare(b.surface.normalized),
  )

  // Only overlapping source spans can be ambiguous. Compare the original
  // surfaces so ambiguity never spreads transitively to an unrelated span.
  const suggestions: AliasSuggestion[] = records.map(({ start, end, surface }) => ({
    entryName: surface.entryName,
    start,
    end,
    ...(surface.id !== undefined ? { id: surface.id } : {}),
    ambiguous: false,
    candidates: [surface.display],
  }))
  for (const [i, a] of suggestions.entries()) {
    for (let j = i + 1; j < suggestions.length; j++) {
      const b = suggestions[j]!
      if (b.start >= a.end) break
      if (a.entryName === b.entryName && a.id === b.id) continue
      a.ambiguous = b.ambiguous = true
      const left = records[i]!.surface.display
      const right = records[j]!.surface.display
      if (!a.candidates.includes(right)) a.candidates.push(right)
      if (!b.candidates.includes(left)) b.candidates.push(left)
    }
  }
  return suggestions
}

/**
 * Convenience wrapper: build suggestions for `text` from freshly supplied
 * entries. Pure and standalone; use `buildAliasIndex` + `findAliasMatches`
 * when the index is reused across documents.
 */
export function suggestAliases(text: string, entries: readonly AliasEntry[]): AliasSuggestion[] {
  return findAliasMatches(text, buildAliasIndex(entries))
}
