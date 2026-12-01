# Scientist-first analysis implementation plan

Status: implementation plan based on the user's accepted recommendations of
2026-11-29. The governing design policy is now documented in
[Biologist intent and surface design](biologist-intent-and-surface-design.md) and
[Foundational Principles](computable-lab-principles.md), principles 12/14.
Phases 1–2 were implemented on 2026-11-29; Phases 3–4 are implemented on
2026-11-30. Phases 5–6 remain pending.
Phase 2 adds automatic pure workspace entry and a recoverable unreleased GC
analysis path. Existing scientific GC operations retain explicit legacy admission
until their scientific effects migrate. No active lab policy
selection or deployed application lane is changed by this implementation task.

Baseline: `a47e47491`. Scope: the shared interaction/confirmation framework,
future component authoring, GC multi-sample analysis and GC standard review.

## Design foundation — before runtime implementation

Every journey surface must present one clearly defined, coherent workflow in the
biologist's terms, with relevant evidence and an obvious next meaningful action.
Free-form editors retain one stable purpose and preserve context through journeys
and sidequests. Internal operation stages do not determine the number of screens.
Use the companion policy's design criteria before implementing the phases below.
This is an engineering design requirement, not an additional biologist signoff.

For GC, qualify the actual select → inspect/refine → commit path. Draft the
initial layouts and primary actions around those tasks before wiring the existing
record/engine chain into them. Keep optional settings and bulk/contextual controls
in the analyzer. Treat the underlying chain as coordination work for the software.

Existing contracts to revise during implementation: [component contract](component-contract.md),
[runtime and surfaces](ai-component-journey-surface-runtime.md),
[native form proposals](ai-form-proposals.md),
[component authoring](journey-component-authoring.md) and
[GC workflow](gc-comparison-and-quantification.md).

## Outcome and decisions

The biologist selects a standard and samples, clicks **Analyze**, and sees aligned
chromatograms and useful tables. Source intake and necessary computation happen
without intermediate acceptance cards. Exploration continues in the same viewer;
adding Tuesday's files, trying settings and excluding peaks do not require
publishing a collection or approving software layout.

The viewer's deliberate **Save** commits the scientific decision. Where the active
policy requires review, it opens one final review of the numbers and meaning,
followed by **Save analysis**. Ordinary workflows may save directly from the viewer.
No third interaction is manufactured merely to complete a journey map.

Decisions fixed by this plan:

- One coherent biologist workflow governs each journey surface; a free-form
  editor retains its overarching purpose and a clear return from sidequests.
- Presentation, recoverable working state, analytical computation, scientific
  commitment and regulated signing are distinct consequences.
- Validation, access checks, source verification, provenance and reliable
  persistence remain machine responsibilities; they are not individual human
  approval requirements.
- A user's Analyze/re-integrate request authorizes its ordinary analytical
  sequence. Passive reopening reuses results and does not start fresh computation
  merely because a component mounted.
- Normal Regulated mode permits explicitly unreleased exploration and requires
  the configured final scientific review. Pre-execution analytical review requires
  an explicit operation-specific strict rule, not an inference from the existence
  of an engine or storage write.
- Physical commands, destructive evidence operations, external disclosure and
  regulated release retain their appropriate authorizations. Exploratory tools
  cannot acquire these powers by describing an operation as a preview.
- Preview persistence, computation success, deliberate scientific Save, human
  review and signature must have distinguishable provenance. Internal programmatic
  acceptance is not proof of human review.
- Runtime and authoring changes are shared infrastructure. GC reuses existing
  validators, runners, stores and transactions; it does not get an alternate writer
  or a hidden auto-accept loop as its new architecture.

## Phase 1 — Implement the shared consequence and consent policy

**Status: implemented, 2026-11-29.** The shared
[policy declaration](../config/agent/operation-consent.yaml) and
[schema](../schema/workflow/operation-consent.schema.yaml) separate scientific
consequence from machine save/run receipts. `resolveOperationConsent` uses trusted
registered operation metadata, the authenticated native request scope and current
bundle/scoped settings. It returns the decision scope, required action, authority
and reasons without writing records or granting execution/signature authority.
Missing classifications fail author admission; selector payloads cannot override
actor, policy or consequences. Ordinary/normal regulated exploration is not gated
by technical persistence or a blanket engine rule. Strict pre-run review is a
named operation-specific rule. Protected effects accumulate with denial winning.

