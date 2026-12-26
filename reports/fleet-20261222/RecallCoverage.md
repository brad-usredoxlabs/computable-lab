# RecallCoverage — independent hypothesis tests

Date: 2026-02 snapshot of HEAD `bf31914`. Scope: tests only — no tracked file modified.

## Hypothesis

The three remaining development discovery misses returned zero passages. The
hypothesis under test: zero-passage results are either

1. **honest** — a legitimate negative (`hits: []`, `completeness: 'complete'`,
   `gaps: []`) over a corpus that was actually fully searchable, or an
   explicit gap (`partial`) whenever authorized material was not searchable; or
2. **masked** — a misleading absence claim (a `complete` zero over an
   incomplete index, a revoked/historical source silently dropped, or an
   unauthorized suggestion leaking through hits, connections, resolver
   fallbacks or cursor context).

Code reading before testing confirmed the honesty contract is structural:
`SourceRetrievalService`'s `gap()` helper hardcodes the diagnostic message
*"Some authorized source material is unavailable; absence is not established."*
for every gap, and every gap forces `completeness: 'partial'` /
`freshness: 'catching-up'`. A negative claim is only emitted when no gap was
recorded for the authorized corpus.

## Deliverable

`server/src/retrieval/RecallCoverage.test.ts` — one runnable Vitest file, six
tests, native CL services via `retrievalFixture()` (real store, real ACLs,
real SQLite/FTS5 `PassageIndex`, real graph service). Fixtures are small,
deterministic, fictional printer/camera manuals and controlled documents, each
in its own disposable fixture closed in `finally`. No live inference, no
network, no external services.

## Scenarios and actual observations

### 1. Incomplete indexing (test 1)

A `vendor-pdf` manual was created and metadata refreshed, but the passage index
was left without a current pointer. Searching its unique term `RCLUNIQ1`:

- **Observed:** `completeness: 'partial'`, a gap with code `index-not-current`,
  every gap message containing "absence is not established", `hits: []`.
- The zero was **honest** (explicit gap), not masked. Positive control: after
  `refresh()` the same term is found and the result is `complete` with empty
  gaps, proving the corpus itself is searchable.

### 2. Revoked access (test 2)

A private controlled document owned by `USR-CONTRACT` (baseline: owner sees
it, `complete`), ACL transferred to `USR-RCL-NEW` via revision-checked store
update, then re-indexed.

- **Observed (former owner):** zero hits for the private term; the entire
  response JSON contains neither the record ID (`DOC-RCL-PRIVATE`) nor the
  unique excerpt (`RCLPRIVEX-77`). A paged search (`limit: 1`) over two public
  records carrying the shared term `calibration` produced a `nextCursor` whose
  decoded payload contains only `context` (a hash) and `offset` — no private
  identifiers; hits+gaps+cursor JSON carry no leakage.
- **Observed (new owner):** finds the private record. Former owner's
  `calibration` search returns exactly the two public records.
- Revocation produced **no unauthorized suggestions** via hits, gaps or
  cursors.

### 3. Historical revisions (test 3)

A controlled document captured a revision (`PRQTOK-OLD` body), then the body
was edited to a v2 containing `PRQTOK-NEW`; an explicit `record` pin to the v1
revision was searched.

- **Observed (current mode after edit):** the superseded v1 token returns
  `hits: []` with `complete`/no gaps — an honest negative: the current corpus
  genuinely no longer contains it, and no hit carries the v1 excerpt (no
  current-text substitution). The v2 token is found.
- **Observed (explicit pin):** the pinned v1 text is found; the hit citation
  carries `sourceState: 'historical'` and `capturedState: 'draft'`, and the
  excerpt contains the v1 token but not the v2 token. A pinned search for the
  v2-only token returns zero hits — current text is never substituted into a
  pinned view.
- **Observed (pinned revision file deleted via `repoAdapter.deleteFile`,
  re-indexed):** the pinned search returns `completeness: 'partial'` with a
  `version-unavailable` gap whose message carries the honesty semantics,
  `hits: []`, and no excerpt leakage. It never degenerates into a bare
  `complete` zero.

### 4. Empty authorized result sets (test 4)

