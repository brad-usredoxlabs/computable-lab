# NightUnicode — page-rank measurement for accent, fullwidth and dash variants

Measurement-only evidence run against the unchanged integration snapshot. It adds exactly
two files: `server/src/retrieval/NightUnicode.test.ts` (runnable Vitest evidence) and this
report. No product, scoring, test-infrastructure, flag or dependency code was changed.

Browser: **not applicable** — pure Node/Vitest measurement, no UI surface.

## Methodology

- **Subject:** the shipped `PassageIndex.search()` pipeline in
  `server/src/retrieval/PassageIndex.ts`: FTS5 candidate selection
  (`passage_fts`, tokenizer `unicode61 remove_diacritics 2 tokenchars '._-'` from
  `config/agent/passage-index.yaml`) followed by the JS scorer
  (`citation.excerpt.toLowerCase().includes(term.toLowerCase())`, weights
  `token: 2`, `phrase: 8`, no Unicode normalization anywhere).
- **Harness:** a disposable in-memory `PassageIndex(':memory:', loadPassagePolicy())` per
  test, closed in `finally`. Fixtures are deterministic and fictional: a synthetic printer
  manual (`Vesuvius P-9000`, record `vesuvius-p9000-manual`) and a synthetic camera manual
  (`Optika C-7`, record `optika-c7-manual`), 9 small page-anchored passages total
  (`anchor: { kind: 'page', pageNumber }`). No random values, no network, no live inference,
  no external services. Full test run: 448 ms (far under the 10 s timeout).
- **Page rank** = position in the ordered result list returned by `search()`
  (score descending, then citation id, then manifest key), with the anchored `pageNumber`
  reported alongside each rank.
- Each fixture page varies exactly one dimension: ASCII hyphen model code (p1), NFC accent
  `précis` (p2), NFD decomposed accent `pre\u0301cis` (p3), fullwidth lower `ｖｅｓｕｖｉｕｓ`
  (p4), fullwidth upper `ＰＲＩＮＴＥＲ` + lower `ｐｒｉｎｔｅｒ` (p5), en dash `P–9000`
  (p6), em dash `P—9000` (p7), minus `P−9000` (p8), plus one camera-manual page (oc7-p1)
  to exercise multi-manifest key filtering.

