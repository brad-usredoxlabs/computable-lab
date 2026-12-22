# Night Latency — native search profiling (small & medium synthetic collections)

Observation-only report. Elapsed values below are measurements, **not** assertions:
the runnable evidence file `server/src/retrieval/NightLatency.test.ts` contains no
`expect` applied to any timing value (no thresholds, no comparisons against
`maxQueryMs`/budgets). Assertions in that file cover real search behavior: source
correctness, page correctness, warm-loop determinism, and declared-vs-actual sample
sizes.

## What was profiled

- **Unit under test:** `SourceRetrievalService.search` (`server/src/retrieval/SourceRetrievalService.ts`), the native `lab.search` retrieval path: permission/version-gated candidate selection over the `PassageIndex` FTS store, exact/lexical/graph scoring, bounded hit assembly.
- **Fixtures:** two synthetic collections of fictional device manuals as `vendor-pdf` records (real `extracted-documents` / `pdf-pages` adapter, page anchors `kind:'page', quality:'observed'`), built only with `contracts/recordHarness` + `retrievalFixture`, each record owned by `USR-CONTRACT` via `ensureOwnerPolicy`, searched under `withReadActor({userId:'USR-CONTRACT'})`.
  - **small:** 6 printer manuals × 3 pages (~220–400 chars/page), seed `0x4E494748`.
  - **medium:** 40 camera manuals × 10 pages (same page size), seed `0x4E494749`.
  - Deterministic mulberry32 seeding per tier: every page's filler vocabulary is reproducible, each document embeds one unique searchable token (`zdok-<tier>-<idx>`) on page 1, and one designated (doc 0, page) pair carries the unique phrase `zzqmarker zzqphrase` (small: page 2, medium: page 5). No `Math.random`, no time-derived content.
- **Queries:** latency samples use one shared vocabulary word per tier present across many pages (`calibrate` small, `glass` medium), so candidate selection, ranking and hit assembly are all exercised. Correctness uses the unique tokens and the exact designated phrase.
- **Protocol (bounded, fixture setup excluded from timing):**
  - **cold:** fresh `retrievalFixture` per sample; records + `refresh()` (metadata, graph, passage index rebuild) done unmeasured; the *first* `service.search` call is the single cold sample. n=3 per tier.
  - **warm:** one fixture; one unmeasured warm-up search; then 30 identical measured searches. n=30 per tier.
  - Timed region: `performance.now()` around the awaited `search(...)` call only.

## Results (actual run output, 2026 run captured below)

Nearest-rank percentiles. Values in milliseconds, full precision as observed.

| tier | kind | n | p50 (ms) | p95 (ms) | min (ms) | max (ms) |
|---|---|---|---|---|---|---|
| small | cold | 3 | 14.421 | 60.022 | 12.379 | 60.022 |
| small | warm | 30 | 9.212 | 13.923 | 7.896 | 13.928 |
| medium | cold | 3 | 30.308 | 34.282 | 28.274 | 34.282 |
| medium | warm | 30 | 25.466 | 27.631 | 23.434 | 28.895 |

Raw observation lines emitted by the test run:

```
NIGHT-LATENCY {"tier":"small","kind":"cold","n":3,"p50Ms":14.421,"p95Ms":60.022,"minMs":12.379,"maxMs":60.022}
NIGHT-LATENCY {"tier":"small","kind":"warm","n":30,"p50Ms":9.212,"p95Ms":13.923,"minMs":7.896,"maxMs":13.928}
NIGHT-LATENCY {"tier":"medium","kind":"cold","n":3,"p50Ms":30.308,"p95Ms":34.282,"minMs":28.274,"maxMs":34.282}
NIGHT-LATENCY {"tier":"medium","kind":"warm","n":30,"p50Ms":25.466,"p95Ms":27.631,"minMs":23.434,"maxMs":28.895}
```

Declared sample sizes equal actual measured counts (asserted in the test file via
`toHaveLength(COLD_SAMPLES)` / `toHaveLength(WARM_SAMPLES)` on the collected samples).

## Source / page correctness (real assertions, all passed)