New component admission requires workflow design and consequence declarations;
the scaffold includes `WORKFLOW.md`, contextual workflow guidance and consent
qualification cases. Shared qualification includes policy tests and fingerprints
its schema, declarations, bundles and implementation. Existing GC operations and
projection-only workstate composition are explicitly classified as legacy;
none becomes automatically executable through metadata alone. Persistent method,
collection and result writers retain scientific commitment classification until
their actual working-state separation. No new scientific writer was introduced.

The implementation below remains the phase's acceptance criteria and rationale.
Phase 2 connects this foundation to working-analysis admission/recovery; this
status does not claim that GC's approval cards or viewer have already migrated.

Validation: 89 shared policy/admission/proposal/catalogue/scaffold tests passed,
including 32 consent cases; eight GC native review/confirmation tests passed with
serialized Git fixtures. An initial parallel GC run hit its 10-second timeout
and a following stale-source failure; the isolated serial rerun passed. The
transaction inventory check passed after regeneration: one configuration reader
was added, with no new filesystem, record, repository or Git write sites.
Documentation links and whitespace checks passed.

Baseline limits: server typechecking still reports the same six multipart
`parts`/`file` errors as the clean committed source, verified with a baseline
compiler-host comparison. A broader journey-installation test finds the existing
`gc-analysis-select` board in the manifest but absent from the client board-ID
list; both files are unchanged from baseline. These are separate from Phase 1's
passing consent checks and remain to be resolved before a full application release.

Revise the component contract, runtime explanation, form-proposal guidance,
component-authoring manual and scaffold requirements together. Explain the approved
policy by referencing the governing design document, and identify historical
specifications/receipts whose approval sequence no longer defines the target
interaction. Authoring templates must require a statement of biologist intent,
relevant evidence, primary action and the reason for each mandatory screen and
confirmation, rather than deriving the UI from internal persistence steps.

Extend trusted operation declarations to distinguish presentation, working
analysis, exploratory compute and scientific commitment from physical/destructive/
disclosure effects. Separate the existing machine save/run/completion stages from
the decision about human consent. The server computes that decision from the
registered operation, actual intended effects, authenticated request scope and
active policy; neither the AI nor the browser can downgrade it.

Implement the distinction in the existing policy service and scoped profiles.
Technical provenance/artifact/session creation must not be treated as creation of
a new scientific entity merely because both write records. Retain the controls
over actual entity creation, method/reference adoption, substitution and release.
Define ordinary versus required final-review behavior and the explicit strict
analytical pre-run rule in the schema and policy tests. Return an internal reason
and decision scope for required consent; absence of classification is a developer
admission error, not a fallback approval card for the biologist.

Classify GC operations before enabling automatic paths:

| Existing operation or effect | Target treatment |
| --- | --- |
| Projection-only `compose-workstate`, opening/resuming a component | Validated presentation; no human acceptance |
| Display label formatting, sorting and choosing an available display field | Presentation; preserve compound identities and scientific states |
| File intake, source checksums, working membership and parameters | Recoverable working analysis with authorized automatic persistence |
| `integrate-gc` preparation and `execute-integration` | One user-directed exploratory computation; internal queue/run stages remain |
| Peak labels, matches and exclusions being tried | Working preview only; do not mutate an accepted method/reference/result |
| `save-gc-comparison` | Distinguish unreleased working snapshot from an asserted saved comparison |
| `finish-gc-review`, adoption of confirmed standard/method meaning | Scientific commitment with applicable consent |
| `finish-gc-comparison`, final report/release | Scientific commitment and any configured review/signature |
| Workspace entry that also changes a governed protocol binding | Separate the scientific binding effect from presentation |

Do not label existing persistent scientific mutators as harmless previews without
first separating their working-state effects. Existing legacy declarations remain
explicitly versioned during migration.

Primary seams: `schema/workflow/agent-interaction-adapters.schema.yaml`,
`config/agent/interaction-adapters.yaml`, `server/src/agent-runtime/InteractionAdapters.ts`,
`server/src/policy/`, `schema/core/policy-bundle.schema.yaml`, policy bundles and
the component/scaffold qualification contracts.

Exit: policy tests demonstrate that machine writes and ordinary analytical runs
do not independently demand human confirmation, while protected scientific and
physical effects still enforce their configured authority.

## Phase 2 — Add shared working-analysis admission and recovery

Remove the accepted-workspace-draft dependency for projection-only entry. Resolve
registered destinations, sources, access and pending work through the existing
controller; open the surface without a layout approval. Preserve original
conversation/task ownership, retained edits and exact selected versions.

