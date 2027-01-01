> This report describes the original failing snapshot. See [the repair and verification](D2-active.md) for the integrated behavior.

# D2-baseline — Independent QA findings: adversarial page-ranking regression

Date: 2026-12-22 · Workspace: isolated server snapshot at `/work` (base commit `1d13efe`, "Synthetic trial snapshot").
Mode: tests and findings only. No implementation, benchmark, dependency, schema or config files were changed; the only additions are the new test file and this report.

## 1. Scope and method

- New test file: `server/src/retrieval/PageRankingAdversarial.test.ts` (7 tests), exercising the **real CL services** through `retrievalFixture` (real record store + embedded git repo adapter + IndexManager + SourceReadService + SourceRetrievalService + PassageIndex). No mocks of the retrieval path.
- Corpora: synthetic **non-laboratory equipment manuals** only — harbor label printer manuals (`vendor-pdf` `extractedText` pages) and a coastal ferry timetable. No live data, no web, no external tools.
- Axes covered: fresh IDs, insertion permutations (controlled via record-ID sort order, which is what `PassageIndex.jobs` / drain actually use: `ORDER BY record_id`), repeated page furniture, equal scores, reopen, permission filtering, finite candidate reads, correct negatives, versioned citations.
- Scoring model verified against the live `PassageIndex` before writing assertions (throwaway probe, removed): query `'"carriage path" carriage'` yields tokens `[carriage, path, carriage]` (weight 2 each) plus phrase `"carriage path"` (weight 8). Furniture pages carry the comma-separated form `carriage, path`, which matches the FTS5 phrase at token level but **not** the JavaScript substring phrase, so furniture rows score 6 while the unique evidence row with the raw `carriage path` substring scores 14. This yields one strictly stronger row over a 23-row equal-score furniture tie pool — the adversarial shape for page ranking.

## 2. Finding F-1 (counterexample, reproducible): top-three page/source metrics are not stable across logically equivalent fresh-ID collections under repeated furniture and equal scores

**Setup.** Two fixtures (`ALPHA` / `BETA` record-ID namespaces) hold *identical* content: 4 manuals × 6 pages, identical titles, bodies, page numbers and furniture; opposite projection orders (in `ALPHA` the evidence manual sorts first by record ID, in `BETA` last — verified through the live index rowid order). Query `'"carriage path" carriage'`; 24 authorized matches (1 × 14 points + 23 × 6 points); the service returns the top 20 (`maxHits`).

**Observed across 5 independent runs** (`QA-MEASURE fresh-ids` stdout lines of the test):

| run | ALPHA top-3 pages | BETA top-3 pages | distinct sources in top-3 (A / B) |
|-----|-------------------|------------------|-----------------------------------|
| 1 | A0#p4, A2#p3, A3#p1 | Z9#p4, A2#p4, Z9#p6 | 3 / 2 |
| 2 | A0#p4, A0#p3, A3#p5 | Z9#p4, A2#p5, A2#p2 | 2 / 2 |
| 3 | A0#p4, A3#p5, A3#p1 | Z9#p4, A2#p1, Z9#p1 | 2 / 2 |
| 4 | A0#p4, A2#p5, A1#p2 | Z9#p4, A1#p1, A0#p5 | 3 / 3 |
| 5 | A0#p4, A1#p2, A1#p3 | Z9#p4, A0#p5, A1#p4 | 2 / 3 |

- The unique evidence page was top-1 and held exactly one top-three slot in **every** run and collection (asserted in the test).
- Ranks 2–3 (the tied 6-point furniture filler) changed identity between collections in 5/5 runs and **between runs of the same fixture name** (commit hashes differ per run); `equalTopThreeOrder` was false in 5/5 runs; distinct-source counts within the top three moved between 2 and 3.
- Full-list source recall was stable in all runs: all 4 manuals present in the 20 hits (asserted), completeness `complete`, no gaps.
- The same tie behavior appeared in the other tied measurements: ferry family top-three pages `[2,4,4]` vs `[1,5,1]` across runs (all 10 rows tied at 6), and overflow filler pages `[4,81,43]` vs `[4,72,42]` (all filler tied at 6).

**Mechanism (verified with a throwaway probe, removed).**
1. Tied filler rows are ordered by `citation.id.localeCompare` (probe confirmed the emitted tied order equals `localeCompare` order).
2. `citation.id = contentHash({ manifest key, fieldPath, anchor })` and the manifest key embeds the full version identity (`recordId` + `commit`, see `SourceRetrievalService.keyFor` / `project`). Two logically equivalent fixtures share **zero** citation ids (probe: 0 of 2 tied ids overlapped), and even one fixture's ids change across runs because the commit changes.
3. Therefore the tied slots' page identity is a deterministic but identity-dependent function: stable within a fixed identity set (repeated queries are byte-identical — asserted), arbitrary across fresh IDs.