- **Source correctness:** unique-token queries (`zdok-small-0000/0002/0005`, `zdok-medium-0000/0007/0015/0023/0031/0039`) each returned ≥1 hit; every hit's `citation.locator` recordId was in the seeded record set; and the top hit resolved to exactly the seeded document, e.g. token `zdok-medium-0023` → `VPDF-NL-MEDIUM-023`. Verified in all 3 cold fixtures and the warm fixture of both tiers.
- **Page correctness:** the exact-phrase query `"zzqmarker zzqphrase"` returned a hit anchored at the designated page with `anchor.kind === 'page'`:
  - small: recordId `VPDF-NL-SMALL-000`, `pageNumber === 2`, excerpt contains the phrase (`excerptContainsPhrase: true`).
  - medium: recordId `VPDF-NL-MEDIUM-000`, `pageNumber === 5`, excerpt contains the phrase (`excerptContainsPhrase: true`).
- **Warm determinism:** across all 30 warm samples per tier, hit counts and locator sets (recordId, fieldPath, anchor kind, pageNumber) were identical (single-signature set assertion passed).
- **Latency-query sanity:** the shared-word latency query returned hits in every fixture (small: 15–17 hits observed across fixtures; medium: 20 hits, the `maxHits` cap, in every fixture), and every hit's recordId belonged to the seeded set.

Observed correctness evidence lines (abridged, from the run log):

```
NIGHT-LATENCY-CORRECTNESS {"tier":"small",...,"designatedPageEvidence":{"recordId":"VPDF-NL-SMALL-000","pageNumber":2,"anchorKind":"page","excerptContainsPhrase":true},"latencyHitCount":16}
NIGHT-LATENCY-CORRECTNESS {"tier":"medium",...,"designatedPageEvidence":{"recordId":"VPDF-NL-MEDIUM-000","pageNumber":5,"anchorKind":"page","excerptContainsPhrase":true},"latencyHitCount":20}
```

Full run log: `/run/fleet/state/tasks/1a15d869-9fe2-49df-8ac4-022b14e67aff/browser-artifacts/coder/night-latency-run2.log` (task artifact directory, outside the tracked tree).

## Commands run

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightLatency.test.ts
test -s NightLatency.md && git diff --exit-code HEAD && git diff --check
```

Result: `Test Files 1 passed (1) / Tests 4 passed (4)`, duration ≈ 41 s (test body ≈ 39.9 s).
The first draft failed on recordId schema validation (`^VPDF-[A-Z0-9][A-Z0-9_-]*$` requires uppercase); fixed by uppercasing the tier code in recordIds only — no expectation was masked; failure log preserved at `.../coder/night-latency-run1.log`.

## Environment

- Node v26.13.1, vitest 1.6.1, Linux 7.2.15-1-omarchy.
- CPU: Intel Core Ultra 9 185H, 22 logical CPUs; ~31 GB RAM (≈8 GB available at run time).
- Baseline snapshot: `1d13efe72792738020f070a51b17e3861898b13e` ("Synthetic trial snapshot"); no tracked file modified.

## Limitations

- **Cold n=3** is small: p95 at n=3 is effectively the maximum sample; the small-tier cold p95 (60.0 ms) is a single outlier on one fresh fixture.
- **Warm runs are same-process**: the SQLite page cache and JIT state are never reset between warm samples, so warm numbers are best-case steady-state, not cold-cache warm.
- **p95 at n=30** is weak: nearest-rank p95 rests on ~1–2 observations.
- **No cross-tier claims**: the two tiers differ in corpus size, document count and query word; the table reports observations, not a scaling law.
- Latency includes the full `search` path (read view, candidate selection, graph seed resolution, hit re-read via `readSource`), not just FTS matching.
- Fixture content is deterministic, but observed hit counts for the small-tier shared-word query varied slightly across independent fixtures (15–17); this is graph-candidate assembly across records and is reported as observed. The in-fixture warm determinism assertion (identical counts/locators across all 30 samples) passed in both tiers.

## Failure policy / discrepancies

No correctness assertion failed in the passing run. The only failure encountered was the recordId pattern validation on the first draft (see Commands run); it was a fixture-shape fix, not an expectation adjustment. Any future discrepancy should be reproduced with:

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightLatency.test.ts
```

and reported as observed — no expectation masking, no skipping.