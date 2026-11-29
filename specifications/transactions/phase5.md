# Remaining application transaction boundaries

Phase five is implemented. Phase six remains app-wide workflow qualification and
rollout. This phase extends the shared Git record unit; GC has no private batching
path. Existing filesystem backends retain their explicitly weaker behavior and do
not advertise atomic multi-record publication.

## Application decisions

[`recordOperation.ts`](../../server/src/transactions/recordOperation.ts) provides
short deterministic decisions, prepared decisions and explicit resumable chunks.
Nested calls join their caller. A nested failure poisons the parent even if a
caller catches the exception. Configured repository durability must be reached
before a helper returns success.

A committed decision also contains a create-only result document under
`.computable/operation-results`. Recovery verifies its hash against the committed
receipt and reads it at that receipt's commit. Retrying the same identity restores
the original result without executing the callback. Concurrent duplicate requests
both receive the committed winner's result. Raw artifact helpers cannot write YAML
records or reserved transaction metadata; explicit legacy Git maintenance cannot
write any `.computable/` path.

HTTP entry points are declared in
[`http-boundaries.json`](../../config/transactions/http-boundaries.json),
[`http-preparations.json`](../../config/transactions/http-preparations.json) and
[`http-actors.json`](../../config/transactions/http-actors.json). Deterministic
handlers buffer `reply.send` until publication; refused responses abort the unit.
An `Idempotency-Key` binds retries to the same authenticated actor and reviewed
input. Without a key, ordinary requests remain separate actions. The actor-only
catalogue carries the authenticated identity across longer work without opening a
transaction. Executor-token endpoints retain their existing authentication and use
the configured internal service identity. Public account registration and its
external credential/session stores remain separate milestones.

The stdio MCP authoring tools explicitly use the configured service principal.
Service authority is available only through the store's configured service identity;
HTTP request bodies cannot select it. A run's output owner is ownership metadata,
not authority to impersonate that user during execution.

## Preparation and source validation

Retrieval, inference, parsing and external artifact creation run through a disposable
record overlay. Calls through the original store join that preparation, so helpers
cannot accidentally publish midway. The original validator, lint and lifecycle
checks still run. Publication replays the prepared write set through the ordinary
transaction store, including committed-authority checks and policy planning.

The initial implementation conservatively requires the preparation's committed base
to remain current when saving. A source or permission change therefore refuses the
save before publication; even unrelated HEAD movement can require renewed
preparation. No publication lock or record transaction deadline is held while
waiting for a model or network. Native compiler staging exposes safe capability
probes while keeping all publication methods unavailable. Historical before-image
pins remain verified ancestors; newly staged versions never acquire an invented SHA.

## Migrated areas

| Area | Boundary |
| --- | --- |
| Ordinary records, lifecycle, graph acceptance and intended meaning | One saved decision with its linked policies, revisions and audit outputs; material/ontology preparation happens before publication. |
| Protocols, components and run preparation | Save a session, graph/version, instantiation or execution plan and linked records/files together. Source imports and projections prepare outside the save. |
| Ingestion and vendor publication | Extraction has a separate running milestone and prepared result. Small approved publishes include outputs and final candidate/bundle/job statuses in one unit. |
| Large ingestion | A source-bound import checkpoint, verified item chunks, then final statuses and complete result IDs. Each chunk has a stable receipt and resumes independently. |
| Lab sync | One inbound event includes translated records and the final inbox mirror. Release uploads precede one report/order/outbox unit; delivery acknowledgements are later checkpoints. |
| Sequence authoring and analysis | Pure edits include snapshots and action receipts. External analyses first commit their queue and frozen inputs; engine execution stays outside transactions. |
| Execution | Queued task/run creation, claims, log batches, status and completion are separate units. Polled completion groups the run update and materialized graph. |
| Measurement | Save a dispatch intent before a direct instrument read; measurement and instrument log publish together afterward. The appliance audit file is a named later audit milestone. |
| Runtime YAML promotions | HTTP/MCP/intake publish validated event graphs or labware definitions and adjacent provenance JSON through the store; no direct runtime filesystem promotion. |
| Bootstrap and migrations | Protocol and biology seeds, ownership/lifecycle migration and term migration use bounded resumable units under the configured service principal. Version and rule/source checks precede each migration chunk. |
| Derived indexes | Git rebuilds read a committed snapshot and update memory once. Committed batches advance derived state without per-record Git index writes. |

Item imports use 16-output chunks; general migrations default to 32 updates and the
helper permits at most 64. Final ingestion metadata is bounded to 256 candidates;
partition a larger reviewed bundle before publishing anything. Limits on serialized
bytes and total files/records still apply to every unit. A failed later chunk leaves
prior chunks committed and reports completed chunk results. This is explicit
resumable progress, not a claim that a large import is one atomic commit.

## External work and exceptions

Git cannot roll back a NAS write, device command or external queue. Generated bytes
are prepared before their references publish. Analysis claims a queued source version
under the publication protocol before dispatch, preventing concurrent workers from
starting the same saved version. It publishes its completed artifact/view/reference
set and manifest together, and recovers completion before rerunning an engine.

Direct instrument reads with a stable job/key recover completed results. An intent
without a completion refuses automatic redispatch and requires reconciliation.
Direct robot adapters likewise retain an explicit dispatch-pending run before issuing
a command; operators must reconcile an ambiguous adapter result. This does not claim
exactly-once execution across the hardware boundary. Existing remote execution tasks
remain the durable queue/outbox path.

Explicit exceptions are recorded per file and symbol in
[`writer-boundaries.json`](../../config/transactions/writer-boundaries.json):

- Git maintenance uses the shared cross-process lock, private index, safe paths and
  version preconditions, with configured maintenance attribution. Its legacy file
  interface is not a scientific record-validation or cached-result API.
- Foundry/fix-it Git commands operate on application source worktrees, independently
  of the scientific repository.
- Blob files, OCR/engine scratch space, reports and downloaded source artifacts are
  external preparation. Ralph work queues, sessions, credentials, controller state,
  corpus and telemetry have their own persistence semantics.
- `workspace.yaml` is UI layout state, atomically replaced outside Git publication.
  Scientific indexing excludes it; explicit Git manifests never sweep dirty files
  from the working copy into a save.
- Offline promotion calls without a store remain explicit workspace exporters.
  Every runtime caller supplies the store. Exporting source fixtures does not
  publish the authoritative scientific reference.

The maintained inventory reconciles every current writer. A new production store,
repository, Git-process or filesystem-write symbol cannot inherit a general
"external state" label: regeneration fails until its boundary is reviewed.
Source-position/call drift also fails the inventory check. This remains a static
source audit, not a claim to detect arbitrary generated code or dynamic subprocesses.

[Validation and benchmark evidence](../evidence/transactions-phase5-20261129/README.md)
include rollback, concurrent replay, chunk/source conflicts, device intent recovery,
remote durability and phase-four acceptance regressions. Full browser journeys,
production enablement/restart and broader cross-process workflow rollout remain
phase six.
