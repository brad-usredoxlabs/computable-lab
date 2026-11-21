# Protocol lifecycle contract

Status: Accepted contract; implementation gaps remain open (CC-06a, 2026-11-20).
Owner: Conversation Controller protocol rollout.

This contract records the scientist's seven requirements and governs the protocol
work in CC-07 onward. It refines `compiler-specs/50-protocol-lifecycle.md` and
supersedes its old prohibition on reviewed local structural edits and positional
step/event correspondence. `protocol-worldview.md` remains a historical audit.
Foundational principles, compiler/native review, authorization and knowledge-layer
semantics remain authoritative. Accepting this contract does not install a new
runtime capability or certify the complete lifecycle.

The machine-readable [implementation audit](protocol-lifecycle-audit.yaml) records
existing code, open gaps, owners and acceptance scenarios. Those scenarios are
requirements, not executable browser receipts. Current passing native tests prove
only their named existing invariants.

## The seven requirements

| ID | Scientist-facing behavior | Completion evidence |
| --- | --- | --- |
| P1 | Ingest protocol intent from a PDF. | Stored original, content identity, page/quotation provenance, extracted family and explicit unresolved facts. |
| P2 | Edit a lab-local version while preserving the global source. | Pinned source/branch, reviewed local edits and substitutions, rationale, exact effective local steps. |
| P3 | Associate each executable step with its event subgraph. | Stable step/event correspondence, reviewed graph revisions and resolved or explicitly missing inputs. |
| P4 | Select a step and see its effects on deck labware. | Correct protocol attachment/step scope, affected wells/operations highlighted against the preceding cumulative state. |
| P5 | Play steps forward/backward and inspect their effects. | Before/after contents, volumes, concentrations, conditions and event provenance at each cursor position. |
| P6 | Promote a protocol with its event graphs for reuse. | One reviewed, immutable local method version pins its source, effective steps, graph dependencies and reusable bindings. |
| P7 | Attach it to a planned run, execute it, then analyze its data. | Pinned plan, persisted actual timestamps/deviations, result-file provenance, analysis results and explicit assertion/evidence links. |

```mermaid
flowchart LR
  PDF[Stored PDF] --> GLOBAL[Global protocol family and source branches]
  GLOBAL --> LOCAL[Lab-local method and step graphs]
  LOCAL --> LIBRARY[Reviewed reusable version]
  LIBRARY --> PLAN[Run plan and actual resource bindings]
  PLAN --> ACTUAL[Execution timestamps and deviations]
  ACTUAL --> DATA[Stored result files and analysis]
  DATA --> KNOWLEDGE[Contextual assertions and evidence about claims]
```

The AI conversation owns the objective throughout this chain. It remains
available on every surface, including loading, failure, clarification and phone
handoff. Pages expose native tools to the controller; page callbacks do not own
the route back. AI proposals pass through the deterministic compiler before
native projection; ordinary Accept/Reject/Revise boundaries remain explicit.

## Record ownership and identity

- **Document truth:** stored vendor/document bytes plus page evidence preserve
  what the source says. A selected branch never deletes alternatives or source
  context from the global family.
- **Global protocol:** existing `protocol` (`protocolLayer: universal`) owns the
  source recipe, branches, abstract roles and declared parameters. A source-only
  selected procedure may remain a derived `protocol` with a pinned family source.
  Selecting a source branch and making a lab adaptation are separate decisions.
- **Local method:** existing `local-protocol` (`protocolLayer: lab`) is the
  authoritative owner of reviewed lab choices, substitutions and local step
  edits, inheriting a specific global revision. A materialized effective-step
  view belongs to that local revision. CC-08a implements its schema-declared method edits with the shared human/AI
  protocol operation applier. Workbench saves, native local-method authoring,
  localization and pinned run selection use the same effective view.
- **Step realizations:** existing `event-graph` records and immutable
  `record-revision` references represent reviewed step subgraphs. A local library
  version must pin the complete step-to-graph dependency set. CC-08c must add the
  missing schema-declared ownership/reference representation to the local method;
  a mutable `subGraphRef.id` alone does not establish this bundle.
