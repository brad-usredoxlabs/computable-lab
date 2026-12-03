# Prompt provenance and document retrieval — Phase 7

Implemented on `cc/conversation-controller`, following the
[accepted plan](prompt-action-provenance-and-document-retrieval-plan-20261202.md).

## Historical recovery

`HistoricalRecovery` inventories the resolved actor's native task files, scoped
live conversations, exactly referenced promoted conversations, admitted and
currently readable native records, and transaction receipts referenced by that
actor's validated action journal. It does not enumerate another actor's tasks or
globally disclose transaction receipts. Native task identity/integrity, record
access and exact repository snapshots remain authoritative.

Requests retain observed message/task IDs, original wording after the existing
secret redaction policy, stored author and stored request status. Only an actual
original timestamp is retained as `occurredAt`. Import time is `capturedAt`;
finished time, file time and digits in a message ID cannot supply missing request
time. Links carry the actual source hash and observed field path. Repeated text,
nearby timestamps and shared context never establish a causal action.

Coverage is explicitly `exact`, `partial` or `missing`. Missing original prompts,
inaccessible records, missing versions, malformed sources and read limits remain
gaps. An observed native review tuple is not retrospective scientific approval.
Receipt recovery validates the existing native identity and fingerprint; it
preserves the receipt's original recorded time. Output links retain the exact
receipt repository/commit/path/body hash and the observed write field, alongside
the journal's explicit transaction reference. No old scientific record, signed
record, task, receipt or live conversation is rewritten.

Recovery writes separate synced, actor-private observations, target bindings and
checkpoints through `DurableActionJournal`. Deterministic capture IDs make replay
idempotent. A restart repairs missing bindings before advancing its checkpoint.
Source set and permission changes invalidate cursors rather than silently skipping
to a new head. Source body bytes, candidate count, metadata enumeration, pages,
entries and display size are bounded in `historical-provenance.yaml`.

Historical request citations use `historical-capture` locators with the actual
capture hash, request index, original field path, observed message anchor and
text hash. They do not invent a canonical record revision. Exact reopening
survives removal of a private original task; canonical source access remains
required where the original source was a canonical record. Missing or tampered
captures fail closed. Retrieval records these citations as consulted context.

The existing history dialog displays recovered observations, gaps, original time
and capture time. It adds no confirmation, navigation, model call or scientific
Save. The reader is constructed in shared initialization for HTTP and MCP-only
startup, rather than depending on HTTP server construction.

## Operator commands

Use a provisioned `tsx` to execute the scripts below. They use workspace-owned
dependencies and the installed root Vitest runner, avoiding stale workspace
executable shims.

```sh
# Default: read-only inventory of one bounded page on the existing server.
tsx scripts/provenance/recover-history.ts \
  --url http://127.0.0.1:5192 --actor USR-BRAD --limit 20 --pages 1

# Explicit maintenance: recover only this actor's private observations.
tsx scripts/provenance/recover-history.ts \
  --url http://127.0.0.1:5192 --actor USR-BRAD --apply --pages 10 \
  --report /tmp/history-recovery-new.json

# Complete disposable regression/browser campaign with exact source fingerprints.
tsx scripts/provenance/qualify.ts --output /tmp/source-release-new
# Optional comparison against a previous campaign's actual performance.json:
tsx scripts/provenance/qualify.ts --output /tmp/source-release-repeat \
  --baseline /tmp/source-release-new
```

`COMPUTABLE_SESSION_TOKEN`, if present, is sent through the existing `x-cl-session`
transport. It is never printed. Maintenance requires a resolved active actor;
an actor in the request body cannot override that identity. The CLI uses the
running owner rather than booting another application over live data. Operator
output excludes prompt wording and refuses to overwrite an evidence file.

`--apply` resumes its actor/policy checkpoint. A stale source set returns 409;
only explicit `--restart` starts a fresh inventory. Repeated completed passes
retain existing immutable captures. No migration endpoint is offered among the
read-only MCP/native tools. There is no automatic bulk migration of a live corpus.

## Reader admission and rollback

`config/agent/source-rollout.yaml` declares `gc-read-only` followed by
`workflow-read-only`. Native admission requires an installed component and exact
supported component version; caller arguments cannot select their own scope.
Feature-version, actor and source authorization are independent checks. Existing
Phase 5/6 installations retain their admitted workflow readers when an override
is absent. New staged deployments can set the following in the existing app
configuration:

```yaml
provenanceRetrieval:
  featureVersion: sources-v1
  stage: gc-read-only
  readerEnabled: true
  indexEnabled: true
  historicalReaderEnabled: true
```

After qualified GC reads, select `workflow-read-only` for the declared protocol
and sequence readers. This changes read admission, not retained task ownership,
pending review, workflow version, native Save semantics or signature scope.

For rollback, set `readerEnabled: false` and `indexEnabled: false`, then use the
normal configuration reload/restart procedure for that owner. An independently
disabled `historicalReaderEnabled` leaves canonical action-history reads usable.
Runtime reader/index checks also stop already instantiated readers and further
worker batches. Durable requests, events, receipts and private recovered captures
are retained. Re-enabling rebuilds derived indexes from their durable sources;
an unavailable old citation never switches to a current record head.

`GET /api/sources/status` reports actual admission without exposing source bodies.
Unknown versions/stages are unavailable; invalid override shapes refuse startup.
Canonical provenance publication remains behind its existing separate admission
gates. This scoped release does not set `adoptionComplete` or fabricate production
qualification records to bypass those gates.

## Qualification