Extend native AI admission beyond review-only `native-save` proposals. Offer
separately declared presentation, exploratory-compute and scientific-commit
operations. Read-only inspection tools stay read-only. Update AI instructions to
complete ordinary requested software work directly and ask only for genuinely
missing choices or applicable consequential consent. Change prompts, schemas and
server admission together so the model is not instructed to invoke unsupported
paths.

Introduce a recoverable working-analysis session under the existing owner/store.
It retains sources and their fingerprints, selected standard, sample membership,
parameters, inclusion masks, provisional matches, job/result versions and dirty
state. Reuse existing records where their semantics fit; add an explicitly
unreleased session/result representation where necessary. Source manifests and
artifacts may persist automatically without asserting an experimental conclusion.
An accepted collection or matrix reference must not be the entry ticket to a
working comparison.

Reuse queue/claim/runner checkpoints, bounded concurrency, idempotency, cancellation
and durable transaction recovery. A user's analytical request may perform intake,
preparation and compute without separate human approvals. Reopening uses cached
results; changed inputs invalidate only affected previews. Late results cannot
replace newer selections or a result already frozen for final review.

Primary seams: `WorkspaceTaskEntry.ts`, `InteractionController.ts`,
`NativeProposal.ts`, `ChatTaskService.ts`, `GcTaskService.ts`, native dialogue,
`workstateCompile.ts`, `AgentTaskProvider`, shared proposal/decision transports,
`analysisRunner.ts`, `GcSampleCollection.ts` and GC source/artifact readers.

Exit: a real HTTP/controller path opens a working GC comparison and starts a
requested provisional integration without a workspace/collection approval, while
reload, duplicate requests, stale sources and access failures remain correct.

### Phase 2 implementation record

Status: complete. [Validation evidence and existing limitations](scientist-first-analysis-phase-2-validation.md).

Pure workspace requests now pass the existing compiler and authorization checks
and project registered tabs without an acceptance draft or streamed layout card.
The controller preserves original task/conversation ownership and retained source
edits while opening/resuming GC owners. Protocol-binding requests continue
through their native scientific review. The client applies each workspace
projection once and preserves existing tab state.

GC Analysis declares separate working update, Analyze, cancel and resume
operations. HTTP and native-chat admission validate registered schemas and
server-owned scope against current consequence policy. The recoverable
`working-analysis-session` stores input versions separately from background
checkpoints, exact source fingerprints, standard/sample selection, parameters,
masks/matches, request receipts, jobs/results and frozen review views. It needs
no accepted workspace or saved collection.

Original folder intake and private integration preparation reuse existing GC
helpers under `prepareRecordDecision`. The working store refuses adopted-source
updates/deletes. The existing runner keeps its execution claims, completion
recovery and atomic result publication, with cancellation signals added. Work is
bounded by the configured per-process concurrency. New Analyze requests verify
acquisition bytes before cache reuse; unchanged sources reuse successful results.
Explicit fresh trials retain older results, while desired-job identities prevent
late completions from replacing newer selections. Unknown running attempts are
retained as interrupted for reconciliation, never automatically run twice.

Working results stay private and unreleased; these paths cannot publish a
standard/comparison or manufacture a scientific confirmation. Native evidence
inspection reads the actual selected artifacts. The complete graphical viewer,
its streamlined screens and final scientific adoption are still Phases 3–6.

## Phase 3 — Deliver the actual multi-sample visual analyzer

Build the complete select-to-view path against Phase 2, not a renamed set of old
boards. The first screen contains the standard selector, file selection and one
large **Analyze** button. Accept existing annotated standards and authorized
raw/provisional standard evidence where appropriate; scientific status limits
later claims rather than preventing access to the raw trace.

Analyze opens the viewer immediately. Show available raw traces while missing
integrations run, with useful per-sample progress, cancellation and retry. Use
transparent starting settings from the selected method/standard, without blindly
copying sample-specific splits or inventing experimental context. Reuse matching
successful results instead of recomputing them.

Show one overlaid chromatogram by default: every sample has a distinct color,
and the standard uses a dark dashed trace. All traces share the retention-time
axis and zoom/selection, alongside the compound-by-sample values and accessible
per-sample peak details. Legend controls hide, show and isolate traces; optional
normalization changes the display only. Do not vertically stack one chart per
sample as the main comparison view. Distinguish display alignment from changes to measured RT, and
state the signal scales and metric/denominator clearly.

Populate the initial useful table automatically from measured evidence and the
selected reference/method. Do not put a peak checklist in front of the viewer.
Keep suggested matches provisional, ambiguity/missing values explicit and unknowns
distinct from zero. Do not label uncalibrated areas as absolute concentrations.
Use actual artifact descriptors/manifests, including `peak_table` and
`signal_plus_baseline`; validate the complete runner-to-renderer path rather than
fixtures that merely reproduce a renderer's assumed key.

