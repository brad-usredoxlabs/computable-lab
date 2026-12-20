# Decorating plates with contextual scientific meaning

Date: 2026-11-16
Status: Design direction and phased implementation proposal
Scope: Knowledge-layer decoration of experimental groups, beginning with plates and extending to other sample representations

Implementation companion: [Journey architecture map and integration next steps](2026-11-16-journey-architecture-map-and-integration-next-steps.md). Lane 2 already contains typed ports, capability declarations, compilers, human-task contracts and checkpoint components. Use that source audit to implement this vision through the existing architecture; the phases below describe product outcomes, not a mandate to rebuild those components.

## The vision

Computable-lab is developing into an agent harness for biology labs. The scientist brings biological understanding and experimental intent. The AI helps organize context, formulate comparisons, choose and explain analyses, and connect observations to defensible interpretations. The application makes that work visible, editable, attributable, and durable.

Biologists should be able to speak in the shorthand of their experiment. CL must recover the context behind that shorthand without making the scientist fill out a database-shaped form. The founding principles describe how much the system needs to understand; they do not prescribe how much the scientist must say.

The familiar interaction remains valuable: select wells, name a group, assign a role, and see it on the plate. CL enriches that interaction with the scientific meaning behind the role. A short AI-guided journey establishes the meaning; the persistent interface lets the scientist inspect and revisit it after the conversation has moved on.

The plate should answer three questions immediately:

1. Which are my controls and experimental groups?
2. What are they controls for, in this readout?
3. Why are they my controls, and did they behave as expected?

The knowledge layer becomes visible through those answers. Scientists should not have to author context-role, assertion, and evidence records through separate forms.

## Scientific meaning

### Context creates the basis for the control

The founding ROS example makes the central point: the chemical alone does not establish a biological positive control. The relevant cells, medium, state, perturbation, timing, and detection arrangement supply the context in which an expected response is meaningful.

A control designation combines that context with a purpose. It identifies what this experimental condition is intended to establish for a particular measurement or interpretation.

Preserve three distinct things:

| Aspect | Scientific question |
|---|---|
| Intended role | What am I using this condition to check? |
| Justification and expectation | Why should it serve that purpose, and what response do I expect? |
| Observed performance | What happened in this run, and how does it bear on that expectation? |

Assigning a role does not establish that the control worked. A failed control remains the intended control, with its failure recorded. A control's success also has a limited scope: the explanation must state what it establishes, rather than treating it as validation of every interpretation of the experiment.

Expected behavior is explicit. Do not make the word “positive” automatically mean an increase in every metric. The relevant readout and scientific purpose determine the expected response and any comparison or acceptance criterion.

### Roles are scoped to readouts

A group has a stable experimental identity, such as its treatment and sample membership. Its role is relative to the question and readout being considered.

Using the discussion's illustrative setup, the same plate might have:

- ROS measured through a far-red signal.
- Mitochondrial morphology evaluated from a TRITC image channel.

A group designated as a positive control for the ROS readout does not automatically become a positive control for mitochondrial morphology. It might be an experimental condition there, have another role, or have no role assigned.

Distinguish the instrument channel from the scientific readout. A channel captures a signal. Labeling, processing, and analysis determine what that signal contributes to a readout. One channel can support several readouts, and one readout can depend on several channels. The UI must not assume a permanent one-channel-to-one-biological-question mapping.

Lead with biological meaning and show channel information alongside it: **ROS · Far red** or **Mitochondrial morphology · TRITC**. Preserve instrument settings and analysis definitions in the underlying measurement and analysis records.

### Expectations and observations retain their history

Keep the expected response visible beside the observed result. Record whether an expectation was established before or after the data were inspected. A retrospective interpretation is useful, but it must not silently become a prospective prediction.

Bind an interpretation to the relevant context at the relevant time and to the measurement and analysis versions used. Later edits to the run, group membership, or analysis must not silently rewrite the basis of an earlier conclusion.

## The biologist's interface

### A clean scientific surface

Keep the current scientific object prominent: the plate and its groups during setup, or the relevant observations during analysis. Reveal task-specific controls when useful. Preserve easy direct selection, adjustment, undo, and acceptance; avoid making conversation the only way to perform routine work.