- **Run intent:** existing `run` is the study-session header; `planned-run`, where
  used, owns execution intent and resource bindings. Ordered protocol attachments
  select pinned method versions; attachment and graph instantiation are distinct
  native effects. Appending a method preserves the existing lead method and graph.
- **Actual execution:** the actual event graph and existing execution/evidence
  records own what occurred. `execution-run` remains the operational envelope for
  applicable execution backends. Manual execution must have an equally durable
  actual-record path. Displaying a preview never establishes actual execution.
- **Analysis and knowledge:** existing acquisition/data references, analysis
  revisions/runs/results, contexts, assertions, claims and evidence retain their
  distinct meanings. This contract does not introduce replacement record kinds.

Example: the source names Thermo binding buffer; the local method selects the
lab's in-house buffer formulation with a rationale and explicit compatibility
assumptions. Today's prepared bottle/lot belongs to the run's bindings. Concept,
formulation, prepared instance and aliquot retain their separate identities.
Substitution must retain concentration/dose constraints; an unresolved composition
or suitability question remains visible to the scientist.

Before CC-08, the workbench saved both its family and edited procedure as
`protocol` records. CC-08 restricts new source saves to unedited branch
selections: edited working drafts remain retained and require the local-method
review implemented by CC-08a. Existing records remain readable with their original
provenance. CC-08a must classify source-only variants versus actual lab edits
and migrate/relink only through a reviewed operation. No background rewrite of existing scientist data
is authorized by this contract.

## Local editing and correspondence

Reviewed local editing may add, omit, reorder or replace steps as well as adjust
parameters and materials. It records the source revision, affected stable source
step IDs, new local step IDs where needed, the change and rationale. Reordering
never changes the identity of an unchanged step. Ordinals are presentation order.
Source branch resolution precedes local edits; changing branches invalidates the
local projection until it is reviewed against the new source selection.

Preserve source-to-local-to-plan-to-actual mappings by identity. Namespaces include
the protocol attachment/local revision so two protocols can both have `step-1`.
Each realized event has stable identity and step membership; macro expansion and
multi-channel fan-out retain explicit one-to-many correspondence. Recompilation,
reorder and reload must not infer identity from array position or silently
reattribute an existing event to another step.

An executable step reports `needs realization`, `blocked`, or `reviewed` as
appropriate. Missing facts, unsupported actions and stale graphs are diagnostics,
not successful empty graphs. Documentation-only steps may explicitly have no
deck effect; preserve their text and provenance without inventing a lab action.
All writes still require the existing structural validation, lint, permission,
source-revision and native acceptance checks. New capabilities remain unavailable
until the corresponding schema, compiler, handler and recovery path exist.

## Step inspection and replay

The cursor identifies a step boundary on the effective local method. At step N:

1. Replay the preceding reviewed steps to obtain the before-state.
2. Apply step N's realized events to obtain the after-state.
3. Highlight N's operations and affected wells against that cumulative context.
4. Expose the delta and before/after values through mouse, keyboard and touch
   inspection, including material provenance, volume, concentration, cell count,
   temperature, duration and instrument settings where declared.

A wash, aspiration, transfer or whole-labware operation must retain its source and
target effects; replay must not reduce every operation to an addition. Existing
scientific replay engines remain the calculation authorities. Distinguish planned
replay from actual replay when execution deviates.

Forward/backward movement is read-only inspection. It never undoes physical work,
erases timestamps, mutates the canonical plan, applies an AI proposal or executes
hardware. Inspection overlays and an unaccepted AI draft have separate ownership;
step focus must not overwrite, accept, reject or persist that pending proposal.
Reload/phone handoff restore protocol identity, revision, focused step and cursor
as controller/workspace state, with source checks and explicit stale diagnostics.

## Reusable publication and run instantiation

Publish a reviewed local method with the source/local revisions, effective step
order, per-step graph revision pins, role/parameter definitions, substitutions,
constraints and provenance. The publication review shows the whole dependency
closure. Recheck all members before acceptance; incomplete saves retry the same
review/IDs and never expose a partially published method as ready for reuse.
Research reuse and regulated approval remain separate authorization facts.

