# App-wide record transactions and Git write batching

Status: phases one through six implemented; transactions are the default for Git repositories.

## Decision

Introduce an explicit transaction for one logical user or system action. A normal
save publishes its records, access policies, revision snapshots and acceptance
receipt together in one Git commit. Use this throughout the application, with GC
as the first measured acceptance case. A standalone single-record operation uses
the same path, including its associated metadata.

The useful objections to batching concern transaction boundaries: unrelated actors
and actions need separate attribution, large imports need bounded units, and long
workflows need durable intermediate checkpoints. None requires a separate commit
for each file produced by the same accepted action. File history still identifies
the commit that changed each record; a transaction manifest preserves the detailed
write set and operation identity.

Do not coalesce unrelated requests using a timer. Do not use `Promise.all` over
existing record writes as a substitute for a transaction. Do not hold a transaction
open while waiting for an AI response, a scientist, a network retrieval or an
instrument run. Those activities produce inputs or start subsequent actions.

## Evidence and existing building blocks

The five-sample GC acceptance took 136,970.815 ms. It produced 147 planned records
and 147 ownership-policy records. Git history places the first data commit at
14:54:09 UTC and the last at 14:56:10 UTC: about 121 seconds in the serial write
loop. Source files total about 5.4 MB. The [measured receipt](evidence/gc-accept-feedback-20261129/save-timing.json)
contains the counts and timings. Acceptance invokes no model.

Relevant seams at planning time, before these implementation phases:

- `RecordStoreImpl` validates and persists individual records, then invokes write
  hooks. It has no transaction API.
- `FormDraftService.accept` already has a reviewed write plan, source versions,
  revalidation and retry handling, but applies the plan record by record.
- `StagingStore` already provides a read-your-writes overlay and read tracking for
  compilation. Extend or factor this machinery rather than creating a competing
  domain-specific staging system.
- `AuthorizationService.ensureOwnerPolicy` currently creates policies separately.
- `RecordRevisionService` creates immutable snapshots through the store.
- Embedded and remote Git adapters implement `commitFiles`, but the shared
  `RepoAdapter` interface does not declare it. The implementations change the shared
  working tree before committing and lack per-file batch preconditions. Their write
  queues are instance-local, not cross-process transaction locks.
- Cascade deletion already uses a duck-typed batch operation, with a serial
  fallback. Several execution, measurement and index paths write repository files
  directly and must be included in the migration.

## Transaction contract

| Property | Required behavior |
| --- | --- |
| Boundary | One actor, one repository, one logical operation and one operation ID. |
| Staging | Creates, updates, deletes, policies and revisions are collected without publishing changes. Reads see staged writes. |
| Validation | Preserve schema, lint, lifecycle, append-only, reference-cascade, authorization and reviewed-plan checks. Validate relationships against the staged final state. |
| Concurrency | Track source versions, expected presence/absence, update/delete tokens, and permission dependencies. Track list/discovery dependencies where they affect decisions. Recheck before publication. |
| Publication | One atomic update of the authoritative Git reference publishes the complete write set. No partial record set or ownerless resource is visible. |
| Durability | Success means the backend's declared durable commit point has been reached. A lost response cannot turn a committed transaction into an apparent uncommitted operation. |
| Idempotency | The same repository, actor, operation ID and request fingerprint returns the original authorized receipt. Reusing that identity with different input is a conflict. |
| Nesting | Nested service calls join the current transaction. The first version has no independent inner commits or savepoints; an error aborts the whole unit. |
| Receipt | Return transaction ID, result references and real commit identity. Persist a small idempotency/write-set receipt in the same commit. |
| Limits | Enforce configurable bounds on records, serialized bytes and transaction duration. Oversized work uses explicitly resumable chunks. |

Proposed service-level shape, not an existing API:

```ts
await recordTransactions.run(
  { actor, operationId, message: 'Accept reviewed sample collection' },
  async context => collectionService.save(context, reviewedInput),
)
```

The scoped context must bind its store, authorization and revision services to
the same staged state. Calling an ordinary helper must not accidentally write
through an unscoped backing store. Prefer explicit context passing; any transitional
async-local bridge must be request-scoped, reentrant and tested for concurrent actors.
There must be no process-global mutable “current transaction.”

New ownership policies are derived using existing policy rules, not invented from
record content. Authorize changes to existing resources against committed authority;
a staged grant must not authorize its own creation or unrelated writes. Actor and
operation identity are required for HTTP, MCP, worker, CLI and migration entry points.

## Publication, reads and recovery

Use isolated Git staging, such as a private index and immutable Git objects, followed
by a compare-and-swap reference update. Do not expose an in-progress working tree
or accidentally include another writer's staged files. Never recover by resetting
a shared worktree and discarding unrelated work.

