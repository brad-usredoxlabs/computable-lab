# Phase-three transaction evidence — 2026-11-29

The shared record store stages domain data, owner policies, immutable revisions,
lifecycle audits and durable notifications in one bounded Git publication. All
qualification uses disposable Git/SQLite/seed fixtures. No live GC data or server
configuration is changed.

The new real-Git store tests cover read-your-writes and committed-only authority,
policy/resource atomicity, revision identity and ancestor pins, swallowed/ignored
failures, no-ops, repeated updates and create-then-delete, simultaneous actors,
foreign nesting, stale bases, validation/lint/content locks, typed unresolved-principal response messages, append-only/cascade
rules, new referrers after deletion, seed promotion/source changes, deadline/file
budgets, detached continuations, receipt replay, unsupported filesystem storage,
disabled standalone autoCommit, protected notifications, and failures before and
after publication. A real SQLite test injects a failure after the first document
write, verifies rollback of both rows and acknowledgement, and reopens the index
to replay current committed versions without another scientific commit. Failed
index catch-up stays visible as pending work. Permission checks remain correct
while the index is empty.

The broader run retains the phase-two real-process/SIGKILL, Git CAS, remote push
failure/divergence and dirty-worktree tests, plus record-store, revision, policy,
index, native-draft, acquisition and raw-measurement regressions. The skipped parent
process helper is invoked explicitly by the crash scenarios.

- [Validation commands and results](validation.txt)
- [Existing governance failures on untouched phase-two source](baseline-governance.txt)
- [Governance and ownership-route baseline recheck](baseline-checks.txt)
- [Server typecheck output](typecheck.txt)
- [Shared-store benchmark report](record-batch.json)
- [API, ownership compatibility and remaining migration](../../transactions/phase3.md)

The broad regression run reports **392 passed, two failed, one skipped**. Both
failures are in `AuditEventService.test.ts`, at the matching-signature transition
and absent-append-only-accessor cases. An archive of the untouched base commit
`5ca6785546029a5543a2ee99d7997db5a866987c` reproduces the same two failures (11
passed, two failed). They are not introduced by the shared transaction change.
The inventory's four scanner/drift tests pass separately. Focused recovery
qualification passes all 37 tests (24 shared-store tests and 13 index tests).
The latest shared-store suite passes all 25 tests, including the typed response
compatibility fix. The 54-test publisher/store rerun also passes.

Additional API checks pass eight tests and find one existing ownership-route smoke
failure: its mock handler omits `listDanglingReferences`, so registration throws on
`.bind`. The untouched base reproduces that failure too; the baseline recheck
retains all three existing failures. Across qualification, **406 distinct tests
pass**. Typecheck retains the same six pre-existing Fastify multipart typing
errors, with no new transaction errors. Whitespace checking passes.

## Shared-store measurement

Both modes save **20 studies, 20 revisions and 40 owner policies**. The per-record
case uses standalone study saves and a bounded actor-bound transaction for each
revision helper; the batch case joins all helpers into one outer transaction.
Setup/bootstrap commits are excluded. The tool asserts projected record counts,
publication/index callback counts, zero pushes and zero scientific replay commits.

| Measurement | Per-record units | One shared unit |
| --- | ---: | ---: |
| Domain/metadata records | 80 | 80 |
| Authoritative commits | 40 | 1 |
| Embedded pushes | 0 | 0 |
| Batch index callbacks | 40 | 1 |
| Save wall time | 10.105 s | 1.448 s |

These timings were collected alongside other qualification tools and are not a
controlled cold/warm performance claim. An earlier isolated run measured about
7.3 s and 1.1 s, respectively; publication counts were identical. The durable
one-commit boundary is the phase-three result. This is not the five-sample native
GC Accept benchmark: migrating `FormDraftService.accept` and settling draft/task
metadata remain phase four.

Reproduce with `npm --workspace server run transactions:benchmark:records -- --output /tmp/new-record-batch-report.json`.
The command refuses to overwrite its report, uses synthetic records in temporary
repositories, and removes its fixtures. Revision IDs/content hashes remain stable;
real ancestor pins exist only where a source was already committed before capture.
Newly staged versions acquire their containing Git OID from the publication receipt.

Environment: Node v26.13.1, Git 2.56.0, Linux x86_64, existing TSX v4.23.15 runner.
Implementation authored in `cc/conversation-controller`; integration preserves the
22 pre-existing GC UI/schema working changes byte-for-byte.
