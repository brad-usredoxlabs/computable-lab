# Framework and GC Component Completion Plan

**Status:** Stages 1–5 implemented and qualified for the declared GC and sequence transition campaigns. **Baseline:** `633199e77`, 2026-11-26. This plan adds five new delivery stages after the original GC Analysis stages A–E. Stage 1's scope and verification are recorded in [its implementation receipt](framework-gc-stage-1-20261126.md); it adds no navigation command or scientific writer.

Complete the shared discovery and transition mechanism, migrate GC Standard Review to the modern component contract, and qualify the complete multi-sample GC Analysis workflow. A scientist must be able to save a standard, ask to compare multiple samples, and continue in GC Analysis with that exact standard version and the original conversation retained.

## Current gaps

| Area | Current implementation | Required completion |
|---|---|---|
| Shared discovery | Stages 1–2 expose declared destinations, native readiness and shared transitions | Adopt declarations across remaining components |
| Shared navigation | The shared transition command and AI/manual controls retain exact saved inputs and both forms | Complete remaining component adoption and whole-journey qualification |
| Completion context | Stage 1 separates pending proposals, verified reusable outputs, execution, freshness and workflow position, retaining them in AI projection | Continue component-specific adoption; historical viewed position remains unknown until a view owner supplies it |
| GC Standard Review | Qualified `native-ai-v1` owner with scientist-requested identity changes and a versioned GC Analysis handoff | Stage 5 release campaign and shared gate enforcement are qualified |
| GC Analysis | Independent and producer entry, mixed-source collections, all six boards, matching/matrices, source-pinned reports/exports and historical inspection are qualified in Stage 4 fixtures | Stage 5 live release campaign and configured-model smoke are qualified |
| Qualification | Installation and declared component suites can pass while a user journey remains broken | Enforced explicit transition coverage and retained end-to-end evidence; rerun after declared dependencies change |

The reported case already contains a versioned annotated standard under the accepted identification receipt's `completion`. `review: null` means there is no pending proposal. It does not establish that the standard is unfinished. Existing standards must be reused after native verification rather than republished to repair navigation.

The implementation starting points at this baseline are:

- [Catalogue grounding](../server/src/ai/componentCatalogueGrounding.ts) filters discovery to the active component. [Native dialogue](../server/src/ai/nativeDialogue.ts) binds proposals to its current owner.
- [GC task context](../server/src/agent-runtime/GcTaskService.ts) exposes fields, pending review and execution, while accepted completion remains in the stored receipts. The shared context and its model projection must preserve the verified output.
- [Legacy chat instructions](../config/agent/chat-task.yaml), [surface descriptions](../schema/registry/surfaces/surfaces.yaml), the [GC journey declaration](../config/journey/presentation/gc-review.yaml) and [review controls](../app/src/run/gc/GcIntegrationReview.tsx) need to agree on the modern multi-sample destination.
- [GC Analysis entry](../app/src/run/gc/GcAnalysisPage.tsx) and [adapter declarations](../config/agent/interaction-adapters.yaml) already provide consumer behavior to reuse. Qualification must cover the transition into that owner as well as its local operations.

## Decisions that apply throughout

- Reuse the existing controller, component catalogue, workspace compiler, native owners, FormDraftService, permissions and runners. Shared AI code must remain independent of GC operation names.
- A view-only milestone change and a transition to a new active owner are different commands. Both preserve scientific records; owner transitions may update durable task metadata.
- Discovery establishes installation. The native owners establish input readiness, access and scientific compatibility. Opening a destination grants no scientific acceptance or execution authority.
- The accepted annotated standard is GC Standard Review's reusable output. GC Analysis consumes its exact revision. A new published standard version never silently replaces a selected version.
- A producer may have reusable accepted output while its editing interaction remains open. A transition must retain that output and unfinished edits without fabricating completion of the whole task.
- The default percentage remains `100 × compound area / sum of selected compound areas within that sample`. The optional standard column is labelled as a reference. Calibration is a separate operation with its own actual inputs.
- Preserve the existing GC work in progress, bookmarked routes, native receipts, historical records and integration engine choices. Engine changes are outside this plan unless a demonstrated defect prevents the declared workflow.

