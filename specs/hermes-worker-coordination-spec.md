# Hermes worker coordination and efficiency specification

Status: proposed implementation specification; not authorization to deploy or restart workers.

Prepared for: Brad / computable-lab

Evidence baseline: lane 2 audit, November 12, 2026, approximately 21:50 US/Eastern.

## 1. Purpose and required outcome

Make completed work reliably cause the next eligible action without requiring an architect, orchestrator, or person to rediscover the situation. Preserve existing product acceptance criteria, human holds, worktree isolation, and evidence requirements.

The system must turn a durable fact such as “dependency accepted,” “worker finished,” or “review received” into a recorded, acknowledged, retryable transition. A process being alive, a notification being attempted, or a Markdown report existing must not be confused with useful progress.

The implementation must work with the existing Hermes profiles and runners. It does not require replacing Hermes, adopting a distributed message broker, increasing model capacity, or weakening reviews. Prefer one small deterministic controller and a local transactional database over additional coordinating AI agents.

Normative terms: MUST is required for acceptance; SHOULD is the default unless an implementation decision records a reason and equivalent protection. Timing targets in this document are proposed operational objectives, not measurements of present performance.

## 2. Evidence and boundaries

The audit observed 160 done, 18 todo, 8 in-progress, 4 blocked, and 3 superseded lane-2 items. The four blocked items included explicit human holds; they must not be automatically released.

Over the sampled preceding 24 hours, the launch ledger recorded 140 starts and 139 exits, with a 3.4-minute median completed run and an approximately 11.2-minute 90th percentile. Orchestrator starts were typically 30 minutes apart. Completed runs accounted for 16.4 software slot-hours against a nominal four-slot, 96-slot-hour day; one start lacked an exit. This is neither GPU utilization nor proof that every unused slot had runnable work. Of the 140 starts, 89 used the cloud escalation profile and 51 the local coder profile.

The following findings motivate requirements. Paths describe the audited installation and are discovery inputs, not permanent deployment assumptions.

| Finding | Audited source | Required correction |
| --- | --- | --- |
| Spec-sheet ingest retained a blocker naming completed doc-intake | `~/.hermes/cl/lanes/2/task-list.md` | Derive eligibility from dependency state; reevaluate on transitions |
| Readiness counts states but does not resolve `deps` | `~/.hermes/profiles/orchestrator/scripts/cl-lane-readiness.py` | Executable dependency graph |
| Closure wake-ups target nonexistent composer services and record attempted starts as triggered | `~/.hermes/cl/scripts/cl-closure-feeder.py` | Validated service registry and launch acknowledgment |
| Deferred verdicts are put in the same seen set as applied verdicts | Same closure feeder | Separate receipt, deferral, and application |
| Alternate ready-close path omits the composer wake-up | Same closure feeder | One completion transition for every caller |
| The tick holds a lock across an AI session; its twelve-minute budget is prose | `~/.hermes/profiles/orchestrator/scripts/cl-lane-tick.sh` | Short deterministic scheduling transactions; enforced supervision |
| Report recognition depends on filename case, prose tokens, and guessed item identities | Closure feeder, marker scanner, brief scanner | Structured envelopes and explicit identities |
| Monitoring associates model sessions by nearby timestamps | `~/.hermes/cl/scripts/coder-progress-check.py` | Exact attempt/session association |
| Watchdog health principally measures tick activity | `~/.hermes/profiles/orchestrator/scripts/lane-watchdog.py` | Progress and handoff health in addition to liveness |
| Closure uses `task-list.md.lock`; other components use `task-list.lock` | Closure feeder, readiness, orchestrator instructions | One write authority and transaction mechanism |
| Local inference has two slots while worker locks assume four; cloud jobs consume those locks too | Appliance-2 runner and coder launcher | Resource-specific capacity and reservations |

Disk/inode exhaustion, merge delays, invisible reports, and duplicate paperwork were also reported by operators. Historical impact must be measured from attributable events; missing markers are not sufficient proof of failed implementation, disk failure, or a rerun. Overlapping categories such as missed filenames and unparsed verdicts must not be added as distinct lost outcomes without deduplication.

This specification addresses workflow mechanics. It does not resolve the application’s ingestion regressions, change scientific intent, invent missing acceptance criteria, or certify unfinished features. Existing fixes must be inspected before implementation; several scripts were changing during the audit.