**Assessment.** This reproduces the reported symptom exactly: *repeated complete searches on equivalent collections gave different top-three passage page hit counts while distinct source recall was stable.* It is not a completeness/honesty defect (results stay `complete` within budget; every tied row is a genuine match; recall of sources and the unique evidence lead are stable), but any consumer that compares **top-k page-level metrics across rebuilt/reseeded or re-IDed collections** will see spurious differences. Note the existing suite already documents tied-filler order across independent checkouts as "by design" (`SourceRetrievalService.test.ts`: "the order of tied weak filler rows can differ between independent checkouts by design"); what had not been measured before is the resulting **page-recall** instability, which this report quantifies. Whether to pin tie-breaking to identity-independent content (e.g. page number + manifest source hash) is a product decision outside this QA scope.

**Minimal reproducible counterexample.**
```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=1 \
  src/retrieval/PageRankingAdversarial.test.ts -t "fresh-ID"
```
Compare the `QA-MEASURE fresh-ids` lines across two runs (or across the ALPHA/BETA collections inside one run): `pagesA`/`pagesB` ranks 2–3 and `distinctSourceTop3A/B` differ while `evidenceTop3A/B = 1`.

## 3. Stable invariants verified — no counterexample found

1. **Unique strict-score evidence leads** through fresh IDs, both projection orders, overflow (502 matches > 500 candidate budget) and after private-distractor revocation: top-1 hit, page anchor `page/4`, exact excerpt.
2. **Repeated page furniture + equal scores**: the 23-row tie pool is deterministic within a fixed index across repeated queries, at both `PassageIndex.search` and service level; scores are exactly `{14 × 1, 6 × 23}`.
3. **Reopen**: a second full service stack on the same workspace and same `passages.sqlite` path preserved hit order, citation ids and page anchors exactly; the top hit still reopened to the exact committed excerpt with its page anchor.
4. **Finite candidate reads**: under overflow every candidate read stayed ≤ `maxIndexBatchRows + 1` (501), including streaming cursors (instrumented spy); overflow stayed honest — `partial` with a `budget-exceeded` gap, never a false completeness claim.
5. **Permission filtering**: another reader's private exact-evidence distractor never leaked (no hits, no identifier anywhere in the JSON); the owner saw their own private document while owned (it ties the evidence page at 14 and held a top-two rank); after revocation the document was absent from the former owner's results (no identifier anywhere in the JSON); a stranger reader with no private material saw no private hits or identifiers; unauthorized rows never perturbed authorized ranking.
6. **Correct negatives**: unrelated fully indexed queries returned empty hits, `complete`, zero gaps on the printer corpus, the ferry corpus and the overflow fixture.
7. **Versioned citations**: top hits carry `record-commit` locators with 40-hex `commit`/`blobHash`; `readSource` reopened the exact excerpt; page anchors intact.
8. **Equal-score identical-content manuals** under fresh IDs: both retrieved (6 hits each), distinct citation ids, deterministic repeat.
9. **Insertion permutations**: within budget, ranking is invariant to projection order for the unique-evidence lead; under overflow, the late (highest-rowid) evidence is recovered in both orders via the bounded reverse candidate window.

## 4. Commands

| command | result |
|---|---|
| `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=3 src/retrieval src/benchmark` (baseline, before changes) | passed — 21 files, 128 tests passed, 1 skipped |
| `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=1 src/retrieval/PageRankingAdversarial.test.ts` | passed — 7 tests |
| `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=1 src/retrieval/PageRankingAdversarial.test.ts -t "fresh-ID"` (×5, variability sampling) | passed each time; measurements above |
| `cd server && npm run typecheck` | passed |
| `git diff --check` | clean |
| final acceptance run (see §5) | see below |

## 5. Limitations

- Measurements use the default policy budgets (`maxIndexBatchRows = 500`, `maxHits = 20`); the overflow scenario uses 502 matches. Candidate-window loss for more than 2× budget matches was not exercised through the service (existing D2 suites cover the window edges).
- F-1 run-to-run variability is driven by per-run commit hashes; absolute tied-slot page identities are therefore not expected to be reproducible across runs by the current design. The finding concerns the *class* of metric (top-k tied slots under repeated furniture), not any specific page.
- The probe verifying the tie mechanism was a throwaway test file and was deleted after use; its output is quoted in §2.
- No benchmark, dependency, schema or config changes; no implementation edits; no commits, pushes or deployments. All corpora synthetic; no web or external services.

## 6. Acceptance run

PLACEHOLDER-ACCEPTANCE