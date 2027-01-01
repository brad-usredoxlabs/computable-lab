# Conversation Controller rollout across the prompt corpus

Date: 2026-11-20. Planning baseline: `a808e01c336dec157976f99dddd671e418896b5d`.
Status: CC-04 through CC-08d, including CC-05a/b, CC-06a and CC-08a–c, are implemented. CC-12 and CC-13 native controller adoption are implemented; complete standard qualification and real absolute quantities remain open for missing preparation facts and unresolved peaks. At the scientist's request, CC-12 then CC-13 take priority over CC-09–11. CC-09’s continuous main experiment and separate Prompt 1b are implemented and browser/read-back verified; its independent easy1 gate is blocked by missing aliquot ALQ-PR9-TEST-CLO-001. CC-10 is implemented and browser/read-back verified on :5192 for the located DNA acceptance contract. CC-11a–f are complete for located sources, including their Journey Component Contract adoption through JCC-01–05. CC-14 and CC-15 remain planned; CC-16 adoption of available families is in progress under that implemented contract. The original DNA wording gap remains CC-16. The full CC-09 campaign and full corpus are not verified.

The Conversation Controller owns the scientist's objective, original context,
interactions and results. Screens expose the existing native tools and report
typed observations to that controller. This plan extends the working material
path across labware, preparation, protocols, sequences and analysis, then verifies
the complete corpus through one continuous experiment and independent branches.

Each new objective can start a new root task in the same conversation. Its
dependent detours and revisions retain that root; the experiment and accepted
records persist across objectives.

The companion coverage ledger is
`test-prompts/conversation-controller-rollout.yaml`. Its entries are planned
coverage, not passing test receipts. Canonical utterances remain in their sources.

## Baseline and acceptance sources

Already implemented: durable actor/thread identity, request ownership before
compilation, server-owned replies, material search/vendor intake and return,
native event preview delivery, interrupted-save recovery and device reattachment.
See `specifications/agent-task-runtime.md`. Eight browser cases verified that
bounded implementation; they do not certify the other prompt families.

Use these sources together:

| Source | Coverage obligation |
| --- | --- |
| `test-prompts/AI-Chat-Corpus2.md` | All eleven named scenarios: 1, 1b, 2, 2a, 3, 3a, 4, 5, 6, 7, 8. Preserve the scientist's utterances and continuity. |
| `test-prompts/corpus-manifest.yaml` | Entry states, choices, visible outcomes, record read-backs and interruption legs. Reconcile against the current source first. |
| `test-prompts/creation-journey.md` | All four paths: vendor, ontology, local formulation/inventory, local product/sample; include the equipment variant where supported. |
| `test-prompts/easy1.md` | Explicit library/aliquot references, source and target labware, and transfer. |
| Existing `test-prompts/*end-to-end*`, shared contract and protocol receipts | Regression evidence and branch variations; retain their original dates and limitations. |
| `specifications/project-sequence-alignment.md`, `oligo-placement.md` | DNA ingestion first, pinned collection, real MAFFT, saved results and primer/probe comparison. |
| November 16 architecture map, section 6 | Longer sequence/discriminatory-region/primer/specificity vignette and readout-scoped well roles. |
| Scientist's GC-FID request | Attach data to a run, name peaks on the 35077 standard, compare a sample and quantify its peaks. |
| `test-prompts/north-star.md`, `reset.md` | Start from `/runs`; browser evidence is required; the main experiment retains context between prompts. These files state acceptance policy rather than extra biological prompts. |

The architecture map is available at
`/mnt/vast/home/brad/git/computable-lab/.hermes/plans/2026-11-16-journey-architecture-map-and-integration-next-steps.md`.
It is an older inventory, not evidence that a capability is currently implemented.
The separately mentioned original DNA prompt/`journey-architect.md` has not been
located in this checkout. CC-04 recorded the source gap; recovery and qualification
of that wording remain in CC-16. Full-corpus completion cannot silently omit it.

Two concrete source issues need resolution before running the campaign:

- The existing corpus manifest's `source_sha256` does not match its source file.
  Prompt 7's older manifest also describes carrier volume plus dyes, while the
  later explicit source clarification makes **10 mL the final volume**. Preserve
  the wording and apply the already recorded clarification: 9.98 mL carrier plus
  10 µL of each stock; 3.2 mL transferred and 6.8 mL remaining.
- Prompt 8 remains marked deferred in the old manifest. This request includes it
  in the rollout plan. Define its actual image-analysis outcome before enabling
  that acceptance case; do not count file linking alone as a completed Napari
  workflow. No implemented Napari workflow was found in the inspected app/server
  paths; the execution registry mentions a planned integration point.

## Shared contract for every adapter

Extend `AgentTaskRuntime`, `ChatTaskService`, `TaskProjection`,
`AgentTaskProvider` and the existing compiler. Keep the same identity and storage
authorities. Native scientific writes remain with FormDraftService, ordinary
record APIs, SequenceService and AnalysisRunner.

1. **Stable objective across conversation turns.** A clarification, question about
   an open form, or revision continues the active task. Define typed turn purposes
   and validate their task/action/revision on the server. The current new-request
   path supersedes the old task; it must not treat every conversational follow-up
   as a new objective. Explicit cancellation/new work stays distinct.
2. **Declared interaction adapters.** Register the existing capability, surface,
   native review adapter, input bindings, output types and restoration handler as
   YAML, validated through Ajv. Compose the current registries instead of adding
   a second capability or authorization system. Keep domain policy in its existing
   schema/lint/config files. Register availability honestly.
3. **Durable working state and native review.** Store selections, component rows,
   mappings, branches, units, ontology roles and review references before leaving
   the surface. Keep large sequence/data/document content in the existing artifact
   or storage service and retain references/checksums in task state. Each native
   adapter reconstructs its full review, including extras, not just the event list.
