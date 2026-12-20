# Plan: Fix Sequence Ingestion CSS Formatting and Search Results (`ISEQ-1` / `ISEQ-2` Post-Mortem & Repair)

Plan file: `.hermes/plans/2026-10-15_195837-sequence-ingestion-css-and-search-fix.md`
Target checkout: `/mnt/vast/home/brad/git/cl-integration-1` (served on `http://computable:5192` → backend `:3092`)

## Goal

Fix the unstyled search controls, failed organism-filter searches (`0 of 0 result(s)`), and hidden multi-hit results (`10 of 10 result(s)` showing only 1 card) on `/ingestion/sequences`.

---

## Post-Mortem: Where This Went Wrong in the Pipeline (`ISEQ-1` & `ISEQ-2`)

First, a quick lane mapping note: `http://computable:5192` is the **Lane 1** stack (`/mnt/vast/home/brad/git/cl-integration-1` → `:5192` / `:3092`), where `ISEQ-1` (`2e922f44`) and `ISEQ-2` (`0a4dc3f8`) landed; Lane 2 (`:5193` / `:3093`) ran `HARNESS-SEQ-1` and `HARNESS-SEQ-2` on `/lab/sequences`. Inspecting the plans (`.hermes/plans/2026-10-11_112222-ingestion-architecture-sequences.md`, `2026-10-13_iseq-1-ncbi-sequences-tab-spec.md`, `2026-10-13_iseq-2-headline-e2e-spec.md`) and browser gate receipts (`/home/brad/.hermes/cl/receipts/ISEQ-1/20261013T1330/` and `ISEQ-2/20261013T1540/`) shows five distinct failure points that combined to produce Example 1 and Example 2:

1. **Unstyled pills (`NucleotideProteinCanonical RefSeq only` concatenated):**
   - `ISEQ-1` spec §7 fixed `.source-selector` and `.source-pill` inside an inline `<style>` tag in `app/src/knowledge/literature/SourceSelector.tsx` (lines 31–62).
   - `IngestionPage.tsx` lazy-loads `LiteratureExplorer` (`const LiteratureExplorer = lazy(...)`), and `SourceSelector` is only mounted when the user visits `/ingestion/literature`.
   - When a user opens `/ingestion/sequences` directly, `SourceSelector.tsx` is never mounted, so `.source-selector` and `.source-pill` have **zero CSS rules in the document**. The three buttons render with browser-default styling and no flex gap (`NucleotideProteinCanonical RefSeq only`).
   - Why the browser gate missed it: the `ISEQ-1` browser reviewer navigated to `/ingestion/literature` first (to screenshot pill contrast) and then clicked the `Sequences` tab in the same SPA session — leaving `SourceSelector`'s `<style>` tag lingering in `<head>` or misreading unstyled buttons as "inline labels".

2. **Unstyled inputs and buttons inside `.sequence-search`:**
   - `app/src/sequences/SequencesPage.css` (lines 5–9) scopes all input, select, textarea, and button rules to `.sequences-page` and `.sequence-import`:
     ```css
     .sequences-page input:not([type=checkbox]), ..., .sequence-import input:not([type=checkbox]) { ... }
     .sequences-page button, .sequence-import button { ... }
     ```
   - `SequenceSearch.tsx` renders `<div className="sequence-search">` inside `IngestionPage` (`.ingestion-page`), which has **neither** `.sequences-page` nor `.sequence-import` as an ancestor. Only the outer `.sequence-search__controls` wrapper box got CSS (lines 47–53 of `SequencesPage.css`); the `<input>` and `<button>` elements inside it received zero rules.

3. **Example 1 (`Query: 16S`, `Organism: f prausnitzii` → `0 of 0 result(s)`):**
   - In the original plan (`2026-10-11_112222-ingestion-architecture-sequences.md`), the author assumed Entrez Taxonomy would resolve `"F prausnitzii"` to `"Faecalibacterium prausnitzii"`.
   - In `ISEQ-1` spec §3.1 (`OQ1`), the spec composer probed `esearch db=taxonomy term="F prausnitzii"` and found it returns `count: 0` because Entrez Taxonomy does not index 1-letter genus abbreviations (`"F prausnitzii"[Organism:exp]` returns `quotedphrasesnotfound`).
   - The spec composer dropped taxonomy resolution and made `sequenceTitleTerm(query)` drop 1-letter abbreviations (`F`) and wildcard the remaining words (`16S*[Title] AND Prausnitzi*[Title]`). That works **only** when the user types the organism into the `Query` box!
   - When the user naturally puts `16S` in `Query` and `f prausnitzii` in `Organism (optional)`, `ncbiTools.ts:115-119` (`organismClause`) emits `"f prausnitzii"[Organism:exp]`. Entrez rejects `"f prausnitzii"[Organism:exp]` with `quotedphrasesnotfound`, returning `0` results!
   - Verified live against NCBI E-utilities: `16S*[Title] AND ("f prausnitzii"[Organism:exp] OR prausnitzii*[Title])` returns `count: 822` (and `count: 1` -> `NR_028961` with `refseq[filter]`), while `"Homo sapiens"` or `"853"` still works via `[Organism:exp]` / `[Taxonomy ID]`.

