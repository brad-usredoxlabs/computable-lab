# Prompt provenance: Phase 2 implementation

Status: shared runtime implemented, 2026-12-02. Baseline `870ae1c95`, branch
`cc/conversation-controller`, worktree `/home/brad/Projects/computable-lab-cc`.
This implements [Phase 2 of the plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md).
Live canonical request publication and retrieval remain disabled until Phase 3
qualifies access through generic records, JSON-LD, graph and actual tool contexts.
No deployment or live-lane restart is part of this change.

## Durable capture and source identity

[ActionProvenanceService](../server/src/provenance/ActionProvenanceService.ts)
retains submitted chat wording and structured direct actions before dispatch.
It uses the existing actor/task journal root under
`AI_THREADS_ROOT/_tasks/<resolved actor>/provenance/`. Requests, actions, bindings,
native source snapshots and pending markers are separate integrity-checked files.
[DurableActionJournal](../server/src/provenance/DurableActionJournal.ts) uses an
exclusive kernel lock, 0600 temporary files, file sync, atomic rename and directory
sync. Its directories are private. Capture errors propagate; the affected action
does not silently dispatch without its required source.

This is local actor-private operational storage outside the records Git tree.
It adds no capture commit, conversation promotion, live-thread clearing, new tab,
approval card or scientist signoff. Hidden model reasoning and rendered inference
requests are not captured by these entry points. Original source messages remain
in the normal task/conversation owners too; provenance does not require those
owners to retain the live view forever.

The [validated policy](../config/agent/provenance-retrieval.yaml) declares admitted
entry points, interaction methods, native scientific operations, source bindings,
linkable schemas, redaction and budgets. Text redaction precedes disk writes;
structured credential matching handles nested fields and declared case behavior.
Captured UTF-8 text is hashed, with explicit redaction markers and UTF-16 spans.
Known quoted credential assignments are supported. A native snapshot containing
recognized credentials is refused rather than silently changed and cited as the
original source. These rules do not claim universal secret detection.

Request identities bind actor, actual source identity and submitted representation.
Reusing an identity with different input is refused. Corrections retain typed
links to the earlier pinned capture. Direct controls retain their component,
entry point and values without fabricated chat text. Native task and draft-version
bindings carry the relevant request identities through later screens and process
restarts. Raw acquisition and signal bodies stay with their existing owners.

## One action context, existing persistence owners

[ActionContext](../server/src/provenance/ActionContext.ts) carries trusted
server-owned request/action identities across asynchronous native work. It cannot
be installed by transport or model fields. Actor substitution is rejected; native
provenance must join its own repository transaction. Context is attribution, not
permission to bypass native source checks, consent or execution policy.

[ChatTaskService](../server/src/agent-runtime/ChatTaskService.ts) captures actionable
submitted turns before inference and binds the original task. The shared
[InteractionController](../server/src/agent-runtime/InteractionController.ts)
captures declared direct operations after native admission. Existing legacy
return paths and requests without a journey thread keep their prior contracts
and remain explicitly outside this chat entry's qualification.

The outer [recordDecision](../server/src/transactions/recordOperation.ts) boundary
stages required request, revision, audit and ownership records in the same native
transaction as the logical application save. Internal record/revision writes do
not recursively emit another action or Git publication. Preparation stays outside
the save transaction. A persistence action's success proves its transaction; it
does not claim that a parent engine ran or a scientist approved a result.

Canonical materialization requires qualified admission and creator-private ACLs
without inherited grants. An incompatible ownership default aborts the whole
native transaction. The feature installs no lab ownership-policy document,
synthetic user, grant or replacement permission authority. Result sharing remains
independent of source sharing.

The [native draft owner](../server/src/drafts/FormDraftService.ts) retains compiled
source versions and propagates source bindings into acceptance. A compiled draft
freezes its linkage so acceptance re-evaluation uses exactly the same reviewed
plan, including its source metadata. Input pins come from declared, authorized
native inputs; scientific Save reuses the compilation's input versions rather
than calling an updated output the original input. Native scientific outputs get
the reusable `actionProvenance` linkage only when canonical admission allows it.
Existing drafts/results without this metadata remain valid.

## GC and scientific meaning

GC Standard Review and GC Analysis both use the `gc-review` native draft adapter.
The declaration names their meaningful scientific Save operations. The GC native
writer attaches frozen linkage before constructing output revision pins, preserving
the exact reviewed standard, decision, collection, comparison and report versions.

Scientific-save milestones are staged with the native acceptance transaction.
They enter durable canonical history only if that transaction commits. The
authenticated explicit Save/Accept HTTP endpoints additionally bind the exact
draft ID, revision and review hash as the current user decision. An internal
acceptance, compile, field update or engine success cannot manufacture this fact.
Provenance adds no new confirmation requirement. Existing native signature checks
and records remain authoritative; the feature does not infer a signature.