4. **Typed results from actual owners.** Return verified definition/product/stock/
   procedure/sequence/collection/run/artifact references and observed revisions.
   The server derives them from accepted native receipts or readable saved outputs.
   A browser success flag, copied label or URL cannot complete an interaction.
5. **Dependencies within one objective.** A missing ingredient or labware opens a
   child interaction while preserving the parent form, review baseline and exact
   binding destination. Start with a bounded sequential action stack; introduce
   suspension where a real workflow needs it. Completing one ingredient restores
   its parent and continues to the next unresolved fact. It does not complete the
   root task or replace it with a new task. Mixed material/labware questions must
   not be reduced to the first noun kind in a checkpoint.
6. **Review, acceptance and execution are separate facts.** Preserve the existing
   native acceptance controls without extra confirmation dialogs. An accepted
   analysis draft may identify a queued run; completion requires the existing
   runner's verified status and artifacts. Preserve any native combined
   accept-and-run action that already explicitly reviews execution. Navigation,
   hydration, focus and reload never authorize a new write or engine run.
7. **Recovery and concurrency.** Reconcile accepted saves or finished runs after
   a lost acknowledgement. Reuse their identities. Incomplete native saves retain
   their exact review and block replacement. Changed inputs require review;
   uncertain execution requires inspection of its existing run, never a guessed
   success or blind retry. Cancellation preserves completed records and prevents
   future task dispatch; engine cancellation is claimed only where implemented.
8. **One anchored conversation.** Every tool surface keeps the same thread,
   unfinished composer and task. Clarification surfaces show the current decision,
   relevant evidence and accessible confirmation controls. On 320px/390px phones,
   details scroll above the action and the returning reply is revealed. Unchanged
   focus checks preserve mounted forms and dirty edits. Standalone library pages
   remain usable independently of a task.

The critical shared tests are the same for all adapters: ask a follow-up while
editing; suspend/resume for a missing dependency; reject/revise; reload before
acceptance; restart after a write/run before delivery; duplicate submission; stale
or unauthorized sources; competing device edits; return to the correct thread
and original context; and no extra scientific action on reattachment.

## Component contract for the remaining implementation

JCC-01–05 implement the shared component system. Use
[`specifications/journey-component-contract.md`](../../specifications/journey-component-contract.md),
the [authoring manual](../../specifications/journey-component-authoring.md) and
the [implementation receipt](../../specifications/journey-component-implementation-20261123.md)
as the admission boundary for every new or substantially revised capability.
GC and genomics already use it; CC-11 needs no additional implementation phase.
The original DNA wording gap and wider scientific qualification remain separate.

Each remaining delivery must declare its native operations, source pins, typed
outputs, scientific completion criteria, recovery and revision ownership in the
existing registries. Add a bounded, actor-authorized, read-only fact reader,
versioned presentation declaration and registered native board. Native tools,
chat and Journey Map consume the same server projection; a page must not maintain
its own competing completion model. Keep scientific completion, latest execution,
input freshness and current/viewed position independent. Unknown facts remain
unknown. Installed, ready and authorized are distinct states.

Retain native acceptance, execution and revision authority. Explicitly declare
consumed revisions, annotation reuse and which descendants need review after a
change. Earlier accepted evidence remains inspectable while later unfinished work
is retained; revision offers explicit native review/update choices. Opening a
board, polling facts or restoring a task never saves science or starts an engine.
Show the current scientific decision and its native action, with contextual
refusals, explicit recovery and expandable technical details.

Existing scientific receipts retain their dates, scope and limitations. They do
not certify component adoption for every older family. CC-14 and CC-15 implement
their native capability and component admission together; CC-16 inventories and
adopts the remaining families incrementally before the full corpus campaign.
No second writer, executor, permission system or generic rollback layer is needed.

## Implementation sequence

Slice IDs continue after the three delivered controller slices. Existing protocol
and DNA documents have their own slice numbers; use the CC prefix to avoid ambiguity.

### CC-04 — shared adapter contract and complete coverage inventory

Implemented 2026-11-20. See `specifications/agent-task-runtime.md` for the declared
adapter/dispatcher, bound turns, typed material outputs, sequential dependencies
and verification. The ledger inventories 24 cases and fingerprints the located
GC sources. The original DNA wording remains an explicit source gap, and Prompt
8's analysis scope remains undefined; neither is counted as completed. Only the
material adapter is installed. No new domain adoption is claimed by this slice.

Deliver the declared adapter interface, typed result binding and restoration
contract using the existing material adapter as the reference. Handle task-bound
follow-up/revision without cancelling the objective. Define parent/child state
and mixed unresolved slots; implement the smallest suspension path needed by the
next domain adapters. Keep execution outcomes distinct from accepted drafts.

Reconcile the manifest source hash and Prompt 7 criteria without paraphrasing
utterances. Inventory every prompt file and classify canonical scenarios,
variations, policy documents and historic receipts. Recover/link the original DNA
source and the GC manual/sample evidence. Add machine-readable coverage and
shared adapter conformance cases with explicit unimplemented/blocked statuses.

Touch points: `config/agent`, runtime YAML schema, `server/src/agent-runtime`,
the shared provider/bridge and `test-prompts`. Retain existing material behavior.

Exit: the material adapter passes the shared contract; a question/revision on
its open review keeps its task and values; every corpus case has a named owner,
native operation, required output and verification status.

### CC-05 — labware definition, product and placement

Implemented 2026-11-20. See `specifications/agent-task-runtime.md` for the two native save phases, durable fields, typed product/definition return, placement proof and interrupted Apply recovery. CC-09 now verifies full Prompt 7 with explicit native follow-ups; the independent easy1 gate remains blocked by its missing named aliquot.

Adapt `LabLabwareNewPage`, its ordinary save owner, creation field state,
`LabwareJourneyCheckpoint` and native instance/placement helpers. Preserve
definition creation, vendor product and deck placement as separate effects.
Reuse existing geometry validation, ontology lookup and `../lab-ontologies`.
Do not substitute a generic shape for a requested vendor product.