## 3. Operating architecture and ownership

Implement a controller with three separable responsibilities in one initial service:

1. A transactional state machine owns tasks, dependencies, units, attempts, holds, reviews, resource reservations, and pending actions.
2. Adapters launch Hermes workers and integration/review actions, ingest their results, and reconcile external processes.
3. A scheduler selects eligible actions and a supervisor detects missed acknowledgments, stalled attempts, and infrastructure failures.

Model calls, tests, builds, filesystem walks, and subprocess waits MUST occur outside database transactions. The controller event loop MUST remain responsive while those actions run.

Use SQLite on a verified local filesystem for the initial single-host controller. Enable foreign keys, transactional migrations, durable commits, and supported local WAL operation. Do not place the live database or its WAL on `/mnt/vast` or another network filesystem. A configurable deployment path such as `/home/brad/.hermes/controller/state.sqlite3` is acceptable only after verifying its actual backing filesystem. Backups may be copied to durable remote storage after producing a consistent database snapshot.

Use a local Unix socket or equivalently restricted local API for commands. Derive caller capabilities from its authenticated worker/controller identity; a worker-supplied `actor` string is not authorization. Workers may submit their own artifacts and results. Only authorized controller operations may accept reviews, promote code, change dependencies, or release human holds. Model-generated shell commands must not bypass those boundaries.

| Component | Owns | Must not own |
| --- | --- | --- |
| Architect | Intent, acceptance contracts, dependency/capability rulings, approved scope changes | Polling for ordinary completion or manually repairing routine delivery |
| Composer | Bounded executable briefs and verified anchors | Canonical task status or inferred human authorization |
| Coder | Assigned worktree changes, commits, implementation evidence | Acceptance of its own work or promotion to integration |
| Reviewer / browser gate | Verdict for an explicit acceptance scope and revision | Scheduling, implicit dependency changes, or self-selected unrelated branches |
| Controller | Eligibility, claims, transitions, reservations, acknowledgments, retries, projections | Inventing product requirements or overruling human holds |
| Integration adapter | Serialized promotion and verification of accepted work | Changing acceptance criteria to make a merge pass |

Existing Markdown queues become generated read views after cutover. Human edits go through a validated import or command that records the proposed change and actor. During migration, exactly one implementation owns each writable lane. Shadow mode never writes back to its source queue.

## 4. Data model and stable identities

At minimum, persist the following records with schema versions, creation/update timestamps, and audit references:

| Record | Required identity and fields |
| --- | --- |
| Task | `task_id`, lane, title, scope revision, acceptance-contract revision, disposition, hold references |
| Dependency | Stable edge ID, prerequisite ID, dependent ID, required milestone, optional explicit revision/contract constraint, approving actor |
| Unit | `unit_id`, task ID, brief revision and content digest, owned/prohibited scope, verification commands, prerequisite milestones, required resource classes |
| Attempt | `attempt_id`, unit ID, attempt number, worker role/profile, resolved model/backend/config digest, worktree/branch/base commit, process identity, exact session IDs, lease/fence, lifecycle timestamps |
| Artifact | `artifact_id`, attempt ID, kind, content digest, immutable locator, producer, applicable code/environment revision |
| Review | `review_id`, task/unit scope, attempt/artifact references, reviewer role, acceptance-contract revision, tested revision, verdict, findings |
| Action / outbox | `action_id`, causal event, target adapter, idempotency key, payload, state, retry policy, next attempt, acknowledgment/result references |
| Inbox receipt | Event ID, producer identity, payload digest, receipt time, validation/application state, rejection or deferral reason |
| Resource | Resource class/instance, configured and observed capacity, health, reservations, reconciliation timestamp |
| Event | Unique event ID, entity revision, causal/correlation IDs, event type, validated payload, controller receipt time |

Canonical task, unit, attempt, review, and artifact identities MUST NOT be inferred from filenames, substring similarity, unit tokens such as `u7`, nearby start times, or “newest matching worktree.” Keep display names and legacy aliases separately. Ambiguous aliases require reconciliation and may not select a target automatically.

One unit may have several historical attempts but at most one unresolved execution owner. One attempt may have multiple explicit Hermes session IDs if it resumes or delegates. Session registration must carry the attempt ID. PID alone is not process identity; include host identity and process start identity or an equivalent service/cgroup identity.

Do not collapse task disposition, execution state, and blockage into one free-text status:

