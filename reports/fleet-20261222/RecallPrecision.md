# RecallPrecision — negative-control challenge set for relaxed matching

Date: 2026-07-15 (test session). Scope: independent tests + observations only. No production
code, scoring, rollout flags or dependencies were changed.

Deliverables:
- `server/src/retrieval/RecallPrecision.test.ts` — 7 tests, all passing (2 layers, 5 challenge classes).
- This report — observed behaviour and false-positive (FP) risk documentation.

## Code paths under test

- `PassageIndex.search` (`server/src/retrieval/PassageIndex.ts`): tokenizes the query with
  `[\p{L}\p{N}_]+(?:[.\-][\p{L}\p{N}_]+)*`, extracts `"..."` phrases, builds an FTS5 expression
  as a strict `AND` of quoted tokens/phrases (tokenizer `unicode61 ... tokenchars '._-'`, so
  decimals and dashed IDs are single tokens), then scores survivors app-side by substring
  containment (`token=2`, `phrase=8`) and sorts with `comparePassages`.
- `SourceRetrievalService.search`: lexical hits union **all passages of seed records**
  (`index.passages(graphKeys)`) at the fixed `graph=1` weight, regardless of query relevance;
  exact title/ID matches at `identity=20`; then `ranked` is sorted and sliced.

## Observations per challenge class

### 1. Missing decisive terms (long questions)
- **Observed**: strict AND means a long question that drops its decisive term widens the hit set
  monotonically (asserted: dropped-term query returns a strict superset). With
  `fuser replacement after 300 pages` in the query, a drum-replacement passage is excluded;
  drop `fuser` and the drum passage matches with an **identical score** — the index cannot
  separate the two at all.
- FTS has no stemming: morphology matters (`require` ≠ `requires`, `300-page` ≠ `300-pages`),
  which accidentally blocks some near-misses but makes exact-token wording a hidden requirement
  of every query.

### 2. Negation
- **Observed**: `not`, `never`, `without` are ordinary FTS tokens. A passage matches whenever it
  contains them anywhere, regardless of what they negate. Asserted FP: a passage that *requires*
  the dust cover still matches the question "never operate ... without the dust cover" because it
  contains every query token in unrelated clauses.
- Operator-style input (`CAM-X2 NOT cover AND dust`) does not throw — every token is quoted — but
  `NOT`/`AND` become literal required tokens, so such queries silently return `[]` instead of
  doing set subtraction. There is no way to express exclusion.

### 3. Numeric constraints
- **Observed**: with `tokenchars '._-'`, `4.2` and `4.22` are distinct single tokens and never
  cross-match; `300` vs `301` likewise; `PRN-700` vs `PRN-7000` likewise; `4.2` does not match
  inside `14.25`. Wrong numbers yield zero hits (no near-miss fallback). This is the strongest
  guarantee in the set — but it is a *token-boundary* guarantee, not semantic understanding:
  `300-pages` (plural) does not match `300-page`, and there is no range/comparison support.
- Note: the app-side scorer counts raw substrings (`text.includes(term)`), so a matched row can
  accrue score from substring occurrences that are not token matches; this only affects ranking
  among already-matched rows, not hit membership.

### 4. Exact quotes
- **Observed**: `"..."` phrases match only verbatim token sequences. Near paraphrases return `[]`,
  and dropping a single function word (`the`) from the quote also breaks the match. Quotes are
  therefore reliable pins when the user can quote exactly, and brittle otherwise (no fuzzy
  fallback, no diagnostic distinguishing "no match" from "paraphrase").

### 5. Nearly identical manuals
- **Observed (index layer)**: two manuals differing in one decisive sentence (300 vs 350 pages)
  both surface on a generic query with **identical scores**; a quote pinning the right number
  returns exactly one manual, while a quote pinning the wrong number returns `[]` with no
  fallback or ambiguity signal.