Prompts: 1, 1b, the labware portion of 7, and `easy1`.

Exit: generic Prompt 1 creates no definition; A58941 returns the accepted
definition/product and produces one backed instance on explicit placement Apply.
Geometry edits, anchoring/unanchored reason, product identity and the original
deck survive restart/device changes. An interrupted definition save leaves a
recoverable product/placement step. Reservoir shape/capacity/channel-fit evidence
is reviewed rather than invented. No save callback chooses the return route.

### CC-05a — discoverable component contracts

Implemented 2026-11-20. Extend the existing interaction registry with purpose,
use cases, schema-bound inputs/outputs, prerequisites, effects, native acceptance,
completion and recovery. Join actual capability, surface, review and handler
registrations. Expose read-only discovery through HTTP, an AI/MCP tool and normal
chat grounding. Installation is distinct from request readiness or authorization.
Unimplemented controller adapters and unregistered components remain unavailable;
existing standalone DNA/protocol/analysis features are not controller adoption.
See `specifications/agent-task-runtime.md` for the contract and verification.

Exit: material and labware describe their actual native boundaries; changing a
declaration is visible on the next discovery; missing handlers/schema references
cannot become installed just by setting a YAML flag. Discovery has no scientific
side effects and supplies no invented saved references. No dynamic execution.

### CC-05b — compiled composition and controller advancement

Implemented 2026-11-20 for the installed material/labware components. The LLM proposes bounded routes from real parked requests; native reviews and original Apply remain separate. See the task runtime contract for validation, durable source/contract pins, revision history and recovery proof. Other domain adapters remain owned by their subsequent slices.

Let the LLM propose bounded compositions of discovered components using declared
schema-compatible bindings. Compile them before native projection using the
existing compiler/diagnostic/policy machinery. Persist the plan and current
interaction under the original objective, with revisions of contracts and inputs.
The controller chooses the next step from verified native results, preserves
working values across dependencies, and replans only under explicit revision.

Review/save/queue/success remain distinct. Native owners retain authorization,
source checks and execution; a plan or model claim cannot execute work. Refuse
unregistered/uninstalled components, incompatible semantic layers, missing inputs,
stale contracts and unsupported engines. Handle loss of acknowledgement and
reconnection without duplicate saves/runs. Known journeys become recipes and
regression fixtures rather than a required catalogue of every possible route.
A future qPCR component must provide real schemas, native review/engine, typed
results and recovery before it can participate; CC-05a installs no qPCR engine.

Exit: a supported ad-hoc multi-component objective compiles and advances from
actual results, with failure/revision/restart proof and ordinary native acceptance.
Then adopt the remaining domain components in CC-06 onward without renumbering.

### CC-06 — formulation, prepared stock, cell source and local sample

Adapt `FormulationJourneyPage`, `useWorkstateProposalFlow`, the existing
`formulation-preparation` adapter, PreparationDraft/MixturePreparationDraft/
CellPreparationDraft and preparation-return contract. Complete all remaining
creation-journey doors, including the local product/sample/equipment variation.

Preserve concept, formulation/specification, recipe, prepared instance and
derivation as distinct outputs. Planning a mixture creates no claim that physical
stock was prepared or received. Use current plan-side operations for planned
mixtures; only explicit preparation/inventory attestation may create actual stock.
If a native adapter cannot express the needed planning state, make that a
declared capability/schema slice before passing the case.

Prompts: 2a and 3; all creation alternatives; clofibrate/bezafibrate regression
requests; multi-ingredient formulation; preparation dependencies needed by 7.

Exit: missing solute and solvent resolve separately under one root task; accepting
an identity remembers its spelling at the correct material level. Component rows,
quantities, units and ontology roles restore after a child intake. Cells retain
the declared density origin (including assumed), protocol link and biological
state. No automatic physical attestation. Typed stock output, when attested,
returns all verified spec/recipe/instance/derivation refs and resumes the intended
addition once. The selected range and concentration/composition read-back match.

Implemented 2026-11-20. The installed preparation component retains native fields,
compiled review and child ingredient bindings on the same root; plan-only Save
creates specification/recipe without physical inventory. Attested stocks return
all five verified identities. Cell sources retain density origin, attached
protocol parameter and declared state. Local concept/product/sample and equipment
creation use native schema forms, including a material-instance UI specification;
physical sample/equipment existence requires explicit attestation. Equipment-only
authoring completes from its actual saved native record; equipment placement is
still a separate review, and arbitrary multi-record authoring is not installed.
Deployment/browser receipts belong to the runtime contract; full Prompt 2a/3/7
vignettes and the rest of the corpus retain their separate coverage statuses.

### CC-06a — protocol lifecycle contract and gap audit

Implemented 2026-11-20 as contract/audit and verification metadata. The accepted
`specifications/protocol-lifecycle-contract.md` records all seven scientist-facing
requirements. The schema-validated `specifications/protocol-lifecycle-audit.yaml`
maps existing record owners, code anchors, reuse/consolidation decisions, ten open
gaps and thirteen acceptance scenarios. Audit completion does not imply lifecycle
implementation or browser verification.

The contract replaces the old prohibition on reviewed local structural edits and
positional step/event identity. Existing schemas/runtime remain unchanged until
the owning implementation slice supplies schema, compiler, native review and
recovery support. Legacy source/workbench/promotion records retain provenance and
read compatibility. The current global/selected-procedure/LPR overlap, empty step
fallback, focused preview ownership and unfinished Execute view are explicit gaps.

Exit: one authoritative record chain and step/deck/reuse/execution contract;
real code/test anchors and existing-invariant verification; every open gap has an
owning slice and acceptance scenario. `lifecycle_verified` remains false until
scenario and scientific read-back evidence supports it.

### CC-07 — protocol source acquisition and branch review

