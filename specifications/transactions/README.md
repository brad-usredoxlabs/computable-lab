# Record transactions

Phases one through six are implemented: shared contracts, the checked inventory,
reproducible evidence, the [repository publisher](phase2.md),
[shared record units of work](phase3.md),
[shared acceptance and ordinary authoring](phase4.md),
[remaining application boundaries](phase5.md), and
[default rollout, read-only recovery and qualification](phase6.md).
See the [app-wide plan](../app-wide-record-transactions-plan-20261129.md).

## Contract

The executable schemas and pure staging/recovery helpers live in
[`contract.ts`](../../server/src/transactions/contract.ts); shared types are also
exported through [`types.ts`](../../server/src/transactions/types.ts). The Git
adapters now implement the repository primitive described in
[phase two](phase2.md); filesystem transaction publication remains unsupported.

| Concern | Required behavior |
| --- | --- |
| Identity | Require repository, actor and stable operation ID. Derive the transaction ID from those three; bind the reviewed input using a canonical JSON SHA-256 fingerprint. Reusing the ID with different input is a conflict. |
| Input fingerprint | Callers must include the complete reviewed intent, source/review identities and requested durability. Exclude generated timestamps. Key order does not change the fingerprint; array order does. |
| Reads | Pin an actual committed Git OID. Record positive and negative dependencies, including authority and discovery inputs. Final dependency and authorization checks belong inside the protected publication step. |
| Writes | Explicit create/update/delete with absence/version preconditions. Existing content requires a content hash or Git blob token. Reject traversal, Git metadata, duplicate paths and file/child overlaps. |
| Receipt | Append one create-only document at `.computable/transactions/<transaction-id>.json` in the same publication. It binds identity, base commit, durability, result references and an exact sorted manifest of paths, operations, preconditions and SHA-256 hashes of the UTF-8 bytes. |
| Commit pins | The receipt document excludes itself from its manifest and does not contain its own containing commit SHA. The published result wraps that document with the actual commit OID. |
| Limits | Require finite positive record/file/UTF-8 byte/staging-time budgets. Policies, revision snapshots and the receipt count toward record and file limits. Reject before publication; do not split a reviewed operation silently. |
| Nesting | Join the outer operation; no savepoints or independent nested commits. Keep identity, fingerprint, message, durability and original start time. Nested budgets can only tighten. There is no mutable global current transaction. |
| Capabilities | A backend must explicitly advertise atomic publication, snapshot reads, CAS, cross-process coordination and durable receipts before accepting a durability mode. Legacy labels alone imply no capability; the filesystem publisher remains unsupported and no serial fallback is allowed. |

`createTransactionReceiptWrite` constructs the staged receipt without I/O.
`validateTransactionPlan` verifies the receipt against the exact write set and
checks budgets. `joinTransactionRequest` returns the effective bounded request;
the unit of work retains its outer deadline rather than restarting time
measurement in a helper. These checks do not themselves provide isolation,
authorization, locking or durable publication.

Durability is explicit: `local-commit` means a durable local Git publication;
`embedded-bare` requires the embedded bare repository's authoritative reference;
`remote-ack` requires acknowledgement of the configured remote publication. Do not
acknowledge a weaker mode as satisfying a stronger requested mode. The result
lists reached durability separately from index and synchronization state.

| Result | Recovery |
| --- | --- |
| `not-committed` | Invalid/forbidden/validation/limit/unsupported input needs correction. A dependency conflict needs renewed review. A proven pre-publication storage failure may retry the **same** operation. |
| `committed` | Retain the actual receipt even when indexing, controller settlement or synchronization fails. Resume that follow-up work; do not repeat the scientific mutation. A locally committed remote-required operation can still have synchronization pending/failed. |
| `outcome-unknown` | Look up the durable receipt under the same identity before retrying. A missing response is not proof of an abort. Receipt lookup must reconcile the authoritative reference and in-flight publication protocol before declaring absence. |

The Git publisher loads and verifies receipts from authoritative committed
content. A structurally valid receipt supplied by a caller is not proof that Git
contains it. A multi-file loop or an existing `commitFiles` method is not sufficient
to implement `TransactionPublisher`.

## Caller inventory and migration ownership

[`write-inventory.json`](write-inventory.json) is generated from production TS/JS
under `server/src`, `server/scripts`, `scripts` and `app/src`. Each call site records
its file, symbol, method, source excerpt, owner, reviewed logical boundary and
migration disposition. Ownership labels identify code areas, not newly assigned people.
The reviewed policies are in
[`inventory-policy.json`](../../config/transactions/inventory-policy.json), with
symbol-specific writer decisions in
[`writer-boundaries.json`](../../config/transactions/writer-boundaries.json). New
scientific, repository, Git-process or filesystem writers cannot inherit a general
external-I/O policy.

The generated manifest records current counts. The original phase-one census
covered 1,916 source files and 1,067 sites; phase two replaces the old Git file
writers with shared infrastructure and marks their ownership entries complete.
Tooling, fixtures and explicitly weaker storage retain separate migration labels.

The scanner uses the TypeScript type checker, structural store/adapter shapes and
explicit conservative candidates. It retains bracketed, destructured, bound and
method-reference mutations, direct repository writes, Node filesystem content/directory I/O,
simple-git mutations and static Git subprocess calls, including promisified calls.
Raw Git calls are retained even when they only inspect history. Filesystem I/O is
intentionally broader than record I/O so raw writers/readers remain visible.

Tests and declaration files, fixture/e2e/test directories, dependencies and build
output are excluded. The production Python executor and shell entry points were
also audited for direct Git mutations: none were found; they use HTTP mutations or
external artifact storage. Their HTTP server mutation boundaries are inventoried.
This is a maintained static audit, not proof against arbitrary reflection, generated
code or subprocess strings constructed dynamically. Changes in those mechanisms
require extending the scan and reviewing their callers.

