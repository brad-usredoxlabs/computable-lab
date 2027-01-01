# NightIntake — manual upload / re-upload identity exercise

Date: 2026 snapshot run (repo HEAD `1d13efe "Synthetic trial snapshot"`, tree clean before this task).
Scope: test-only evidence. New files: `server/src/retrieval/NightIntake.test.ts` and this report.
No product code, existing tests, scoring, rollout flags or dependencies were changed.

## What was exercised

One Vitest file (`server/src/retrieval/NightIntake.test.ts`, single `it`, 90 s timeout) boots a
disposable `mkdtemp` root with the ManualUpload.test.ts fixture pattern (embedded-git `main`
repo config, `records/`, schema symlink, `CONFIG_PATH`/`AI_THREADS_ROOT`/`JSONLD_INDEX_PATH`/
`GRAPH_INDEX_PATH` env stubs) and drives the real HTTP surface via `app.inject` plus the native
`ctx.sourceRetrieval.search` service. Fixtures are small, deterministic, fictional printer/camera
text only; no inference, no external services, no live data.

Steps and observed results (all PASSED, single run, 29.3 s test duration):

1. **First upload** — POST `/api/documents/uploads` (`x-upload-id: nightintake-printer-v1`,
   `x-file-name: printer-v1.txt`, fictional nightshift printer manual, typo `fualt`) → **202**;
   job reached `state: 'saved'`; library record appeared with
   `recordId = VPDF-7D6EE0ECAE45`, `title: 'printer-v1.txt'`, `state: 'ready'`.
   - Assertion (a): record id equals locally computed
     `'VPDF-' + sha256(bytes).digest('hex').slice(0,12).toUpperCase()` — content-derived identity
     confirmed. sha256 prefix `7d6ee0ecae45…`.
2. **Identical bytes, changed filename** — same printer bytes, new upload id
   `nightintake-printer-v2`, `x-file-name: printer-v1-renamed.txt` → **202**; job saved; library
   still shows exactly **1** record with the **same** `VPDF-7D6EE0ECAE45` id and the **original
   title `printer-v1.txt`** (the existing-record path in `drain()` skips re-save, so the new
   filename is not adopted). Assertion (b) satisfied.
3. **Upload-ID reuse with changed bytes** — id `nightintake-printer-v2` reused with corrected
   bytes → **409**, body message contains `Upload ID already used.` Assertion (d) satisfied.
4. **Upload-ID reuse with identical bytes** — id `nightintake-printer-v2` again with the original
   printer bytes → **202** (idempotent dedupe); the saved-job id list in `/api/documents/library` is
   identical before/after (no extra job row) and the record set is unchanged.
5. **Camera field guide** — separate deterministic `.txt` (`camera-field-guide.txt`) → **202**;
   library grows to 2 ready records: `VPDF-7D6EE0ECAE45` (printer) and `VPDF-B1C4854B9D80`
   (camera, sha256 `b1c4854b9d8000fc…`).
6. **Corrected text** — `fualt` → `fault` fix uploaded as `printer-v1-corrected.txt` with new id
   `nightintake-printer-fix` → **202**; library now has **3** ready records; the corrected record
   has the **distinct** identity `VPDF-3E62E22C73D4` (sha256 `3e62e22c73d40ffb…`) ≠ printer id.
   Assertion (c) satisfied; all three identities coexist.
7. **Discoverability (live app)** — `withReadActor` + `ctx.sourceRetrieval.search`:
   - `PRNTR-7K2Q9` → hits include a citation whose locator resolves to `VPDF-7D6EE0ECAE45`.
   - `CAMFLD-4M8X1` → every hit resolves to `VPDF-B1C4854B9D80`.
   - `fault` (corrected spelling) → every hit resolves to `VPDF-3E62E22C73D4` only.
   - `fualt` (original typo) → every hit resolves to `VPDF-7D6EE0ECAE45` only.
8. **Reopen** — `app.close()`, then a fresh `initializeApp(root)` + `createServer` over the same
   disposable root (jobs.sqlite, record store and passage index persist under the embedded-git
   workspace root). After reopen:
   - `/api/documents/library` shows all **3** records `ready` with the identical record ids
     (`VPDF-7D6EE0ECAE45`, `VPDF-3E62E22C73D4`, `VPDF-B1C4854B9D80`).
   - Search again returns the same tokens; the per-record locator keys
     (`recordId|locator.textHash`) are **stable across the restart** (set-equality asserted for
     printer, camera, `fault` and `fualt` queries).

## Identity observations (content-derived, sha256-derived `VPDF-` ids)

| Fixture | Filename(s) used | sha256 prefix | Record id |
|---|---|---|---|
| printer manual (typo `fualt`) | `printer-v1.txt`, `printer-v1-renamed.txt` | `7d6ee0ecae45…` | `VPDF-7D6EE0ECAE45` |
| printer manual corrected (`fault`) | `printer-v1-corrected.txt` | `3e62e22c73d40ffb…` | `VPDF-3E62E22C73D4` |
| camera field guide | `camera-field-guide.txt` | `b1c4854b9d8000fc…` | `VPDF-B1C4854B9D80` |

## Commands run

```
cd /work/server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightIntake.test.ts
#   -> Test Files 1 passed (1); Tests 1 passed (1); Duration 32.67s (test 29.26s)
cd /work && test -s NightIntake.md && git diff --exit-code HEAD && git diff --check
```

## Discrepancies / minimal repro

None. Every planned expectation (including the 409 guard, the preserved original title on
identical-bytes re-upload, and stable post-reopen locators) matched observation on the first run;
no expectation was adjusted to force a pass.

## Limitations

- Reopen is **in-process** (second `initializeApp` + `createServer` in the same Vitest fork), not
  a second OS process. Cross-process spawn persistence exists elsewhere
  (`server/src/retrieval/PersistenceIsolationProcess.test.ts`) but is out of scope here.
- The run emits pre-existing environment noise on stderr (UI-spec validation warnings for the
  linked schema, missing `local-obo` ontology files under `/home/brad/...`); these do not affect
  the assertions and appear identically for the guide test.
- Search hit *ordering* is not asserted as stable across reopen (ranking can shift); only the
  locator-identity set per record is asserted stable.
- Browser verification is not applicable; the Fastify `app.inject` HTTP surface plus the native
  retrieval service replace it entirely.

## Changed files

- `server/src/retrieval/NightIntake.test.ts` (new, test-only)
- `NightIntake.md` (this report)

No tracked files were modified (`git diff --exit-code HEAD` clean; only the two new untracked
files appear in `git status`).