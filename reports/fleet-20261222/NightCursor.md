# NightCursor — pagination across rebuilds and workspace membership changes

Test-only evidence on the unchanged integration snapshot. One new runnable Vitest file
(`server/src/retrieval/NightCursor.test.ts`) and this report. No product, existing-test,
config, dependency, flag or scoring changes. No live inference, external services, web,
commits or deployment.

## What was tested

Cursor-paginated `SourceRetrievalService.search` behavior when the underlying index is
rebuilt and when workspace membership (authorized record set) changes. Fictional,
deterministic `controlled-document` fixtures standing in for a printer run
(`DOC-NIGHT-PRINTER`) and a camera run (`DOC-NIGHT-CAMERA`), each with three
token-bearing HTML sections sharing the token `NIGHTSHIMMER7`. Fixtures are disposable
(`retrievalFixture()` → mkdtemp root, closed per test). No LLM, no external services.

Scenarios (each in its own fixture):

1. **Stable walk (control)** — `limit: 1` page walk vs single full search.
2. **Rebuild with content change** — cursor minted mid-walk, record edited, `refresh()`,
   stale cursor replay.
3. **No-op rebuild tolerance probe** — `refresh()` with zero content changes.
4. **Membership-change invalidation** — ACL `grants` update granting one owner viewer on
   the other owner's record, then cursor replay by both actors.
5. **Tamper/malformed cursors** — garbage, foreign context, negative/float offsets, and a
   legitimate far offset.

## Contract summary (verified in repo)

- **Cursor mint/validate** — `server/src/retrieval/SourceRetrievalService.ts:530-540`:
  cursor = `base64url(JSON {context, offset})`;
  `context = contentHash({query, scope, version, actor, ids:[...view.ids].sort(), commit, keys, generation})`.
  Context mismatch, non-safe-integer offset or negative offset ⇒
  `400 "The source search cursor is invalid or stale."` (`:540`). Mint site: `:548`
  (`nextCursor` only while `offset + limit < ranked.length`).
- **Rebuild invalidation** — `server/src/retrieval/PassageIndex.ts:351-359`: generation
  moves ONLY when the visible current generation changes (pointer re-point or state
  change); re-publication of the manifest a record already points at leaves cursors valid.
  `reconcile()` (`SourceRetrievalService.ts:221-228`) re-enqueues a record only when its
  current pointer is missing or its header hash changed, so a no-op rebuild re-projects
  nothing.
- **Membership invalidation** — context binds `view.ids` and `view.commit`; an ACL
  `grants` update (store write) changes the authorized set and advances the commit.
- **Graph candidates** — `SourceRetrievalService.ts:521-528`: every passage of each seed
  record is a candidate (score `ranking.graph`), lexical rows overwrite their own ids.
  Result sets therefore include non-matching passages of seed records (observed below).

## Commands run and actual outputs

Acceptance command (verbatim; vitest 1.6.1 accepts `--minWorkers`/`--maxWorkers`, no flag
rejection occurred):

```
$ cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightCursor.test.ts
 ✓ src/retrieval/NightCursor.test.ts  (5 tests) 4466ms

 Test Files  1 passed (1)
      Tests  5 passed (5)
```

Typecheck and workspace hygiene:

```
$ cd server && npm run typecheck        # tsc --noEmit — clean, no output
$ cd /work && git status --short        # ?? server/src/retrieval/NightCursor.test.ts (+ this report)
$ cd /work && git diff --exit-code HEAD && git diff --check   # clean, no whitespace errors
```

No `check:journey-installation` run: no declarations changed.

## Per-scenario observations

### 1. Stable walk (control) — PASS

- Two docs × (3 token sections + 1 title) = **8 hits** (see graph-candidate note below).
- `limit: 1` walk: 8 pages × 1 hit; concatenated `citation.id`s equal the single
  full-search hit-id sequence exactly (same set AND same order); 8 unique ids (no
  duplicates); markers `P1-P3, C1-C3` all present (nothing missing);
  `completeness: 'complete'`, `gaps: []`.
- Order stability across page sizes: `limit: 2` walk → 4 pages, concatenation identical
  to the `limit: 1` sequence.

### 2. Rebuild with content change — PASS (stale cursor rejected)

- Minted `nextCursor` mid-walk; printer doc edited (P2 section token removed);
  `refresh()`.
- **Observed: `generation` increased** across the rebuild (`index.state('generation')`
  before/after asserted) — the republished current content moved the visible generation,
  matching PassageIndex.ts:351-359.
- Stale cursor replay as the same actor ⇒ rejected: message matches
  `/cursor is invalid or stale/`, `error.status === 400`. The whole search throws, so no
  partial hits can leak (asserted via rejection, not a returned result).
- Fresh post-rebuild search/walk: 8 hits, duplicate-free, identical id sequence between
  walk and single search; the edited P2 passage appears **only with its new text**
  (`calibration drift observed`, no token) — no stale content anywhere.

### 3. No-op rebuild tolerance probe — PASS (cursor stays valid)