Three levels of detail are sufficient:

| Level | Visible content |
|---|---|
| On the plate | Stable group names, membership, and concise role markings for the active readout |
| Selected group | What it controls for, why, expected response, and observed performance when available |
| On demand | Recipe, history, provenance, assumptions, supporting evidence, instrument configuration, and analysis details |

The middle level is the essential addition to the traditional plate-reader interface. It exposes experimental reasoning without exposing the database structure.

### Readout focus

Make the active readout unmistakable. Switching readouts preserves well positions and group membership while changing role decorations, expectations, and explanations. A group without a role in the selected readout is shown as unassigned for that readout; the application must not copy a role from another channel to fill the gap.

For a selected group, an illustrative ROS view is:

> **Rotenone-treated cells**
> **Positive control for ROS · Far red**
> Expected: higher CellROX signal than the vehicle group.
> Why this control? · Adjust

Switching to morphology might show:

> **Rotenone-treated cells**
> **Mitochondrial morphology · TRITC**
> No control role assigned for this readout.

These are examples of presentation, not observations from the linked run or universal biological rules.

Applying a role to several readouts is an explicit, reviewable choice. A compact group-by-readout matrix can provide an overview when needed; ordinary work should remain understandable with one readout in focus. Use text and symbols as well as color, and keep treatment identity distinguishable from readout-specific role.

### After data arrive

The same selected-group explanation gains an observed comparison and a relevant plot or metric. Useful summaries include “Expected response observed,” “Expected response not observed,” and “Cannot assess yet.” Each summary must be backed by the declared analysis or reviewed interpretation that produced it.

Show applicable uncertainty, QC limitations, and the reason for an inconclusive assessment. A parser succeeding does not mean the scientific control passed. The intended role, expected response, and observed performance remain separately inspectable.

## A brief journey in the current view

The entry point can be a natural-language request, a contextual action on selected wells, or a global “What do you want to do?” entry point. All routes should use the same underlying capability and carry the active run, selection, readout, and time context.

Typical interaction:

1. The scientist selects a group and says, “These are my ROS positive controls,” or chooses the familiar positive-control action.
2. CL gathers the group's recorded contents, treatment history, shared experimental context, readout, and plausible comparison groups.
3. The AI proposes the contextual meaning. The deterministic compiler resolves and checks the proposal before it appears as an actionable preview.
4. The plate previews the role, and a compact explanation appears in place. If a consequential ambiguity remains, ask one focused scientific question and highlight the relevant choices.
5. The scientist accepts, adjusts directly, or revises conversationally. Revised proposals are recompiled. Acceptance commits exactly the reviewed meaning through the governed operation.
6. The scientist continues the original task. The accepted explanation remains available from the plate.

The journey's length depends on what is unresolved. With sufficient context, it is one proposal and one acceptance. With two plausible vehicle groups, it asks “Which vehicle group?” With ambiguous readout scope, it asks which readout. It never requires a fixed tour through a sequence of forms.

The existing creation journey establishes the useful detour-and-return pattern: a request to add DMEM can resolve a missing material and then resume at the original selection. Control designation should use that same continuity. Navigate elsewhere only when the missing operation needs a substantive existing surface, such as material ingestion. Preserve selection, pending intent, and unsaved work across the detour. Cancellation must leave the original work intact.

## Handling what is obvious to the biologist

The scientist will rarely say “these wells contain living cells in culture medium” while identifying controls in a cell-culture experiment. CL should use the experiment's existing context before asking for information.

| Available basis | Expected behavior |
|---|---|
| Recorded contents and events | Retrieve and reuse them; do not ask for duplicate entry. |
| Shared recipe, protocol, or experimental context | Reuse within its documented scope and preserve its origin. Distinguish planned conditions from recorded execution. |
| Plausible but unverified biological state | Represent it as an assumption or expectation, without claiming an observation. |
| Missing fact that changes the role, comparison, or interpretation | Ask a focused question or expose the unresolved limitation. |

Do not infer exact cell identity, dose, medium formulation, viability, or instrument configuration from the broad phrase “cell-culture experiment.” Equally, do not interrogate the scientist about every biological prerequisite whenever a control is assigned.