Apply the CC-06a lifecycle contract and PS-01/02. Adapt `ProtocolWorkbenchPage`
and the existing workbench source/drafting services.
Persist source query, selected documents, stored evidence, extraction identity,
branch answers, native edits and source versions as one interaction.

Prompt: 5; protocol source and drafting regression receipts.

Exit: the scientist can select adherent/live branches, ask the AI to revise the
procedure, and switch devices without losing source choices or edited steps.
Reattachment reconstructs the same workbench without repeating extraction or
switching the task into literature intake. Citations and whole-family source
context remain inspectable. An unavailable external source is a reported
dependency failure, not a fabricated protocol.

Implementation receipt: `test-prompts/conversation-controller-cc07-20261120.md`.
Source review is installed; automatic composition completion and canonical
save/attachment remain with CC-08.

### CC-08 — protocol save, attachment, selection and localization

Adapt the `protocol-workbench` and `workstate` native review adapters,
ProtocolWorkbenchSave/Acceptance, `ProtocolAcceptancePanel`, and run protocol
handoff. Replace page-owned return navigation with typed save/attach outcomes.

Prompts: 6 and the protocol-localization part of 7.

Exit: a successful save returns family/procedure IDs and immutable revisions;
attachment binds the reviewed procedure to the originating run once and selects
it in the original editor. Preserve protocol order, lead method, deck lock and
event graph. Source-family and source-only branch records retain their provenance. Lab edits
follow CC-08a and cannot be silently saved as a new global recipe. Restart
between save and attachment, and between
attachment and selection, resumes the remaining step without duplicate refs.

Implemented and deployed; see `test-prompts/conversation-controller-cc08-20261120.md`.
Source-only save and handoff are installed. Local method ownership remains CC-08a.

### CC-08a — local method ownership and effective step view

Implement PG-02/06 and PS-02/03/12 from the CC-06a audit. Extend the existing
local-protocol schema/authoring compiler with reviewed local edits using the
existing protocol edit vocabulary. Branch choices select source steps first;
substitutions and local insert/omit/reorder/replace operations preserve pinned
source IDs, stable local IDs, rationale and scientific constraints.

Consolidate workbench-derived procedures, native localization and run protocol
selection around one effective local-method view. Keep source-only procedures
separate from lab changes; classify/relink legacy records only through reviewed
migration. The run view must apply the local revision, not just return inherited
global steps. Changed methods receive native version/review identities, rather
than colliding on a source-derived fixed v1 ID.

Exit: the in-house binding-buffer scenario and inserted/reordered wash survive
native save, cold/phone restore and pinned run selection without altering the
source. Exact formulation/quantity and unresolved compatibility assumptions are
inspectable; actual lots remain run bindings.

Implemented and deployed; see `test-prompts/conversation-controller-cc08a-20261120.md`.

### CC-08b — step realization, focus and cumulative replay

Implement PG-03/04 and PS-04/05/06. Consolidate existing graph compilers, committed
subgraphs and binding engines behind the authorized effective local method.
Declare readiness/blocked/documentation-only outcomes; executable steps without a
realization cannot appear as successful empty graphs. Scope step/event identity
by attachment/local revision and stable IDs, independent of ordinals.

Wire one step cursor to the saved method and scientific replay: before-state,
current-step effects and after-state. Highlight the correct wells/operations and
support mouse, keyboard and touch inspection of materials, amounts, counts and
conditions. Reuse existing replay calculations for transfers, aspiration, washes
and whole-labware operations. Separate inspection overlays from pending AI draft
ownership and restore cursor/focus/revision through the shared controller/session.

Exit: two protocols with identical step names stay isolated; cumulative replay and
before/after inspection are correct; stepping/reload changes no canonical plan,
actual execution, hardware or unaccepted AI proposal.

Implemented; see `test-prompts/conversation-controller-cc08b-20261120.md` for verification and deployment.

### CC-08c — reusable method/graph publication and instantiation

Implement PG-05/06/10 and PS-07/08/12. Extend the existing local method with a
declared immutable dependency set for effective steps and their graph revisions.
Publish the entire reviewed source/local/graph closure through ordinary native
acceptance. Preserve roles, parameters, constraints and substitutions; keep run
plate instances, actual stock lots, timestamps and files outside the library.

Use existing record-revision integrity and run-planning services. Attachment and
selection remain separate from explicit, reviewed graph instantiation and resource
binding. A changed member blocks publication; partial saves retain one retryable
review/receipt and are not listed as ready versions. An accepted improvement from
a run creates a new local version with source-run provenance.

Exit: a fresh run pins and instantiates the published version; older runs retain
their old source/local/graph pins after head changes. Existing lead methods,
protocol order, deck locks and graphs remain intact on attach/select/reject.

Implemented; see `test-prompts/conversation-controller-cc08c-20261120.md` for native review, browser and deployment evidence. Durable deviation promotion in PG-10 / PS-12 is implemented by CC-08d.

### CC-08d — durable execution and milestone foundations

Implement PG-07/08/10 and PS-09/11/12. Wire the main run Execute view to the real
pinned plan and existing durable execution/evidence services. Replace its empty
local event list and TODO persistence. Manual completion and configured execution
backends preserve actual event identity, operator/timestamps, skips, deviations,
plan correspondence and interruption/retry history.

Declare scientist-facing planned/executed/analyzed projections over independent
execution and analysis facts. Preserve existing run status compatibility; new
schema/API/label support must precede writers. Executed requires durable actual
completion evidence. Analysis completion remains unavailable until the CC-12/13
input/result contracts prove it; file upload alone does not supply that evidence.

Exit: execute a plan with a volume deviation and skip, restart and switch devices;
actuals restore once and the pinned plan/library remain unchanged. Replay is
read-only. Backend/manual attempt status, actual completion and analysis state are
separately inspectable; improvements require explicit publication under CC-08c.