Reusable graphs express roles and well selections/parameter bindings. Run-specific
plate instances, stock lots, actual timestamps, deviations and result files remain
on that run. A lab-local equipment preference may be reusable, while this run's
actual equipment identity and observations remain traceable in its bindings.

A new run pins the selected reusable version and binds its actual resources.
Missing bindings remain explicit, so `planned` alone does not imply executable
readiness. Instantiate the composed plan through a reviewed native operation;
method selection/navigation do not silently replace an existing graph. Source or
library updates create a new version; an old run never drifts to a newer head.
An improvement learned during execution becomes a separately reviewed local
revision with provenance back to that run; preserve the old plan and actual log.

## Planned, executed and analyzed milestones

These are scientist-facing milestones over persistent facts. Execution and
analysis retain independent statuses underneath, including running/paused/failed,
repeat execution attempts and multiple analysis revisions.

- **Planned:** run intent and selected method revision are saved; show unresolved
  readiness requirements separately. No execution claim follows from attachment.
- **Executed:** the required steps/events have durable completion, skip or
  deviation dispositions, operator/timestamps and an actual event-graph/evidence
  link to the pinned plan. Skips/deviations remain visible; completion does not
  claim that the original procedure was followed without changes.
- **Analyzed:** stored input data is linked to that actual run, and an accepted,
  successful analysis result pins its inputs, method/parameters, revision and
  accessible outputs. Upload alone cannot establish this milestone. Reanalysis
  adds a revision/history entry and leaves the actual execution unchanged.

CC-08d and the analysis slices must declare the projection rules and API contracts
before enabling these labels. The current `run.status` enum is unchanged by this
slice; UI labels must never be written into unsupported schema values.

Assertions may begin as predictions before execution or be authored after a read.
Evidence can support or refute an assertion about a reusable claim in a biological
context. Pin actual conditions, including deviations, and the measurement context,
raw file/analysis provenance and result. Claim, contextual assertion, evidence and
analysis completion remain distinct. No causal assertion is automatically proved
by a successful analysis job.

## Acceptance and implementation boundaries

The audit assigns each open gap and scenario to an explicit following slice.
CC-07 retains its source/branch/controller scope. CC-08 retains save/attach/select;
CC-08a owns local method consolidation; CC-08b owns step realization and playback;
CC-08c owns reusable publication and instantiation; CC-08d owns durable execution
and milestone foundations. CC-12/13/15 own data, analysis and contextual knowledge
joins; CC-09 and CC-16 retain their continuous-experiment/full-corpus gates.

CC-06a succeeds when this contract, the code-backed audit, reference checks and
updated plan agree. Whole-lifecycle verification requires the audit's scenarios,
actual browser/run/artifact proofs and recovery checks to pass. File presence or
passing isolated native tests cannot stand in for those proofs.

## CC-06a verification receipt — 2026-11-20

The code/behavior audit uses baseline `0c72dce2e`. The new Ajv-backed audit and
coverage checks plus the selected native suites pass **108 server checks across
13 suites** and **25 UI checks across 3 suites**. The audit validates all seven
requirements, registered record schemas, current code anchors, scenario/gap/slice
references and historical-document precedence. Negative checks refuse invented
verification states, unsupported completion claims, closed gaps without receipts,
and planned scenarios presented as browser-verified. Corpus completion also
requires this protocol lifecycle's own evidence.

Native checks cover stored source/branch/draft review, immutable protocol handoff,
role-bound plan production, planned-run pins, execution-evidence schemas and
step-focus/preview behavior. Their reproducible commands and receipts live in the
audit's `checks` section; they prove the named current invariants, not PS-01–13.
The three-test `localPlanEventGraph.test.ts` suite is blocked in its setup by an
old assertion expecting 27 event types while the schema declares 28. This was
reproduced in the unchanged baseline checkout and remains a recorded known failure.
Server typechecking retains the same six existing multipart diagnostics.

CC-06a adds contract/audit schemas and tests without enabling any protocol handler,
changing run statuses, executing a protocol or rewriting scientist records. The
13 lifecycle acceptance scenarios retain `status: planned` and `browser: not_run`;
`lifecycle_verified` and full corpus completion remain false. Fresh scientific
workflow/browser verification belongs to their owning implementation slices.
Private logs and baseline/protected-record/deployment receipts are retained in
`~/.local/state/computable-cc06a-20261120/`.

