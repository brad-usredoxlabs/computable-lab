# version-unavailable diagnosis — legacy protocol text (fleet/version-coverage)

**Task:** Diagnose `version-unavailable` for legacy protocol text and prove that recoverable
sources become searchable with exact version attribution. **Stage:** 1 only (reproduction +
recovery proof + counterexample). No production source changes were made.

## Workspace setup note

Before running the suite I recreated the two gitignored symlinks per CLAUDE.md convention:

```bash
cd server && ln -s ../schema schema && ln -s ../records records
```

With these symlinks in place, the eight baseline failures previously attributed to the missing
symlinks (`PersistenceIsolation` ×7, `SourceStartup` ×1, `PersistenceIsolationProcess`
collection) **all resolved**: the full retrieval suite is now 92 passed / 1 skipped / 0 failed.
These were environment gaps, not code defects, and they were not absorbed silently — they are
accounted for here.

## Observed (code-grounded, re-verified in this checkout)

- The deployed symptom — `state: 'failed'`, `sourceState: 'unknown'`,
  `diagnostic.code: 'version-unavailable'`, `sourceHash: ''`, **no** `version` identity — is
  exactly the failed-manifest shape minted in `SourceRetrievalService.drain()`'s catch block
  (`server/src/retrieval/SourceRetrievalService.ts`, drain's `catch`): any throw from
  `versions.header()` or `versions.committed()` that is not a `TransientIndexFailure` produces
  it, with the code taken from the `SourceUnavailable` or defaulted to `version-unavailable`.
- Throw sources in `SourceVersions.ts`:
  - `header()`: repo lacks `captureSnapshot`/`getFileHeader`, or no file header at the indexed
    `entry.path` (stale path after move/rename, or record absent from git).
  - `verifiedHeader()`/`committed()`: commit no longer an ancestor (history rewrite),
    repositoryId mismatch, blob-hash mismatch, file missing, **or** `validator.validate(payload,
    schemaId)` invalid / recordId·schemaId mismatch after `parseRecord` — line ~44 of
    `SourceVersions.ts`.
- Search stays honest for such sources: `selected()` in `current` mode pushes
  `gap('version-unavailable')` with the message *"Some authorized source material is
  unavailable; absence is not established."* — never an absence claim. Re-verified in the
  symptom test.
- Recovery path: `reconcile()` re-enqueues any record whose committed header hash changed, and
  `rebuild()` drains it through `project()`, which mints a `record-commit` version
  (commit + blobHash + contentHash) and per-passage locators (`fieldPath`, `textHash`).
  **Proven end-to-end below** for the schema-drift case using only synthetic records.

## Inferred (not proven — no production records were read)

- Schema drift on the five legacy protocol records is the likeliest cause: `committed()` rejects
  any payload invalid under the current `schema/workflow/protocol.schema.yaml`, and there is no
  migration path. A stale indexed `entry.path` is the runner-up. The five production records were
  **not** read (private-record restriction), so the actual cause for each remains unconfirmed.
- Additional observation from the repair experiment: a record that passes the current schema may
  still be refused by the store's lint gate `legacy-literal-bounded`
  (`schema/workflow/protocol.lint.yaml`): newly authored universal protocols must carry an
  `intent` payload on every step. A schema-only repair is therefore not sufficient through the
  supported `store.update` path; the repaired payload must also satisfy lint. This is a real
  constraint any production remediation of the five records must respect.

## Reproduction and recovery proof

New test file: `server/src/retrieval/LegacyProtocolVersionRecovery.test.ts` (synthetic,
nonbiological instrument-manual fixture only; nothing outside `server/src/retrieval/` changed).

1. **Symptom test** — a synthetic `protocol` record ("Centrifuge X100 Spin Protocol — manual
   text") whose payload violates the current protocol schema (missing required `steps`, legacy
   `protocolVersion` field) is committed through the store with validation skipped (the only way
   a pre-drift payload enters the repository). After `refresh()`, the published manifest matches
   the deployed symptom field for field: `state: 'failed'`, `sourceState: 'unknown'`,
   `diagnostic.code: 'version-unavailable'`, `sourceHash: ''`, `version` undefined; search
   reports the honest partial `version-unavailable` gap ("absence is not established") and never
   leaks the legacy field value.
2. **Recovery test** — the same record is repaired **only** through the supported
   revision-checked path (`store.update` with `expectedSha`, fully validated against the current
   schema and lint, with an intent-bearing step). After refresh: search is `complete` with zero
   gaps; the citation locator carries exact `record-commit` identity verified against the live
   repository (`commit` == current snapshot commit, `blobHash` == live file blob, `contentHash`
   == `contentHash(payload)`, `fieldPath` == `$.steps[0].description`, non-empty `textHash`);
   `readSource()` reopens the exact excerpt under current permissions.

### Counterexample (independent-reviewer requirement, run here)

A scratch copy of the test with the repair step (`store.update` + `refresh`) removed was run:

- The **recovery test failed** at its recovery assertion (`expected 'partial' to be 'complete'` —
  the search still reports the `version-unavailable` gap), and
- The **symptom test still passed**.

This proves the recovery is genuine, not spurious: the pre-repair state really is the
`version-unavailable` gap, and only the supported revision-checked update closes it. The scratch
copy was deleted after the run.

## Drain misclassification candidate (tested scope note)

The lead's candidate defect — `drain()` classifying any non-`SourceUnavailable` throw as
`version-unavailable`, producing a manifest automatic `reconcile()` will not retry — was **not**
demonstrated in this stage, so per the plan no source change was made ("Otherwise ship
characterization tests only" / "STOP after diagnosis and regression tests"). The Stage 1 tests
exercise only the deterministic schema-drift path. If a transient-IO misclassification is to be
fixed later, the symptom test's manifest-shape assertions are the regression anchor: the
symptom test fails if drain's classification is altered for the deterministic case.

## Commands run (exact output summarized; exit statuses recorded)

| Command | Exit | Result |
|---|---|---|
| `ln -s ../schema schema && ln -s ../records records` (workspace setup) | 0 | symlinks recreated per CLAUDE.md |
| `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/LegacyProtocolVersionRecovery.test.ts` | 0 | 2/2 passed |
| counterexample run (repair removed, scratch copy) | 1 | recovery test failed as intended; symptom test passed; scratch deleted |
| `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/LegacyProtocolVersionRecovery.test.ts` (Stage 2 extension) | 0 | 7/7 passed |
| `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval` (Stage 2 extension) | 0 | 97 passed, 1 skipped, 0 failed (was 92 before Stage 2) |
| `node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval` | 0 | **92 passed, 1 skipped, 0 failed** (17 files; 8 former symlink-caused baseline failures resolved) |
| `node node_modules/typescript/bin/tsc --noEmit --pretty false` | 0 | clean |
| `git diff --check` | 0 | clean |

## Stage 2 challenge characterization tests (added after lead assignment)

Five challenge tests were added to `LegacyProtocolVersionRecovery.test.ts` (same file, second
`describe` block; synthetic nonbiological fixtures only; no production source edits). All pass
against current behavior — no challenge exposed a defect:

1. **Stale revision pin** — a pin whose contentHash no longer matches the committed revision is
   rejected with an honest `version-unavailable` gap (partial, "absence is not established"),
   zero hits, no minted or placeholder version; the same pin with its true contentHash still
   resolves the immutable revision, proving the rejection is about stale identity.
2. **Revoked record** — after an ownership transfer through the revision-checked ACL path, the
   former owner sees no hits, no record identity and no excerpt in the response payload, and an
   explicit pin yields the `unavailable-source` gap. (The echoed request block necessarily
   contains the caller-supplied pin; leakage is asserted against hits/gaps/excerpt, not the echo.)
3. **Invalid inputs** — a context-mismatched (stale) cursor and a malformed cursor are 400
   rejections; schema-invalid search requests (empty query, unknown field) and an invalid pin
   are 400 rejections via `validate`, never served and never gapped away.
4. **Unversioned/absent index header** — a record visible in metadata without a passage-index
   current pointer, and a record whose committed header moved without re-projection, both yield
   the honest `index-not-current` gap with zero hits — never an absence claim.
5. **No-version-minting** — a schema- and lint-valid protocol carrying a version-like payload
   field (`version: '9.9.9-untrusted-metadata'`) is found through commit identity only; the
   untrusted string appears nowhere in the locator or citation, identity is verified against the
   live repository (commit, blobHash, contentHash, fieldPath, textHash), and `readSource()`
   reopens the exact excerpt.

## Residual uncertainty

- The actual cause for each of the five production protocol records is unconfirmed (private
  records unread). Schema drift is inferred, not observed.
- Whether the deployed instances' failures are deterministic schema drift or transient errors
  misclassified by `drain()` cannot be distinguished without reading production manifests.
- Stage 2 challenge tests are now implemented and passing (see section above); no challenge
  exposed a defect against current behavior.

## Intended remediation (no change made in this stage)

For each affected production record, the supported repair is a revision-checked
`store.update` to a payload valid under the current protocol schema **and** lint (intent-bearing
steps for non-frozen recordIds), which the reproduction proves restores exact-version search,
reopen, and citation. No minting of versions from untrusted metadata, no placeholders, no access
check relaxation is required or performed.