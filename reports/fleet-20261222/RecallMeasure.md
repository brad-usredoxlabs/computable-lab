# RecallMeasure — synthetic strict-conjunction evaluation

Independent measurement test (`server/src/retrieval/RecallMeasure.test.ts`) plus this report.
No implementation, scoring, rollout-flag or dependency file was modified; the verbose-query
miss below is **reported, not patched**.

## Hypothesis and verdict

**Hypothesis:** `PassageIndex.search` tokenizes every non-quoted query token and joins them
with FTS5 ` AND ` (tokenizer `unicode61 remove_diacritics 2 tokenchars '._-'`, no stopword
removal, no stemming), so a verbose natural question ANDs filler words that are absent from
the corpus against the index. Any passage missing any single queried token drops out
entirely; verbose queries should therefore lose source/page recall versus short keyword
pairs on the same ground truth.

**Verdict: CONFIRMED.** Across both insertion orders and all query tiers:

- Keyword tiers (T1–T3, T6) reach source recall@3 = 1 and page recall@3 = 1 — the corpus
  and index demonstrably work for tight queries.
- The verbose tier (T5) returns **0 hits** (recall@3 = 0 in both orders), and even a
  one-token addition outside the ground-truth page (T4) collapses to 0 hits. The strict
  conjunction, not ranking, is the cause: the FTS5 MATCH expression simply matches nothing.
- The in-memory `PassageIndex` probe reproduces the identical pattern (1/1/1/0/0/1 hits),
  proving the behavior originates at the lexical layer, before any service-level merging.

## Minimal repro of the discrepancy (verbose-query recall loss)

Corpus excerpt — the single ground-truth passage (record `VPDF-RME-PRN`, page 4 of the
synthetic harbor label printer manual):

> `Duplex unit settings. Two sided label output from settings menu 4.2. Quay side label runs pass duplex unit.`

This passage answers "duplex unit" questions. Yet the verbose natural question

> `What settings does the printer use for duplex printing on the quay side`

builds the FTS5 MATCH expression
`"what" AND "settings" AND "does" AND "the" AND "printer" AND "use" AND "for" AND "duplex" AND "printing" AND "on" AND "the" AND "quay" AND "side"`
and matches **nothing**, because `what`, `does`, `the`, `use`, `for`, `printing`, `on` occur
in no passage of the 12-page corpus (asserted in the test against the actual projected
passage text, not assumed). Observed: `hits = 0`, source recall@3 = 0, page recall@3 = 0,
in both insertion orders, at both the `PassageIndex` and `SourceRetrievalService` layers.

