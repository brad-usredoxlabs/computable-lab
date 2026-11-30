# Phase six — qualification and default rollout

Git repositories use the shared transaction publisher by default across the
application. There is no per-component batching flag and no serial fallback for
an atomic save. The writer ledger remains enforced by the inventory check.

## Admission and operational rollback

The shared configuration is optional; its default is:

```yaml
transactions:
  publicationMode: enabled
```

To stop new scientific publications during rollback or investigation, use
`publicationMode: read-only`. The store refuses new callbacks and long
preparations. The Git publisher rechecks admission under its cross-process lock,
after looking for an existing receipt. Direct file/maintenance writes cannot
bypass this gate. Local filesystem mode enforces read-only admission too, while
continuing to advertise its weaker, non-atomic capability.

Read-only mode permits committed receipt lookup, result recovery, index replay
and synchronization of already committed work. It does not undo committed data,
repeat the scientific callback, convert an atomic save into a serial loop, or
import unpublished legacy worktree commits. A new empty authoritative repository
cannot be initialized in read-only mode.

Admission is fixed when a repository adapter is constructed. For an operational
change, stop/drain **all** HTTP, MCP, CLI and worker processes that write the same
repository, update their common configuration, and restart them with compatible
transaction code. Verify each process's actual mode before admitting new traffic.
An old writer left running with different configuration is not remotely disabled
by this switch. Schema reload does not change repository admission. Invalid
configuration, including a missing explicit `CONFIG_PATH`, now fails startup
instead of falling back to writable defaults.

Restore `enabled` using the same coordinated procedure. Retry lost responses with
the original actor, operation ID and fingerprint; recover the persisted result
before doing any scientific work. Existing legacy incomplete native drafts retain
their explicit recovery path; do not rewrite their accepted records or delete
transaction receipts. Do not roll back to a binary that predates the transaction
publication/read protocol, reset the authoritative Git reference, or replay an
accepted write plan as a new operation.

## Observation

`GET /api/transactions/status` reports the configured admission and the backend's
actual transaction capabilities. Its bounded process-local counters count root
decisions, successful new commits, replay observations, refusals, unknown outcomes,
unchanged decisions, durations and the largest write set. Nested helpers do not
inflate the root count. No actor IDs, request text, credentials or scientific
inputs are retained in the monitor.

`postCommitPendingObservations` is cumulative observation of pending follow-up,
not a current backlog gauge. Monitor restarts reset the counters. Durable Git
receipts/outboxes remain the source of truth for recovery; these counters are not
an independent durability system or a global aggregate across processes. Explicit
maintenance file writes retain their documented weaker receipt semantics.

## Reproducible staged qualification

From `server/`, run:

```sh
npm run transactions:qualify -- --stage canary --output /tmp/canary-new.json
npm run transactions:qualify -- --stage all --output /tmp/all-new.json --performance
npm run transactions:qualify:browser -- --output /tmp/browser-new-directory
```

These tools accept only evidence destinations. They create private Git
repositories, source folders, indexes and explicit fixture configurations; they
never accept a live collection/config/data-root argument. Evidence destinations
must be new. Browser tooling requires the existing Playwright/Chromium tooling
and uses recorded child PIDs on free, non-reserved ports, with before/after live
data digests. No AI, instrument or sample integration runs are triggered by the
browser save campaign.

The canary exercises real material preparation, protocol/session/run preparation,
read-only recovery and publication counts. Expansion covers native acceptance,
GC integration/comparison/report workflows, ingestion/chunks, execution, analysis
outputs, lab sync, ordinary authoring, migrations and inventory. Additional real
processes crash before/after reference publication or compete over whole record
decisions. Tests check complete record/policy visibility, actor attribution and
each changed file's history. Batches of 1, 5 and 20 primary records must each
publish once; remote-ack saves must push once and replay without another push.

The optional performance campaign runs the frozen five-folder, 22-files-per-folder
native GC benchmark three times in one process with fresh repositories. It checks
the source fingerprint against the phase-one baseline and requires one commit,
at most one configured push, acceptance at most 27 seconds, and at least fivefold
improvement over the faster matched baseline. The first invocation and warm
process repetitions are labeled explicitly; no OS-cache flush is claimed.
Validation, checksums, authority, policies, pinned sources and indexing stay enabled.

[Recorded qualification and timing evidence](../evidence/transactions-phase6-20261129/README.md).
The controlled default rollout is qualified on disposable stacks. Updating a
separately running GC UI worktree or restarting its live backend remains an
operational deployment action; this change does not alter the scientist's data.