Implemented; see `test-prompts/conversation-controller-cc08d-20261120.md` for execution, recovery, improvement and deployment evidence. PS-11 reanalysis and the Analyzed milestone remain CC-12/13.

### CC-09 — continuous experiment through Prompt 7

Main-experiment implementation and browser/persisted replay verified 2026-11-21; separate Prompt 1b verified. The independent easy1 gate remains blocked by missing aliquot `ALQ-PR9-TEST-CLO-001`, so the entire CC-09 campaign is not closed. See `test-prompts/conversation-controller-cc09-20261121.md` for live sources, explicit operator follow-ups, native Undo/retest, restart/phone recovery, scientific read-back and deployment evidence.

Run the original dependent sequence 1 → 2 → 2a → 3 → 3a → 4 → 5 → 6 → 7 in
one disposable run. Run 1b as its separately defined branch. Use controller-bound
follow-ups and native review throughout; do not reset context between prompts.

This is the first cross-domain completion gate for the planned experiment.
CC-08d separately proves execution persistence; PS-13 in CC-16 proves the whole
PDF-to-analysis lifecycle after the data/knowledge slices. Apply the CC-06a
identity and provenance contracts throughout.

Prompt 7 must resolve missing
reservoir/materials while retaining the pinned protocol, substitutions, mixture
and exact well set. Read back 32 wells, final 10 mL batch, source-stock identities,
8-channel transfers, 3.2 mL delivered and 6.8 mL remainder. Preserve cells and
their growth/assumption provenance through incubation and washes; untargeted
wells and earlier events remain unchanged. Numeric expectations come from the
source fixtures and existing scientific rules, never prompt-specific TS logic.

Exit: browser, persisted-record and replay evidence for every main-experiment
scenario, including mixed detours and the post-composition/pre-transfer restart.
Earlier receipt workarounds or a manually repaired fixture do not pass this gate.

### CC-10 — DNA ingestion, collection and alignment

Implemented 2026-11-21 on :5192. Native import, immutable collection review, real MAFFT execution, cold phone/API-restart recovery, dropped acknowledgements and numeric/source read-back are verified. See `test-prompts/conversation-controller-cc10-20261121.md`. The separately missing original DNA wording remains an inventory gap; no CC-11 or full-corpus certification is claimed.

Adapt `DNAAlignmentPage`, existing ingestion/collection FormDraftService adapters,
SequenceService, sequenceRuntime and the current MAFFT/result surfaces.
The first action is DNA ingestion: paste/upload/fetch, review actual bases and
explicitly import selected sequences into the project. Then select pinned
members, save the collection, run MAFFT through its existing explicit boundary,
and deliver the saved alignment artifact back to the same task.

Exit: names, accessions, sequences, project membership, selection and parameters
survive reattachment. A saved collection is distinct from a successful alignment;
the controller verifies the run and artifact. A lost execution acknowledgement
reopens the existing run. Changing a source never silently changes pinned inputs.
Run real MAFFT as well as deterministic failure fixtures.

### CC-11 — oligo comparison and the longer genomics vignette

Revised 2026-11-22 following `specifications/gc-fid-workflow-simplification.md`
and the scientist's GC reassignment example. The shared **Journey Map** is now
implemented, specified in `specifications/journey-map.md`, with evidence in
`test-prompts/journey-map-integration-20261122.md`. GC simplification and CC-10
share a merged base while retaining separate coding branches and runtime data.
This delivers the navigation prerequisite before CC-11b. CC-11a is audited and
CC-11b/c/d/e/f are implemented for the located acceptance contracts; original DNA wording remains a separate CC-16 source gap.
Shared navigation and the audit do not complete CC-11. Scientific requirements S1–S8, gaps GG-01–13 and
acceptance scenarios GS-01–14 are defined in
`specifications/cc11-genomics-contract.md` and
`specifications/cc11-genomics-audit.yaml`; evidence and limits are in
`test-prompts/conversation-controller-cc11a-20261122.md`.

Every CC-11 surface follows the GC simplification rules: one explicit action per
meaningful scientific decision; compile/accept remains inside native commits;
the scientist's own Save need not produce a second review/Accept gate. AI changes
remain inspectable before adoption. An action that runs an engine says so and
uses durable native execution/recovery. Keep the alignment, sequence, coordinate
map or other scientific artifact visible while editing its decisions. Put
secondary metadata and advanced settings in expandable sections. Show progress,
a saved receipt and a useful next action. Reload derives completed milestones
from saved records and restores unfinished values from controller working state.

- **CC-11a — capability and scientific contract audit. Complete 2026-11-22.**
  Located the longer vignette in architecture map section 6 and the shipped
  oligo specification; original DNA wording remains separately unlocated.
  Audited eight components and twelve native action declarations, including the
  schema-only conservation save. Defined scientific handoffs, coordinate/source
  carry, revision rules and completion criteria with checked coverage. Native
  placement and specificity are reusable; conservation policies/persistence and
  actual design remain implementation gaps. Controller availability is unchanged.
- **CC-11b — conversation-owned oligo comparison. Complete 2026-11-22.** Adapt the shipped
  `oligo-placement` review and viewer. Retain oligo revisions, contextual roles,
  immutable backbone, orientation, scores, coordinate maps and artifacts under
  the same task. Missing oligos open a child sequence intake and return to the
  exact saved parent fields. Use the shared Journey Map and native Save/Run
  actions, without duplicate review screens. Resolve GG-01/02 and the relevant
  revision work in GG-10; verify GS-01–03 and GS-12/13. Completion requires a
  succeeded run and authorized artifact read-back, not preparation or a UI flag.
  Delivered one Run/Save gesture, durable modified-oligo child intake, real MAFFT
  and source/base-map verification, read-only saved inspection and explicit
  comparison revision under the original task. GG-01/02 and GS-01–03 are verified;
  GS-12/13 have bounded comparison evidence, while their broader descendant and
  full-workflow requirements remain open. Receipt:
  `test-prompts/conversation-controller-cc11b-20261122.md`.