The implementation/audit commit `9e685ecb3` is synchronized across :5174, :5192,
:5193 and :5396. All four APIs are healthy with identical component catalogues;
protocol controller handlers remain unavailable pending their implementation
slices. Six protected scientist record revisions and payload fingerprints match
the pre-slice snapshot. Native tests use isolated temporary repositories.


## CC-08a local-method review

A workbench source save always preserves the selected source-only procedure.
If a local-method review is supplied, the same ordinary FormDraftService review
also stages a separate `local-protocol`. Its `method` owns rationale, ordered
native edit operations, stable inserted IDs, selected source IDs, source role
correspondence, approved metadata changes and a pinned source run/deviation.
Its `inherits_from.revisionRef` pins the unchanged source procedure. Material
substitutions pin saved material/formulation concepts with rationale, optional
controlled Quantity, affected source steps, and explicit compatibility status
and assumptions. Actual bottles and lots remain run bindings.

Branch selection occurs before edit replay. Source step identities survive
reorder/replacement; local additions keep their minted identities. All consumers
use `effectiveLocalMethod`; `/protocols/:id/effective?revisionId=...` is an
authorized read of this view. The local title, material snapshots, original
constraints and outstanding assumptions are inspectable. A role quantity does
not automatically rescale source instructions. Unresolved compatibility and
unclassified legacy macro actions block native realization while remaining
readable for review.

The native `local-method` authoring adapter accepts `save-local-method` with an
existing source/current local ID, edit operations and review. Accept creates a
new version with pinned `supersedes` and origin links; earlier methods and runs
retain their old pins. Explicit `legacyAdaptationId` migration checks the source
family and reviewed structural content, then links its immutable revision. It
never rewrites or silently reclassifies historical records. This native adapter
is not an additional automatically composable controller component. Publication
of the step/graph closure, execution and analysis retain their later slices.


## CC-08b inspection contract

Inspection is an authorized read of the run's attached effective method and
explicit immutable step-graph references. It creates no graph, revision or
execution record. Unpinned, inaccessible, incompatible, unsupported or invalid
realizations are blocked; missing realizations remain needs-realization.
A scientist can explicitly classify a step as documentation-only through native
protocol/local-method review. No scientific action is inferred from prose.

The inspection namespace includes run, attachment, local/source revision,
effective method and run bindings. Graph and event identities also include the
stable step and source event IDs, never ordinals. Source graph revisions are
read through RecordRevisionService; mutable heads cannot supply missing events.
The existing step compiler supplies deterministic binding, and canonical Ajv
validation remains authoritative before replay.

One cursor identifies a step boundary. Earlier reviewed steps establish the
before-state, and the current reviewed step supplies its delta and after-state.
A preceding unresolved step blocks cumulative replay. The existing event replay
engine calculates material, volume, count, concentration and condition state.
Inspection has its own transient channel, separate from the pending AI preview.
Only explicit graph/event correspondence can remove already-present method
events from the baseline; ambiguous duplicate attribution blocks inspection.
Cursor, boundary, method revision and scope persist as lab-session metadata.
A changed scope is diagnosed instead of silently transferring the cursor.

## CC-08c publication and run instantiation contract

A reusable version is an existing `local-protocol` with a schema-declared
publication manifest. Its effective instructions, global source, substitutions,
reusable dependencies and per-step graph revisions form one reviewed closure.
Source method and source run are immutable provenance pins. Physical labware,
stock lots, execution times and result files do not become recipe inputs: graph
resources become declared roles, with explicit parameter-to-event mappings.
Defaults and constraints survive publication. Documentation-only steps remain
explicit. Publication does not infer missing scientific instructions.

The existing FormDraftService stages this closure and rechecks every read at
Accept. Until the originating review is accepted and every immutable member can
be read, the version is absent from the ready library. Interrupted saves retry
one review and the same output identities. Subsequent source-head changes do
not replace the accepted pins; they block a new publication based on stale pins.
A reviewed improvement creates another local version, retaining source-run,
rationale and superseded-method provenance. CC-08d derives improvements from accepted, pinned actual-deviation evidence through
a separate native local-method review and subsequent publication review.

