# Shared record transactions: phase three

Phase three implements the shared record unit of work from the
[app-wide plan](../app-wide-record-transactions-plan-20261129.md). Git-backed
`RecordStoreImpl` now stages a bounded write set and publishes it through the
phase-two repository primitive. Native acceptance still needs phase four to put
its entire save loop inside this boundary.

## Store API and composition

```ts
const outcome = await store.transaction!(request, async scoped => {
  const saved = await scoped.create({ envelope });
  if (!saved.success) throw new Error(saved.error);
  await revisions.capture(saved.envelope!, request.actorId, 'edit');
});
```

`request` uses the existing `TransactionRequest`: repository, trusted actor, stable
operation ID, complete input fingerprint, message, durability and finite limits.
Build it in trusted entry-point code, after preparation and review. The callback
does deterministic repository preparation; it must not run an AI prompt, wait for
a scientist, retrieve external inputs or dispatch an instrument job.

The callback receives a scoped store. Services holding the **same root store
instance** also join through instance-scoped `AsyncLocalStorage`; there is no
global current transaction. A separately constructed store is another publisher,
not an implicitly enlisted participant. Prefer explicit scoped injection in new
service boundaries. Nested transactions retain the operation/actor/fingerprint
and outer deadline, can tighten limits, and return `staged` until the outer call
publishes. No inner commits or savepoints exist.

The implementation reuses the original `RecordStoreImpl` over
[`TransactionRepository`](../../server/src/store/TransactionRepository.ts), a
pinned memory repository overlay. Thus the existing schema, lint, append-only,
content-lock, seed promotion, no-op and YAML cascade logic remains the write path.
This is a general repository overlay, not another GC-specific compiler. Reads see
staged writes; committed snapshot reads see the pinned base. Update/delete tokens
and create absence are checked before staging and again by the publisher.

The unit tracks pending mutations and nested helpers, including calls a callback
did not await. A failed store result poisons the unit even if ignored or swallowed
by a best-effort helper. Detached continuations cannot start another standalone
write after their inherited scope closes. Retained scoped stores reject reuse.
Repeated changes to one file collapse; identical final bytes and create-then-delete
produce no physical write. A wholly unchanged operation creates no commit, receipt
or notification. Its callback may run again on retry because nothing was published.

Each standalone Git store mutation uses the same mechanism. It keeps the old
`StoreResult` shape and adds `transaction`; a successful save returns the real
commit, even if indexing or reloading the saved envelope fails afterward.
Standalone calls generate a fresh operation ID; callers needing cross-request
idempotency must use the explicit transaction API. Disabling legacy `autoCommit`
still refuses standalone saves; explicit transactions remain available. Explicit
transactions on the filesystem adapter return `unsupported` without invoking the
callback or falling back to serial writes.

## Ownership, authority and domain metadata

A bound scientist actor (`USR-…`) plans new owner policies using the existing
`AuthorizationService` and committed `OwnershipPolicyService` defaults. Resources,
their policies, nested revision snapshots and lifecycle bypass audits share the
same Git publication. `StoreResult.mintRefusals` preserves typed unresolved-principal
messages, and the record API forwards them when the policy is already staged/saved. The bypass audit is awaited in a scoped store; even an audit
helper that ignores a failed create cannot leave the primary write committed alone.

Existing resources are authorized against **committed** ACLs, groups and parent
records, both while staging and again under the publication lock. A staged grant,
group membership or changed parent cannot authorize writes to committed private
data. Newly staged metadata is not used as its own permission evidence. Permission
decisions do not read derived search indexes. A foreign nested actor conflicts.
Declared policy cleanup follows an authorized resource deletion; cascade targets
still face append-only checks, and a final referrer scan catches new references
added after a staged deletion. The existing reference walker's vocabulary and
refusal semantics are preserved.

For compatibility, older low-level callers without a scientist actor use an
explicit service publication identity and retain their existing ownership
semantics. A trusted create `meta.createdBy` can supply the scientist actor;
arbitrary scientific payload fields do not. Service/seed rows are not assigned
invented scientist owners. Helpers that currently pass an actor only inside their
payload, or mint a policy outside a bound scope, still need the entry-point
migration in phases four/five. This phase does not claim every compound caller
has become atomic or fully actor-bound.

Revision content hashes and immutable IDs remain unchanged. A revision of a newly
staged version carries content identity without a fictitious containing commit;
verified unchanged ancestor pins remain available. Publication supplies the real
Git OID in the receipt. Bundled seed text used during staging is cached and hashed;
the publisher rechecks those source bytes before promoting a seed. Bundled seed
and schema/config directories remain deployment inputs, not another transactional
filesystem generation.

Limits include policies, snapshots, audits, receipt and notification bytes/files.
Nested helpers cannot reset elapsed time; the Git publisher receives staging time
already spent and honors the same remaining budget. Any committed base movement
conflicts; this version does not automatically rebase or rerun reviewed intent.

## Post-commit projection and recovery

One append-only notification at
`.computable/record-transactions/<transaction-id>.json` joins the scientific files
and receipt in their commit. Its exact contents are bound by the receipt. Legacy
file writers cannot alter this namespace, and transaction publication reserves
its canonical create-only path. Replay verifies the notification against committed
paths, operations and record identities.

`RecordStoreWriteHook.onCommit` receives that durable receipt and a `loadCurrent`
function. The server's consumer acquires a cross-process projection lock **before**
capturing current committed records. It updates JSON-LD documents, refs, facets,
FTS rows and the receipt acknowledgement in one SQLite transaction. The
`record_transaction_projections` table is migration two. A partial batch rolls back
both data and acknowledgement. The memory `IndexManager` cache is replaced as one
batch without writing another Git index file. Index lock waits are bounded; a
failure reports committed/index-failed and leaves durable work for replay.

Replaying an older notification loads current committed versions under that same
lock, so out-of-order delivery cannot replace newer content with historical data.
Acknowledgements identify the exact receipt, not an unsafe blanket cursor through
HEAD. They suppress repeated SQLite writes; memory-cache refresh remains safe to
repeat. Startup scans committed notifications after opening/seeding the index and
repairs missing acknowledgements. The scan is currently over retained notifications;
bounded catch-up cursors/compaction can be added when history size warrants it.

`recoverTransaction(request)` resumes the same repository receipt, including
required remote synchronization, then projects it without rerunning the scientific
callback. `replayPendingIndexes()` performs index-only catch-up, not remote sync or
controller settlement. A first successful callback can return `value`; a durable
replay returns the original receipt and result references without inventing that
in-memory callback value.

Legacy per-record hooks remain a compatibility path; only `onCommit` supplies a
batch to an index-side transaction. Explicit old `IndexManager.rebuild/save` calls
still exist and can write derived Git files. Those caller boundaries, native draft
acceptance/status settlement, and other application writers remain in the checked
inventory for phases four/five. External files, job dispatch, other sidecars and
independent database rebuilds are outside this Git unit.

## Qualification

[Recorded tests, typecheck and shared-store benchmark](../evidence/transactions-phase3-20261129/README.md)
cover real Git publication with schema/lint checks, simultaneous actors, durable
replay and mid-batch SQLite failure/restart. The benchmark compares the same 20
studies, 20 revisions and 40 owner policies saved per record versus in one unit.
It is separate from the still-serial five-sample native GC benchmark. No live
acquisition, standard, collection or server configuration is modified.