Provide sample/peak row checkboxes, select all/deselect all, row three-dot menus
and a header three-dot menu for table-wide controls. Make settings, inclusion/
exclusion and re-integration available in place. Adding Tuesday's files updates
this same session/view without another collection-save or component-entry detour.
Keep raw evidence inspectable when a peak is excluded from a calculation. Provide
undo and retain prior useful results when a newer attempt fails.

Keep one obvious **Save** action in the viewer. Advanced controls stay available
without becoming mandatory tasks or separate journey stops.

Primary seams: `GcAnalysisPage`, `GcSampleCollection`, `GcFolderPicker`,
`GcBatchIntegration`, `GcComparisonMatrix`, `StackedChromatograms`,
`ChromatogramView`, `ChromatogramCanvas`, `PeakTable`, GC comparison calculations,
source readers and journey presentation/fact declarations. The Phase 3 implementation
uses `GcWorkingAnalyzer` and `GcOverlayPlot` over the shared private owner. Its Save
retains a frozen numerical working view; final scientific adoption, review and
regulated signoff are Phase 5.

Exit: select a standard and ten samples, Analyze, see real aligned traces/tables,
add two older acquisitions, exclude a peak and re-integrate without an intermediate
approval or leaving the analyzer. This must work through real backend/runner
paths, not only mocked component fixtures.

Phase 3 implementation and qualification: [validation record](scientist-first-analysis-phase-3-validation.md).
Scientific adoption/signoff remains Phase 5.

## Phase 4 — Apply the same interaction to GC standard review

**Status: implemented, 2026-11-30.** See the [design record](scientist-first-analysis-phase-4-design.md)
and [validation record](scientist-first-analysis-phase-4-validation.md).

Open the standard's actual chromatogram first. Keep integration trials, regional
settings, splits, peak naming and AI assistance in the visual review with contextual
menus and bulk controls. Parameter experiments update a provisional working version
without reconfirming the standard after each change.

Keep requested working changes visible and reversible. Unsolicited AI suggestions
stay nonblocking until chosen. Preserve measured peak/source identities, explicit
unavailable components, scientific uncertainty and the distinction between display
labels and chemical identity.

The deliberate **Save standard** action adopts the intended identities/method
meaning and invokes applicable final review. An analysis consuming an existing
standard keeps its selected version while the standard has newer working edits.
Continuing to sample analysis needs no new workspace approval or repeated adoption
of the already saved standard.

Primary seams: `GcReviewPage`, `GcIntegrationReview`, `CompoundAssignmentPanel`,
`GcProposalReview`, `GcFormProposal`, `GcAnnotatedStandard`, GC task continuation
and the shared viewer/working-state machinery from Phases 2–3.

Exit: inspect and revise a real standard through several trials without approval
cards, deliberately save its scientific meaning once, and continue to sample
analysis with the exact intended standard version and original task.

## Phase 5 — Commit exactly the displayed scientific decision

**Status: implemented, 2026-11-30.** See the [design record](scientist-first-analysis-phase-5-design.md) and [validation record](scientist-first-analysis-phase-5-validation.md). Both final Save paths enforce exact scientific acknowledgement and any configured authentic signature; the analysis viewer publishes its frozen collection/comparison/report atomically.

Connect the viewer's Save to a frozen source/parameter/result/selection version.
Where required, present one final review showing the actual numbers, selected
samples/results, inclusions/exclusions, units, metric and denominator, consequential
assumptions and unresolved/partial evidence. Use **Save analysis** as the primary
action and retain working state when returning to the viewer.

Ordinary policy may commit directly from the viewer's deliberate Save. Regulated
policy obtains the configured final review and any required authority/signature.
An unauthorized release must be blocked at that commitment, not by withholding
the earlier evidence viewer. High pre-run controls remain separately tested and
operation-specific. Existing regulation settings are not globally weakened.

Re-evaluate current policy and authority at commitment. Changes to the scientific
values invalidate the affected final review; policy/authority drift can change
what review is required. Retain the working session and identify the actual
issue instead of sending the biologist back through evidence selection.

Materialize the final saved collection/comparison/report and their dependent
records through the shared transaction as one coherent scientific decision.
Already computed working artifacts retain their actual provenance. Final Save
must not silently rerun the analysis or substitute a newer background result.
Retry recovers the same saved decision rather than repeating writes or execution.
Keep save, review and signature evidence distinct; do not manufacture an attestation
from a storage receipt.

