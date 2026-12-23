# NightConflict — retrieval of contradictory manuals: source identity & quote preservation

Date: 2026-12-22, snapshot `1d13efe` ("Synthetic trial snapshot"), clean working tree before changes.

## Scope

Two new files only (no product/test/config/dependency changes):

1. `server/src/retrieval/NightConflict.test.ts` — new Vitest file, 2 tests, built on the existing
   `retrievalFixture()` (native CL services in-memory: `IndexManager`, `SourceReadService`,
   `SourceRetrievalService`, graph query, JSON-LD).
2. `NightConflict.md` — this report.

The tests exercise retrieval of fictional manuals with contradictory specifications:

- **Test 1 — two distinct records, identical title ("Night Printer Manual"), identical logical
  filename (`night-manual.txt`), contradictory specs** (A: "Maximum paper capacity is 200 sheets.
  Marker alpha-200." vs B: "Maximum paper capacity is 500 sheets. Marker beta-500.").
  Asserted: each spec query returns hits from its own recordId only (≥2 distinct recordIds across
  the pair; no cross-attribution); each hit's `citation.excerpt` contains its manual's verbatim
  spec sentence; no cross-contamination of the other manual's numbers/markers; the identical
  filename line is preserved in both excerpts; `readSource({locator})` round-trips each excerpt
  exactly (`toBe`).
- **Test 2 — one record ("Night Camera Manual", `night-camera-manual.txt`) revised from R1
  ("…1/60 s. Value one-sixty.") to conflicting R2 ("…1/125 s. Value one-one-twenty-five.")** with
  same title/filename. Asserted: pre-edit `record-commit` locator carries `recordId`, `commit`,
  `blobHash`; after `store.update` + refresh, current search returns R2 verbatim with a distinct
  `commit`/`blobHash` for the same `recordId`; the superseded R1 phrase returns zero current hits;
  the captured historical locator still reads R1 verbatim with `sourceState: 'historical'` and
  excludes R2; the current locator round-trips R2 verbatim.

**No truth adjudication:** every assertion is on identity (recordId/commit/blobHash), verbatim
quote containment, and preservation. Nothing asserts which manual or revision is "correct".

## Schema deviation (reported, not masked)

The plan mentioned a `file.name` payload field. The `controlled-document` schema sets
`unevaluatedProperties: false` and declares no `file` field (checked
`schema/lab/controlled-document.schema.yaml` and `schema/core/common.schema.yaml`), so a
`file.name` payload cannot be stored without a schema change (out of scope). The identical
logical filename is instead carried as an identical `Source file: night-manual.txt` line inside
both bodies, which the `controlled-document` rich-text adapter (`$.title`, `$.body` fields,
`config/agent/provenance-retrieval.yaml`) indexes like any body text, and the report/test
comments document this substitution.

## Commands run and actual results

All from `/work/server` unless noted.

1. `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightConflict.test.ts`
   — **PASSED** (run 1): `Test Files 1 passed (1)`, `Tests 2 passed (2)`, duration 9.20s.
2. Same command re-run (determinism check) — **PASSED**: `Tests 2 passed (2)`, duration 4.23s.
3. `npm run typecheck` (`tsc --noEmit`) — **PASSED**, no diagnostics.
4. From `/work`: `test -s NightConflict.md && git diff --exit-code HEAD && git diff --check` —
   see final acceptance block below.

## Observations

- Test 1: searching `"Marker alpha-200"` and `"Marker beta-500"` each returned hits whose owned
  recordId set was exactly the intended record; excerpts contained the verbatim spec sentences and
  the shared `night-manual.txt` line; neither excerpt contained the other manual's capacity number
  or marker; `readSource` excerpts were byte-identical to the search excerpts.
- Test 2: the pre-edit locator was `record-commit` with non-empty `commit`/`blobHash`; after the
  optimistic-concurrency update (`expectedSha: token(doc)`) and refresh, the R2 phrase searched
  cleanly, the R1 phrase returned `hits: []`, the historical read returned `sourceState:
  'historical'` with the R1 sentence verbatim (and no R2 text), and the two revisions had distinct
  `commit` and `blobHash` values for the same `recordId`.

## Limitations

- Fixtures are synthetic literal HTML bodies in temporary git-backed repos created by
  `recordHarness` (`mkdtemp` under `/tmp`); no real printer/camera manuals, no live data.
- No model is invoked anywhere: no live inference, no network, no external services; fixtures are
  deterministic literals (no RNG), so no seeds were needed and results are reproducible run to run.
- The `file.name` field could not be used (schema forbids undeclared properties); the filename is
  represented inside the indexed body text instead (see deviation above).
- Only the native in-memory service wiring of `retrievalFixture` is exercised; the HTTP/API
  surfaces are out of scope for this evidence.

## Minimal repro

```
cd /work/server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightConflict.test.ts
```

Expected: 2 passed. No discrepancy was observed; no failure to reproduce.