## Stage 1 Shared discovery and completion contracts

**Implemented:** versioned continuation declarations, native output/entry inspectors, authoritative lifecycle context, bounded adjacent discovery and read-only detail inspection. Generic and GC fixtures qualify this stage independently of the controller transition still planned in Stage 2. See the implementation receipt for exact scope and checks.

Define and implement versioned declarations for allowed component transitions, typed output-to-input bindings, destination entry requirements and native readiness inspection. Reuse existing port and composition contracts where they already express these facts. A component with no follow-on operation declares that boundary explicitly.

Extend current native context and its model projection to distinguish pending proposal identity, accepted reusable outputs and their receipts/revisions, scientific completion, execution, source freshness, and current/viewed workflow position. Normalize combined save-and-finish results and standalone completion results to the same reusable output contract. Availability must be derived from verified native facts, including accepted outputs in an open producer interaction.

Expose the current component plus compact metadata for its declared adjacent destinations. Keep operation details and scientific evidence available through bounded read tools. Do not include every component, sample trace or historical receipt in every prompt. Validate declarations and source access; report unavailable destinations with applicable recovery rather than hiding them or inventing readiness.

**Primary areas:** interaction/discovery and native-context schemas, `InteractionAdapters`, `InteractionController`, `ComponentCatalogue`, `componentCatalogueGrounding`, native dialogue context and qualification contracts.

**Acceptance:** a generic producer/consumer fixture proves that the AI receives a declared destination and verified saved output while pending review is null. Missing, stale, forbidden and incompatible outputs remain distinguishable. Discovery and readiness inspection perform no scientific writes or execution. An unchanged source context produces the same warm and ordinary prompt grounding.

## Stage 2 Shared component transitions

**Implemented:** one controller-owned AI/manual transition, frozen native inputs, retained producer/consumer forms, read-only input inspection, return and duplicate/restart recovery. GC Review → GC Analysis and Sequence Library → DNA Alignment exercise the same command. See [the Stage 2 receipt](framework-gc-stage-2-20261126.md) for test scope and remaining component/journey work.

Implement a shared schema-bound transition proposal and controller command using the existing navigation, composition and native-start seams. The model chooses only declared destination/transition identities; the server resolves routes and exact source bindings. The same path powers a manual next-step control, so manual and AI entry cannot diverge.

Flush working edits before capturing a transition's revision. Separate inspection of another board from changing the active native owner. Preserve the originating conversation, task, producer action and accepted evidence. Retain pending producer edits; require an explicit save, reject, defer or supported use of a clearly identified saved version where the native lifecycle needs a decision. An explicit new objective may create a new task through the existing lifecycle while retaining its source provenance.

Native admission rechecks actor, installation, source receipt, revisions, access and consumer relationships. Duplicate clicks, reload and a lost transition response restore the same consumer action. Opening never integrates, confirms identities, publishes a standard or discards pending work. Historical inspection must not reclaim the active owner, and Return to current work must restore the pending form.

**Primary areas:** controller/runtime commands, task projection, native dialogue envelope and dispatch, workspace/composition integration, journey presentation and shared client navigation. Reuse domain source validators; do not add a GC branch to the shared AI loop or create a second scientific writer.

**Acceptance:** generic fixtures and a non-GC producer/consumer pair prove transitions, independent entry and return-to-producer behavior. Cover an open producer with valid accepted output, unsaved edits, unavailable consumers, competing devices, permission revocation, duplicate submission and restart. Source-store and runner assertions prove that navigation itself performs no scientific work.

## Stage 3 Modern GC Standard Review