Handle partial results as an explicit scientific scope when policy permits, rather
than silently omitting failed samples. Historical saved analyses remain immutable
or versioned; subsequent exploration creates a working revision.

Primary seams: policy evaluation, `FormDraftService` where final review applies,
GC comparison/report/annotated-standard writers, `useTaskDecision`, final review
UI, record transactions and saved-result/export readers.

Exit: saved/exported values exactly match the frozen viewer/review; stale sources,
late results, duplicate submission and insufficient release authority cannot
change that decision or bypass its required review.

## Phase 6 — Qualify, migrate and make the new pattern the default

Status: implemented. Versioned admission and compatibility, shared experience
qualification, scoped DNA adoption and the real GC release campaign are covered
by [the rollout guide](scientist-first-analysis-phase-6-rollout.md) and
[validation](scientist-first-analysis-phase-6-validation.md).


Deliver automated policy and browser campaigns covering:

| Scenario | Required result |
| --- | --- |
| Sandbox/ordinary exploration | Zero approval cards before useful chromatograms/tables; direct exploratory updates |
| Normal Regulated exploration | Same access to exploration; one applicable final scientific review at Save |
| Explicit strict analytical pre-run rule | Only the specified operation is gated, with its actual reason; authorized raw evidence remains viewable |
| Ten current samples plus two older files | Same analyzer/session, incremental data, no forced collection publication |
| Parameter changes, exclusions and re-integration | Contextual/bulk controls, visible changes, undo, no per-change approval |
| Missing/ambiguous peaks, failed/partial inputs, incompatible evidence | Honest visible states; no fabricated zeros, identities or unsupported claims |
| Save during background work, changed sources, lost response | Frozen values, clear pending state, exact review agreement and idempotent recovery |
| Reload and historical inspection | Working session restored or exact saved version shown; no accidental run or scientific rewrite |
| Mouse, keyboard, desktop and narrow screens | Obvious primary action, usable row/header menus and bulk selection |
| Journey surfaces and free-form sidequests | One coherent task per journey surface; parent purpose, conversation, selection and unfinished work survive detours |
| AI and manual entry | Same trusted capabilities and boundaries; ordinary-language requests do not reintroduce workspace approval |

Use real decoding/integration and representative artifact sizes for the core
journeys, with separate deterministic scientific fixtures for numerical truth.
Mocked board/layout tests remain useful but cannot qualify the complete workflow.
Keep all required machine validation enabled and measure first visible trace,
first useful comparison table, analytical completion and Save separately. Cached
data should display without a fresh run; cold computation must show useful progress
in the viewer rather than hold the user in a preparatory wizard.

Count required human confirmations by consequence, not internal operations.
Make the zero-previewer-card and exact-final-values assertions part of shared
component/scaffold qualification, not GC-only tests. Use the existing DNA alignment
component as a second consumer to prove presentation, exploratory computation and
final commitment through the common policy/admission path. This is a scoped policy
adoption check, not a separate genomics UI redesign. Track remaining legacy
components explicitly rather than declaring them migrated from framework tests.

Version the operation and working-session contracts. Preserve existing standards,
collections, comparisons, reports, original files and legacy receipt recovery.
Do not rewrite historical scientific review status based on assumptions about an
old internal `accept` call. Provide compatibility readers and explicit provenance
for legacy records where evidence differs from the new representation.

Roll out the complete new workflow behind a shared, versioned admission switch
until the real journeys pass. Existing in-flight tasks finish or resume under a
compatible contract; do not strand them at a removed gate. Rollback preserves
working sessions and saved scientific data. After qualification, make the new
path the default and remove obsolete approval routes/scaffold expectations.
The switch selects a qualified workflow version; it does not bypass scientific
consent and is separate from repository transaction write-admission controls.

Refresh the writer inventory for new session/commit boundaries and retain the
one-publication-per-logical-save transaction checks. In isolated data first, then
the requested application lanes, verify both backend policy behavior and actual
browser flow. Changing labels to three steps is not a release criterion.

## Dependencies and delivery discipline

Order: establish the design foundation, then Phase 1 → Phase 2 → Phase 3.
Phase 4 reuses the foundation/viewer work;
Phase 5 completes both final-commit paths. Phase 6 releases the complete journey.
Develop qualification cases alongside every phase rather than deferring them to
the final rollout.

Keep each phase reviewable and state its implemented versus pending behavior.
Do not claim the UX is fixed after the policy documents change, after the cards
are merely hidden, or after a synthetic preview renders. Implementation status and remaining limits are recorded for each phase and in its validation document.