The [analysis runner](../server/src/analysis/analysisRunner.ts) records observed
queueing and the committed execution claim before dispatch. Successful execution
is staged with the existing result transaction after the real engine returns and
its output validates. Cancellation and failure stay distinguishable from success.
A run already claimed by another attempt remains uncertain and is not dispatched
again. Read/status proofs and transaction locators avoid loading signal arrays
solely to capture runner provenance.

## Recovery and bounded publication

Each transaction plan retains its stable native operation identity and request
fingerprint. Journal settlement follows the actual receipt. A lost acknowledgement
after publication returns a committed/uncertain recovery condition, never a fresh
failed save. Existing native receipt lookup recovers the result without repeating
inference, integration or acceptance. Journal plans do not embed a future commit
hash inside the payload of that commit.

Pending markers precede journal mutations. The recovery worker visits actor
journals in bounded rounds and publishes at most the configured event batch per
transaction. It never calls a compiler, model or executor. Receipt absence alone
does not establish that an in-flight operation failed. Recovery preserves pending
reconciliation instead of inventing an outcome. Acknowledgements apply only to
the events actually included in publication; concurrent later events stay pending.

Defaults are a five-second recovery interval, ten actors per round and 100 events
per batch. Source captures are limited to 262,144 bytes, including request links,
and actions to 256 retained/deferred events. Native publication also retains the
existing transaction limits. The worker is not started when canonical admission
is off. Fastify shutdown stops and drains it when enabled.

Internal `pending` and `flush` results distinguish journal-only retention from
publication and unresolved receipt recovery. A contextual user-facing history
panel remains Phase 6. There is no new public journal/file endpoint.

## Adoption and qualification limits

The [inventory](provenance-retrieval-adoption.yaml) records shared qualification
separately from app-wide adoption. The shared task journal, transaction hook,
native draft owner and complete GC example have executable proofs. Generic direct
editors, imports, MCP writers, configured background service identities, physical
operations and other native scientific owners still require their own adoption.
The shared dispatcher carrying attribution does not qualify every component.

Journal capture is enabled only at the declared shared boundaries. Canonical
`captureEnabled` and `retrievalEnabled` remain false; all Phase 3 admission gates
remain pending and tools unadvertised. Optional service injection in isolated
tests is not a second authorization path. Tests explicitly qualify synthetic
canonical publication with an isolated policy, never against live lab data.

The new writer and local-journal owner have explicit entries in the existing
transaction inventory. Regeneration preserves existing owners and boundaries;
the provenance adoption inventory pins the updated manifest and counts.

No performance target is declared achieved. Tests establish publication counts,
bounded recovery and no extra inference/execution during replay. Startup, query
latency, save-overhead and large-data qualification remain later-phase work.

## Validation

The new tests were introduced and observed failing before implementation,
including the implicit-actor regression. Across the targeted runs, 191 distinct
tests pass in 14 suites:

- `src/provenance/ActionProvenance.test.ts`: 16 durability, actor, redaction,
  native acceptance, rollback, uncertain-outcome and bounded recovery cases.
- `src/provenance/GcActionProvenance.test.ts`: the complete synthetic standard →
  actual sample decoder/engine → frozen review → explicit native Save → replay
  path, including exact input pins and original prompt retention after clearing
  the live thread. Real integration runs once.
- Existing chat, working-analysis, native transaction, GC standard, GC
  finalization, installation, governance, authoring and runner suites: 174 tests.
  This includes the 52 updated declaration/inventory contract cases.

Commands (run from the worktree):

```sh
npm run test:run -w server -- src/provenance/GcActionProvenance.test.ts src/provenance/ActionProvenance.test.ts src/schema/ProvenanceRetrievalContracts.test.ts --maxWorkers=2 --minWorkers=2
npm run test:run -w server -- src/agent-runtime/ChatTaskService.test.ts src/agent-runtime/WorkingAnalysis.test.ts src/drafts/FormDraftTransactions.test.ts src/analysis/GcFinalization.test.ts src/analysis/GcStandardWorking.test.ts src/journeys/Installation.test.ts --maxWorkers=2 --minWorkers=2
npm run test:run -w server -- src/schema/governanceSchemas.test.ts src/api/handlers/RecordHandlers.authoring.test.ts src/transactions/recordOperation.test.ts src/analysis/analysisRunner.test.ts src/analysis/analysisRunner.engine.test.ts --maxWorkers=2 --minWorkers=2
npm run transactions:inventory -w server
npm run typecheck -w server
```

The final actor fix was additionally checked with the core provenance,
`recordOperation` and declaration suites together. The inventory check passes:
1,970 source files, 1,146 total candidate sites, including 421 record/repository/
publication sites across 40 writer-owner groups. The 19 controller declarations
remain accounted for. Documentation links and whitespace checks pass.

Server typecheck retains exactly the six multipart `parts`/`file` typing errors
verified on the Phase 1 baseline. No new type errors were introduced. Validation
does not claim a new configured-model/browser campaign, live release, completed
Phase 3 authorization audit or scientific certification.