- **Observed (service layer)**: citation locators (`record-commit`, recordId) keep attribution
  auditable across both manuals. Negative-control query matching neither manual's number returns
  `hits: []`, `completeness: 'complete'`, `gaps: []` — a silent "not found" indistinguishable
  from full coverage. Observation: search-result citations carry `excerpt` but **not**
  `textHash`; attribution relies on locator + excerpt only.

### Graph-seed candidate injection (service layer, FP vector)
- **Observed and asserted**: a query that lexically matches one passage of a record injects
  **every passage of that record** into `ranked` at the fixed `graph=1` weight, even when the
  injected passage contains none of the query terms (asserted: the "shipping carton" passage of
  the matched manual appears in hits for `CAM-X2 dust cover`). Because the graph weight is fixed
  and below every lexical weight, injected rows sort last but are still returned as hits within
  the `maxHits` budget — they consume hit slots and can push genuinely relevant rows off the
  page or into a `nextCursor`.

## False-positive risk matrix

| Vector | Mechanism | Severity | Mitigation status |
|---|---|---|---|
| Missing-term widening | Strict AND: dropping a decisive term from a long question admits passages sharing all remaining generic tokens; ties are unresolvable | High | None in code; quotes or extra decisive tokens are the only defense |
| Negation blindness | `not`/`never`/`without` are ordinary tokens; passages containing them in unrelated clauses match | High | None; no NOT operator exists |
| Near-duplicate attribution | Identical-score ties across manuals; generic queries cannot attribute | Medium | Exact quotes pin deterministically; wrong-quote queries fail silently |
| Graph-candidate injection | All passages of seed records enter `ranked` at fixed `graph=1` regardless of relevance | Medium | Ranks below lexical rows, but consumes `maxHits` slots |
| Truncation window (`lastSearchTruncated`) | >500 authorized matches trigger forward+reverse windows; disjoint windows can omit entire manuals before the bounded third fetch | Medium | Pre-existing D2 tests cover bounded reads; not re-challenged here |
| Silent zero-hit | Wrong-number/negative-control queries return `[]` with `completeness: 'complete'` | Low/Medium | No diagnostic distinguishes "absent" from "coverage gap" |

## Commands run

```
cd /work/server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 \
  src/retrieval/RecallPrecision.test.ts src/retrieval/UnstablePageSelection.test.ts \
  src/retrieval/PageRankingAdversarial.test.ts src/retrieval/PassageIndex.test.ts
# → 4 files / 31 tests passed (16.25s)

cd /work && test -s RecallPrecision.md && git diff --check && git diff --exit-code HEAD
```

## Minimal repros / discrepancies

Two expectations written from code reading failed on first run and were corrected to assert the
*actual* behaviour (not masked):

1. **Numeric class, first draft**: `index.search(['NUM','NUM2','NUM3'], '4.2', 10)` was expected
   `[]`, but `NUM-1` legitimately contains the token `4.2`. Repro: put a passage containing
   `4.2`, search `4.2` → it matches. The corrected test scopes the negative check to `['NUM3']`
   (passage containing only `14.25`) → `[]`, and adds the token-boundary checks
   `300-pages` → `[]`, `300-page` → hit.
2. **Service layer**: `citation.textHash` was expected to be a string on search hits; it is
   `undefined` on `SearchResult` citations (the field exists on index-level `Citation` fixtures
   but service search results expose locator + excerpt only). The test now asserts
   `excerpt.length > 0` and documents the observation above.

No behavioural discrepancy remains undocumented; all 7 tests pass against current code.

## Limitations

- Tests use fictional printer/camera fixtures only; no live data, no external services, no
  inference. Fixtures are in-memory (`:memory:`) for the index layer and disposable
  `retrievalFixture()` temp roots for the service layer, cleaned in `finally`.
- The truncation-window challenge (`lastSearchTruncated` with >500 matches) was not re-built as
  a new challenge because existing D2 tests in `PassageIndex.test.ts` already exercise it under
  overflow; it is listed in the risk matrix for completeness.
- Scoring is substring-based; score values asserted here were derived from the shipped scorer
  (token=2, phrase=8, identity=20, graph=1) rather than assumed.