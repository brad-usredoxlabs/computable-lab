# Integrating computable-lab around the scientist's intent

Date: 2026-11-14
Status: Architectural guidance for discussion; not a binding decision or implementation task list.

**The architecture you want is already expressed in the project. The missing piece is making it an enforced contract across the whole application—and organizing delivery around proving that contract.** JOURNEY gives you much of the machinery. The next phase should make that machinery carry real scientific work from beginning to end.

This guidance follows a review of the North Star, the other `test-prompts` files, the acceptance manifest, the JOURNEY declarations and supporting contracts, and the Hermes profiles. The [deliverable-channel decision](/home/brad/git/cl-integration-2/.hermes/plans/decisions/AI-DELIVERABLE-CHANNELS-ARE-DATA-l2-20261114.md) was read in the lane-2 checkout, along with selected implementation points. This was a document and code review, not a live application test. Implementation observations describe the files inspected on this date, not a certification of the running application.

## “Seamless” means the scientist never has to reconstruct their intent

The DMEM creation journey captures this requirement. The scientist says “Add 100 µL of DMEM,” encounters a missing material, creates or identifies it, supplies its provenance, and returns to the experiment. The application remembers which plate, which wells, which amount, what remains unresolved, and what has already been accepted.

That continuity should define the product:

> A request can cross any number of application surfaces while remaining one understandable, recoverable piece of work.

The main chat in `/runs` is the persistent conversation through which that happens. The main pane presents whichever native editor, search, review, or analysis surface the work currently needs. Navigation changes what the scientist sees; it should not change what they are doing.

## 1. Make every application operation participate in the same lifecycle

The existing distinctions are sound:

| Part | Responsibility |
|---|---|
| Chat | Understand the request, explain progress, propose next steps |
| Journey | Preserve the objective, dependencies, decisions, and continuation |
| Capability | Perform a declared operation with typed inputs and outputs |
| Compiler and policy | Determine whether the proposed operation is valid and authorized |
| Surface | Let the scientist inspect, supply information, revise, or accept |
| Records and receipts | Establish what actually happened |

The integration rule should be: **human controls and AI requests reach the same underlying operations.** Clicking “Create material” and asking chat to create a material should share validation, provenance handling, persistence, and completion evidence.

Each surface needs a small, explicit agreement with the journey machinery: what context it accepts, what it can preview, what counts as completion, what it returns, and how cancellation or interruption behaves. The journey should never have to infer success from the fact that a page opened.

The [architect context](/home/brad/git/cl-integration-2/.hermes/plans/architect-context-l2.md) already says most of this. Its adoption across existing surfaces should be the organizing work now.

There is an important practical distinction here: the catalogue inspected still marks labware-definition creation, instance placement, and material creation unavailable through JOURNEY. That does **not** prove their underlying application features are absent. It shows that finishing the framework and connecting existing features to it are separate milestones.

## 2. Extend the deliverable-channel decision into a guarantee about review and effects

The decision identifies a particularly revealing failure: AI output survived underneath the interface, while the controls that explained it disappeared. The ruling reports that Accept could still write a record proposal the user could not see.

Declaring channels and requiring a treatment is the right repair. Add this invariant:

> Every effect that acceptance can commit must be represented in the reviewed proposal. Anything the interface cannot present must remain explicitly blocked.

That applies to mixed turns too. A turn might propose creating a material, placing labware, and adding events. Showing only the events is insufficient. “Unsupported channel” is useful only if the hidden effects cannot slip through acceptance.

Keep the responsibilities separate: a **capability** describes an operation; a **channel** describes an output requiring presentation; a **surface** supplies the appropriate interaction. Their declarations should connect, without turning into three competing definitions of the workflow.

This makes the universal chat genuinely universal while preserving the specialized editors already built.

## 3. Give the ongoing work durable identity beyond the conversation transcript

The transcript is useful history, but it cannot be the only place the system remembers the experiment.

For the DMEM request, the durable pending work should reference:

- The original instruction and originating project/run.
- The plate and well selection, including relevant revisions.
- The unresolved material and the decisions already made.
- Committed records and their receipts.
- The remaining proposal and the point to which the user returns.

These should reference authoritative records rather than copy scientific truth into another store. On return, the system reads current records and checks whether the parked request is still valid.