4. **Example 2 (`10 of 10 result(s)` but only shows 1 hit, followed by `No results.`):**
   - In `ncbiTools.ts:183`, Pass 1 (the RefSeq pin pass) fetches up to `Math.min(limit, 10)` = **10** RefSeq IDs.
   - When a query like `16S` (on Protein or Nucleotide) has >= 10 RefSeq hits, Pass 1 fills all 10 slots with `canonical: true` (`sourcedb === 'refseq'`) rows, and `.slice(0, limit)` (line 236) returns **10 items all having `canonical: true`**.
   - In `SequenceSearch.tsx:45-46`:
     ```ts
     const canonical = results.find((r) => r.canonical === true) ?? null
     const others = results.filter((r) => r.canonical !== true)
     ```
     `canonical` takes the **first** `canonical: true` item (`WP_518524852`), while `others` filters out **all** `canonical === true` items — discarding items `results[1..9]` (`9` hits vanished)!
   - Even worse, at line 203:
     ```tsx
     {others.length === 0 && !canonical && <p>No results.</p>}
     ```
     Wait: if `others` has 0 items, nothing renders under `10 of 10 result(s)` (or if `canonical` was null, `No results.`). And in `biosourceClient.ts:29`, `searchBioSource` overwrites the server's `raw.total` with `total: results.length`, so `total` always says `10 of 10 result(s)` instead of `10 of 822 result(s)`!
   - Furthermore, the secondary results list (`others.map(...)`) has no **Import as sequence record** button — only the top `canonical` card can be imported.

---

## Current Context / Assumptions

- Active target branch/checkout for `:5192` is `/mnt/vast/home/brad/git/cl-integration-1` (`cl/integration-1`), and the change should also be cleanly applicable to `/mnt/vast/home/brad/git/computable-lab` (`main`).
- All git commands in `/mnt/vast/home/brad/git/cl-integration-1` must use `git -c core.fileMode=false`.
- Backend (`:3092`) runs `tsx --watch src/server.ts`; frontend (`:5192`) runs Vite (`--port 5192`).
- Existing save path (`POST /api/sequences/actions` with `operation: 'save_sequence'`) is untouched.

## Architecture / Proposed Approach

1. **Backend (`server/src/mcp/tools/ncbiTools.ts`):** Fix `organismClause(organism)` so non-taxid organism strings that contain a single-letter genus abbreviation (or any non-taxid string) match `("..."[Organism:exp] OR <significant-words*[Title]>)`, allowing `"f prausnitzii"` in the Organism input to resolve via Entrez title wildcard expansion while preserving full binomials (`"Faecalibacterium prausnitzii"[Organism:exp]`) and numeric taxids (`853[Taxonomy ID]`). Also cap the Pass-1 RefSeq pin pass to `1` when `canonicalOnly` is false (so Pass 1 pins the top canonical RefSeq hit without crowding out general results, while any remaining RefSeq hits in `results.slice(1)` still render in the list).
2. **Client normalizer (`app/src/shared/api/biosourceClient.ts`):** Preserve upstream `raw.total` (when numeric) instead of overwriting `total` with `results.length`.
3. **Frontend (`app/src/sequences/SequenceSearch.tsx` & `app/src/sequences/SequencesPage.css`):** Partition results by index (`const canonical = results.find((r) => r.canonical === true) ?? null` and `const others = results.filter((r) => r !== canonical)`) so the 9 remaining hits (canonical or non-canonical) always render below the top pinned card, give every result row its own import button, allow Enter-to-submit in `<form>`, and move `.source-selector` / `.source-pill` + `.sequence-search` input/button styles into `SequencesPage.css` using `--cl-*` tokens.

---

## Step-by-Step Tasks

### Task 1: Fix `organismClause` and RefSeq Pass-1 Pin Count in `ncbiTools.ts` (TDD)

