> These observations apply to 23a68620b. The integrated tests now cover binary transfers, retry, navigation during upload and the library reader from 01d97c69a.

# Documents intake & contextual search — regression test evidence

Date: 2026-12-20 · Checkout: `computable-lab-fleet-intake-review` @ `23a68620b` (baseline, tree was clean)

## Assignment

Author regression/integration coverage for the standalone Documents entry
(`/ingestion/vendor-pdf` → `VendorPdfWorkflowTab` → `VendorPdfSearchSection`
with `context` + `DocumentUpload`), plus the suggestion-never-writes
counterexample. **No production edits were made** (per operator instruction:
stop after diagnosis and regression tests).

## Changed files

- **Added:** `app/src/ingestion/DocumentsIntake.test.tsx` (new, **10 tests**: 8 scenarios + 2 characterization tests added in the follow-up assignment)
- **Changed:** none (working tree otherwise identical to baseline)

## Commands and exit statuses

| Command | Result |
|---|---|
| `cd app && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/ingestion/DocumentsIntake.test.tsx` | **exit 0** — 8/8 passed (first run had an unhandled rejection from an under-mocked `searchMock` in scenario 7; fixed by pinning `mockResolvedValue({ items: [] })`, not a product change) |
| `cd app && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/ingestion src/event-editor/right-pane/search/VendorPdfSearchSection.test.tsx` | **exit 0** — 30 files, **244 tests passed** (baseline 234 + 10 new; no existing test altered or removed) |
| `cd app && node node_modules/typescript/bin/tsc --noEmit --pretty false` | **exit 0** |
| `git diff --check` | clean (only the new untracked test file exists) |

## Scenario results (all pass against baseline — no regressions demonstrated)

1. **Multi-file drag/drop** — `fireEvent.drop` with `dataTransfer.files` on
   `vendor-pdf-upload` produces two per-file queue rows, "2 of 2 saved", exact
   call bodies `[{fileName, contentBase64:'QUI='}, {…, 'Qw=='}]`.
2. **Mixed success** — one `{recordWriteError:'Storage unavailable'}`, one
   saved → "1 of 2 saved", per-row issue text and "Save unconfirmed"/"Saved"
   statuses; exact call bodies for both files only.
3. **Blank text** — `extractedTextPageCount: 0` → "No text was extracted"
   warning attached to that row only; healthy row unaffected.
4. **Duplicate content** — two files with identical bytes: both submitted
   (2 upload calls, identical `contentBase64` `'UERG'`), no silent client-side
   drop. Server-side dedupe is out of UI scope.
5. **Post-reload source review** — remount with the saved record returned by
   `listRecordsByKind('vendor-pdf', 100)` shows it in the recent list; Review
   opens `/ingestion/vendor-pdf/:recordId` (probe route).
6. **Interrupted upload** — unmount while upload #2 is in flight; resolving
   the in-flight request afterwards does **not** start upload #3
   (`uploadMock` frozen at 2 calls). Guards the `active` ref in
   `DocumentUpload`.
7. **Contextual mode pre-review** — mode switch and local Draft both make
   **zero** `searchGraphLemurVendorPdfs` calls; after Search, the exact body is
   `[{q:'cf-2100 pressure', reviewed:true, limit:8}]` — the blanked query 2 is
   omitted.
8. **Counterexample (suggestion-never-writes)** — after ContextSearch renders
   an "AI suggestion" through `publish`, `ingestMock` and `uploadMock` are
   never called.
9. **Characterization A — partial web failure** (added in follow-up): with
   one of two per-term search requests rejecting in the fake adapter and the
   other resolving with a hit, the successful hit still renders, the status
   contains the exact warning `1 of 2 searches failed.`, and saving still
   pins provenance — ingest body `{sourceOnly:true, url, title, query:'cf-2100 flow rate'}`.
10. **Characterization B — ranking unavailable** (added in follow-up): with
    the ranking request rejecting after a successful search, the fallback
    publishes the raw hits (title renders, no "AI suggestion" text), the
    status reads `AI ranking unavailable. Showing search results.`, and no
    mutation endpoint is called.