The drift test and `transactions:inventory` fail when scanned source sites, source
positions or ownership decisions change. Adding a writer in an existing area still
requires reviewing the changed manifest. Adding an unowned area fails regeneration.
Do not regenerate mechanically to bless a new bypass.

| Code owner / area | Proposed transaction boundary | Migration |
| --- | --- | --- |
| Repository storage | One authoritative publication, snapshot reads and cross-process coordination | 2 |
| Record store, authorization, revisions, governance | Join the caller; standalone edits include required policies, snapshots and audit records | 3 |
| Native draft acceptance, ordinary record CRUD/lifecycle, draft-copy and graph acceptance | One reviewed save or explicit authoring action with its associated metadata | 4 complete |
| HTTP/MCP, materials, protocols, sequences, ingestion, vendor and lab sync | One explicit authoring decision or bounded resumable import event | 5 |
| Analysis and execution | Separate queued/running/completed milestones; dispatch after commit | 5 |
| Measurement and direct repository artifacts | One complete version-checked file/reference set | 5, with snapshot-reader prerequisites in 2 |
| Bootstrap, maintenance, Git tools and foundry code operations | Explicit service actor and bounded operation identity | 5 |
| Derived indexes | Batched post-commit maintenance, replayable from receipt/commit cursor | 3–5 |
| External storage, sessions, credentials, logs and UI state | Explicitly separate external state or coordinate overlapping repository paths | Classified individually in inventory |

The phase-five ledger reconciles every current writer as a migrated decision,
unpublished staging, a standalone/joined store unit, or an explicit infrastructure,
external-state or tooling exception. The phase numbers above identify implementation
sequence; phases 1–5 are complete.

Snapshot-reader findings:

- Embedded/remote adapters now read committed object snapshots. Multi-record
  callers must pass one snapshot throughout their decision; the record-store
  scoped integration follows in phase three.
- `measurement/rawFileResolver.ts:resolveRawFile` uses one snapshot for
  Git metadata and bytes. Only legacy filesystem adapters retain the old direct
  fallback; the device blob arm stays outside the Git transaction.
- `RecordStoreImpl` seed fallbacks and `IndexManager`'s direct YAML scans read bundled
  seeds. Preserve that distinction; live record/index decisions now use pinned
  repository reads and batch post-commit notifications. Git index rebuilds do not
  write derived files back to Git.
- `WorkspaceHandlers` retains a UI-state `workspace.yaml` sidecar under the records
  root. Scientific indexing excludes it, and explicit publisher manifests/private
  indexes never sweep it into an unrelated save.
- Storage providers, blob intake, job logs and retained controller/session files
  are external state. Prepare artifacts before publishing references and use durable
  follow-up events for dispatch; Git alone cannot roll these back.

## Reproducible GC baseline

```sh
npm --workspace server run transactions:inventory
npm --workspace server run transactions:inventory:update # after reviewing changes
npm --workspace server run transactions:benchmark -- --output /tmp/gc-baseline-new.json
npm --workspace server run test:run -- src/transactions/contract.test.ts src/transactions/inventory.test.ts src/transactions/trace.test.ts
```

The command measures the current implementation. The retained phase-one reports
were produced at `da913a4ab`; phase-two runs use the same source fixture with the
new repository publisher. The CLI accepts only a new output filename, not a live
configuration, repository,
collection or source folder. It refuses to overwrite a report. Each invocation
builds a disposable fixture and real embedded Git repository, calls native
`FormDraftService.compile/accept`, refreshes `readGcAnalysisView`, verifies five
`awaiting-integration` rows and replays acceptance without new commits. It runs no
AI inference or integration engine. Temporary repositories, source folders and the
SQLite index are removed afterward.

Five folders each contain 22 frozen source files (110 files, 5,377,840 bytes total).
Checksums are computed through the real acquisition path. The placeholder signal
files are intentionally not decoded. Generated operational IDs/timestamps vary;
source bytes and fixture parameters are fingerprinted. This reproduces the observed
147-record save structure rather than claiming byte identity with private NAS data:
115 data references, 5 packages, 5 methods, 5 measurements, 16 revisions and 1
collection. Fixture bootstrap commits are excluded from acceptance counts.

Instrumentation uses operation-scoped `AsyncLocalStorage`. Hashing has a small
inactive-by-default seam in `storage/acquisition.ts`; the benchmark wraps other
methods only on its own isolated objects and restores them. It records validation,
lint, authorization, hashing, policy planning, adapter queue wait, publication,
synchronization, indexing and the real post-save analysis-data refresh. Inclusive
spans can nest/overlap; use `selfMs` for instrumented child exclusion and end-to-end
for wall time. Policy planning includes its legacy child writes. Lock wait is
uncontended in the benchmark; separate phase-two process/crash tests qualify
cross-process coordination.
Browser paint is explicitly unmeasured and remains a later UI qualification check.

[Recorded results and validation](../evidence/transactions-phase1-20261129/README.md)
show two matching runs: 147 planned records, **296 commits and 296 pushes**, with
acceptance at **99.6 s and 100.2 s**. The count consists of 147 data commits, 147
ownership-policy commits and 2 draft-state commits. Acquisition hashing and
validation consume milliseconds; Git publication dominates. Phase two now supplies
the repository primitive; phase four now applies the shared record unit to this
save: **one commit and zero pushes**. See
[phase-four evidence](../evidence/transactions-phase4-20261129/README.md) for matching
frozen inputs and timings.