- Task disposition: `active`, `done`, `cancelled`, or `superseded`.
- Task phase: derived from required units and obligations, for example `planned`, `running`, `awaiting-review`, `awaiting-integration`, or `verifying`.
- Eligibility and blockers: derived per unit/action from dependencies, holds, infrastructure, and reservations.

An active task can have one unit running, another ready, and another waiting for a prerequisite. A task-level “in-progress” label must not conceal that distinction. Legacy `todo` / `in-progress` / `blocked` values are projections, not scheduling inputs after cutover.

## 5. State transitions and invariants

Attempt lifecycle:

```text
eligible -> reserved -> launch-requested -> started -> result-received
                                               |             |
                                               |             +-> validated -> succeeded
                                               |             +-> rejected / blocked / failed
                                               +-> stopping -> stopped / failed
```

`launch-unknown` is a reconciliation state, not permission to launch a replacement. A claimed attempt may also be cancelled before launch. Successful execution means the unit’s output contract passed validation; it does not mean the task passed independent acceptance.

Action lifecycle:

```text
pending -> requested -> acknowledged -> applied
              |             |
              +-------------+-> deferred -> pending
              +-------------+-> failed-visible
```

The controller MUST enforce these invariants:

1. A committed transition and its resulting outbox actions are written in the same database transaction.
2. Receipt, validation, deferral, and successful application are distinct. A deferred event remains actionable.
3. All completion paths invoke the same task/milestone transition, including manual reconciliation, already-merged work, and browser acceptance.
4. Completion reevaluates affected dependents and records newly eligible actions atomically with the milestone change, or writes a durable reevaluation action in that transaction.
5. No active human hold is released by a dependency finishing, a timer, a model message, or a legacy import.
6. No task becomes done without its current acceptance obligations being satisfied. A unit-level ACCEPT cannot close its parent task by itself.
7. Completed tasks cannot be reopened by stale reports. A new regression is a new linked task; an explicit authorized reopen changes the task revision and records why.
8. Every active attempt has an owner, resource reservations, and a supervised lifetime. Every deferred action has a reason and retry/resolution condition.
9. State updates use expected entity revisions. Conflicting updates are rejected for re-read and reconciliation; last-writer-wins queue overwrites are prohibited.
10. Unknown outcomes are visible. Zero exit status, a report filename, or a notification attempt is insufficient proof of success.

Database constraints and controller transition tests must enforce invariants; prompts alone are not enforcement.

## 6. Dependency semantics and scheduling

Dependencies MUST identify the milestone actually needed, rather than impose “entire parent task done” everywhere. Initial supported milestones are `contract-approved`, `code-integrated`, and `acceptance-complete`. The architect approves each edge’s milestone and any revision constraint. The controller must not downgrade an acceptance dependency to an integration dependency to improve utilization.

This permits useful parallel preparation where a stable contract is sufficient while preserving dependencies that really require working, accepted behavior. If a contract is revised, downstream briefs based on the old contract become explicitly stale and require compatibility validation or rebriefing.

Reject cycles, unknown prerequisite IDs, and missing milestone definitions at graph update/import. `superseded` is not automatically equivalent to satisfied: record an approved replacement mapping and whether it satisfies each existing edge. Reject ambiguous mappings. Human holds are independent of graph edges.

Reevaluate affected units after prerequisite, hold, brief, resource, review, or integration changes. Also perform a periodic full reconciliation, initially at most every 60 seconds, to recover missed adapter notifications. This pass performs deterministic checks, not an LLM call.

Scheduling order SHOULD prioritize:

1. Ready integration and verification actions that release downstream work.
2. Eligible work on the current critical path.
3. Other ready work, with aging to prevent starvation.

Honor configured resource and worktree constraints throughout. Do not consume all capacity with new implementation while accepted work waits for integration. Configure separate bounded capacities for implementation, review, browser execution, and integration rather than reserving an arbitrary permanent fraction of one pool.

A ready brief must be versioned and reference a unit and base contract/revision. Do not permanently suppress retries merely because its path or unit label appeared in a historical `start` row. Conversely, editing a filename must not bypass an existing active ownership claim. Brief freshness is a compatibility decision, not solely a four-hour age cutoff. Age can trigger revalidation without automatically requiring an AI rewrite.