- **CC-11c — conservation and discriminatory regions. Complete 2026-11-22.** Reuse the audited
  conservation work; persist selected regions with exact alignment/source
  revisions and coordinate transforms. Region changes create revisions and mark
  dependent designs for review without losing prior results or manual edits.
  Resolve GG-03–06, the region part of GG-08 and retained search coverage GG-13;
  verify GS-04–07. Reconcile the historical u3wire/u4envelope work before replacing
  it. Implement or explicitly refuse metric/denominator, imputation, uncertainty
  and convention policies; validate integer maps against pinned source bases.
  Pooled conservation is not target/outgroup discrimination. Save actual native
  region records with immutable artifact/declaration/group lineage.
  Delivered registered formulas and explicit unsupported-policy refusals, pinned
  artifact/source map validation, native append-only region decisions, exact
  readable descendant review, retained bounded search evidence and one native
  Save with Journey Map restoration/revision. GG-03–06 and GS-04–07 are verified;
  GG-08/10/13 retain bounded region/search evidence while design/specificity and
  full workflow requirements remain open. Real MAFFT backbone and native records
  pass desktop/390px/320px, API restart, lost acknowledgements and keyboard Save.
  Navigation/search providers and the manual descendant are explicit fixtures.
  Receipt: `test-prompts/conversation-controller-cc11c-20261122.md`.
- **CC-11d — primer/probe design.** Implement any missing native design operation
  with declared constraints and scientific acceptance. Carry selected regions
  and coordinate provenance into candidates; distinguish computational proposals
  from experimental binding or performance. Resolve GG-07/08; verify GS-08/09.
  Select and qualify an actual versioned algorithm, expose evaluated/failed/
  unresolved criteria, and preserve authored candidates as authored. Existing
  create_oligo/save_assay operations alone do not fulfill design.
  Implemented using qualified upstream Primer3 2.6.1, versioned region windows,
  explicit supported constraints, generated/authored origins, independent full
  source/alignment/product checks, native candidate/oligo/assay/readout chemistry,
  one native Run then one native Save, and append-only saved decision revision.
  Real-engine desktop/390px/320px proof covers API restarts, lost Run/Save
  acknowledgements and exact native read-back. GG-07 and GS-08 are verified;
  GG-08/GS-09 retain the design portion while CC-11e specificity stays open.
  Receipt: `test-prompts/conversation-controller-cc11d-20261122.md`.
- **CC-11e — specificity.** Bind BLASTn/virtual PCR to explicit comparator sets,
  dataset versions, parameters and saved results. Expose execution in the primary
  action and recover the existing run after a lost acknowledgement. Resolve
  GG-09/13 and specificity lineage in GG-08; verify GS-09–11. Retain comparator
  membership, coverage/exclusions, limits and strand/topology coordinates.
  Negative evidence is bounded by the searched set/settings; failed, capped or
  unsearched members remain unresolved. Reuse native runners.
  Implemented using qualified actual BLAST 2.17.0 and native virtual PCR 1.0.0,
  exact comparator revisions/dispositions and original-objective coverage,
  complete raw per-query reports, bounded negatives and caps/ambiguity, native
  scoped Run/Save, accepted-receipt recovery and append-only findings revision.
  Desktop/390px/320px proof verifies both engines, original chemistry/lineage,
  reverse and circular coordinates, API restarts, lost responses and keyboard Save.
  GG-08/09/13 and GS-09–11 are verified for supplied comparator collections.
  Live public search and the full continuous workflow are not qualified here.
  Receipt: `test-prompts/conversation-controller-cc11e-20261122.md`.
- **CC-11f — continuous workflow and revision proof. Implemented and verified.** Run the shipped comparison
  and longer vignette with real engines, source read-backs, interruption and
  mobile/browser proof. Revisit an earlier accepted assignment after inspecting
  later results; preserve accepted history and later manual work, identify the
  exact affected descendants, and explicitly update only those results. A
  completed journey remains revisable; revisiting alone performs no write/run.
  Resolve GG-10/11 and verify GS-12–14 plus each owning slice's scenarios. Keep
  GG-12/original-dna-prompt under CC-16 rather than inventing missing wording.
  Delivered native continuation, retained intake search/selection pins, exact descendant review and selective updates, revision during later manual work, and real-engine desktop/mobile/restart/lost-response proof. Receipt: `test-prompts/conversation-controller-cc11f-20261122.md`.

Saved checkpoints are append-only revisions, not irreversible navigation gates.
Working drafts remain editable. Derived results pin their upstream revisions;
changing an input preserves prior results and exposes which need review or
recomputation. Tentative assignments, unknowns and known absences remain distinct
from confirmed findings and zero measurements. Revision conflicts are shown at
the affected decision rather than clearing the whole downstream workspace.

Exit: the shipped comparison passes real-engine, immutable-backbone, child-intake,
revision and restart checks using the simplified UI and Journey Map. The longer
vignette passes only after its actual requested operations and coordinate/source
carry exist. CC-11f now supplies this scientific and browser evidence for located
sources. The original wording gap and full-corpus certification remain under CC-16.

### CC-12 — run data attachment and GC-FID standard review

Apply PG-08/09 and PS-10: link stored original bytes to the actual execution,
measurement context and pinned analysis inputs; keep execution and analysis
status independent.

Adapt existing storage providers, acquisition-package/entry linking, the
`gc-review` FormDraftService adapter and chromatogram review. Preserve provider
file identities/checksums, source run, method revision, integration parameters,
reviewed run and named-peak assignments in task state.

Exit: attach the real 35077 standard package to a disposable run; inspect and
integrate its trace; name peaks through reviewed ontology-linked assignments;
return verified method/run/artifact references to the conversation. Resume
mid-assignment and after execution without duplicate runs or assignments.
Keep the existing manual and source-file identities in the receipt. Raw files
stay in the configured NAS/S3 provider, outside git and record payloads.