Attachment and selection use the existing native workstate review. They retain
ordered attachments, the lead method, deck lock and current graph. Explicit
instantiation is another native review: bind the run's saved deck resources and
materials, validate parameters, and append canonical planned events. Scoped
instance/step/event correspondence stays on the run graph and survives ordinary
editor saves. Existing plan events remain in place. A role template cannot be
loaded as a concrete editor graph, and actual execution is never started here.

The AI emits `protocol_method` intent into the shared compile/review/Accept flow.
The Conversation Controller retains the exact native review identity; native
fields use that same review. Editing invalidates Accept and requires review.
Cold restore reconciles accepted/rejected/incomplete status without recompiling
or repeating a scientific write. An unrelated pending AI event proposal retains
its owner. The legacy head-only step graph endpoint refuses with
`PINNED_RUN_REQUIRED`; a run-scoped request uses authorized immutable inspection.


## CC-08d execution and milestone contract

The main run Execute surface reads the saved plan and existing execution records.
Starting an observation attempt freezes the concrete plan revision and creates a
separate actual graph. Every scientific write uses the existing native
FormDraftService review/Accept boundary, whether proposed in conversation or
entered in the native fields. Opening, restoring, selecting and replaying are reads.
The Conversation Controller and lab session retain the exact review, working
fields and selected operation across restart and phone handoff.

Existing execution-run, execution-observation and execution-deviation records
retain operator, observed times, command receipts, stable planned/actual event
correspondence, skipped dispositions and explicit deviation rationale/relevance.
Interrupted acceptance retains its review and output identities; retry does not
create duplicate observations. Accepted receipts authenticate actual evidence.
A terminal disposition cannot be overwritten; another attempt requires an
explicit reason. Pause/resume retains the attempt and its history.

Manual observations do not dispatch equipment. A configured backend attempt may
be linked only through a real robot plan and the exact pinned source run plan.
Its operational status remains inspectable separately from accepted scientific
outcomes. Existing provider dispatch and readiness policy remain authoritative.

Planned, Executed and Analyzed are separate projections, preserving the legacy
run status enum. Executed requires accepted completion and a terminal disposition
for every event in the frozen plan, with a matching actual graph. A legacy
completed status or successful backend alone is insufficient. Analyzed remains
unavailable until the accepted input/result contracts in CC-12/13 establish it;
attaching a file cannot mark analysis complete.

An execution improvement maps accepted observations through the exact method,
step and event instance correspondence to the original reusable template. Only
reviewed scientific changes and explicitly selected skipped operations enter the
new local method. Roles, parameters and constraints remain reusable; physical
resource identities and actual times remain evidence. The new version pins its
execution, plan and supporting observations. It still needs a separate CC-08c
publication review. Rejecting the proposal changes no scientific record; accepting
it leaves the old library, frozen plan and actual trace intact.

### CC-12 GC standard boundary

The `gc-review` native adapter owns attachment, integration settings, provisional
ontology-linked peak assignments and reviewed completion. The Conversation
Controller retains the original run/thread, editable fields, native review tuple,
accepted receipts, selected integration and typed `GcStandardReference` result.
Accepting integration creates a queued attempt; explicit execution invokes the
ordinary AnalysisRunner. Restoring a page reads saved status and artifacts.

Original NAS/S3 acquisition files and reference documents retain provider paths,
checksums and immutable record revision pins. An available accepted experimental
execution supplies actual graph/context pins. An archived acquisition with no
verified experimental history is marked `historical-import`; no sample, physical
execution or biological preparation is inferred from a file. A separate working
GC method preserves the source method. Engine execution and experimental
Executed remain independent.

A standard review can return provisional names with an explicit explanation of
remaining unresolved peaks. It establishes neither calibration nor quantitative
sample results. CC-13 owns standard/sample matching, justified units and
calibration, reanalysis and the Analyzed milestone; PS-10/11 and PG-08/09 remain
open until their complete scientific outcomes are verified.