**Implemented:** component-local native proposal schemas/instructions, source-bound intake and evidence inspection, explicit identity-state/window changes, preserved scientific evidence, group support, saved-version history and multi-sample continuation. The legacy override and admission exception are removed after qualification. See [the Stage 3 receipt](framework-gc-stage-3-20261126.md) for tested scope and remaining Stage 4–5 work.

Enroll `gc-review` in `native-ai-v1` with complete operation schemas, component-local instructions, source-bound inspection, recovery and qualification. Remove its legacy admission exception and central chat-policy override only after the replacement path passes. Retain existing standalone and conversation-owned routes and native scientific owners.

Publish completion and its exact annotated-standard reference from native records and accepted receipts. Both `identify-gc-standard` with completion and `finish-gc-review` must expose the same verified reusable output. Reopening the reported historical task must discover its existing completed standard without publishing another version. A legacy completion that never produced an annotated standard needs an explicit publication review.

Cover manual and AI-supported assignment, structural-name formatting, clearing, scientist-requested status changes, unavailable components, declared co-eluting groups and RT windows. Preserve declared mapping assumptions and compound identity when changing labels. Saving an explicit confirmation records the scientist's decision; it does not invent independent identity, calibration or experimental evidence. Retain the corrected change summary and one-click save behavior, with no temporary acceptance popup during an already authorized save.

Declare and render **Compare multiple samples** using Stage 2's transition. It consumes the verified annotated-standard version and opens GC Analysis in the original task. Keep the existing quick single-sample preview clearly identified by its scope, so it cannot masquerade as the multi-sample destination. Update discovery descriptions, prompts, journey facts and labels together.

**Primary areas:** `GcTaskService`, GC completion/output binding, GC proposal schemas and declarations, `GcReviewPage`, `GcIntegrationReview`, GC journey facts and boards.

**Acceptance:** a cloned fixture of the reported task with 36 accepted identities and `review: null` is ready to continue. The sentence “I saved the standard. Now I want to compare multiple samples!” has a valid declared transition. Acceptance/manual continuation opens GC Analysis with the same task and frozen standard revision, with no new publication or integration. AI and manual confirmation, rejection, save/re-finish, reload and old bookmarks retain the correct statuses and evidence. Run component qualification before removing the exception.

## Stage 4 Complete GC Analysis

**Implemented:** required GC Analysis milestones and rendered active/historical boards; exact standard revision selection, isolated collection-source revisions, optional calibration, null-value diagnostics and source-complete exports. One- and three-sample native fixtures cover independent and shared producer entry; real runner and browser controls have separate retained evidence. See [the Stage 4 receipt](framework-gc-stage-4-20261126.md). Stage 5 retains the full release campaign and shared gate obligations.

Audit the implemented collection, matching, matrix, reporting and export owners against the requirements below. Reuse working behavior and implement demonstrated gaps. GC Analysis must work both from Stage 3's handoff and from independent entry with an explicitly selected readable standard. Receiving entry must restore the selected version rather than returning to the old GC Review owner.

| Workflow | Required behavior |
|---|---|
| Standard selection | Resolve the exact annotated-standard revision and producing method, integration, labels, states, assumptions and unavailable components; never substitute a newer standard |
| Sample intake | Support saved integrations and original GC folders, including authorized inputs from other runs; retain original source ownership and acquisition compatibility evidence |
| Collection revisions | Add/remove samples and explicitly select successful results; preserve earlier accepted versions and refuse duplicate acquisitions |
| Integration | Review settings, queue and explicitly run using existing owners; distinguish attempts from selected evidence; retain earlier selected results after failure and preserve per-sample edits on switching |
| Matching | Offer measured-RT candidates; preserve ambiguity and missing matches; permit reviewed corrections with reasons; prevent duplicate use of one sample peak |
| Matrix | Rows are selected standard compounds, columns are samples; support declared fields/units and an optional reference column; keep the denominator within each sample |
| Incomplete evidence | Missing, ambiguous, saturated, invalid and zero-denominator cases remain explicit; do not convert unknowns to zero or silently exclude them from denominators; unresolved groups cannot supply invented individual areas |
| Save and report | Preserve exact collection/standard/sample revisions and accepted decisions; require saving or discarding comparison edits before publishing a complete or partial report |
| Reopen and export | Restore accepted results and current edits; retain CSV, JSON and printable HTML downloads with their saved metrics, units, diagnostics and source versions |