### CC-13 — GC-FID sample comparison and quantification

Implemented; see `test-prompts/conversation-controller-cc13-20261121.md`. The matched real pair supports a provisional selected-subset relative comparison. Full standard qualification and real absolute quantities remain unresolved; no preparation facts are invented.

Prerequisite from CC-12 real-file testing: reconcile the bundled integrator's
settings/units and saturation/overlap handling against the manual. Its tested
Area Reject 100 pA·min configuration produced five candidates, rather than the
expected 36 resolved standard peaks. Do not carry this unqualified result into
sample quantities. Retain prior attempts while reviewing corrected integration.

Apply PS-10/11: accepted analysis results and their exact inputs/method/parameters
establish the analyzed milestone; reanalysis preserves actual execution and prior
results. Evidence/claims retain the CC-06a knowledge-layer distinctions.

Adapt `AnalysisPage`, existing comparison/calibration operations and AnalysisRunner.
Bind the sample, reviewed standard, method, response/calibration data and relevant
preparation/dilution inputs by pinned identity. Persist the current comparison,
peak matching decisions and parameters before leaving the page.

Exit: the chosen sample is compared against the named 35077 standard; reported
peak quantities retain units, calibration assumptions and source artifacts.
Distinguish area fraction, calibrated quantity and mass/concentration outputs.
Missing calibration or ambiguous peak identity remains unresolved rather than
being labelled quantitative success. Reload/device changes reopen the same
results with no engine invocation. Validate numeric output independently of
the screenshot using the recorded method/manual expectations.

### CC-14 — flesh out and implement Prompt 8's image-analysis outcome

Before coding its completion path, establish a representative image fixture and
the requested operation, channel/dimension mapping, well/run association and
usable Napari integration boundary. Record agreed acceptance beside Prompt 8
and update its manifest status explicitly. File linking and a working image
analysis are separate deliverables in this slice.

Reuse configured NAS/S3 storage and data-reference/analysis ownership. Build any
missing viewer/worker capability as a declared native operation. Admit file
linking and the agreed analysis operation through the component contract, with
their own verified completion evidence. Pin source files, channel/dimension and
well/run mappings, parameters and engine/version as required by that operation.
The server fact reader must distinguish attached files, reviewed inputs, execution
attempts and verified saved results. A later failure must not erase an earlier
saved result; stale inputs require explicit native review before another run.

Register the native boards and presentation rules and attach their reviews and
typed results to the original controller task. Declare consumed revisions and
downstream review requirements rather than assuming every mapping change can
reuse an analysis. Qualify the shared projection and applicable recovery faults
alongside the actual image operation.

A desktop-only Napari process needs an honest device handoff and reachable saved
results. Declare its admission, launch, acknowledgement and result verification
boundary; launching a process is not verified analysis completion. A phone must
retain the task, conversation and pending selections, explain the device
requirement and inspect saved results where supported. Do not present a placeholder
or generic external link as a working image-analysis surface.

Exit: real files linked to this run and pinned protocol; the agreed actual image
operation produces an inspectable saved artifact with verified source and result
references; task/selection/results survive reconnection and device handoff.
Installed boards open and focus at desktop, 390px and 320px, including keyboard
navigation. Missing mappings, unavailable workers, stale/forbidden files and
failed/uncertain attempts remain explicit. Inspection performs no scientific
write or rerun. No filename-derived biological/channel claims. Prompt 8 remains
blocked until its scientific acceptance and these component checks pass.

### CC-15 — readout-scoped plate/control example

Apply PG-09/PS-10: contextual assertions and evidence cite actual biological and
measurement conditions including deviations, plus raw file and analysis lineage.

Cover the second architecture-map vignette so it is not lost from the inventory.
Reuse well-group, measurement-context, context-role, assertion and evidence
records and ordinary semantics handlers. Read the canonical knowledge example.

Admit this capability through the same component contract. Keep assignments,
assertions and evidence with their existing native owners; derive completion
from readable saved records and observed revisions. Declare the well-group,
readout and measurement-context bindings and verify them when returning typed
results to the controller. An expectation, prediction or role assignment cannot
stand in for an observed measurement or its evidence.

Register the native decision boards and shared server projection for chat and
Journey Map. Declare consumed group/context/readout revisions and native review
requirements when membership, scope or evidence changes. Preserve accepted prior
interpretations and pending later work while the scientist reviews affected
descendants. Qualify stale/unauthorized context, missing evidence, conflicting
edits and duplicate acceptance, plus reload/restart and desktop/phone recovery.

Exit: the same well group retains membership while two selected readouts expose
their respective roles and justifications. Expectations and derived predictions
remain distinct from observed evidence. Reload restores the intended scope;
chat, native boards and Journey Map agree on verified facts and required review.
All available boards open/focus on desktop, 390px and 320px with keyboard access.
Inspection changes no scientific records. Roles/biological specificity are not
inferred from a channel's colour or ID.

### CC-16 — remaining component adoption, full corpus campaign and return-path retirement

Implementation in progress, 2026-11-23. Material acquisition, labware creation,
formulation/preparation, local records, local equipment, protocol source review
and protocol handoff now use declared native boards and the shared server facts
projection. The per-family implementation/qualification inventory is
`specifications/cc16-component-adoption-audit.yaml`; its completion gate is
required by the coverage ledger. Native and browser qualification for this pass
is recorded in `specifications/cc16-component-adoption-20261123.md`. This does not
complete CC-14, CC-15, the full
protocol lifecycle, the independent easy1/DNA source gates or full GC quantities.

Include PS-13 from the CC-06a audit: the complete source PDF → local method →
step graphs → published version → planned/actual run → analysis/evidence chain.
Contract/audit completion and isolated native tests cannot certify this gate.

Complete these implementation layers before declaring the campaign passed:

1. **Inventory remaining adoption.** Map each ledger case and its reused adapters
   to native owners, fact readers, presentation declarations, boards and conformance
   receipts. Record installed/optional-unavailable status and unresolved native
   gaps. Carry forward completed GC/genomics adoption; do not reopen CC-11a–f.
   Earlier case-level scientific proof alone does not certify the new contract.
2. **Adopt remaining families.** Add the missing declarations, authorized readers
   and boards for material acquisition, labware, formulation/preparation,
   protocol authoring/handoff/execution and other ledger capabilities as needed.
   Reuse the same component across journeys and retain native scientific owners.
   Qualify revision/dependency behavior, unknown facts, native refusals and
   applicable recovery faults per family before replacing its task-facing path.
3. **Close scientific and source gaps.** Recover the exact easy1 aliquot and the
   original DNA wording; qualify the still-unresolved GC standard/quantification,
   image outcome and protocol lifecycle requirements. A component wrapper cannot
   close these gaps. Preserve blocked cases and their owners until real evidence
   satisfies the existing scientific acceptance; never substitute easier fixtures.
4. **Run the integrated campaign and retire qualified paths.** Use the common
   projection and admitted components throughout each case, with the continuous
   native read-backs and fault evidence below. Retire task-facing legacy return
   behavior only after its replacement and compatibility/recovery are verified.

Run every ledger case through the Conversation Controller on the served revision.
Exercise normal paths and each named fault; retain continuous-run state where
the source requires it. Include all creation doors and the independent easy1,
DNA, GC and contextual-role branches, plus Prompt 8 when its acceptance is defined.
Repeat on desktop and phone and across an actual server restart.

For each case capture: verbatim prompt, entry state, served commit, original
conversation/task IDs, interaction sequence, scientist decisions, native review
identity, saved record/run/artifact IDs and revisions, screenshot, read-back and
recovery outcome. Label fixture extraction/AI responses separately from live
provider/engine verification. A replayed model response alone is not live proof.
Record the component declarations/boards used, native completion references,
source freshness, execution attempts, current/viewed position and revision carry.
Prove chat, native tools and Journey Map agree after recovery, including an earlier
revision while later work is unfinished. Run installation and shared component
conformance checks alongside domain-specific scientific checks. Document a reason
for every inapplicable fault; a generic helper test cannot replace native proof.

Exit: every required case has both scientific proof and component conformance on
the served revision; none is missing, deferred or blocked while the corpus is
called complete. Every substantive detour persists the same root task, retains
the conversation and resumes the correct remaining work. Only then remove migrated
page-owned returnTo/materialReturn/journeyReturn behavior from task paths.
Keep explicit compatibility/recovery for old bookmarks and standalone tools.

## Dependencies and release gates

Order: CC-04 → CC-05 → CC-05a → CC-05b → CC-06 → CC-06a → CC-07 → CC-08
→ CC-08a → CC-08b → CC-08c → CC-08d → CC-09, then CC-10 → CC-11,
CC-12 → CC-13, CC-14, CC-15, finally CC-16. JCC-01–05 and CC-11a–f are delivered;
the next new capability is CC-14 after its scientific acceptance is defined.
CC-14 acceptance discovery and the CC-16 adoption/source-gap inventory can proceed
independently. This ordering does not require parallel agents.

Each slice is a reviewable delivery with schema/config changes first, meaningful
failing lifecycle/adapter tests, existing native-service checks and browser proof.
Parameterize the common failure checks across adapters; browser-drive every case's
normal path and the relevant recovery transitions for its family. Record a reason
for an inapplicable fault (for example, engine interruption on a selection-only
action). Preserve explicit live provider/engine checks alongside deterministic
fixtures rather than multiplying all expensive browser cases indiscriminately.
Maintain separate statuses for implemented, deployed and browser-verified.
An unavailable source/engine blocks that case; it does not turn into a pass.

For remaining component deliveries, use the authoring manual and existing
`scaffold:journey-component` command where a new component is needed. Complete
native ownership/qualification before admitting it. Run
`npm run check:journey-installation` and `npm run test:journey-components`, extend
their native conformance bindings for each adopted family and qualify every
available board's rendered anchor/open/focus, including keyboard and phone use.
Required installation failures block startup; optional unavailable capabilities
retain explicit diagnostics. Installation success never grants request readiness,
authorization or scientific completion. Preserve native evidence and pending work
when later attempts fail or input revisions need review.

Start with the local integration checkout. Use disposable actor/project/run
records for accepts and analysis execution; verify existing scientist records
remain unchanged and remove test scientific fixtures before their actor.
Deploy verified changes consistently to :5174, :5192, :5193 and :5396, checking
served revisions and health. Record existing unrelated test/typecheck failures
against baseline rather than weakening their assertions.
The JCC implementation receipt verifies :5174 and :5192 only; it does not satisfy
the other-instance deployment gates for the remaining CC campaign.

Adopt adapters individually through declared availability. Preserve standalone
native paths until their replacement is verified. Introduce compatible readers
for any new durable state before enabling writers, and keep accepted records
and receipts intact through rollback. Neither rollback nor cleanup discards
the scientist's task or rewrites their scientific records.

The remaining CC-09 gate is recovery of the original `ALQ-PR9-TEST-CLO-001` source and a complete independent easy1 retest. CC-11a–f and their JCC adoption are complete for located sources; there is no CC-11g. CC-14 implements the agreed image capability through the component contract; CC-15 does the same for readout-scoped controls. CC-16 completes adoption of the remaining families, closes the existing scientific/source gaps (including original DNA wording), runs the full corpus campaign and conditionally retires migrated return paths. CC-10's original receipt verifies :5192; the later JCC receipt records GC/genomics deployment on :5174/:5192 within its stated scope. Per-slice receipts and the lifecycle/genomics audits distinguish implemented behavior, component adoption, deployment and full corpus verification.
