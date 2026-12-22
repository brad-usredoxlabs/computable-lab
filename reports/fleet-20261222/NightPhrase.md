# NightPhrase — exact multiword phrase recall vs separated words, punctuation and whitespace

Date: 2026-02-05 · Snapshot: `/work` @ `1d13efe "Synthetic trial snapshot"` (unmodified) ·
Evidence file: `server/src/retrieval/NightPhrase.test.ts` (new, untracked; no product changes).

## Scope

Both search paths of `server/src/retrieval/SourceRetrievalService.ts` were compared over six
deterministic `controlled-document` fixtures (fictional printers/cameras, IDs
`DOC-NIGHT-PHRASE-EXACT|SEPARATED|PUNCT|WS`, `DOC-NIGHT-DECOY-CAMERA|PRINTER`):

1. **`search()`** — full path: `PassageIndex.search` lexical candidates plus graph/connection
   candidates, scored with `policy.ranking` (`identity: 20`, `phrase: 8`, `token: 2`, `graph: 1`,
   `config/agent/passage-index.yaml`), sorted `score desc → citation.id`.
2. **`lexicalSeeds()`** — pure lexical path: `PassageIndex.search` rows only (maxHits 20),
   ranked by the index's own `score → citation.id` sort.

Both share the same engine (`PassageIndex.search`, `server/src/retrieval/PassageIndex.ts`):
FTS5 `passage_fts` (tokenizer `unicode61 remove_diacritics 2 tokenchars '._-'`), query compiled
as `"<phrase>" AND "<token>" AND …`. Scoring adds weight only where
`excerpt.toLowerCase().includes(term)` holds. No live inference, no network, no external services.

## Observed results (actual run output, abridged — full JSON logged by the test)

### Quoted phrase query: `"thermal transfer printhead"`

| Path | DOC-NIGHT-PHRASE-EXACT | DOC-NIGHT-PHRASE-SEPARATED | DOC-NIGHT-PHRASE-PUNCT | DOC-NIGHT-PHRASE-WS | completeness |
|---|---|---|---|---|---|
| `search` | **recalled, rank 0** (`$.body`) | not recalled | recalled, rank 2 | recalled, rank 1 | `complete`, gaps `[]` |
| `lexicalSeeds` | **recalled, rank 0** (`$.body`) | not recalled | recalled, rank 2 | recalled, rank 1 | `complete`, gaps `[]` |

- The **recall asymmetry is structural**: the quoted phrase compiles to an FTS5 adjacent-token
  match; a document with the same words scattered apart (`printhead … thermal … Transfer`) can
  only satisfy bare tokens, never the phrase. Asserted on both paths.
- **Source identity** (both paths, evidence citation): `locator.kind = record-commit`,
  `recordId = DOC-NIGHT-PHRASE-EXACT`, `adapter.id = controlled-document`,
  `fieldPath = $.body`, excerpt `The lab certified our thermal transfer printhead … Kanto-7 rig.`
- **Punctuation / alternate-whitespace discrepancy (phrase-weight loss)**: FTS *does* recall
  `thermal, transfer printhead` and `thermal transfer\nprinthead` (comma / newline are token
  boundaries, so tokens stay adjacent), **but** scoring uses
  `excerpt.toLowerCase().includes("thermal transfer printhead")`, which fails for both
  variants. They keep only the three token weights (3 × 2 = 6) instead of 3 × 2 + 8 = 14, and
  rank strictly below the exact doc on both paths. Observed tie-break at equal score 6:
  `citation.id` lexicographic order put WS before PUNCT — deterministic hash ordering, not
  relevance.
- **`search` page rank** (observed order): 0 `EXACT $.body` (14) → 1 `WS $.body` (6) →
  2 `PUNCT $.body` (6) → 3 `WS $.title` (1) → 4 `EXACT $.title` (1) → 5 `PUNCT $.title` (1).
  The trailing `$.title` entries are graph-seeded candidates (`graph: 1`) from the seed docs —
  the `search` path appends non-matching passages of hit documents after the lexical evidence.
  **`lexicalSeeds` page rank**: 0 `EXACT $.body` → 1 `WS $.body` → 2 `PUNCT $.body` (no graph
  candidates; `connections: []` on every hit).

### Bare (unquoted) query: `thermal transfer printhead`

| Path | EXACT | SEPARATED | PUNCT | WS | decoys |
|---|---|---|---|---|---|
| `search` | recalled, rank 3 | **recalled, rank 0** | recalled, rank 2 | recalled, rank 1 | not recalled |
| `lexicalSeeds` | recalled, rank 3 | **recalled, rank 0** | recalled, rank 2 | recalled, rank 1 | not recalled |

- **Quantified recall gap**: the separated-word doc is recalled by the bare query on both paths
  (rank 0 observed) but by *neither* path under the quoted query. The query expression is
  `"thermal" AND "transfer" AND "printhead"` — three AND-ed tokens, no adjacency.
- All four matching docs score identically (3 tokens × 2 = 6; no phrase in the query, so no
  `phrase: 8` for anyone) → the observed order (`SEPARATED, WS, PUNCT, EXACT`) is pure
  `citation.id` tie-break, **not** relevance ranking. The exact-phrase document ranks *last*
  among lexical matches under the bare query on both paths.
- Decoy docs (one probe word each) are never recalled on either path or either query.
- Both queries, both paths: `completeness = "complete"`, `gaps = []`, `freshness.state = current`.

## Commands run (real output)

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightPhrase.test.ts
→ ✓ src/retrieval/NightPhrase.test.ts (1 test) 2156ms — Test Files 1 passed, Tests 1 passed

test -s NightPhrase.md && git diff --exit-code HEAD && git diff --check
→ exit 0 (report non-empty; zero tracked-file modifications; no whitespace errors)
```

The test logs the full per-query × per-path hit lists (recordId, locator kind, fieldPath,
adapter, excerpt) to stdout; the abridged tables above are taken verbatim from that run.

## Minimal repro of the phrase-weight-loss discrepancy

1. Save a `controlled-document` whose `$.body` contains `thermal, transfer printhead`
   (or `thermal transfer<br>printhead`); refresh the fixture.
2. `asOwner(() => service.search({ query: '"thermal transfer printhead"' }))` — the doc is
   recalled (FTS adjacency), but its excerpt does not contain the phrase verbatim, so
   `PassageIndex.search` scores it 6 instead of 14 and it ranks below a verbatim-phrase doc.
3. Root cause: `PassageIndex.ts` scoring term test is
   `excerpt.toLowerCase().includes(term)` while the FTS tokenizer treats `,` and `\n` as token
   boundaries. Same excerpt text, two different tokenization views.

## Limitations

- **Trigram `literal_fts` path unreachable at fixture size**: the cross-join only activates when
  a search truncates (> `maxIndexBatchRows` = 500 rows). Forcing it would require product edits,
  which are out of scope; noted, not exercised.
- Graph connections on `controlled-document` fixtures yielded no connection candidates; only
  same-document `$.title` passages appeared as `graph: 1` candidates in `search`.
- `searchableText` normalizes only boundary-adjacent `._-` runs to spaces; it does not
  canonicalize interior punctuation or whitespace, which is precisely the measured gap.
- One `it` block with a single harness (`try/finally` close, 90 s timeout) to keep runtime small.

## Verdict

Real behavior verified by assertion (not narration): quoted-phrase adjacency recall, the exact-vs-separated
recall gap on **both** paths, punctuation/whitespace phrase-weight loss with observed rank order, evidence
source identity, page ranks, and honest `complete` state. No failures to mask; no product changes made.