Declare the missing collection, selected-sample integration, matching, comparison and report milestones and register their actual rendered boards in the existing journey system. The AI context must describe these capabilities and current readiness accurately. Its advice must not require naming every sample peak or supplying calibration facts before using the within-sample percentage matrix.

**Acceptance:** one-sample and at least three-sample fixtures work from both entry paths, mixing saved integrations and original folders. An independently checked expected matrix verifies the default percentage and every supported field. Real runner fixtures verify original-folder integration separately from matching/math fixtures. Zero samples cannot establish a complete comparison report. Test changed standards, unreadable sources, saturation, missing/ambiguous matches, failed runs and partially completed collections. Every available journey action opens its actual board, including after completion.

## Stage 5 Enforce full journey qualification

**Implemented:** shared whole-journey gates and fingerprints, initially failing authoring fixtures, retained configured-model attempts, complete live GC browser journeys and the non-GC transition campaign. See [the Stage 5 implementation and evidence](framework-gc-stage-5-20261126.md). Scientific limits and remaining component-family adoption remain explicit.

Add the complete GC workflow to the shared qualification entry points, component declarations and browser campaign. Include the new transition contracts in the appropriate qualification fingerprints. Report installation, component qualification, transition qualification, browser evidence and scientific limitations separately. Passing a component-local suite must not certify a missing declared transition or an untested complete journey.

Update the authoring scaffold, generated checklist and failing acceptance fixtures. A new component author must supply completion facts, typed ports, declared destinations or an explicit terminal boundary, ordinary-language AI discovery/entry tests, independent entry, producer/consumer recovery and browser evidence. A declaration alone cannot satisfy these gates. Apply the shared checks to an existing non-GC pair to prove that new component support comes from declarations and native interfaces.

Retain an actual configured-model smoke test of the scientist's saved-standard request. Assert the context and allowed transition deterministically in ordinary tests; retain real-model behavior separately, including failures. A model claim of success is never completion evidence.

**Release scenario:** attach a standard, explicitly integrate, assign and confirm identities, save and finish, request multiple-sample comparison in chat, continue with the same standard version, add at least three samples from both intake paths, integrate only those needing it, review matches, save the matrix, publish a report, export and reopen. Inspect the standard while a later sample form has unsaved edits, then return and verify those edits. Read saved scientific outputs back independently throughout.

**Acceptance:** repeat the scenario after reload/restart and lost-response faults, with desktop, 390px, 320px and keyboard coverage. Repeated reads, navigation and recovery create no scientific records or engine attempts. Qualification reports identify the tested contract versions and fixtures. Mark the audit gaps resolved only after this retained evidence exists.

## Implementation order and completion rule

Implement Stages 1 → 2 → 3 → 4 → 5. Stage 3 delivers the first complete GC handoff using existing GC Analysis behavior; Stage 4 completes the destination, and Stage 5 enforces the whole path for subsequent component authors. Each stage includes its own focused tests; final qualification does not postpone correctness checks until the end.

Do not mark this plan complete on the basis of installed components or a successful isolated screen. Completion requires the full release scenario, source-verified persisted outputs, passing declared qualification and explicit remaining scientific limits. Absolute quantification, new integration algorithms, universal rollback and dynamic plugin loading require separate scope and are not prerequisites for this multi-sample workflow.


## GC follow-up after the architecture stages

The [multi-sample follow-up](gc-comparison-followups-20261126.md) adds combined-area
co-eluting group comparisons and preserves their metadata in reports/exports. It also
reconciles historical specification status and qualifies the pending GC runtime changes
as a combined source, including Python, registries and chart styles in the dependency
fingerprint. Group member quantities are not inferred from standard fractions.
