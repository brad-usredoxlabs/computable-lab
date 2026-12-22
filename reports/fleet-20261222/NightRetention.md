# NightRetention — evidence annotations survive reopen, bound to the original revision

Date: 2026-07-29 (session run) · Scope: test-only evidence on the unchanged integration snapshot.
New files only: `server/src/retrieval/NightRetention.test.ts` and this report. No tracked file was modified.

## What was verified

Evidence annotations (v1 record pins and saved record-commit citations) for two fictional
vendor-pdf manuals — a printer manual (`VPDF-NIGHT-PRT`, v1 token `PR7XQ`) and a camera manual
(`VPDF-NIGHT-CAM`, v1 token `C4M9Z`) — were seeded on a disposable durable root, superseded by
v2 revisions (v2 tokens `P9K2W`, `Z6T3Q`), then the store was closed and reopened via
`retrievalFixture(existingRoot)` on the same root. After reopen:

1. `service.readPin({ pin: v1Pin })` for **both** manuals resolves with
   `sourceState: 'historical'`, `capturedState: 'current'`, and a **byte-exact v1 excerpt**
   (equal to the original page text; contains the v1 token, never the v2 token).
2. The pin locator keeps full identity: `ref.id` = manual record id,
   `ref.revisionRef.id` = the **v1** revision record id (explicitly asserted *not* the v2
   revision id), `ref.contentHash` = the v1 pin hash (asserted *not* the v2 pin hash),
   page anchor `kind: 'page'`, `pageNumber: 1`, and `locator.textHash` equal to
   `textHash(pagesV1[0].text)`.
3. Reopened pin reads are identity-equal (`id`, `excerpt`, `locator`) to the pre-revision
   baseline reads captured in the same run.
4. Saved v1 citations reopen as explicit historical reads: `id`, `excerpt`, `locator`
   byte-identical to the pre-revision baseline, lifecycle transitioned `current→historical`.
5. Counterexamples proving the revision association is tested, not assumed:
   - current search for each v1 token returns **zero hits** (superseded text is absent from
     the current index; any "annotation still binds current content" expectation fails here);
   - current search for each v2 token returns only v2 content bound to the correct record id;
   - a mutation check (temporary scratch copy of the test, since deleted) that flipped the
     binding assertion to `revisionRef.id === v2RevisionId` **failed** with
     `expected 'REV-E310B7E2…' to be 'REV-485939E7…'`, confirming the v1 binding is real and
     falsifiable.
6. Index hygiene after reopen: repeated rebuilds add no duplicates; counts stable,
   `orphanFts: 0`, `jobs: 0`, `current: 2`, `distinctManifestRecords: 2`.

## Persistence ≠ comprehension (explicit)

Passing this test proves **persistence only**: the durable store retained byte-identical v1
data and its correct original revision binding across a store close/reopen. It makes **no**
claim about comprehension — no inference, LLM, or semantic evaluation is invoked or claimed
anywhere in the test file. The comprehension benchmarks
(`server/src/benchmark/comprehension.ts`, `server/src/benchmark/retention.ts`) are untouched
and out of scope.

## Commands run (verbatim, actual results)

1. `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightRetention.test.ts`
   → `Test Files 1 passed (1)`, `Tests 3 passed (3)`, duration ~3.9s. (One earlier iteration
   failed on a full-citation `toEqual` that did not account for the intended `current→historical`
   lifecycle transition; fixed to field-by-field identity assertions, matching the
   PersistenceIsolation pattern. No expectation was weakened — the lifecycle transition itself
   is now asserted.)
2. `cd server && npm run typecheck` → clean (`tsc --noEmit`, no errors).
3. `test -s NightRetention.md && git diff --exit-code HEAD && git diff --check` (from `/work`)
   → see acceptance run; passes with only the two untracked new files present.

## Limitations

- **Same-process close/reopen, not cross-OS-process.** Per the PersistenceIsolation header,
  `fixture.close()` + `retrievalFixture(existingRoot)` in one process is not treated as
  cross-process persistence; the genuine cross-process proof lives in
  `PersistenceIsolation.test.ts`/`PersistenceIsolationProcess.test.ts`. This file covers
  durable-root reopen persistence with hard-identity assertions.
- Fixtures are small synthetic 3-page manuals (page 2 blank, mirroring the existing pattern);
  only page 1 is asserted for pin text hashes because `readPin` resolves the first passage.
- The disposable root lives under `/run/fleet/evidence` when present, else `os.tmpdir()`, and
  is removed in `afterAll`.

## Minimal repro

No discrepancies were found in the shipped assertions; no repro is required. The one
intermediate failure (full-citation equality vs. lifecycle transition) was reproduced with:

```
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightRetention.test.ts
```

Resolution: compare `id`/`excerpt`/`locator` for identity and assert
`sourceState: 'historical'` + `capturedState: 'current'` explicitly. The v2-binding
counterexample is reproducible by flipping the `not.toBe(revisionV2Id)` assertion to `toBe`
in a scratch copy (verified failing, scratch copy deleted; no tracked file changed).