## Commands and outputs

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightUnicode.test.ts
```

Result: **exit 0, 7/7 tests passed** (Duration 448 ms; tests 33 ms). O2 prints the measured
page-rank table reproduced below.

```
test -s NightUnicode.md && git diff --exit-code HEAD && git diff --check
```

Result: **exit 0** — this report is non-empty and no tracked file was modified.
`git status` shows only the two new untracked files.

`npm run typecheck` (tsc --noEmit) also passes with the new test file in place.

## Guaranteed behavior

Properties that follow from the shipped code semantics and hold independently of incidental
fixture details. All are asserted with exact values in `NightUnicode.test.ts`.

| ID | Property | Evidence (asserted) |
| --- | --- | --- |
| G1 | Exact code-point round trip: a query with byte-identical text retrieves the page with exact scorer arithmetic. Single token `précis` → score exactly 2 (`ranking.token`). Query `Vesuvius "cleaning kit"` → score exactly 14 = 3×2 (token weight applied to `vesuvius` and to the quoted words `cleaning`/`kit`, which the shipped scorer also counts as tokens) + 8 (`ranking.phrase`). Page anchor verified (`pageNumber` 2 and 1). | G1 test; exact `toBe` on scores |
| G2 | Fullwidth case-folding: `'ＶＥＳＵＶＩＵＳ'.toLowerCase() === 'ｖｅｓｕｖｉｕｓ'` is a JS language guarantee, and the scorer lower-cases both sides, so a fullwidth-upper query retrieves the fullwidth-lower page at the same rank and score as the baseline lower-case query (page 4, score 2 for both; `ＰＲＩＮＴＥＲ`/`ｐｒｉｎｔｅｒ` likewise agree on page 5, score 2). | G2 test; `rank(upper)` toEqual `rank(lower)` |
| G3 | Dash tokenization: ASCII hyphen is in `tokenchars '._-'`, so `P-9000` is one token → exactly 1 hit (`vp9-p1`), score exactly 2. En dash U+2013, em dash U+2014 and minus U+2212 are not token characters: the query splits into tokens `P` + `9000` (two token weights → score exactly 4 per page) and FTS splits the stored forms too, so all three dash pages (6, 7, 8) match each split-token query, and neither family retrieves the other's page. | G3 test; exact `toBe`/`toEqual` on ids and scores |
| G4 | Determinism: repeated identical queries return identical ordered citation ids (3 repeats each for `précis`, `ＶＥＳＵＶＩＵＳ`, `P–9000`, `Firmware update`). | G4 test |

## Observations

Current shipped behavior, measured and asserted honestly. These are **not** guaranteed to
remain true across SQLite/ICU upgrades, and they are not "fixed" by this task.

### O2 — measured page ranks

| query | rank | citation id | page | score |
| --- | --- | --- | --- | --- |
| `"précis"` (NFC) | 1 | vp9-p2 | 2 | 2 |
| `"précis"` (NFC) | 2 | vp9-p3 | 3 | 0 |
| `"précis"` (NFD) | – | (no results) | – | – |
| `"ＶＥＳＵＶＩＵＳ"` | 1 | vp9-p4 | 4 | 2 |
| `"ｖｅｓｕｖｉｕｓ"` | 1 | vp9-p4 | 4 | 2 |
| `"ＰＲＩＮＴＥＲ"` | 1 | vp9-p5 | 5 | 2 |
| `"ｐｒｉｎｔｅｒ"` | 1 | vp9-p5 | 5 | 2 |
| `"P-9000"` (ASCII hyphen) | 1 | vp9-p1 | 1 | 2 |
| `"P–9000"` (en dash) | 1 | vp9-p6 | 6 | 4 |
| `"P–9000"` (en dash) | 2 | vp9-p7 | 7 | 4 |
| `"P–9000"` (en dash) | 3 | vp9-p8 | 8 | 4 |
| `"P—9000"` (em dash) | 1 | vp9-p6 | 6 | 4 |
| `"P—9000"` (em dash) | 2 | vp9-p7 | 7 | 4 |
| `"P—9000"` (em dash) | 3 | vp9-p8 | 8 | 4 |
| `"P−9000"` (minus) | 1 | vp9-p6 | 6 | 4 |
| `"P−9000"` (minus) | 2 | vp9-p7 | 7 | 4 |
| `"P−9000"` (minus) | 3 | vp9-p8 | 8 | 4 |

(The table is emitted by the O2 test via `console.log`; the pinned assertions keep it from
drifting. Ties at equal score order by citation id, hence p6 < p7 < p8.)

### O1 — FTS accent-stripping match scored 0 by the non-normalizing JS scorer

An NFC query `précis` **does** retrieve the NFD page (`vp9-p3`, page 3) because FTS5
`remove_diacritics 2` strips accents on both sides (`précis` → `precis` ← `précis`). But the
JS scorer then checks `excerpt.toLowerCase().includes('précis')` with no Unicode
normalization, and the NFC term is not a substring of the NFD text, so the passage surfaces
with **score 0** — returned, ranked below the exact-match page (score 2), but effectively
unranked noise. Asserted exactly: `hits.map(id) === ['vp9-p2','vp9-p3']`, scores `[2, 0]`.

### O1b — a decomposed (NFD) query cannot even reach FTS

The query tokenizer regex `[\p{L}\p{N}_]+(?:[.\-][\p{L}\p{N}_]+)*` treats the combining
acute U+0301 (category Mn, not L) as a token separator, so `pre\u0301cis` becomes two tokens
`pre` + `cis` and the FTS expression `"pre" AND "cis"` matches nothing — indexed forms store
`precis` as one accent-stripped token. Asserted: `search('pre\u0301cis')` returns `[]`.
Accent-insensitive retrieval is therefore asymmetric: NFC query → NFD page (score 0), NFD
query → nothing at all.

### Fullwidth and trigram-literal notes

- Fullwidth Latin letters are `\p{L}`, so they stay inside query tokens, and the JS scorer's
  `toLowerCase()` folds them (`ＶＥＳＵＶＩＵＳ` → `ｖｅｓｕｖｉｕｓ`). End-to-end, the FTS
  side also case-folds fullwidth on this build (SQLite 3.53.1 bundled with better-sqlite3):
  upper-case and lower-case fullwidth queries retrieve each other's pages. This FTS-side
  folding is an observation of the bundled SQLite, not a documented guarantee (see
  Limitations).
- The trigram `literal_fts` path only engages inside `search()` when candidate reads are
  truncated (more than `maxIndexBatchRows` = 500 FTS matches) **and** a quoted phrase of at
  least 3 code points is present. With 9 fixture passages it never engages, so all ranks
  above come from the unicode61 path plus the JS scorer alone.

## Limitations

- `remove_diacritics 2` accent stripping and fullwidth case-folding depend on the SQLite
  version bundled with better-sqlite3 (3.53.1 in this snapshot); a different bundled build
  could change FTS-side matching. The JS-scorer observations (O1 score-0, O1b empty result,
  G1/G3 score arithmetic) are pure JavaScript and independent of that.
- O1b's split depends on the query regex's Unicode classes; it would change only if that
  regex changed.
- The trigram literal path is unexercised here by design (it requires >500 candidate rows).
- Fixtures are intentionally tiny and fictional; ranks are relative to this 9-passage corpus
  and do not generalize to BM25-style corpus statistics (the scorer has none).

## Minimal repro — NFC/NFD scorer gap

Run from `server/` (uses the repo's bundled better-sqlite3):

```js
import Database from 'better-sqlite3';
const db = new Database(':memory:');
db.exec(`CREATE VIRTUAL TABLE f USING fts5(text, tokenize="unicode61 remove_diacritics 2 tokenchars '._-'");`);
db.prepare('INSERT INTO f VALUES (?)').run('machine pre\u0301cis report'); // NFD text
const term = 'précis'; // NFC query term
console.log('FTS match:', db.prepare('SELECT rowid FROM f WHERE f MATCH ?').all('"' + term + '"').length > 0);
console.log('JS scorer includes():', 'machine pre\u0301cis report'.toLowerCase().includes(term.toLowerCase()));
// FTS match: true
// JS scorer includes(): false
```

Verified output in this snapshot: `FTS match: true`, `JS scorer includes(): false` — the
exact mechanism behind O1.

## Browser checks

**Not applicable.** No user-facing workflow, DOM, console or network surface is involved;
this is pure Node/Vitest measurement.

## Changed files

- `server/src/retrieval/NightUnicode.test.ts` (new, untracked) — 7 tests: G1–G4 guaranteed
  behavior with exact score assertions, O1/O1b/O2 observations with pinned measured values.
- `NightUnicode.md` (new, untracked) — this report.

No other file was created, modified, staged or committed.