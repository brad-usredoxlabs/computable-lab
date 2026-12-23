# Night Pages — passage → original page/quote linkage after index reopen

Date: 2026-07-06 (snapshot `1d13efe Synthetic trial snapshot`)
Scope: test-only evidence. One new file `server/src/retrieval/NightPages.test.ts` (3 Vitest tests) and this report. No product code, existing tests, scoring, rollout flags, dependencies, or vitest config were touched.

## What was verified

The task: check that a selected passage still links to its **original page and quote** after the
passage index file is closed and reopened (`new PassageIndex(path, policy)` on the same file path).

Native services used: `PassageIndex` (file-backed SQLite in `mkdtempSync` dirs), `loadPassagePolicy()`
(real `config/agent/passage-index.yaml` + `provenance-retrieval.yaml`), and `projectPassages()` with
adapter `extracted-documents` (format `pdf-pages`, payload `$.extractedText[*].text`, page anchor from
sibling `pageNumber`). Fixtures are fictional (Halberd P-9 printer manual, Mirefeld K2 camera manual),
literal and deterministic; temp dirs removed in `finally`.

### Scenario coverage (one or more real assertions each)

1. **Reopen with blank pages (test 1).** Printer manual pages 1,2,3(blank),4,5 with page 3 whitespace-only.
   - Projection yields 4 passages; blank page 3 produces **no passage**.
   - After `put(..., current=true)` → `close()` → fresh `PassageIndex` on the same path:
     - `manifest(key)` still resolves (`state: 'ready'`, `adapterId: 'extracted-documents'`).
     - Every persisted passage's `citation.excerpt` equals the original literal fixture **verbatim**, and
       `locator.anchor.kind === 'page'` with `pageNumber` equal to the original page number.
     - Page-number set after reopen is exactly `[1, 2, 4, 5]` — the blank page neither shifted nor
       absorbed numbering (neighbours keep their exact page numbers; page 5 stays 5).
     - The specifically selected page-4 quote resolves verbatim to page 4 after reopen.
2. **Repeated headings (test 2).** Heading "Safety" on pages 2 and 6 of the printer manual; heading
   "Battery" on pages 1 and 9 of a separate camera-manual record in the same index file.
   - After reopen each occurrence resolves to its **own** page number and its own verbatim quote
     (exact equality against literal fixtures), with `anchor.kind === 'page'`.
   - No cross-attribution: Safety pages are exactly `[2, 6]` under the printer key, Battery pages exactly
     `[1, 9]` under the camera key; printer passages contain no camera wording and vice versa.
   - Assertions run against the reopened index (durable state), not in-memory state from the writer.
3. **Revised manual with shifted pages (test 3).** Revision 1 (`printer-v1`, current) has quote Q on
   page 4; revision 2 (`printer-v2`) inserts three pages above, shifting Q to page 7, published with
   `current=true`.
   - After close/reopen: **both** historical manifests remain resolvable.
   - Revision 1's stored citation still links Q verbatim to page **4** (and no page-7 passage exists under
     that key); revision 2 links Q verbatim to page **7**.
   - `current_sources` points at `printer-v2` for the record; `passages(['printer-v1','printer-v2'])`
     returns 7 rows (old generation still queryable).

### Non-tautology check (mutation probe)

Temporarily changed one assertion (`pageOf(v2Quote) === 7` → `=== 4`): the run failed 1 test
(`1 failed | 2 passed`). Reverted; full file green again. The restored file above is the version that
passes; assertions compare persisted data against literal source fixtures, not against each other.

## Commands run (from `/work/server` unless noted)

| Command | Result |
| --- | --- |
| `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightPages.test.ts` | exit 0 — 3 passed, 0 failed (vitest 1.6.1, ~0.5s) |
| mutation probe (assertion flip, then revert) | flipped run: 1 failed; reverted run: 3 passed |
| `test -s /work/NightPages.md && git diff --exit-code HEAD && git diff --check` | exit 0 (see acceptance run below) |
| `git status --short` | only untracked `NightPages.md` and `server/src/retrieval/NightPages.test.ts` |

Observed behavior matched the plan's expectations in all three scenarios; no discrepancy found, so no
minimal-repro section is needed. Nothing failed during the final verification run.

## Limitations

- `search()`/FTS tokenizer behavior (trigram + `unicode61` configs) is deliberately not exercised;
  assertions use `passages(keys, limit)` for exact quote/page equality to avoid tokenizer coupling.
  Trigram edge cases (short tokens, punctuation folding) are untested here.
- Only the `pdf-pages` (`extracted-documents`) adapter path is covered; other formats (record-fields,
  rich-text-html, request-text) are out of scope.
- Redaction rules were not triggered (fixtures contain no credential-like fields), so verbatim equality
  also implicitly confirms no accidental redaction of plain manual text.
- Concurrency (two live index connections on one file), policy-change migration, and crash-mid-rebuild
  FTS regeneration are not covered; existing tests own those areas.
- Tests rely on the repo's real config files (`config/agent/*.yaml`, `schema/query/*`); a broken or
  changed policy would fail these tests at load, which is intended.

## Files touched

- Added: `server/src/retrieval/NightPages.test.ts`
- Added: `NightPages.md` (this report)
- Nothing else. No tracked files modified; no commits; no network or live inference.