For each undispatched eligible action, expose one current reason: capacity unavailable, conflicting ownership, admission failure, controller delay, or explicit policy hold. A dependency-blocked item must show the exact unsatisfied edge and prerequisite state.

## 7. Delivery, acknowledgment, retries, and restart recovery

Provide at-least-once delivery with idempotent application. Do not claim exactly-once execution across the database, systemd, Git, and Hermes processes.

Every launch uses an action ID and attempt ID. The process/service identity must be stable for that attempt. A repeated launch request must discover and adopt the existing matching process or return its prior outcome, not create a second worker. Validate target services/executables during startup and before applying a changed registry. Capture exit status and diagnostic output.

Distinguish service-manager acknowledgment from worker-start acknowledgment. The worker bootstrap registers its exact session and assignment. An HTTP success or successful `systemctl start` is not proof that the worker has accepted its brief.

If the controller crashes after launching but before recording the acknowledgment, restart reconciliation must query the stable external identity. Do not launch a replacement until the old outcome is resolved. If identity cannot be established, quarantine the attempt visibly for recovery.

Use an outbox worker to deliver pending actions and an inbox to deduplicate incoming events. The same event ID and payload digest returns the prior acknowledgment. Reusing an ID with different content is an error. Distinct contradictory terminal results for one attempt are quarantined. If a result is deferred for a temporary precondition, reapply that receipt when the precondition changes; do not require the producer to manufacture a new report.

Initial retry classes:

| Class | Examples | Required behavior |
| --- | --- | --- |
| Transient infrastructure | Service temporarily unavailable, admission temporarily exhausted | Bounded exponential backoff with jitter, initially 5 seconds to 2 minutes; retain pending work |
| Prerequisite wait | Active reviewer, integration lock, dependency not satisfied | Wake on relevant state change plus periodic reconciliation; no consumed-event suppression |
| Invalid configuration or message | Missing service, malformed envelope, ambiguous identity | Visible actionable failure; no blind repeated dispatch |
| Product failure | Test failure, review requests functional change | New bounded fix unit/attempt linked to findings; existing scope and escalation policy apply |
| Human decision | Intent conflict, explicit hold, acceptance change | Wait for authorized decision; never infer approval from elapsed time |

Record retry limits per action class. Exhaustion creates an incident with an owner, evidence, and resume condition; it must not disappear from pending-work accounting. A dependency or configuration change can explicitly rearm the action. Attempts must not be recycled to hide retries.

Persist reservations and use monotonically increasing fencing tokens for ownership. An expired lease does not prove that a process stopped. Verify or stop the old owner before reusing its worktree or process capacity. Reject late results with obsolete fences from changing current state; retain them as historical artifacts. Only the controller’s integration adapter may promote code, preventing a stale worker from merging after losing ownership.

## 8. Worker result and review contracts

Workers write human-readable reports, but publish machine-readable envelopes through the adapter. One illustrative execution result is:

```json
{
  "schema_version": 1,
  "event_id": "evt-example-001",
  "type": "attempt.result",
  "task_id": "L2-SPEC-SHEET-INGEST-1",
  "unit_id": "specsheet-verification-01",
  "attempt_id": "attempt-example-001",
  "fence": 7,
  "outcome": "completed",
  "code_revision": "<full-git-object-id>",
  "brief_digest": "sha256:<digest>",
  "artifact_ids": ["artifact-report-001", "artifact-tests-001"],
  "session_ids": ["<registered-hermes-session-id>"]
}
```

Publish a JSON Schema for each event version. Validate required fields, enums, identity links, artifact existence/digests, and role capabilities. Store the original envelope and the validation outcome. Enforce a documented size limit; reject oversized payloads visibly instead of truncating the first 4,000 characters and guessing.

Execution outcomes are `completed`, `blocked`, `failed`, or `cancelled`. Review verdicts are `accept`, `fix-functional`, `fix-evidence`, or `blocked`. A completed execution still requires verification and any independent reviews required by its task contract.

During migration, a single versioned compatibility adapter may translate known legacy aliases such as `fix-behavioural` and `fix-behavioral` to `fix-functional`. Preserve the original token. Do not accept arbitrary prefixes or silently map unknown tokens. A `blocked` verdict must be represented and actionable. Prefixes such as `acceptable-but-not-accepted` must not parse as ACCEPT.