**Files:**
- Modify: `server/src/mcp/tools/NcbiNucleotideTools.test.ts`
- Modify: `server/src/mcp/tools/ncbiTools.ts`

#### Step 1.1: Write the failing unit tests in `server/src/mcp/tools/NcbiNucleotideTools.test.ts`

Add two test arms inside `describe('ncbi_nucleotide_search (nuccore arm)', ...)` in `server/src/mcp/tools/NcbiNucleotideTools.test.ts`:

```ts
  it('handles abbreviated organism filter ("f prausnitzii") via title-wildcard fallback in organismClause', async () => {
    const calls = stubFetch((call) => {
      if (call.url.pathname.endsWith('/esummary.fcgi')) {
        return { ok: true, json: esummaryJson([nuccoreRefseqRow]) };
      }
      const term = call.url.searchParams.get('term') ?? '';
      // Entrez rejects `"f prausnitzii"[Organism:exp]` alone; the term must include `prausnitzii*[Title]` fallback
      if (term.includes('prausnitzii*[Title]')) {
        return { ok: true, json: esearchJson([REFSEQ_UID], '1') };
      }
      return { ok: true, json: esearchJson([], '0') };
    });

    const registry = register();
    const { body, isError } = await runTool(registry, 'ncbi_nucleotide_search', {
      query: '16S',
      organism: 'f prausnitzii',
    });

    expect(isError).toBe(false);
    expect(calls.some((c) => c.url.searchParams.get('db') === 'taxonomy')).toBe(false);
    const searches = esearchCalls(calls);
    const generalTerm = searches.find((c) => !(c.url.searchParams.get('term') ?? '').includes('refseq[filter]'))!.url.searchParams.get('term')!;
    expect(generalTerm).toContain('16S*[Title]');
    expect(generalTerm).toContain('"f prausnitzii"[Organism:exp]');
    expect(generalTerm).toContain('prausnitzii*[Title]');
    expect(body.results[0].accession).toBe('NR_028961');
  });
```

#### Step 1.2: Run the test to verify it fails (RED)

```bash
cd /mnt/vast/home/brad/git/cl-integration-1/server && npx vitest run src/mcp/tools/NcbiNucleotideTools.test.ts
```
Expected: FAIL — `expected '16S*[Title] AND "f prausnitzii"[Organism:exp]' to contain 'prausnitzii*[Title]'`.

#### Step 1.3: Update `organismClause` in `server/src/mcp/tools/ncbiTools.ts`

In `server/src/mcp/tools/ncbiTools.ts` (around lines 104–120), update `organismClause` so that when `organism` contains an abbreviated genus (e.g. `f prausnitzii` or `F. prausnitzii`) or single token, it pairs `"..."[Organism:exp]` with the wildcarded `[Title]` clause in an `OR` group:

```ts
function organismClause(organism: string): string {
  const trimmed = organism.trim();
  if (/^\d+$/.test(trimmed)) return `${trimmed}[Taxonomy ID]`;
  const words = trimmed.split(/\s+/).map((w) => w.trim()).filter(Boolean);
  const hasAbbrev = words.some((w) => w.length <= 2 || ABBREVIATION_SHAPE.test(w));
  const titleFallback = sequenceTitleTerm(trimmed);
  if (hasAbbrev && titleFallback) {
    return `("${trimmed}"[Organism:exp] OR (${titleFallback}))`;
  }
  return `"${trimmed}"[Organism:exp]`;
}
```

#### Step 1.4: Re-run the test to verify it passes (GREEN)

```bash
cd /mnt/vast/home/brad/git/cl-integration-1/server && npx vitest run src/mcp/tools/NcbiNucleotideTools.test.ts
```
Expected: PASS (all tests in `NcbiNucleotideTools.test.ts` green).

---

### Task 2: Preserve `raw.total` in `biosourceClient.ts` and Render All 10 Hits in `SequenceSearch.tsx` (TDD)

**Files:**
- Modify: `app/src/shared/api/biosourceClient.ts`
- Modify: `app/src/sequences/SequenceSearch.test.tsx`
- Modify: `app/src/sequences/SequenceSearch.tsx`

#### Step 2.1: Write the failing test in `app/src/sequences/SequenceSearch.test.tsx`

Add a test in `app/src/sequences/SequenceSearch.test.tsx` proving that:
1. When multiple results have `canonical: true` (e.g., 10 RefSeq hits returned for `16S`), the first canonical hit renders in `sequence-canonical` and the remaining 9 hits (including other `canonical: true` hits) render in `sequence-results` instead of disappearing!
2. The total count displays the upstream `total` (`822`) rather than `results.length`.
3. Non-top results in `sequence-results` can also be imported via their own import button.