Suppose someone changes the selected plate while material ingestion is underway. The application must detect the changed context before applying anything. Suppose material creation succeeded immediately before a disconnect. Resuming should reuse that material and continue, rather than repeat creation.

The checkpoint and context-delta work is aimed at precisely this. The acceptance test should be whether the scientist can leave, reload, return, and understand the state without reconstructing it.

A simple persistent explanation would help enormously:

> “Adding DMEM to 32 wells. Material saved. Reviewing the addition.”

That explanation should come from execution state and receipts, so chat and the screen agree.

## 4. Give one owner responsibility for the complete journey

The Hermes history suggests a delivery system optimized for producing small, well-checked changes. That is useful, but someone still needs to own whether those changes compose.

The orchestrator profile itself records three days with zero item closures despite roughly 150 coder units dispatched per day. That is evidence of a coordination problem, not a shortage of implementation effort.

Retain small coding assignments, while giving an existing role explicit responsibility for the whole active journey. That owner must maintain the complete path:

> original request → proposed work → visible review → committed effects → restored context → next instruction

A component can be complete while the journey remains incomplete. Both statements should be representable without ambiguity.

The [North Star](north-star.md) browser loop is the right acceptance mechanism. Tighten its operation in three ways:

- **Classify each failure before creating work:** product defect, test-environment defect, or contradictory expectation. Each requires a different response.
- **Review coherent journeys on a frozen build.** Keep focused checks for small edits; use the browser to prove meaningful accumulated behavior.
- **Preserve the continuous experiment.** Later prompts must consume the earlier prompts’ actual state.

That last point exposes a concrete profile conflict. The reviewer says every scenario must be the thread’s first message, while the corpus explicitly requires continuity between prompts. The clean-thread rule makes sense for starting the experiment; applied literally to every scenario, it tests the wrong product.

There are other accumulated contradictions: old model-placement instructions remain after configuration changes, and the orchestrator contains both “claims expire on merge” and “a merge does not un-bank WORKS.” Consolidate these into one current operating policy, moving superseded instructions into history. Adding another paragraph to each profile will perpetuate the problem.

Sources inspected: [reviewer instructions](/home/brad/.hermes/profiles/cl-browser-reviewer/SOUL.md) and [orchestrator instructions](/home/brad/.hermes/profiles/orchestrator/SOUL.md). These are live files and may change after this review.

## 5. Keep scientific meaning in the integration contract from the beginning

The larger ambition goes beyond successfully navigating from the event editor to analysis. The application must preserve why the resulting measurement means something.

The durable chain should remain inspectable:

> project question → run and local protocol → material and treatment context → measurement → analysis → evidence supporting or challenging an assertion

The [knowledge-layer example](../docs/knowledge-layer-canonical-example.md) supplies that model. Every handoff should preserve the relevant references: the protocol substitution, material provenance, biological context, measurement conditions, and analysis revision.

Shared ontology terms help connect experiments, but they do not establish that two experiments are comparable. The context and provenance supply that distinction. Likewise, a predicted cell count must remain visibly derived from an assumption, separate from a measured count.

The current corpus exercises preparation and continuity extensively; it does not yet demonstrate the full cross-run knowledge payoff. Keep image analysis deferred as recorded, while preserving the references needed for a later demonstration: “What did these runs teach us, and which evidence supports that?”

## An acceptance inconsistency to resolve

Prompt 3’s percentages contradict its stated mixture. Using 10,000/483 µL of a suspension containing 50% trypsin, 45% DMEM, and 5% FBS, added to 100 µL DMEM, gives approximately **90.6% DMEM, 8.6% trypsin, and 0.86% FBS** in the untreated wells. The corpus expects about 82.9%, 8.6%, and 8.6%.

That requires an explicit correction to the expectation; a correct calculation should not be repeatedly “fixed” to satisfy it. This document flags the inconsistency without changing the corpus or its acceptance criteria.

## Recommended next focus

**Finish the active plate-creation journey as the reference implementation, then carry that same experiment through DMEM creation and the three creation branches.** For each operation, make its actual readiness visible: declared, executable, reviewable, recoverable, and browser-proven. Derive that view from the existing declarations and evidence.

That gives a concrete standard for integrating every remaining application: the scientist states an intention once, the system carries it across surfaces, and the resulting records preserve both what happened and what it means.