Legacy ingestion must support the observed report locations and filename cases, read within the explicit size limit, and bind the report to an explicit assignment. If a document contains quoted historical verdicts or conflicting current verdicts, it requires a designated current-verdict field or visible reconciliation. Do not use the first regex match as authority.

Reports and evidence must be discoverable from the manifest regardless of filename. Separate the code revision, report artifact digest, and optional report commit. Never require a Git commit to contain a report that names that same commit’s final hash. Cosmetic formatting repairs should be deterministic when possible. Missing substantive evidence remains a real acceptance obligation; a parser repair must not fabricate it.

Policy/configuration documents, task reports, operational events, and recovery notes must have separate destinations and write capabilities. Inspect the shared `computable-lab-persistence.md` references during migration: the audit found task-specific reports in a document referenced by several profiles. Establish its intended role and recover any missing governing instructions before repointing profiles. Do not silently discard historical content.

## 9. Review, integration, and browser revision control

Store the exact acceptance scope of every review: task or unit, criteria revision, code revision, data/seed revision, and relevant environment identity. Reviewers must receive that scope rather than infer it from a branch name.

A browser gate must run against an identified served build. Reserve or isolate its environment so another worker cannot silently replace the build or reset its data mid-run. Include the served commit, build identity, relevant seed/config digest, and gate suite version in the result. An unexpected environment change invalidates the affected evidence with a specific reason; it is not a product-code failure by default.

Integration actions are serialized per target branch and operate on explicit source commits. On retry, inspect ancestry and recorded effects before merging again. After a crash following a successful merge but preceding acknowledgment, recover by verifying the integration commit and its contents. “No unmerged branch found” is not a terminal failure if the accepted change is already present; reconcile it against the explicit revision and acceptance obligations.

If a merge produces a new revision beyond the reviewed revision, record which evidence remains applicable and run the required integration checks. A gate for an earlier revision cannot certify unrelated later changes. Reuse of evidence requires an explicit applicability policy; do not re-run every unrelated gate automatically, and do not waive required gate coverage merely to close an item.

Resolve merge conflicts as a separate bounded integration task, preserving source commits and ownership. Record its queue age and downstream impact. Never silently turn a conflict into an indefinitely consumed acceptance event.

Close a task only when all required units, reviews, integration checks, and browser obligations for its current contract are satisfied. Completion then publishes the dependency milestone through the single controller transition. Preserve evidence and archive only after references and retention requirements are satisfied.

## 10. Capacity, infrastructure, and supervision

Replace the undifferentiated four-slot assumption with configurable resource classes. Initial classes should cover local inference on appliance-2, cloud model execution, worktree execution, review execution, browser environments, and integration targets.

Cloud execution may need a worktree/CPU reservation, but must not reserve appliance-2 inference capacity. Local capacity must be reconciled with the actual runner configuration and health. Record a resolved profile/configuration digest on each attempt so changing a profile does not retroactively change the interpretation of its history. Existing attempts retain their resolved assignments.

At the audit baseline, appliance-2 advertised two concurrent inference slots, `kv-capacity=262144`, four maximum pending requests, and a 300,000 ms pending timeout. These are observations, not permanent required values. Runtime discovery or explicit operator configuration determines capacity. Reserve headroom for other clients or use authoritative runner admission information; active capacity and pending-request allowance are different quantities.

Before admitting a new attempt, check the health relevant to its resource demands: free bytes, free inodes, writable artifact directories, worktree filesystem policy, dependency-store availability, runner endpoint, and required browser environment. Thresholds must be configurable with recorded rationale and startup validation. Do not materialize new worktrees on an exhausted tmpfs or an unapproved slow network filesystem.

When infrastructure is unhealthy, stop admitting affected work, retain the ready queue, and open one correlated incident. Do not flood the queue with retries that have the same environmental cause. Cleanup must respect active worktrees, artifacts under review, and retention references. Test fixtures need per-attempt scratch roots and teardown; resource exhaustion must also be checked after crashes.

Each worker role must have a configured startup deadline, heartbeat interval, no-progress threshold, and maximum runtime. Enforce those externally. A heartbeat proves liveness, not progress. Progress observations should include stage-appropriate events such as a verified artifact, meaningful diff/checkpoint, completed test step, or review finding, with bounded exceptions for long-running tests/builds.

