# Coding oversight for fast and reliable delivery

Proposed operating policy for the computable-lab Hermes workers.

## The operating principle

Let workers implement and integrate useful changes quickly. Apply independent review where a mistake would be expensive, and use browser acceptance to judge complete user journeys at meaningful milestones. Keep completion claims tied to what was actually demonstrated.

The objective is working software delivered per day. Busy workers, large numbers of commits, polished reports, and high closure counts are supporting signals at best. Oversight earns its place when it prevents a consequential error, resolves uncertainty, or verifies a real user outcome. Otherwise, it should become an automated check, run asynchronously, or be removed.

This policy complements the [Hermes worker coordination specification](hermes-worker-coordination-spec.md). That specification defines reliable scheduling and communication. This policy defines how much checking each piece of work needs. Adoption changes the review workflow; existing human holds and product acceptance criteria remain binding.

## Separate permission to proceed from acceptance of the result

Workers need permission to continue before an entire feature is accepted. A useful implementation can be integrated while a larger journey is still awaiting browser verification. That is normal progress, provided its status is honest and unfinished behavior is contained.

Track these milestones separately:

| Milestone | What it proves | What may happen next |
| --- | --- | --- |
| Contract ready | Required inputs, outputs, ownership, and relevant behavior are sufficiently defined | Independent pieces and consumers may be prepared against the contract |
| Implemented | A bounded change exists and its required focused checks pass | Review or integration may proceed according to its risk |
| Integrated | The intended change is on the shared branch and required integration checks pass | Compatible dependent implementation may use it |
| Accepted | All required obligations for the feature are satisfied, including browser evidence where applicable | The feature may be represented as complete |

An accepted unit does not imply an accepted parent feature. A successful merge does not imply a successful user journey. A browser test does not certify backend invariants it never exercises.

Each dependency should require the milestone it actually needs. A consumer that needs an integrated API should not wait for unrelated visual work on the API owner's larger feature. Conversely, a dependency requiring verified behavior must not be silently downgraded to “the code exists.” The architect defines that distinction when establishing the contract; the scheduler applies it mechanically.

## Scale oversight to the consequence of a mistake

Classify work by behavior and impact, not line count. A one-line authorization change may need more review than a large mechanical rename. Assign the review tier in the brief so workers know the requirements before starting. Reclassify if the actual diff expands the risk.

| Tier | Typical changes | Before integration | Independent oversight |
| --- | --- | --- | --- |
| Routine and reversible | Copy, layout, a local display fix, a mechanical refactor with established coverage, documentation | Relevant automated checks and a bounded diff; no meaningful regression introduced | No mandatory separate AI review of every unit; sample integrated changes and inspect them during the relevant journey review |
| Normal feature work | A new UI interaction, an established API extension, a reversible workflow step within an agreed contract | Focused behavioral tests, relevant type/build checks, and required shared-interface checks | Review the cohesive feature or a consequential boundary; preparation may overlap coding and independent work may continue |
| Consequential changes | Authorization, destructive operations, persistent schema migrations, provenance, scientific assumptions, externally visible contracts, or writes affecting valuable data | Independent review of the relevant implementation, meaningful failure-path tests, and a recovery or containment plan | Required before affected behavior becomes active; irreversible actions also retain their existing authorization requirements |
| Coordination infrastructure | Task identity, dispatch, leases, acceptance, merge automation, resource admission, and state transitions | Contract tests, negative cases, restart/failure tests, and an isolated canary plan | Independent review before enabling effects on the live fleet |

For normal feature work, the brief must name whether the independent review is needed before merge, before enabling the feature, or at the journey milestone. This is a concrete decision about containment, not an open-ended permission to “review later.” Unreviewed behavior may be integrated only when existing users and data are protected by an effective feature boundary or equivalent isolation. A flag counts as containment only if the affected path is actually inaccessible while disabled.

Use broader review when changes interact across boundaries. Do not send every tiny unit through the same complete adversarial ceremony. After the required reviews and checks pass, additional review needs a specific unresolved risk or new change.

## Give coders a small executable assignment

A useful brief contains six things:

1. The behavior to change and why it matters.
2. The owned scope, prohibited scope, and interfaces that must remain compatible.
3. Enough verified anchors to start without repeating discovery.
4. The acceptance examples and exact focused verification commands.
5. The dependency milestone and review tier.
6. Where to publish the commit, result, and any blocker.

Keep briefs short enough to act on. Stable policies belong in versioned shared instructions, not repeated historical narratives pasted into every assignment. The controller should attach task identity, worktree, backend, and output locations automatically.

Prefer a cohesive behavioral slice over an arbitrary file or line quota. The unit should be small enough to inspect and recover, but large enough to produce useful behavior. Splitting one simple change into separate implementation, marker correction, report correction, and report-review tasks is avoidable coordination work.