All writers to a repository must use one cross-process publication lock/protocol.
Perform expensive input preparation outside that lock; keep the final source,
permission and precondition checks inside the protected publication step. Unrelated
HEAD movement may be retried only after verifying the same reviewed plan and all
dependencies against the new base. Relevant changes produce a conflict rather than
silently regenerating the scientist's intent.

Runtime reads must use committed content. Multi-record decisions and authorization
checks use a pinned commit/read snapshot. If a materialized worktree remains for
compatibility, it is a cache and cannot expose half-installed transaction contents.
Any remaining direct filesystem readers must be migrated or explicitly coordinated.

Revision records retain their content hashes and immutable IDs. A newly staged
record cannot contain the SHA of the commit that will contain itself. Preserve
verified ancestor commit pins where they exist; use content identity and the
transaction receipt to locate newly committed versions. Never manufacture a Git SHA.

Backend behavior must be explicit:

- **Embedded Git:** publish atomically to the durable bare repository reference;
  update any working copy as a derived view. Eliminate per-record pushes to that
  local bare repository.
- **Remote Git:** distinguish durable local acceptance from remote synchronization.
  Preserve the configured durability requirement. If remote publication is required,
  report local-committed/sync-pending state and retry the same operation; do not
  repeat scientific writes because a push response was lost. Never force-push over
  an unrelated remote update.
- **Local filesystem:** advertise weaker capability until a durable journal plus
  atomic generation/snapshot publication implements the same contract. Tests must
  not imply that a loop of file writes is atomic. Transaction-required paths must
  not silently fall back to serial writes.

Before publication, failure leaves no authoritative changes. After publication,
recovery finds the transaction receipt and finishes controller/index/sync work
without repeating the scientific mutation. Cache refresh, indexing or network sync
failure must not be reported as “nothing was saved.”
Audit and notification sinks outside the repository use durable post-commit events;
the Git transaction does not promise an atomic commit across unrelated databases.

Git transactions do not make NAS files or instrument commands transactional.
Prepare generated/copied artifacts completely before publishing references, retain
existing checksum checks for external acquisitions, and start external execution
only after a committed queued-job record. Use an idempotent post-commit outbox for
work that must survive a crash between saving and dispatch. Each later execution
state or completed output set is another transaction.

## Implementation sequence

### 1. Define the contract and inventory every writer

Implemented 2026-11-29: [contract, inventory and tooling](transactions/README.md),
with [two isolated baseline runs and validation](evidence/transactions-phase1-20261129/README.md).
Publication and record-store migration remain in the later phases below.

Add the shared transaction request, capability, result and receipt types. Specify
conflict and post-commit failure states, durability boundaries, limits and nested
behavior. Produce a caller inventory with an owner, logical boundary and migration
status for every production store mutation and direct repository-file write.
Include direct record-file readers that bypass the repository interface, since they
must not observe a partially refreshed working copy.

Create a reproducible benchmark using an isolated copy/fixture of the five-sample
case, with frozen inputs and no writes to the scientist's original collection.
Measure validation, hashing, policy planning, lock wait, publication, synchronization,
indexing and UI refresh separately. Count Git commits and pushes as well as time.

Exit: contract tests and complete writer inventory; baseline is reproducible.

### 2. Implement the repository transaction primitive

Implemented 2026-11-29: [repository publisher, snapshot reads and recovery qualification](transactions/phase2.md).
The record unit of work and native acceptance migrations remain phases three and four.

Formalize the multi-file operation in `RepoAdapter`, with create/update/delete
preconditions, expected base, author/operation metadata and a real publication
receipt. Harden embedded and remote adapters using isolated staging and cross-process
coordination. Implement committed/snapshot reads and explicit backend capabilities.

Test failures before, during and after reference publication, dirty working trees,
two processes, competing creates/updates/deletes, lost acknowledgements and remote
push failure. A post-publication failure must resolve through its receipt.

Exit: each supported transaction has zero or one authoritative publication commit,
contains exactly its intended files, and survives restart without partial visibility.

### 3. Implement the shared record unit of work

Implemented 2026-11-29: [shared store, committed authority and replayable batch projection](transactions/phase3.md).
Native acceptance and compound entry-point migration remain phase four.

Build a transaction-scoped store using the existing staging concepts. Stage ownership
policies, revision snapshots, lifecycle audit outputs and the receipt alongside the
primary records. Preserve current validation and content-lock behavior. Add batch
write notifications and update derived indexes once per committed write set, using
an index-side transaction where available. Replay post-commit index work by receipt
or commit cursor; committed authorization remains authoritative if an index lags.

Route standalone record operations through this same mechanism. Nested helpers join
their caller's context, so an individual `create` does not commit when a surrounding
transaction exists. Avoid duplicate physical writes for unchanged staged content;
preserve semantically required audit/revision records.

Exit: resource and policy are visible together; no regression in permissions,
revision identity, append-only records, lifecycle checks or cascade deletion.