### Mutation check (self-run for the reviewer's benefit)

Temporarily wired `publish` in `VendorPdfSearchSection.tsx` to an
`ingestGraphLemurVendorPdf` call: the counterexample test **failed** as
required (`expect(ingestMock).not.toHaveBeenCalled()`), proving the assertion
is mutation-sensitive. The mutation was then reverted with
`git checkout -- app/src/event-editor/right-pane/search/VendorPdfSearchSection.tsx`
(verified clean via `git status`).

### Falsifiability checks for the two characterization tests (follow-up assignment)

Run against temporary `ContextSearch.tsx` mutants, each reverted afterwards:

| Mutant | Change | Result |
|---|---|---|
| A | Line ~100: `const warning = ''` (warning prefix removed) | **Test 9 (characterization A) FAILED** as required |
| B | Line ~114: removed `publish(hits)` from the catch branch (fallback status only) | **Test 10 (characterization B) FAILED** as required |

Both mutants reverted via `git checkout -- app/src/ingestion/ContextSearch.tsx`;
`git status --short` shows only the two untracked artifacts and `git diff --check`
is clean — no production file is modified.

### Independent reviewer mutation check (independent role, not the writer)

Scratch mutation in `VendorPdfSearchSection.tsx` line 306: the `publish`
prop callback was wired to call `apiClient.ingestGraphLemurVendorPdf` when
hits arrive. Results:

- **Scenario 8 (counterexample) FAILED** on
  `expect(ingestMock).not.toHaveBeenCalled()` —
  "expected spy to not be called at all, but actually been called 1 times"
  (1 failed | 9 skipped). The suggestion-never-writes assertion is
  mutation-sensitive, not vacuous.
- **Characterization B also FAILED** under the same mutation on its
  `expect(ingestMock).not.toHaveBeenCalled()` assertion (1 failed | 9 skipped).

The mutation was reverted with `git checkout --` of that file only;
`git status --short` shows only the two untracked artifacts, `git diff --check`
exit 0, and the full suite returned to green (30 files / 244 tests, exit 0)
before sign-off.

## Simulated boundaries

- All network fakes are `vi.mock` test-level fakes of `../shared/api/client`
  (`request`, `apiClient.listRecordsByKind/getRecord/uploadGraphLemurVendorPdf/
  searchGraphLemurVendorPdfs/ingestGraphLemurVendorPdf`) and
  `../shared/api/aiThreadClient.getThread`. Nothing hardcoded in product code.
- **No live Exa, no real credentials, no model requests, no server, no corpus
  data.** Synthetic instrument manuals only ("Cytocolumn CF-2100 …").
- Files are synthetic `{name, size, arrayBuffer}` stubs; base64 bodies
  independently verified with `node -e "Buffer.from([...]).toString('base64')"`.

## Unresolved issues / notes

- **Mobile-width overflow (Playwright):** not exercised — per the task brief,
  browser URL is "not applicable" and jsdom cannot measure overflow; no e2e
  run was performed under the no-service-launch constraint. Recorded as
  unresolved.
- `VendorPdfSearchSection.tsx` no-context drop zone still takes only
  `files[0]` while `DocumentUpload` takes the full list. Unreachable from the
  Documents entry (which always passes `context`), so per the brief it was
  left untouched; no reproduction was demonstrated.
- Latent robustness note (not changed): `ContextSearch.search()` has a
  `finally` but no `catch`; a rejecting `searchGraphLemurVendorPdfs` that is
  not settled through `Promise.allSettled` handling (e.g. a malformed
  fulfilled value) can surface an unhandled rejection. The production client
  always resolves or the `allSettled` path catches; only under-mocked tests
  hit it. Flagged for a future assignment if the lead wants a guard.

## Diff summary for operator review

Single new untracked file: `app/src/ingestion/DocumentsIntake.test.tsx`
(~370 lines, 10 tests). No tracked files modified.