Fully indexed printer + camera corpus; positive controls prove both manuals
are searchable by single-term scoped queries.

- **Scoped no-match query** (`RCLNOMATCH-XYZ`, scope limited to the two
  indexed records): **Observed** `hits: []`, `completeness: 'complete'`,
  `gaps: []` — a legitimate absence claim over a fully searchable authorized
  corpus.
- **Contrast — same zero-hit shape scoped to an unindexed record** (created
  after the full refresh; only metadata rebuilt): **Observed** `partial` +
  `index-not-current` gap with the honesty message. The absence is never
  claimed as complete.
- **Resolver/graph fallback leakage:** searching the unique token of another
  owner's private document, both scoped to that record and unscoped, returned
  zero hits with the record ID and excerpt absent from the entire payload;
  the actual owner still finds it. The `resolve()` fallback cannot suggest
  records outside `view.ids`.

### 5–6. Native retrieval with multi-term queries (tests 5–6)

- **Direct `PassageIndex` (`:memory:`, loaded policy tokenizer):**
  - `toner cartridge printer` (AND over tokens) returned only the passage
    containing all three terms; `toner cartridge` returned only the passage
    with both tokens.
  - Phrase+token mix `'"ink cartridge" printer'` returned only the passage
    containing the phrase AND the token; the passage with the phrase but not
    the token was excluded. `'"ink cartridge" camera'` symmetrically returned
    only the camera passage.
  - Operator safety: `'" OR * :'` did not throw; `toner*` returned exactly the
    same results as `toner` (no wildcard interpretation); an empty allowed-key
    set returns nothing.
- **Through the real service:** `search({ query: 'printer toner cartridge' })`
  returned `complete` results whose record set is exactly the printer manual,
  with at least one passage containing every term. Note (actual observation,
  not forced): `search()` additionally attaches graph-adjacent sibling
  passages of the seeded record (scored `graph: 1`), so a multi-term query can
  return a same-record passage that does not itself contain every term; the
  tests assert record-set containment plus recall of an all-terms passage.
  `lexicalSeeds({ query: '"ink cartridge" printer' })` — pure lexical rows,
  no graph expansion — returned exactly the printer passages containing both
  phrase and token; the camera passage carrying the phrase but not the token
  was excluded. Single-term positive controls (`toner`, `shutter`) found each
  manual with `complete` results.

## Zero-passage verdict

No scenario reproduced a misleading zero. Every zero observed in these tests
was either an explicit-gap `partial` result or a `complete` negative over a
provably fully searchable authorized corpus (positive controls in the same
tests demonstrate searchability). No unauthorized suggestion was observed via
hits, connections, resolver fallbacks or cursor context.

## Commands run

```
cd /work/server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 \
  src/retrieval/RecallCoverage.test.ts src/retrieval/UnstablePageSelection.test.ts \
  src/retrieval/PageRankingAdversarial.test.ts src/retrieval/PassageIndex.test.ts
# 4 files passed, 30 tests passed (6 new RecallCoverage tests + 24 existing)

cd /work && test -s RecallCoverage.md && git diff --check && git diff --exit-code HEAD
```

## Limitations

- Fixtures use small synthetic manuals (1–2 pages); per-source budget
  ceilings and truncation (`lastSearchTruncated` → `budget-exceeded` gap) were
  not re-exercised here — that path is covered by existing bounded-indexing
  suites and was out of scope.
- `action-bound` version mode was not re-tested (existing
  `SourceRetrievalService.test.ts` covers it); the explicit-pin path covers
  the same `selected()` revision machinery.
- The graph-adjacent sibling-passage behavior of `search()` is asserted at
  record-set granularity, not per-excerpt, because it is the service's
  documented expansion behavior, not a lexical defect.
- Tests were executed on the snapshot at HEAD `bf31914`; behavior on other
  revisions is unverified.

## Minimal repro for discrepancies

None — no discrepancy was found. If a future change regresses the contract,
the smallest reproducer is test 1: create a record, `metadata.rebuild()` only
(no `service.rebuild()`), then `search` its unique term; the result must be
`partial` with an `index-not-current` gap, never `complete` with empty gaps.