- `refresh()` with zero content changes: **observed generation unchanged**, and the
  cursor minted before the no-op rebuild was **accepted** and walked on to completion
  (8 unique hits total).
- This matches the contract comment at PassageIndex.ts:351-359: rebuilds that do not
  change the visible current generation intentionally leave search cursors valid.
  Rebuild invalidation is therefore content-driven, not invocation-driven.

### 4. Membership-change invalidation — PASS (both actors rejected)

- Baseline: OWNER_A sees only the printer run (3+1 hits), OWNER_B only the camera run;
  each actor's result excludes the other's record (`Night printer`/`DOC-NIGHT-PRINTER`
  absent from OWNER_B's result JSON).
- ACL-only change: `access-policy` record for the camera doc updated to
  `visibility: 'shared', grants: [{principalType:'user', principalId: OWNER_A, role:'viewer'}]`
  with `expectedSha`, then `refresh()`.
- **Observed context movement**: OWNER_A's `view.ids` grew (camera added — asserted), and
  `view.commit` advanced (the ACL store write created a new commit — asserted). Both are
  bound in the cursor context (SourceRetrievalService.ts:530), so invalidation is
  guaranteed through either binding.
- OWNER_A's own minted cursor replayed by OWNER_A ⇒ 400 `/cursor is invalid or stale/`
  (no leak: rejection, no result). The same cursor replayed by OWNER_B ⇒ 400 (actor +
  set binding).
- Fresh post-grant walks: OWNER_A walks 8 unique hits across both records
  (4 printer + 4 camera); OWNER_B walks 4 hits, all camera, with no printer record id or
  title text present (no cross-actor leakage).

### 5. Tamper/malformed — PASS (invalid rejected, legitimate accepted)

All rejections carry the contract message and `status: 400`:

- garbage non-JSON base64url input (`not!!a!!cursor`) ⇒ 400;
- decodable JSON with foreign context (`'0'.repeat(64)`) ⇒ 400;
- real context, `offset: -1` ⇒ 400 (negative);
- real context, `offset: 1.5` ⇒ 400 (non-safe-integer).

Legitimate acceptance preserved:

- the original minted cursor still returns page 2;
- real context with `offset: 999` (well-formed, beyond the end) is **accepted** and
  returns an honest empty page: `hits: []`, no `nextCursor`,
  `completeness: 'complete'`. Out-of-range offsets are not classified as "invalid".

## Discrepancies and characterizations

1. **Result sets include graph candidates (hit-count surprise, not a defect).** Each
   document yields 4 hits, not 3: `search()` admits every passage of each seed record as
   a candidate (SourceRetrievalService.ts:521-528), so each document's title passage
   appears even though it does not contain the token. Consequence for pagination: after
   the scenario-2 content edit, the edited (non-matching) P2 passage still appears as a
   graph candidate — with its NEW text only. Pagination correctness (no duplicate, no
   missing, walk == full) holds over this enlarged candidate set. Minimal repro: seed one
   doc with 3 token sections + token-free title, search the token, observe 4 hits.
2. **No-op rebuilds do not invalidate cursors.** Observed, and consistent with the
   PassageIndex contract comment; invalidation requires an actual visible-generation
   change (content edit, pointer re-point, or state change).
3. **Membership invalidation binds both `ids` and `commit`.** The ACL write advances the
   commit, so the replay is stale even where one binding alone might arguably not have
   moved (e.g. a grant to another principal that does not change the replaying actor's
   set would still move `commit`). The test asserts both factors moved.
4. **vitest flag combo**: `--minWorkers=1 --maxWorkers=2` was accepted verbatim by
   vitest 1.6.1; no adjustment was needed.

## Limitations

- Single-process fixtures only. Cross-process cursor replay/persistence is covered by
  the existing `PersistenceIsolationProcess.test.ts` chain and was not re-proven here.
- `actor` binding is exercised via cross-actor replay (scenario 4); the context hash's
  actor component itself is not isolated from the ids/commit components in this file.
- The membership scenario uses a viewer `grants` update on an existing ACL record; other
  membership paths (revocation, group grants) are covered by pre-existing tests
  (`SourceRetrievalService.test.ts` "supports authorized pagination and invalidates a
  cursor after access changes", `PersistenceIsolationProcess.test.ts`).
- Hit ordering within equal scores is by `citation.id` (deterministic content hash);
  the tests compare sequences within one index state and do not assert cross-state
  ordering.

## Files

- `server/src/retrieval/NightCursor.test.ts` (new, test-only, 5 tests)
- `NightCursor.md` (this report)

No tracked files modified (`git diff --exit-code HEAD` clean), no staged files, no
commits.
## Integration review

All five tests passed again during integration. Review confirmed that the tests compare complete walks against fresh results, reject stale cursors after content or access changes, preserve a valid cursor across a no-op rebuild and check for unauthorized results after a grant. The integration adds an ordering version to the cursor context. Numbered pages now use page and excerpt before citation ID when scores tie.