Surface a gap when resolving it changes the current decision. Keep other limitations inspectable. An incomplete record can still preserve what happened; operations that rely on missing information must explain the dependency rather than manufacture a fact.

Conversational understanding is working context. If a scientist supplies a consequential fact in chat, show how it will enter the experimental record with attribution and scope. A fact must not exist only in chat while downstream operations silently depend on it.

## Ownership of meaning and existing records

Use the existing knowledge layer as the starting point. These schema mechanisms exist; their presence does not prove the proposed end-to-end behavior is implemented.

| Existing mechanism | Responsibility in this design |
|---|---|
| Group or subject references | Which wells or samples are being discussed |
| `context` | Subject state at a time, including contents, provenance, and gaps |
| `measurement-context` and readout definitions | How the relevant signals are acquired and identified |
| `context-role` | Reusable role meaning and declared prerequisites or expectations |
| `assertion` | The contextual statement, role bindings, and relationship to evidence |
| `well-role-assignment` | Existing subject-to-measurement role binding and bridge to knowledge records |
| `evidence` | Sources supporting, refuting, or inconclusively assessing a statement |
| Analysis revision, run, and artifacts | Reproducible transformations and outputs used in the assessment |

Before implementation, establish a single ownership contract across role assignments and assertion role bindings. The current schemas overlap; the implementation must define how they refer to one another and update consistently. UI labels and explanatory summaries must be projections of that contract, not an independent store of scientific meaning.

A single reviewed operation may create or connect several records. The scientist reviews one meaningful action; the application handles the record bundle and prevents partial failure from leaving contradictory meaning.

Keep role definitions, prerequisites, vocabulary, applicability, and interpretation rules in declarative data. Code resolves, checks, and renders those declarations. Use the existing resolver for terms rather than adding another vocabulary authority.

Prerequisite evaluation needs an honest distinction between satisfied, contradicted, and unknown or not evaluated. Presence of a chemical alone cannot certify the complete biological context described in the founding principles. Unsupported predicates must never display as successful verification.

The AI can propose an explanation and analysis. It does not invent missing instruments, channels, experimental observations, or scientific success. Opening a view must not create experimental records. Acceptance must recheck relevant source versions so a stale proposal cannot silently attach to changed wells or context.

## Relationship to the current interface

The November 16 lane-2 survey documents disconnected Biology, Readouts, Results, and Evidence panels, important work below permanent plate panes, and a Biology view that creates an artificial measurement context. Those findings motivate consolidation, but are a dated observation of that lane rather than a universal statement about every current route.

The run workspace inspected during this discussion already places a deck beside persistent AI chat. It also exposes protocol selection, platform and tool choices, tip state, and deck placement before the scientist has expressed an experimental task. The direction is to reveal those capabilities when relevant while keeping the scientific object and current intention legible.

Do not add another Knowledge mode or a second plate editor to implement this vision. Extend the existing run workspace and analysis surfaces. Expectations, role explanations, and evidence should remain connected to the selected subject and readout instead of becoming separate destinations the scientist must reconcile.

A global intent entry point is compatible with this design, but is not a prerequisite for the first slice. Contextual actions and the existing AI panel can exercise the same journey first. A broader redesign of navigation, ingestion, or instrument setup should not be bundled into this work.

## Phased delivery

### Phase 1 — Establish one coherent meaning contract

Trace current role-assignment writes, context derivation, assertion creation, evidence links, and their consumers in the target worktree. Inspect actual records as well as schemas. Identify which portions work and which remain specified only.

Define the authoritative bindings for subject, context at time, role, readout, comparison or criterion, expectation, and provenance. Specify the record bundle, source-version checks, and recovery behavior. Address schema, lint, and UI declarations before component changes. Identify obsolete auto-generation paths that would create a second authority.

Exit condition: one concrete ROS example and one same-group/different-readout example have unambiguous record mappings, with unsupported capabilities identified rather than assumed.

### Phase 2 — Make existing meaning visible on the plate

Add clear readout focus and a compact explanation for a selected group. Render available records faithfully, including unassigned roles and unresolved context. Preserve stable group identity while switching readouts. Avoid introducing new scientific writes simply to populate the display.