A second, smaller repro shows the cliff is exactly one token wide (T4):
`duplex unit print two sided label` — `print` occurs only on page 2 ("Print a roll label
after loading."), never on ground-truth page 4, so page 4 is dropped and no other page
carries the full conjunction: `hits = 0`.

## Corpus

Two deterministic synthetic manuals (fictional non-laboratory equipment), 6 pages each,
every page far below `chunkChars` (1800) so each page projects to exactly one page-anchored
passage. Telegram-style text deliberately avoids common English function words; their
absence is asserted by the test (FORBIDDEN list: what, does, the, use, uses, for, on,
printing, how, do, and, is, are, of, to, this, that, with).

- `VPDF-RME-PRN` — harbor label printer manual (QUAYLABEL 900). Ground truth: page 4.
- `VPDF-RME-CAM` — coastal camera manual (SHOREVIEW 5). Ground truth: page 2.

## Query ladder and metrics

Ground truth for T1–T5: `VPDF-RME-PRN` page 4. T6 cross-checks `VPDF-RME-CAM` page 2.
Service-level numbers: 3 repeats per tier per order; latency = wall-clock around
`service.search` (ms); "FP(src)" = top-3 hits from a record outside the expected source
set; "FP(page)" = top-3 hits whose (recordId, page) pair is outside the expected pair set.

### Index-level probe (in-memory `PassageIndex`, both manifests, single pass)

| Tier | Query | Hits | Matched pairs |
|---|---|---|---|
| T1 | `"duplex unit"` | 1 | PRN:4 |
| T2 | `duplex unit` | 1 | PRN:4 |
| T3 | `duplex unit settings` | 1 | PRN:4 |
| T4 | `duplex unit print two sided label` | 0 | — |
| T5 | `What settings does the printer use for duplex printing on the quay side` | 0 | — |
| T6 | `coastal camera tide table` | 1 | CAM:2 |

### Service level — insertion order printer-first (`VPDF-RME-PRN` then `VPDF-RME-CAM`)

| Tier | Query | Hits | Src recall@3 | Page recall@3 | FP(src) | FP(page) | Latency mean | p95 | Stable |
|---|---|---|---|---|---|---|---|---|---|
| T1 | `"duplex unit"` | 6 | 1 | 1 | 0 | 2 | 15.95 ms | 38.12 ms | yes |
| T2 | `duplex unit` | 6 | 1 | 1 | 0 | 2 | 4.10 ms | 4.37 ms | yes |
| T3 | `duplex unit settings` | 6 | 1 | 1 | 0 | 2 | 5.24 ms | 7.24 ms | yes |
| T4 | `duplex unit print two sided label` | 0 | 0 | 0 | 0 | 0 | 2.50 ms | 3.76 ms | yes |
| T5 | `What settings does the printer use for duplex printing on the quay side` | 0 | 0 | 0 | 0 | 0 | 1.67 ms | 1.81 ms | yes |
| T6 | `coastal camera tide table` | 6 | 1 | 1 | 0 | 2 | 3.45 ms | 3.57 ms | yes |

Top-3 for T1–T3: `[PRN:4, PRN:1, PRN:2]`; T6: `[CAM:2, CAM:1, CAM:3]`. Full sequences:
`[X:4, X:1, X:2, X:3, X:5, X:6]` (T1–T3) and `[CAM:2, CAM:1, CAM:3, CAM:4, CAM:5, CAM:6]` (T6).

### Service level — insertion order camera-first (`VPDF-RME-CAM` then `VPDF-RME-PRN`)

| Tier | Query | Hits | Src recall@3 | Page recall@3 | FP(src) | FP(page) | Latency mean | p95 | Stable |
|---|---|---|---|---|---|---|---|---|---|
| T1 | `"duplex unit"` | 6 | 1 | 1 | 0 | 2 | 5.45 ms | 6.04 ms | yes |
| T2 | `duplex unit` | 6 | 1 | 1 | 0 | 2 | 4.69 ms | 4.80 ms | yes |
| T3 | `duplex unit settings` | 6 | 1 | 1 | 0 | 2 | 4.03 ms | 4.16 ms | yes |
| T4 | `duplex unit print two sided label` | 0 | 0 | 0 | 0 | 0 | 2.93 ms | 4.85 ms | yes |
| T5 | `What settings does the printer use for duplex printing on the quay side` | 0 | 0 | 0 | 0 | 0 | 1.84 ms | 1.90 ms | yes |
| T6 | `coastal camera tide table` | 6 | 1 | 1 | 0 | 2 | 3.73 ms | 4.00 ms | yes |

### Cross-order and stability observations

- **Stability:** identical citation-id sequences across all 3 repeats within every tier of
  every order (asserted). Identical `(recordId, page)` hit sequences across the two orders
  for every tier (asserted).
- **Citation-id caveat (observed):** citation ids are fixture-scoped — the manifest key is
  `contentHash({ version, ... })` where `version` embeds the repository commit sha, so two
  separate fixtures never share citation ids even for identical content. Cross-order
  identity comparison therefore uses `(recordId, page)` sequences; within-fixture
  determinism is compared on citation ids.
- **False-positive shape (observed):** the FTS5 conjunction itself leaks no hits from a
  foreign record (FP(src) = 0 everywhere). But `SourceRetrievalService.search` seeds every
  lexically hit record and appends that record's remaining passages as score-1 graph
  context, so keyword tiers carry 2 same-source non-ground-truth pages in the top 3
  (FP(page) = 2). This is service context padding, not conjunction failure, and is reported
  as observed.
- **Latency:** all means/p95 ≤ 38.12 ms, far below `budgets.maxQueryMs` = 2000 ms. The
  T1 printer-first mean (15.95 ms) is the first query after fixture warm-up; loose bounds
  only, nothing tuned.
- **Negative control:** absent-term query `qqzznotterm` returns 0 hits and 0 false
  positives in both orders (asserted).

## Commands run

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 \
  src/retrieval/RecallMeasure.test.ts src/retrieval/UnstablePageSelection.test.ts \
  src/retrieval/PageRankingAdversarial.test.ts src/retrieval/PassageIndex.test.ts
# Test Files  4 passed (4) / Tests  27 passed (27)

test -s RecallMeasure.md && git diff --check && git diff --exit-code HEAD
```

RECALL-MEASURE-prefixed measurements are emitted to vitest stdout by the test file.

## Limitations

- Synthetic corpus only: 2 manuals, 12 pages, fictional text; no live documents, no live
  inference, no external services.
- Small N: 3 repeats per tier per order; latency is wall-clock on the dev machine and the
  first post-warm-up query is noisy (bounded loosely, not tuned).
- The corpus deliberately excludes common function words so the strict-conjunction cliff is
  observable; real corpora would shift which tiers miss but not the mechanism (any absent
  token, filler or content, removes every passage missing it — demonstrated by T4 with a
  single content token).
- FP(page) includes same-source graph-context padding by design of the metric; FP(src) is
  the cross-source contamination signal and was 0 everywhere.