Coders resolve reversible implementation details within scope. They escalate changes to scientific meaning, acceptance, ownership, destructive behavior, or shared contracts. A worker encountering a genuine boundary should state the exact decision needed and continue independent authorized work where possible.

## Keep focused checks and remove ritual checking

Run tests that could detect a meaningful mistake in the change. Reuse established coverage where it proves the intended behavior. Add regression tests for actual defects and new behavior that requires protection. Do not require new tests for every reversible copy or documentation edit, or tests that merely restate the implementation.

For behavior that writes state, a useful check often includes the successful effect, rejection without an unintended write, and an important boundary case. For a pure display fix, a focused component check or inspection in the next journey gate may be sufficient. Select checks because of the failure they can catch.

Mutation testing is appropriate when a disputed assertion may be vacuous or an important invariant lacks a trustworthy witness. It is not a mandatory ceremony for every unit. Similarly, full-suite runs should happen at relevant integration milestones or when the change's reach justifies them; repeating an unchanged full suite after a report edit adds little evidence.

Record pre-existing failures against a known baseline. A failure introduced by the change blocks the relevant merge or activation. An unrelated established failure should remain visible with an owner, without automatically halting all development. If the baseline is too unreliable to distinguish a new regression, obtain a narrower reliable check or repair the relevant test infrastructure before claiming that obligation is satisfied.

## Review a concrete question and a defined revision

Every review must state what it is deciding, which revision it covers, and which criteria apply. The reviewer should inspect the actual diff and relevant interfaces, reproduce the checks that matter, and report findings with a reproducible example or precise reasoning.

Use these dispositions:

| Disposition | Meaning | Effect on progress |
| --- | --- | --- |
| Required correction | A specified behavior is wrong, a consequential invariant is unproven, or the change violates an agreed boundary | Blocks the affected merge or activation until corrected or explicitly resolved by the responsible authority |
| Missing acceptance evidence | The required outcome has not yet been demonstrated | Blocks that acceptance claim; compatible implementation may continue where dependencies allow |
| Improvement or cosmetic issue | A useful refinement that does not invalidate the required outcome | Record proportionately; do not hold unrelated work or invent another blocking review cycle |
| Outside this assignment | A broader issue not introduced by or necessary to accept this change | Route to the owner with impact and evidence; block only if it actually prevents the current outcome |

Reviewers must not expand requirements through stylistic preference. When a real omission is discovered in the acceptance contract, the architect makes an explicit scope decision instead of leaving the coder to guess.

After a correction, review the changed portion and any behavior it can affect. Reuse evidence that remains applicable. Do not restart an entire review merely because a report changed. Conversely, an old ACCEPT cannot cover a new implementation simply because the branch name is unchanged.

After two correction attempts fail for the same reason without new evidence, stop repeating the same loop. The owner must clarify the contract, improve the verification method, narrow the assignment, or diagnose the environmental issue. That escalation does not authorize declaring the unresolved work accepted.

## Integrate promptly and preserve a usable shared build

Integration is a normal part of delivery. A compatible change that meets its merge requirements should be integrated promptly, with the promotion and verification recorded. Accepted work should not sit for hours waiting for an AI to notice a branch.

Keep branches short-lived and the shared integration build usable. Serialize merges to the same target, run checks appropriate to the combined change, and isolate unfinished behavior when necessary. Preserve code and evidence before recovering an interrupted worker. Treat a merge conflict as a bounded integration task with an owner and a priority based on what it blocks.

Prioritize removing integration bottlenecks that release several dependents. Fill remaining capacity with independent work. Limit simultaneous work against the same interface or browser environment; maximizing the number of active workers is not useful if they repeatedly invalidate one another's work.

The integration controller may promote only explicitly identified revisions with the required merge disposition. A review of one unit must never authorize merging every branch whose name resembles its parent task. Verify state changes before recording success.

## Use browser review at useful journey milestones

Run a browser check as soon as the first coherent path is usable. Then run milestone gates when meaningful behavior changes accumulate, and perform final acceptance before declaring the journey complete. This provides early feedback without making every local edit wait for a full browser cycle.

For a laboratory workflow, a milestone might be:

> Create an anchored material, receive inventory into a vessel, select that inventory in a protocol, and verify that the resulting records and provenance survive reload.

That gate tests how the pieces work together. It should include the relevant refusal, correction, persistence, and user-visible failure behavior, not only a screenshot of the successful screen.

The gate runs on a stable identified build with controlled seed data. Other workers may continue in their own worktrees while it runs. They must not replace the served build or reset its data underneath the reviewer.

Batch the gate's findings into targeted correction units and rerun the affected legs after integration. Repeat the whole journey when a shared change could invalidate it. Establish evidence applicability explicitly; do not choose between always rerunning everything and assuming every old result still applies.