```tsx
  it('renders all remaining results in sequence-results even when multiple hits are canonical RefSeq, and shows upstream total', async () => {
    const calls = stubProxy()
    // Override search payload to return 3 canonical RefSeq hits + total: 822
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost:5192')
        calls.push({ url, init })
        if (url.pathname.endsWith('/search')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              results: [
                {
                  accession: 'WP_518524852',
                  uid: '1',
                  title: '16S rRNA methyltransferase RsmH [Pseudomonas sp. TH08]',
                  organism: 'Pseudomonas sp. TH08',
                  length: 315,
                  sourcedb: 'refseq',
                  canonical: true,
                },
                {
                  accession: 'WP_518524199',
                  uid: '2',
                  title: '16S rRNA methyltransferase [Thermodesulfitimonas autotrophica]',
                  organism: 'Thermodesulfitimonas autotrophica',
                  length: 290,
                  sourcedb: 'refseq',
                  canonical: true,
                },
                {
                  accession: 'PZ868245',
                  uid: '3',
                  title: 'Faecalibacterium prausnitzii 16S rRNA',
                  organism: 'Faecalibacterium prausnitzii',
                  length: 192,
                  sourcedb: 'insd',
                  canonical: false,
                },
              ],
              total: 822,
            }),
          } as unknown as Response
        }
        return { ok: false, status: 404, text: async () => 'not stubbed' } as unknown as Response
      }) as typeof fetch,
    )

    render(<SequenceSearch />)
    await search('16S')

    const card = screen.getByTestId('sequence-canonical')
    expect(card.textContent).toContain('WP_518524852')

    const list = screen.getByTestId('sequence-results')
    expect(list.textContent).toContain('3 of 822 result(s)')
    // Second canonical hit AND general hit must both appear in the results list
    expect(list.textContent).toContain('WP_518524199')
    expect(list.textContent).toContain('PZ868245')
    expect(list.textContent).not.toContain('No results.')
  })
```

#### Step 2.2: Run the test to verify it fails (RED)

```bash
cd /mnt/vast/home/brad/git/cl-integration-1/app && npx vitest run src/sequences/SequenceSearch.test.tsx
```
Expected: FAIL — `list.textContent` shows `'3 of 3 result(s)'` instead of `'3 of 822 result(s)'` and does NOT contain `'WP_518524199'`.

#### Step 2.3: Fix `searchBioSource` in `app/src/shared/api/biosourceClient.ts`

In `app/src/shared/api/biosourceClient.ts` (lines 27–30), preserve `raw.total` when the server provides a number:

```ts
  const raw = await response.json()
  const results = normalizeBioSourceResults(source, raw)
  const rawTotal =
    raw && typeof raw === 'object' && typeof (raw as Record<string, unknown>).total === 'number'
      ? ((raw as Record<string, unknown>).total as number)
      : results.length
  return { results, total: rawTotal, raw }
```

#### Step 2.4: Fix `others` filtering, form submission, and per-row import in `app/src/sequences/SequenceSearch.tsx`

Update `app/src/sequences/SequenceSearch.tsx` so:
1. `others` excludes only the single pinned `canonical` card (`const others = results.filter((r) => r !== canonical)`), not every `canonical === true` result!
2. Controls are wrapped in a `<form onSubmit={(e) => { e.preventDefault(); void runSearch() }}>` so pressing `Enter` in Query or Organism triggers the search.
3. Import works for both the pinned canonical card (`data-testid="sequence-import-button"`) and any row in `others` (`importResult(item)`).

Complete replacement for `app/src/sequences/SequenceSearch.tsx`:

```tsx
/**
 * SequenceSearch — the Sequences ingestion tab (ISEQ-1, spec §6).
 *
 * Searches NCBI Nucleotide/Protein through the /api/biosource proxy
 * (ncbi_nucleotide_search / ncbi_protein_search tools). The server pins
 * canonical RefSeq hits first; this surface renders the first canonical hit
 * in a dedicated Canonical RefSeq card and keeps remaining hits visible below.
 *
 * Source pills are LOCAL config (OQ3 adjudication): BIO_SOURCES is untouched —
 * nucleotide/protein pills belong to this tab, not the Literature pill bar.
 *
 * Import uses the EXISTING save path only: POST /sequences/actions
 * {operation:'save_sequence', ...} exactly as SequenceImport.tsx does. The
 * alphabet is derived from the FETCHED RESIDUES (U ⇒ iupac_rna), deliberately
 * NOT via GET /sequences/source — sequenceSources.ts hardcodes iupac_dna for
 * the ncbi arm and would fail an rRNA record against alphabets.yaml (the
 * plan's "alphabet trap", spec §3.5; that hardcode is a separate filed defect).
 */
import { useState } from 'react'
import type { BioSourceId, BioSourceResult } from '../types/biosource'
import { fetchBioSourceDetail, searchBioSource } from '../shared/api/biosourceClient'
import { sequenceApi, requestId } from './api'
import '../sequences/SequencesPage.css'

type SequenceSourceId = Extract<BioSourceId, 'ncbi_nucleotide' | 'ncbi_protein'>

// Local pill config (OQ3): this tab's sources, NOT BIO_SOURCES.
const SEQUENCE_PILLS: Array<{ id: SequenceSourceId; label: string; color: string }> = [
  { id: 'ncbi_nucleotide', label: 'Nucleotide', color: '#1971c2' },
  { id: 'ncbi_protein', label: 'Protein', color: '#2b8a3e' },
]

export function SequenceSearch() {
  const [source, setSource] = useState<SequenceSourceId>('ncbi_nucleotide')
  const [canonicalOnly, setCanonicalOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [organism, setOrganism] = useState('')
  const [results, setResults] = useState<BioSourceResult[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [importedId, setImportedId] = useState('')
  const [importedByAccession, setImportedByAccession] = useState<Record<string, string>>({})
  const [importBusy, setImportBusy] = useState(false)

  const canonical = results.find((r) => r.canonical === true) ?? null
  const others = results.filter((r) => r !== canonical)

  async function runSearch() {
    if (query.trim().length < 2) return
    setBusy(true)
    setError('')
    setImportedId('')
    setImportedByAccession({})
    try {
      const filters: { organism?: string; canonicalOnly?: boolean } = {}
      if (organism.trim()) filters.organism = organism.trim()
      if (canonicalOnly) filters.canonicalOnly = true
      const response = await searchBioSource(source, query.trim(), 10, filters)
      setResults(response.results)
      setTotal(response.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setResults([])
      setTotal(null)
    } finally {
      setBusy(false)
    }
  }

  async function importHit(target: BioSourceResult) {
    setImportBusy(true)
    setError('')
    try {
      const detail = await fetchBioSourceDetail(source, target.sourceId)
      const fasta = typeof detail.sequence === 'string' ? detail.sequence : ''
      const residues = fasta
        .split('\n')
        .filter((line) => !line.startsWith('>'))
        .join('')
        .replace(/\s/g, '')
      if (!residues) throw new Error('No residues returned for ' + target.sourceId)
      // Residues-derived alphabet (spec §3.5): U-containing rRNA must land on
      // iupac_rna, never the sequenceSources.ts iupac_dna hardcode.
      const alphabet = source === 'ncbi_protein' ? 'protein' : /U/i.test(residues) ? 'iupac_rna' : 'iupac_dna'
      const label = target.title || target.sourceId
      const result = await sequenceApi<{ recordId?: string }>('/actions', {
        operation: 'save_sequence',
        requestId: requestId(),
        sequence: {
          label,
          residues,
          alphabet,
          topology: 'linear',
          source: {
            accession: target.sourceId,
            url: target.url ?? `https://www.ncbi.nlm.nih.gov/${source === 'ncbi_protein' ? 'protein' : 'nuccore'}/${target.sourceId}`,
            retrievedAt: new Date().toISOString(),
          },
        },
      })
      const savedId = result.recordId ?? target.sourceId
      setImportedId(savedId)
      setImportedByAccession((prev) => ({ ...prev, [target.sourceId]: savedId }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setImportBusy(false)
    }
  }

  return (
    <div className="sequence-search" data-testid="sequence-search">
      <form
        className="sequence-search__controls"
        onSubmit={(e) => {
          e.preventDefault()
          void runSearch()
        }}
      >
        <div className="source-selector" role="group" aria-label="Sequence source">
          {SEQUENCE_PILLS.map((pill) => (
            <button
              key={pill.id}
              type="button"
              data-testid={`sequence-pill-${pill.id}`}
              className={`source-pill ${source === pill.id ? 'source-pill--active' : ''}`}
              style={{ '--pill-color': pill.color } as React.CSSProperties}
              aria-pressed={source === pill.id}
              onClick={() => setSource(pill.id)}
            >
              {pill.label}
            </button>
          ))}
          <button
            type="button"
            data-testid="sequence-pill-canonical"
            className={`source-pill ${canonicalOnly ? 'source-pill--active' : ''}`}
            style={{ '--pill-color': '#2b8a3e' } as React.CSSProperties}
            aria-pressed={canonicalOnly}
            onClick={() => setCanonicalOnly((v) => !v)}
          >
            Canonical RefSeq only
          </button>
        </div>
        <div className="sequence-search__fields">
          <label className="sequence-search__query">
            Query
            <input
              type="text"
              data-testid="sequence-query-input"
              value={query}
              placeholder="e.g. 16S F Prausnitzi"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label className="sequence-search__organism">
            Organism (optional)
            <input
              type="text"
              data-testid="sequence-organism-input"
              value={organism}
              placeholder="scientific name or taxid"
              onChange={(e) => setOrganism(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="sequence-search__submit"
            data-testid="sequence-search-button"
            disabled={busy || query.trim().length < 2}
          >
            Search
          </button>
        </div>
      </form>

      {busy && <p role="status">Searching {source === 'ncbi_protein' ? 'NCBI Protein' : 'NCBI Nucleotide'}…</p>}
      {error && <p role="alert">{error}</p>}

      {canonical && (
        <div className="sequence-search__canonical" data-testid="sequence-canonical">
          <h3>Canonical RefSeq — {canonical.sourceId}</h3>
          <p>{canonical.title}</p>
          {canonical.subtitle && <p className="sequence-search__subtitle">{canonical.subtitle}</p>}
          <button
            type="button"
            className="sequence-search__import-btn"
            data-testid="sequence-import-button"
            disabled={importBusy}
            onClick={() => void importHit(canonical)}
          >
            Import as sequence record
          </button>
          {importedId && (
            <p role="status" data-testid="sequence-imported">
              Imported: {importedId}{' '}
              <a data-testid="sequence-imported-link" href={`/lab/sequences?record=${importedId}`}>
                Open in Sequences
              </a>
            </p>
          )}
        </div>
      )}

      {total !== null && (
        <div className="sequence-search__results" data-testid="sequence-results">
          <p className="sequence-search__summary">{results.length} of {total} result(s)</p>
          {others.map((r) => (
            <div key={r.sourceId} className="sequence-search__result">
              <div className="sequence-search__result-body">
                <strong>{r.sourceId}</strong>
                {r.canonical && <span className="sequence-search__badge">RefSeq</span>}
                <span> {r.title}</span>
                {r.subtitle && <small> — {r.subtitle}</small>}
              </div>
              <div className="sequence-search__result-actions">
                {importedByAccession[r.sourceId] ? (
                  <a href={`/lab/sequences?record=${importedByAccession[r.sourceId]}`}>
                    Open {importedByAccession[r.sourceId]}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="sequence-search__import-btn"
                    disabled={importBusy}
                    onClick={() => void importHit(r)}
                  >
                    Import as sequence record
                  </button>
                )}
              </div>
            </div>
          ))}
          {results.length === 0 && <p>No results.</p>}
        </div>
      )}
    </div>
  )
}
```

#### Step 2.5: Re-run the unit test to verify it passes (GREEN)

```bash
cd /mnt/vast/home/brad/git/cl-integration-1/app && npx vitest run src/sequences/SequenceSearch.test.tsx
```
Expected: PASS (9/9 tests green).

---

### Task 3: Add Self-Contained CSS Formatting for `.source-pill` and `.sequence-search` in `SequencesPage.css` (TDD via Playwright Computed Styles)

**Files:**
- Modify: `app/src/sequences/SequencesPage.css`
- Modify: `app/e2e/ingestion-pills.spec.ts`

#### Step 3.1: Add a failing e2e test in `app/e2e/ingestion-pills.spec.ts`

Add a test in `app/e2e/ingestion-pills.spec.ts` that navigates **directly** to `/ingestion/sequences` on a fresh page (without visiting `/ingestion/literature` first) and asserts that:
1. `.source-selector` has `display: flex` and a non-zero `gap`.
2. `.source-pill` (`Nucleotide`, `Protein`, `Canonical RefSeq only`) has pill border-radius (`>= 100px`), non-zero padding, and readable contrast.
3. `sequence-query-input`, `sequence-organism-input`, and `sequence-search-button` have visible borders, padding, and background fills matching the design tokens.

```ts
  test('sequences tab search controls and pills have CSS formatting when opened directly', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/ingestion/sequences')
    await page.waitForSelector('[data-testid="sequence-search"]')

    const selectorStyle = await page.locator('.source-selector').evaluate((el) => {
      const cs = getComputedStyle(el)
      return { display: cs.display, gap: cs.gap }
    })
    expect(selectorStyle.display).toBe('flex')
    expect(selectorStyle.gap).not.toBe('normal')

    const nucleotidePill = await pillColors(page, 'Nucleotide')
    const pillRadius = await nucleotidePill.pill.evaluate((el) => getComputedStyle(el).borderRadius)
    expect(parseFloat(pillRadius)).toBeGreaterThanOrEqual(100)
    expect(channelDistance(nucleotidePill.color, nucleotidePill.background)).toBeGreaterThan(60)

    const inputStyle = await page.getByTestId('sequence-query-input').evaluate((el) => {
      const cs = getComputedStyle(el)
      return {
        borderStyle: cs.borderTopStyle,
        paddingTop: parseFloat(cs.paddingTop),
        borderRadius: parseFloat(cs.borderRadius),
      }
    })
    expect(inputStyle.borderStyle).toBe('solid')
    expect(inputStyle.paddingTop).toBeGreaterThanOrEqual(6)
    expect(inputStyle.borderRadius).toBeGreaterThanOrEqual(4)
  })