On a no-progress breach, collect diagnostics and request a checkpoint. Before stopping a worker, preserve its workspace and recorded commits; if preservation fails, quarantine ownership and alert rather than releasing the workspace to a replacement. Enforce configured stop/termination policy outside the model, then reconcile the exit and partial artifacts. Runtime extensions must be explicit, bounded, and recorded with evidence. Do not kill solely because a generic token count or wall-clock threshold looks large.

## 11. Observability and operational objectives

Expose separate liveness, correctness, and progress health. Recent log writes may clear a liveness alert, but must not clear a stuck integration, missing acknowledgment, or unmet dependency-release alert.

Minimum per-task and per-attempt timeline:

```text
dependency satisfied -> eligible -> reserved -> launch requested -> worker started
-> result received -> evidence validated -> review requested -> review received
-> integration requested -> integrated -> final verification -> task accepted
```

Not all tasks require every stage. Preserve stage-specific waits, execution durations, and causal links instead of treating the whole interval as coder time. Use controller timestamps for ordering; producer timestamps are supplementary and may be skewed.

Report at least:

- Accepted end-to-end task throughput, split by task class and scope revision.
- Eligible-but-undispatched age and its attributed reason.
- Time from prerequisite satisfaction to dependent eligibility.
- Dispatch acknowledgment latency and unresolved launch count.
- Review, integration, and final-verification queue ages.
- Deferred actions, retry counts, unknown/rejected events, and oldest unresolved receipt.
- Occupancy by resource class, separately from model utilization or token throughput.
- Attempts per accepted task, separated into planned units, functional fixes, evidence repairs, and infrastructure retries.
- Exact worker-to-session association and preserved partial work after interruption.
- Human-held tasks separately from executable backlog.

An unmatched result or session must show `unknown`, not another worker’s most recent statistics. Counts must be derived from the same state store as scheduling; generated Markdown and dashboards must agree at the same snapshot revision.

Initial objectives under healthy infrastructure and available capacity:

| Objective | Target |
| --- | --- |
| Committed prerequisite change to dependent reevaluation | p95 <= 10 seconds; reconciliation recovers missed notifications within 60 seconds |
| Eligible action with compatible capacity to launch request | p95 <= 15 seconds |
| Launch request to worker acknowledgment | Role-specific configured deadline; initially 60 seconds for ordinary coder bootstrap |
| Received valid result to durable acknowledgment | p95 <= 5 seconds |
| Accepted integration-ready work to integration request | p95 <= 30 seconds when target is available |
| Unrecognized result, missing service, exhausted retry, or missed deadline | Visible incident within one reconciliation interval |
| Silently discarded results or unauthorized human-hold releases | Zero |

Measure these objectives only during declared controller uptime and retain outages as a separate reliability measure, not as excluded invisible time. A failure to meet a target must show its stage and cause. Do not optimize throughput by changing the definition of accepted work.

## 12. Forecasting rules

Forecast the dependency graph, not the Markdown item count multiplied by historical days per item. Use approved milestone edges, remaining units, resource constraints, review/integration stages, retry distributions, and measured wait times. Show which work can run concurrently and which path controls the forecast.

Do not multiply the median short coder run by the number of tasks; units and accepted tasks are different measures. Do not assume every journey item is serial. At the audit snapshot, the longest remaining path found from declared dependencies had eight unfinished items, and the path to the plate-definition pilot had four. These counts must be recomputed as the graph changes and checked for omitted prerequisites; they are not fixed architecture requirements.

Publish a forecast with its as-of time, scope, graph revision, current-workflow assumptions, improved-workflow assumptions, human/external waits, and confidence or scenario range. If data is sparse, label it insufficient rather than inventing a precise probability. Keep human-held scope explicitly conditional; do not assign it an unconditional completion date.

Compute calendar dates mechanically from durations and timezone. For example, two to three-and-a-half weeks after November 12 is approximately November 26 through December 6, not mid-December. Re-estimate after a representative post-migration period, initially 48 hours, and continue collecting data if too few substantial items finish. Fifty small unit completions are not evidence of fifty accepted features.

## 13. Migration and rollout

Writing or approving this specification does not authorize deployment, stopping workers, changing model settings, releasing holds, or merging application code. Implementation can be prepared and tested in isolation. Live cutover requires the operator’s authorization and a concrete reviewed migration plan.

### Phase 0 — Stabilize the existing handoffs

Prepare narrowly scoped patches against the current live code, verifying that concurrent operator fixes have not already superseded them:

- Correct and validate service names; capture start outcomes and expose missing acknowledgment.
- Separate deferred verdicts from successfully applied verdicts and retry when their preconditions clear.
- Route every task-close path through dependency reevaluation and the same follow-up action.
- Use one canonical queue transaction lock across every remaining reader/writer. During this temporary file-backed phase, use atomic replacement and revision/conflict checks.
- Centralize legacy report/token compatibility and explicit identity mapping; surface unknown input.
- Make preview/dry-run operations genuinely read-only: no queue, ledger, retry state, service starts, or model requests.
- Reconcile local/cloud resource assumptions and validate infrastructure admission.

Deliver regression tests for each defect. These patches reduce immediate losses but are not a substitute for the state-machine migration.

### Phase 1 — Build the controller and run shadow reconciliation

Implement schema, transition functions, inbox/outbox, adapters, event audit, and projections in an isolated environment. Import a snapshot of the queue and relevant ledgers without applying actions. Preserve original records and import provenance.

Resolve duplicate or ambiguous IDs, superseded dependencies, in-flight workers, already-merged changes, and explicit human holds. Historical `triggered` records are unverified attempts, not acknowledgments. Historical missing markers are unresolved evidence, not automatic failures or permission to rerun.

Shadow mode computes proposed eligibility and transitions and compares them with current behavior. It MUST NOT reserve real resources, write live files, launch workers, modify branches, or message live profiles. Exercise representative completions, deferrals, failures, and restarts in replay, not just an uneventful wall-clock interval.

### Phase 2 — Controlled canary

After explicit cutover authorization, transfer a bounded task/resource subset to the controller. Disable overlapping legacy dispatch for that subset before enabling controller effects. Record ownership boundaries in both systems and fail closed on overlap.

Adopt an existing attempt only if its assignment, process, worktree, and session identities are proven. Otherwise let it drain under its existing owner or explicitly recover it with preserved work. Never start a replacement merely because import could not match it.

For the canary, demonstrate a complete path from dependency completion through dispatch, review, integration, acceptance, and dependent release. Also demonstrate failure/retry and controller restart recovery. Meet the zero-loss/zero-duplicate/hold-preservation requirements before expanding scope.

### Phase 3 — Lane cutover and removal of legacy writers

Capture a consistent queue/ledger/controller snapshot and record active ownership. Transfer the lane’s write authority, disable its old tick/slot/closure mutation paths, and regenerate the Markdown projection. Models receive bounded task views and controller commands rather than authority to edit canonical queue blocks.

Retain old tooling as read-only diagnostic adapters until comparison is complete. Remove redundant mutable state and contradictory profile instructions after the controller owns the equivalent behavior. Version all profile/config changes and record their rollout times.

### Rollback

Pause new controller admissions for the affected scope, preserve and reconcile active attempts, and drain or explicitly transfer ownership. Export the current canonical state and pending obligations into a validated legacy representation before re-enabling legacy writers. Do not restore an old queue snapshot over newer completed work or replay already-applied outbox effects. Record any state that cannot be represented and resolve it before takeover. Do not run both dispatch authorities concurrently during rollback.

## 14. Required acceptance tests

Tests must exercise public transition/adapter boundaries and observable effects, not merely mirror implementation functions. Use a controllable clock and fake adapters for deterministic fault injection, plus an isolated end-to-end environment with real subprocesses and a temporary Git repository. No live lane mutation is required to run this suite.