Waiting until the entire backlog is implemented for the first browser check is too late. A wrong shared assumption can spread through many units. Checking the first usable journey and subsequent meaningful milestones catches those mistakes while allowing most implementation to proceed continuously.

## Automate bookkeeping and keep acceptance strict

The launcher and controller should generate the execution receipt: task and unit IDs, attempt ID, resolved backend, code revision, verification results, artifact locations, and exit outcome. A short human-readable summary should explain the behavior changed and any remaining obligation.

The coder should not spend another session formatting a marker that the launcher can generate. The reviewer should not demand a new coding run to repair a filename or an unambiguous report link. Repair mechanical evidence defects deterministically where possible, preserving the original record.

Substantive evidence is different. A missing browser run, an unexecuted required test, or an unsupported claim is an outstanding obligation. It cannot be repaired by improving the report's wording.

The controller owns completion transitions. It must resolve identities explicitly, check the review's scope and revision, verify required obligations, and confirm the status write before publishing a closure event. Invalid or ambiguous messages remain visible and unresolved. A unit acceptance is recorded as a unit acceptance.

Apply stronger testing to this coordination machinery than to a routine local UI adjustment. A small controller error can falsely close many tasks, dispatch duplicate workers, or lose results across the entire fleet. Its negative cases and recovery behavior are part of the feature, not optional hardening.

## Make blocking decisions precise

A blocker must name the affected action, evidence, owner, and condition that releases it. Avoid “blocked pending review” when the actual situation is “this endpoint may merge after authorization review; UI work against its approved contract can continue.”

| Situation | Default decision |
| --- | --- |
| A focused check exposes a new behavioral regression | Correct it before integrating or activating the affected path |
| A required consequential review is incomplete | Hold the affected merge or activation; continue independent work |
| Browser acceptance is pending for a contained feature | Keep the feature unaccepted; continue compatible implementation and integration |
| A report has a cosmetic or mechanically repairable defect | Repair it automatically or asynchronously; preserve valid substantive evidence |
| A dependency's required milestone is satisfied | Release eligible dependents immediately |
| A test fails only because shared infrastructure is unhealthy | Repair or isolate the infrastructure; retain the work and do not misclassify it as a product fix |
| The task is explicitly held by Brad | Preserve the hold until he releases it |
| A reviewer proposes a new requirement | Obtain an explicit scope decision; do not silently add it to the coder's obligations |
| A message says ACCEPT but its identity, scope, or revision is ambiguous | Reject the completion claim visibly and reconcile it |

Human review should be reserved for genuine intent, scope, and consequential authorization decisions. Routine process transitions should not wait for a human or an architect session.

## Measure whether oversight improves delivery

Measure elapsed time to an accepted user outcome, and separate implementation time from waiting for dispatch, review, integration, and browser acceptance. Count planned implementation units separately from functional corrections, evidence repair, and infrastructure recovery.

The operational view should show:

- Accepted journeys or comparable completed features over time.
- Age of ready work, accepted-but-unintegrated work, and pending browser gates.
- Rework attributable to missed defects, ambiguous specifications, and unreliable coordination.
- Time spent on required review versus avoidable report and status repair.
- Escaped defects and reopened outcomes, alongside delivery speed.
- The current critical path and the exact conditions delaying it.

Do not set a universal rule such as “review must take less than ten percent of coding time.” Fast AI coding can make a useful review take longer than the implementation, and consequential changes deserve that attention. Instead, investigate repeated waits or review cycles that produce no new evidence and do not reduce a concrete risk.

Time limits are escalation triggers, not automatic passes. A missed review deadline should cause reassignment, diagnosis, or capacity adjustment. It must not turn an unreviewed change into an accepted one.

Assess a policy change over comparable work using both delivery and quality measures. An increase in closed-item counts is not improvement if acceptance became weaker. More browser failures found early can be useful feedback rather than evidence that the faster workflow failed.

## Apply the policy to one journey first

Start with one coherent lane-2 journey that has enough implemented pieces to exercise soon. Identify the remaining outcomes, assign risk tiers, and state which dependency milestones allow each unit to proceed. Choose a stable browser milestone and its required evidence before dispatch.

Let coders finish bounded slices, integrate changes that meet their merge requirements, and run the first browser gate as soon as the path exists. Review consequential boundaries independently. Convert findings into focused fixes and verify the affected behavior. Keep unrelated authorized work moving throughout.

After the pilot, compare stage waits, unnecessary reruns, accepted outcomes, and escaped defects. Expand the policy when the improvement is demonstrated. Avoid adding another layer of permanent approvals to adopt a workflow whose purpose is to eliminate unnecessary approvals.

The working rule for every role is: **keep useful implementation moving, make important checks specific, and claim completion only at the level the evidence supports.**