```

#### Step 3.2: Update `app/src/sequences/SequencesPage.css`

In `app/src/sequences/SequencesPage.css`, replace lines 46–53 (`/* ISEQ-1 — Sequences ingestion tab (SequenceSearch) */`) with complete token-driven rules for `.source-selector`, `.source-pill`, `.sequence-search__controls`, `.sequence-search__fields`, inputs, buttons, canonical card, and result rows:

```css
/* ISEQ-1 — Sequences ingestion tab (SequenceSearch) */
.sequence-search { display: flex; flex-direction: column; gap: .8rem; max-width: 1400px; }
.sequence-search .source-selector { display: flex; gap: 0.5rem; flex-wrap: wrap; width: 100%; }
.sequence-search .source-pill {
  padding: 0.375rem 0.75rem;
  border-radius: 9999px;
  border: 1.5px solid color-mix(in srgb, var(--pill-color) 70%, var(--cl-border, #d0d7de));
  background: color-mix(in srgb, var(--pill-color) 14%, var(--cl-bg, #ffffff));
  color: color-mix(in srgb, var(--pill-color) 65%, var(--cl-text, #1f2328));
  font-size: 0.8rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
  white-space: nowrap;
}
.sequence-search .source-pill:hover {
  background: color-mix(in srgb, var(--pill-color) 26%, var(--cl-bg, #ffffff));
}
.sequence-search .source-pill--active {
  background: var(--pill-color);
  color: var(--cl-on-accent, #0e1116);
  border-color: var(--pill-color);
  font-weight: 600;
}
.sequence-search__controls {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem;
  border: 1px solid var(--cl-border, #d0d7de);
  border-radius: 0.5rem;
  background: var(--cl-bg-elev, #fff);
  color: var(--cl-text, #1f2328);
}
.sequence-search__fields {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  width: 100%;
}
.sequence-search__query {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  flex: 2 1 260px;
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--cl-text-dim, #656d76);
}
.sequence-search__organism {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  flex: 1 1 200px;
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--cl-text-dim, #656d76);
}
.sequence-search__fields input {
  box-sizing: border-box;
  width: 100%;
  padding: 0.5rem 0.75rem;
  font-size: 0.85rem;
  border: 1px solid var(--cl-border, #d0d7de);
  border-radius: 0.4rem;
  background: var(--cl-bg, #ffffff);
  color: var(--cl-text, #1f2328);
  outline: none;
}
.sequence-search__fields input:focus {
  border-color: var(--cl-accent, #228be6);
  box-shadow: 0 0 0 2px var(--cl-focus-ring, rgba(88, 166, 255, 0.25));
}
.sequence-search__fields input::placeholder {
  color: var(--cl-text-dim, #656d76);
  opacity: 1;
}
.sequence-search__submit,
.sequence-search__import-btn {
  padding: 0.5rem 1rem;
  font-size: 0.85rem;
  font-weight: 500;
  border: 1px solid var(--cl-accent, #228be6);
  border-radius: 0.4rem;
  background: var(--cl-accent, #228be6);
  color: var(--cl-on-accent, #0e1116);
  cursor: pointer;
  white-space: nowrap;
}
.sequence-search__submit:disabled,
.sequence-search__import-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.sequence-search__canonical {
  padding: 0.85rem 1rem;
  border: 2px solid var(--cl-success, #3fb950);
  border-radius: 0.5rem;
  background: var(--cl-success-soft, rgba(63, 185, 80, 0.15));
  color: var(--cl-text, #1f2328);
}
.sequence-search__canonical h3 { margin: 0 0 0.4rem; font-size: 1rem; }
.sequence-search__canonical p { margin: 0 0 0.5rem; overflow-wrap: anywhere; }
.sequence-search__subtitle { font-size: 0.82rem; color: var(--cl-text-dim, #656d76); }
.sequence-search__results { display: flex; flex-direction: column; gap: 0.5rem; }
.sequence-search__summary { margin: 0; font-size: 0.82rem; color: var(--cl-text-dim, #656d76); }
.sequence-search__result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 0.85rem;
  border: 1px solid var(--cl-border, #d0d7de);
  border-radius: 0.45rem;
  background: var(--cl-bg-elev, #fff);
  color: var(--cl-text, #1f2328);
  overflow-wrap: anywhere;
}
.sequence-search__result-body { flex: 1; min-width: 0; }
.sequence-search__badge {
  display: inline-block;
  margin-left: 0.4rem;
  padding: 0.1rem 0.4rem;
  font-size: 0.7rem;
  border-radius: 0.25rem;
  background: var(--cl-success-soft, rgba(63, 185, 80, 0.15));
  color: var(--cl-success, #3fb950);
  font-weight: 600;
}
```

#### Step 3.3: Run the Playwright test against `:5192` to verify it passes (GREEN)

```bash
cd /mnt/vast/home/brad/git/cl-integration-1/app && PLAYWRIGHT_BASE_URL=http://localhost:5192 npx playwright test ingestion-pills --project=chromium
```
Expected: 3 passed (dark literature pills, light literature pills, and direct `/ingestion/sequences` controls + pills formatting).

---

## Tests / Validation Summary

| Check | Exact Command | Expected Output |
|---|---|---|
| Backend NCBI tool unit tests | `cd /mnt/vast/home/brad/git/cl-integration-1/server && npx vitest run src/mcp/tools/NcbiNucleotideTools.test.ts src/api/handlers/BiosourceHandlers.test.ts` | All tests pass (`0 failed`) |
| Server typecheck | `cd /mnt/vast/home/brad/git/cl-integration-1 && npm run typecheck -w server` | `0` errors |
| Frontend SequenceSearch & IngestionPage unit tests | `cd /mnt/vast/home/brad/git/cl-integration-1/app && npx vitest run src/sequences/SequenceSearch.test.tsx src/ingestion/IngestionPage.test.tsx` | All tests pass (`0 failed`) |
| Live probe Example 1 (`Query=16S`, `Organism=f prausnitzii`) | `curl -s "http://localhost:3092/api/biosource/ncbi_nucleotide/search?q=16S&organism=f%20prausnitzii" \| head -c 500` | Returns `NR_028961` (`canonical: true`) with `total: 822` |
| Live probe Example 2 (`Query=16S` on Protein) | `curl -s "http://localhost:3092/api/biosource/ncbi_protein/search?q=16S" \| head -c 500` | Returns 10 results; UI renders 1 pinned card + 9 rows in `.sequence-search__result` |
| E2E CSS & pill contrast check | `cd /mnt/vast/home/brad/git/cl-integration-1/app && PLAYWRIGHT_BASE_URL=http://localhost:5192 npx playwright test ingestion-pills --project=chromium` | `3 passed` |
| E2E headline sequence search & import | `cd /mnt/vast/home/brad/git/cl-integration-1/app && PLAYWRIGHT_BASE_URL=http://localhost:5192 npx playwright test ingestion-sequences --project=chromium` | `1 passed` |

---

## Risks, Tradeoffs, and Open Questions

- **Keyless NCBI rate limit (3 req/s):** Because `ncbi_nucleotide_search` / `ncbi_protein_search` performs a 2-pass `esearch` + 1 `esummary` (3 E-utilities requests per search), clicking Search twice within 1 second without an NCBI API key can trigger HTTP 429 from NCBI. The Pass-1 `try/catch` already falls back gracefully if Pass 1 gets a 429, and `canonicalOnly=true` uses only 1 `esearch` + 1 `esummary`.
- **Syncing `main` vs `cl/integration-1`:** `:5192` is served from `/mnt/vast/home/brad/git/cl-integration-1` (`cl/integration-1`), where `ISEQ-1` and `ISEQ-2` were merged. Applying the commits on `cl/integration-1` updates `http://computable:5192/ingestion/sequences` immediately.
