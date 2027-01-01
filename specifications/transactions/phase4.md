# Shared acceptance and ordinary authoring: phase four

Phase four implements the shared acceptance and ordinary record entry points in the
[app-wide plan](../app-wide-record-transactions-plan-20261129.md). GC uses this same
boundary as materials, receiving, protocols and sequences. Remaining application
writers and rollout qualification remain phases five and six.

## Reviewed acceptance

`FormDraftService.accept` builds an actor-bound transaction request with operation
ID `native-accept/<draft-id>/<revision>`. Its fingerprint includes the reviewed
identity and configured durability. The reviewed hash already binds the intent,
source versions, policy decisions, planned records and result. Repository
capabilities choose embedded-bare, local-commit or required remote-ack durability;
the caller cannot downgrade configuration. The shared defaults bound staging to
1,000 records, 1,500 files, 32 MiB and 60 seconds, including associated metadata.

One unit contains source/permission checks, deterministic re-evaluation, the
adapter's acceptance hook, records, ownership policies, revision snapshots and
accepted draft status. Acceptance hooks can write through the same scoped root
store; they cannot publish ahead of the reviewed plan. Failed validation, permission,
policy, revision or storage work aborts the whole publication. A failed new save
leaves the original draft in review. There is no new serial `incomplete` checkpoint.
No AI response or integration execution occurs inside Accept.

The accepted draft stores the exact request under `acceptance`. It contains no SHA
of its own future containing commit. The publisher's durable receipt supplies that
real commit afterward. Retry or GET of an accepted review verifies its actor,
operation, fingerprint and exact draft bytes against the committed manifest before
returning the result. A changed draft cannot borrow the original receipt. A lost
publication response recovers that same operation without re-running its adapter.

## Post-commit controller recovery

Conversation/task completion and noun-create journey resume occur after the
required durability point. A failure returns the committed scientific result and
receipt with `settlement.status: pending`. Required remote synchronization defers
controller settlement until recovery confirms the configured durability.

A linked acceptance is an implicit durable outbox item: its accepted Git record
names both the receipt request and controller/journey destination. Startup scans
these records using the stored accepting actor. The same recovery also runs on GET
or repeated Accept. It invokes existing idempotent runtime command/checkpoint IDs,
without model inference, scientific re-execution or instrument dispatch.

Successful settlement writes an fsynced, atomically replaced acknowledgement under
`var/transactions/native-settlements/<transaction-id>.json`, outside scientific Git
content. The acknowledgement binds the exact transaction and commit; it retains a
small journey result, not a stale controller projection. Replays read the current
task view. Crashing before acknowledgement can repeat the idempotent metadata
command, never the scientific mutation. Corrupt acknowledgements remain pending.
There is no claim of an atomic commit across Git and external session storage.

## Stable pins and legacy recovery

A record read's `meta.gitCommit` identifies its read generation. An unrelated draft
commit can advance that generation without changing the source. Reviews therefore
exclude this transport decoration from their hashes; source payload hashes and
immutable revision pins remain part of the reviewed identity. Verified current
pins identify the commit that last changed the exact file version. Newly staged
versions still use content identity until publication supplies a real Git commit.

Previously interrupted `status: incomplete` drafts retain their original review
tuple. Recovery checks source permissions, retained before-images, exact proposed
after-images and current policy again. Retained historical revision pins must name
verified ancestor content. Already saved equal records are preserved without a
physical rewrite; the remaining writes and accepted status publish together.
A semantic comparison allows old review hashes that included read-generation
metadata, without waiving payload, result, policy or source checks. Old hook writes
without sufficient retained before-image evidence fail closed for renewed review.
Previously completed legacy drafts without an acceptance marker retain their
existing result behavior.

## Ordinary HTTP authoring

`RecordAuthoringBoundary` wraps record create, update, delete, draft-copy and graph
acceptance. The authenticated actor and one pinned store scope cover associated
policies, revision captures, lifecycle audits and linked record updates. An HTTP
refusal or swallowed failed scoped write aborts the unit. Graph warming runs after
commit. These handlers suppress their old Git index rebuilds; the phase-three
batch notification updates derived indexes once and supports receipt replay.

Ordinary HTTP actions currently receive fresh operation IDs. This phase does not
promise cross-request idempotency for arbitrary POSTs; explicit reviewed Accept
has its stable identity, and ordinary edits retain their existing content locks.
Responses include the real commit and receipt, including post-commit diagnostics.
A primary save cannot become an apparent abort because cache warming fails.

The filesystem backend retains explicitly weaker ordinary CRUD behavior. A new
transaction-required native acceptance refuses that backend before any scientific
write. No failed Git transaction falls back to serial persistence. Generic client
errors retain transaction outcome information: a proven rollback permits review
edits; an unknown response keeps the original acceptance for recovery.

## Qualification

[Recorded evidence](../evidence/transactions-phase4-20261129/README.md) includes the
frozen five-sample fixture, native/domain and ordinary authoring tests, publisher
regressions, legacy partial recovery, lost acknowledgements and post-commit
settlement recovery. Native fixtures use disposable real Git repositories;
filesystem tests do not claim atomic multi-record acceptance. Optional executable
engine tests remain conditional on those engines being installed.

The captured 147-record GC save produces **one commit, zero pushes and one index
batch**, including policies and accepted draft status. Fixture/source checksums
match the earlier benchmark phases. Compilation/bootstrap and browser paint are
outside the Accept timing. This establishes the phase-four boundary; it does not
claim every inventoried writer or the full rollout has migrated.
