# NightBatch — marker recall and coverage around indexing batch boundaries with a short final batch

Date: 2026-02-10 (session snapshot HEAD `1d13efe`). Test-only evidence; no product, test, scoring, rollout-flag or dependency changes.

## Scope

Measured the native CL retrieval service (`server/src/retrieval/SourceRetrievalService.ts` via
`createSourceRetrievalService`, exercised through `retrievalFixture`) for:

1. **Marker recall + exact coverage** around the batch boundary when a source ends with a **short final batch** (1 row).
2. **Current pointer** correctness (`current_sources.manifest_key` → ready manifest; `header_hash` == metadata index header hash).
3. **Repeated rebuild** stability (counts, pointer, distinct passages, generation, no leftover staging/attempts).

## Shape under test (observed, not hardcoded)

- `maxIndexBatchRows` observed from the loaded policy: **500** (config `config/agent/passage-index.yaml`).
- Projection arithmetic (page 1 marker, blank page 2 fabricates nothing, filler pages, terminal marker page): N pages → N−1 passages.
- **Printer manual** `VPDF-PRT-BND`: 502 pages → 501 passages = full batch of 500 + **final batch of exactly 1 row**.
- **Camera manual** `VPDF-CAM-BND`: 501 pages → 500 passages = exactly one full batch, no remainder.
- Markers are deterministic single tokens (`VPDF-PRT-BND-FIRST/BND/LAST`, `VPDF-CAM-BND-FIRST/LAST`) planted at page 1, page B+1 (last passage of the full batch) and the final page. Note: `vendor-pdf` record IDs must match `^VPDF-…`, so record IDs carry the `VPDF-` prefix and markers include it.

## Commands run (verbatim)

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightBatch.test.ts
cd server && npm run typecheck
test -s NightBatch.md && git diff --exit-code HEAD && git diff --check
```

## Results

`NightBatch.test.ts`: **4 tests passed** (file duration ≈ 2.9 s; beforeAll indexing budget 240 s, per-test budgets 120–240 s).

### Test A — marker recall + coverage across the boundary with a short final batch (PASS)

- `indexedRows` straight from SQLite: printer `{state:'ready', passages:501, fts:501, staged:0, attempts:0}`; camera `{state:'ready', passages:500, fts:500, staged:0, attempts:0}`; global leftover work `{staged:0, attempts:0}`.
- Blank page 2 fabricated nothing: no indexed passage for either record carries anchor page 2; per-record passage counts equal the projected counts exactly.
- Marker recall for all five planted markers (`completeness:'complete'`, `gaps:[]`, hit found by excerpt, `locator.anchor = {kind:'page', pageNumber: planted page}`):
  - `VPDF-PRT-BND-FIRST` → page 1 (inside full batch)
  - `VPDF-PRT-BND-BND` → page 501 (last passage of the full batch)
  - `VPDF-PRT-BND-LAST` → page 502 (**the short final batch's single row**)
  - `VPDF-CAM-BND-FIRST` → page 1
  - `VPDF-CAM-BND-LAST` → page 501 (last passage of the single full batch)

### Test B — current pointer (PASS)

- `current_sources` rows exist for both records; `manifest_key` resolves to a ready manifest with the correct `recordId`.
- `header_hash` equals the `indexManager.query` entry hash for each record (`01cd979490c165cb`, `6d94a4d81bc32bb4` observed in this run).
- Generation asserted **relatively** (shared state key): observed `generation` went `undefined → 2` across the first rebuild (one bump per fresh visible publication, two records); absolute value intentionally not asserted.

### Test C — repeated rebuild (PASS)

- Two additional `f.refresh()` (⇒ `metadata.rebuild` + `service.rebuild()`) cycles: counts, pointer rows (`manifest_key` + `header_hash`), and `COUNT(DISTINCT citation)` per record all **unchanged**; global `staging_passages` and `index_attempts` remain 0.
- `generation` stayed **2** across both re-publications, matching `PassageIndex.publish()` semantics: re-publication of the manifest a record already points at, with unchanged state, does not move the generation.

### Observed values log (verbatim from test stdout)

```
[night-batch] observed maxIndexBatchRows=500; printer pages=502 (projects 501 = full batch 500 + final batch 1); camera pages=501 (projects 500); generation before=undefined after-first-rebuild=2
[night-batch] generation after two more rebuilds=2 (unchanged); pointers=[{"manifest_key":"47625694568b9cc575294be9742cf855382bf99794836525c64eb019e525896c","header_hash":"01cd979490c165cb"},{"manifest_key":"7d02ee3e1f6c9fdf414b217d31e94938d690cad2e8d672d4ef800298c30f1a26","header_hash":"6d94a4d81bc32bb4"}]
```

## Discrepancies

None. One fixture-schema correction during development (not a product discrepancy): initial record IDs `PRT-BND`/`CAM-BND` were rejected by the `vendor-pdf` schema (`recordId` must match `^VPDF-[A-Z0-9][A-Z0-9_-]*$`); IDs were changed to `VPDF-PRT-BND`/`VPDF-CAM-BND` and markers now include the prefix. No expectations were tuned to pass.

Minimal repro if a re-check is desired:

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightBatch.test.ts
```

## Limitations

- Synthetic fixtures only (fixed literal texts, no randomness, no live data); no live inference or external services.
- Single-process, disposable SQLite fixtures (`retrievalFixture`); no multi-process concurrency, no crash recovery, no worker-timer interaction exercised here (covered elsewhere, e.g. `D1RaceRecovery.test.ts`).
- Batch budget observed at 500 from config; expectations are derived from the observed policy value, but the test was not re-run against a different batch size.
- Marker recall was verified via scoped search (`scope.recordIds`), not global unscoped search ranking.
- `generation` is a single shared state key; it is asserted only relatively (bumped for initial visible publication, unchanged on re-publication).