The campaign manifest, case mapping, budgets and source fingerprint roots are
in `config/agent/source-qualification.yaml`, validated by its helper schema.
The runner reserves a new private evidence directory, executes actual test/tool
and browser entry points, records source file hashes, process outcomes, measured
performance and browser artifacts, and rejects source changes during a campaign.
Evidence is a release artifact, not a synthetic laboratory qualification record.

The extended GC test executes a standard with a recorded solvent exclusion
request, publishes the reviewed standard, integrates three distinct sample
acquisitions with inherited timed events, performs the native frozen Save, and
reopens the original cited request and standard history. Retrying Save does not
run another integration or create a duplicate report. Scientific inputs are
synthetic; actual decoder, Python runner, ACL, transaction and citation owners
execute. This does not certify chromatographic interpretation or model behavior.

Other suites cover correction/direct-edit origins, rejected and uncertain
outcomes, real process crash recovery, private/shared source isolation, revoked
access, original document versions, extraction gaps, actual HTTP/MCP/GC/protocol/
sequence tools, untrusted source instructions, exact historical reopening and
rollback. Browser campaigns inspect the actual source dialog at 1440/390/320 px
with keyboard focus, scrolling and unsaved state preserved, and exercise the GC
overlay journey with three initial samples, two added samples and ordinary
policy. Source inspection introduces zero confirmation cards.

Performance measurement includes an actual 500,000-point numeric artifact.
Cold/warm lookup, heap/RSS change, incremental index catch-up, canonical write
counts and Git head stability are recorded. Legacy full metadata bootstrap is
outside the measured incremental window. Routine capture/search/source reading
and incremental indexing introduce zero numeric artifact body reads. Existing
native acquisition verification and scientific execution retain their owners.

The [release evidence](qualification/source-retrieval-phase7-report-20261202.json)
and [4,926 source fingerprints](qualification/source-retrieval-phase7-fingerprints-20261202.json)
record the completed stable campaign. Its source fingerprint is
`c28b4821eb3cb438cfd7d59b91f68aba06850f1bd60baa39749290c0e8c84daa`.

- 167 server cases passed; 69 frontend cases passed. The process-worker file's
  standalone invocation skips without its controlling environment; the four real
  process crash/recovery cases invoke that worker with actual disposable Git.
- Both browser campaigns passed. Source inspection preserved keyboard focus,
  scrolling and unsaved values at all three widths and changed no Git head.
  The GC browser showed its first sample trace in 3,491 ms, retained one saved
  report with one Save publication, and observed zero ordinary-policy
  confirmations. Reload reused its retained receipt rather than running again.
- With 500,000 numeric points present, cold/warm lookups measured 65.3/25.4 ms;
  incremental index catch-up measured 19.0 ms. Heap change was 6.3 MB and RSS
  change was 1.3 MB (deltas, not peak-memory measurements). Inspections introduced
  zero signal-body reads, canonical creates/updates or Git commits. The optional
  measured-baseline comparison passed its declared latency budget.
- The writer inventory check passes: 2,000 production files scanned, 374 files
  with sites, all 421 canonical writer sites still accounted for. Its exact hash
  is pinned by the updated adoption inventory.
- Server typechecking retains the six existing Fastify multipart declaration
  errors; frontend typechecking retains ten existing RJSF/RefCombobox/Ajv
  declaration errors. No Phase 7 file adds a type error.

Exploratory campaigns run during implementation were correctly rejected when
their source fingerprint changed. The evidence above comes from the finished,
unchanged source files. Full logs and screenshots are retained locally under
`/tmp/provenance-phase7-verified`; their hashes and compact reports are committed
with this note. These results qualify the stated source/fixture scope, not every
unadmitted legacy writer or a real biological analysis.

## Lane ownership and staged deployment

Read-only checks on 2026-12-02 verified the actual processes and configuration,
not similarly named inactive preview configurations:

| UI lane | Source checkout | Backend/configuration | Scientific Git repository |
| --- | --- | --- | --- |
| :5174 | `computable-lab-integration` (`main`) | :3001, `~/.local/state/computable-runtime/5174.yaml` | `~/.computable-lab/repos/main.git` |
| :5192 | `computable-lab-cc` (`cc/conversation-controller`) | :3192, `~/.local/state/computable-runtime/5192-cc.yaml` | `~/.local/state/computable-cc-5192/data/repos/main.git` |
| :5193 | `computable-lab-lane-2` (`cl/integration-2`) | :3093, `~/.local/state/computable-5193/preview.yaml` | `~/.local/state/computable-5193/preview-data/repos/main.git` |

All three health checks and the existing active actor read succeeded. :5192
serves the new status/inventory reader; its initial inventory honestly reports
partial coverage. :5174/:5193 remain on the prior source build, so the new reader
routes return 404 there. All three scientific Git heads stayed unchanged during
inspection. Their actual source/data ownership is distinct; the inactive :5192
preview configuration on port 3092 is not this CC lane.

Actual shared initialization and complete HTTP startup were qualified on a new
disposable data root before considering a live restart. No service restart,
scientific Save, rerun, live recovery import, main merge or push is required for
these read-only checks, and none is implied by a healthy older lane.

For promotion, use the reviewed Phase 7 source commit, preserve each lane's actual
configuration/data roots, begin the new lane's override at `gc-read-only`, and
repeat authenticated health/status/inventory/exact-source reads. Promote broader
workflow readers after that scope passes. Keep the compatible code plus disabled
reader/index flags available for rollback; do not replace a data repository with
a source checkout, delete captured provenance, or substitute current citations.