Exit condition: the scientist can see which groups serve which roles and inspect the recorded basis without opening a chain of forms.

### Phase 3 — Add the in-place designation journey

Connect selection and conversational intent to the same compiled proposal. Reuse recorded context, ask focused questions only for consequential ambiguity, preview on the plate, and support accept, reject, and revise. Use an existing creation journey only when a prerequisite genuinely needs it, then resume the original task.

Exit condition: a well-supported control designation takes one review; ambiguous designations resolve without losing the plate or the scientist's work. Reloading displays the accepted meaning from records without requiring chat history.

### Phase 4 — Connect expectations to real observations

Use a real run and instrument artifact. Attach measurements, execute a declared analysis, and connect its outputs to the relevant contextual assertion. Present the expected and observed response together. Preserve failures and inconclusive assessments with their reasons and provenance.

Exit condition: a scientist can follow one control from its intended purpose through actual data and analysis to a reviewed assessment, without losing the original expectation.

### Phase 5 — Extend and simplify

Support multi-readout overview and other sample representations through the same semantic operation. A GC reference injection should expose its method-specific purpose and chromatogram evidence without requiring a fictitious plate or biological prerequisites that do not apply.

Remove superseded controls and duplicate write paths as the replacement is proven. Evaluate whether global intent entry materially improves access to the established capabilities.

## Verification scenarios

Implementation acceptance requires repeatable Playwright coverage of changed UI behavior, alongside meaningful schema and operation checks. This document itself makes no product changes.

- A recorded culture setup supplies cells and medium without duplicate questions.
- An unresolved material prerequisite takes the existing creation detour and returns to the original wells and request; cancellation preserves prior work.
- A role proposal with sufficient context requires no navigation away from the plate.
- Two plausible comparison groups cause a focused choice rather than an invented baseline.
- Switching from ROS to morphology preserves group membership and does not copy the ROS role.
- A readout using several channels, or several readouts sharing a channel, retains the correct scope.
- A chemical-presence check does not certify unobserved biological viability or machinery function.
- Missing or unsupported prerequisite checks remain visibly unevaluated.
- Opening the view creates no lab records; rejecting a preview creates none of its proposed records.
- Direct edits and conversational revisions produce the same governed meaning; stale source changes require a refreshed review.
- Reloading reconstructs accepted decoration and explanations independently of the chat transcript.
- Control failure preserves the intended role and original expectation. Parser success alone cannot mark a control successful.
- A post-data expectation is distinguishable from a prospective one, and a later analysis revision does not silently replace an earlier assessment's basis.
- A non-plate sample can carry the same kind of contextual role without being represented as a well.

## Sources and implementation anchors

- [Foundational principles](../../specifications/computable-lab-principles.md), especially context, the ROS positive-control example, and declarative page invocation.
- [Creation journey](../../test-prompts/creation-journey.md), especially prerequisite resolution and return to the original task.
- [Architecture of record](../../specifications/architecture-of-record.md) and [AI drafting and native UI projection](../../specifications/ai-drafting-and-ui-projection.md). Verify shipped behavior in the target worktree before relying on implementation claims.
- [Knowledge-layer example](../../docs/knowledge-layer-canonical-example.md). Useful record relationships; its simplified chemical-presence prerequisites must not substitute for the richer contextual reasoning above.
- [Context schema](../../schema/core/context.schema.yaml), [context-role schema](../../schema/knowledge/context-role.schema.yaml), [assertion schema](../../schema/knowledge/assertion.schema.yaml), [evidence schema](../../schema/knowledge/evidence.schema.yaml), and [well-role-assignment schema](../../schema/lab/well-role-assignment.schema.yaml).
- Local survey packet: `~/.hermes/cl/lanes/2/reports/event-editor-results-survey-20261116/`, including `SUMMARY.md`, screenshots, and DOM digests.
- Run workspace inspected during discussion: `http://computable:5193/runs/RUN-2026-11-16-run-n71u?ws=run%3ARUN-2026-11-16-run-n71u&wsa=run%3ARUN-2026-11-16-run-n71u`.