### 4. Migrate shared acceptance and ordinary authoring

Implemented 2026-11-29: [shared acceptance, ordinary authoring and receipt recovery](transactions/phase4.md),
with [five-sample GC and validation evidence](evidence/transactions-phase4-20261129/README.md).
Remaining writers and rollout remain phases five and six.

Replace `FormDraftService.accept`'s serial persistence loop with the record transaction.
Keep its deterministic re-evaluation and reviewed identity checks. Commit accepted
draft status and the scientific write set together. Settle conversation/task metadata
after that commit; recover it from the receipt after a crash. Continue supporting
recovery of legacy incomplete drafts without rewriting their already accepted data.

Migrate ordinary create/edit/delete and lifecycle entry points so their associated
policies, snapshots and audits also use a single unit of work. GC, materials,
receiving, protocol and sequence drafts inherit the shared accept behavior.

Exit: the captured GC acceptance produces one commit for records, policies and
acceptance metadata; no per-record commit or push loop remains in that path.

### 5. Migrate remaining application write boundaries

Implemented 2026-11-29: [application boundaries, preparation, chunking and exceptions](transactions/phase5.md),
with [validation and repeated GC evidence](evidence/transactions-phase5-20261129/README.md).

| Area | Logical transaction boundaries |
| --- | --- |
| HTTP/MCP authoring and lifecycle services | One requested edit/transition, including revisions, policies and audits. |
| Ingestion, vendor publishing and lab sync | One accepted publish or inbound event; bounded chunks for large imports, with stable chunk IDs and resumable receipts. |
| Protocol/event-graph construction and run preparation | One explicit saved graph/preparation decision and its linked records. |
| Execution and analysis | Separate queued/running/completed milestones; publish a completed manifest and its result references together. No transaction spans the run itself. |
| Measurement and other raw Git-file writers | One complete file/record change set with version preconditions through the shared repository primitive. |
| Bootstrap, migrations and maintenance | Explicit service actor, operation identity and resumable bounded units. |
| Derived indexes | Batched post-commit maintenance; avoid per-record Git rewrites of derived index files. |
| Explicit Git maintenance tools | One intentionally requested repository operation; use the same publication coordination and path/precondition checks. |

Completion requires the writer inventory to be reconciled. New code cannot bypass
the shared boundary; direct adapter mutations require a documented infrastructure
exception. GC must not retain a special batching implementation.

### 6. Qualify and enable app-wide

Implemented 2026-11-29: [default admission, rollback and workflow qualification](transactions/phase6.md),
with [staged qualification and timing evidence](evidence/transactions-phase6-20261129/README.md).

Use a shared rollout switch/capability, observe one representative service path,
then expand by the inventory. Transactions become the default. Keep rollback and
legacy-recovery handling explicit; never silently change an acknowledged atomic
operation into a partial serial write on failure.

Run cross-process conflict/crash/retry tests and representative full workflows across
GC, material authoring, protocol/run editing, ingestion, execution and lab sync.
Check actor attribution and per-file history in the resulting multi-file commits.

Hard performance gate: one publication commit and at most one configured sync/push
per logical save, with counts independent of record count. Initial GC timing target:
at least five times faster than the matched baseline, approximately 27 seconds or
less for the observed case. Report cold/warm and repeated timings; investigate
remaining validation/index costs if the target is missed rather than removing checks.

Exit: all inventoried paths are migrated or explicitly accounted for, no silently
partial backend is advertised as transactional, and app-wide batching is the default.

## Files and existing coverage to build on

- `server/src/repo/types.ts`, `EmbeddedGitRepoAdapter.ts`, `GitRepoAdapter.ts`,
  `LocalRepoAdapter.ts`, `withFileLock.ts` and their adapter/lock tests.
- `server/src/store/types.ts`, `RecordStoreImpl.ts`, record lifecycle, deletion,
  bypass-audit, seed promotion and content-lock tests.
- `server/src/drafts/StagingStore.ts`, `FormDraftService.ts`, draft acceptance,
  edit-arm and incomplete/repeated-save tests.
- `server/src/security/AuthorizationService.ts` and `LocalAuthorization.test.ts`.
- `server/src/revisions/RecordRevisionService.ts` and revision/source-pin tests.
- `server/src/index/IndexManager.ts`, write-hook wiring in `server/src/server.ts`,
  and the JSON-LD/index services.
- Inventoried service boundaries, including ingestion publishers, lab-sync inbound,
  execution/analysis runners, measurement handlers, and explicit Git tools.
- The existing GC full journey and representative shared component journeys, plus
  the [save feedback/recovery checks](gc-accept-feedback-20261129.md).

This plan changes future persistence behavior. It does not squash historical commits,
reissue accepted scientific saves or rewrite existing standard/collection identities.