| ID | Scenario | Required result |
| --- | --- | --- |
| A01 | Doc-intake completes while spec-sheet retains its old textual blocker | Dependency state releases eligible work once; Markdown projection no longer presents the stale blocker as authoritative |
| A02 | A prerequisite completes for an explicitly human-held task | Hold persists; no dispatch |
| A03 | A prerequisite is superseded without a replacement mapping | Visible unresolved dependency; no assumed satisfaction |
| A04 | A graph edit adds a cycle or unknown prerequisite | Transaction rejected with diagnostic; prior graph remains valid |
| A05 | Two scheduler passes claim the same unit or worktree | At most one execution owner and one compatible reservation |
| A06 | A composer service name is missing | Visible configuration failure; no false started acknowledgment |
| A07 | Service manager accepts launch but worker never registers | Startup deadline fires; attempt reconciled before any replacement |
| A08 | Controller crashes after external launch and before recording acknowledgment | Existing attempt is discovered by stable identity; no second worker |
| A09 | Same result arrives repeatedly | One state transition/effect; repeat receipts receive the recorded acknowledgment |
| A10 | Same event ID arrives with different payload, or terminal results conflict | Visible rejection/quarantine; no guessed outcome |
| A11 | ACCEPT is deferred while a reviewer/merge condition blocks it, then that condition clears | Original acceptance event is retried and applied without rewriting its report |
| A12 | Already-integrated work reaches the alternate ready-close path | Required evidence is verified, task completes, and dependents are reevaluated through the same transition |
| A13 | Controller crashes after Git merge but before recording completion | Ancestry/effect reconciliation identifies the merge; no duplicate promotion or lost dependent release |
| A14 | Lowercase report, legacy behavioural token, blocked verdict, unknown token, and quoted historical ACCEPT | Known formats normalize; blocked persists; unknown/ambiguous input is visible; quoted or prefix text cannot falsely accept |
| A15 | A report is outside the old scanner locations or beyond its old 4,000-character window | Manifest identifies valid evidence, or explicit validation error appears; no silent drop |
| A16 | Cosmetic marker format differs but substantive evidence is complete | Deterministic compatibility repair; no unnecessary coding rerun; evidence requirements unchanged |
| A17 | A stale report arrives after task acceptance or from an obsolete attempt fence | Historical evidence retained; current task and ownership unchanged |
| A18 | Two workers start close together and use different sessions/backends | Each monitor row uses exact registered session identity; no copied counters |
| A19 | Local runner has two slots and cloud work is also ready | Local admission respects two-slot capacity; cloud work does not consume local inference reservations |
| A20 | Disk bytes or inodes are exhausted | Affected admission stops with one correlated incident; ready work is retained; no retry storm |
| A21 | A worker hangs while continuing to write logs | Progress alert and configured recovery occur; liveness alone does not clear the stall |
| A22 | Lease expires while the old process is still alive | Worktree is not reassigned until ownership is resolved; stale promotion is rejected |
| A23 | Browser build or seed data changes during a gate | Evidence is invalidated with exact environment reason; no acceptance of an untested revision |
| A24 | An unrelated change lands after a gate | Explicit evidence-applicability rules determine reuse or required revalidation; neither blanket invalidation nor blanket acceptance |
| A25 | Concurrent state changes or legacy import conflict | Revision checks prevent lost updates; audit records accepted and rejected changes |
| A26 | Preview, shadow, or replay mode runs against a production snapshot | No live files, processes, services, ledgers, messages, or model state are changed |
| A27 | Controller restarts with pending actions and human holds | Pending delivery resumes, holds persist, and completed effects are not repeated |
| A28 | Canary rollback occurs with active and already-completed attempts | Single ownership is preserved and no completed work is overwritten or redispatched |
| A29 | Forecast has parallel branches, unavailable resources, and a human-held node | Critical path/resource limits are represented; human-held completion remains conditional; dates match durations |
| A30 | Lane emits activity for hours without advancing a required stage | Progress alert identifies the oldest actionable stage and reason despite healthy process liveness |

Also run a fault-injection matrix at every durable boundary: before/after receipt commit, outbox commit, delivery, acknowledgment, artifact publication, merge, acceptance, and dependency release. Assert recoverability and absence of duplicate active ownership or silently lost obligations.

## 15. Implementation deliverables and completion criteria

The implementation is complete only when it includes:

1. Versioned schemas, migrations, transition rules, and an operator-readable command/API reference.
2. Controller, supervisor, adapters, structured artifact/result protocol, and generated queue views.
3. Resource discovery/configuration and admission controls that match actual execution backends.
4. Import/reconciliation tooling with an ambiguity report and preserved source snapshots.
5. The acceptance suite above, boundary fault injection, and an isolated end-to-end demonstration.
6. A reviewed cutover/rollback runbook and removal or disabling of overlapping legacy writers for the migrated scope.
7. Operational views showing pending work, exact ownership, stage waits, delivery failures, and critical-path assumptions.
8. Post-canary evidence that dependency completion and accepted results produce the expected next action without an architect manually repairing state.

Do not declare completion based on fast coder runs, populated slots, green service status, or a clean-looking queue. Acceptance requires that work moves through the full chain reliably, failures remain visible and recoverable, and the original product acceptance obligations remain intact.
