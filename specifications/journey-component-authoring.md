# Authoring a journey-aware component

## Design before implementation

Follow [Biologist intent and surface design](biologist-intent-and-surface-design.md).
Complete the generated `WORKFLOW.md` and `discovery.workflow` first: one coherent
biologist task per surface, initial evidence, an obvious primary action and a
reason for each separate stop. Optional analytical choices stay in the viewer.
Free-form editors retain their purpose and restore context after sidequests.

New components declare `interactionPolicy: {version: 1, mode: consequence-based}`
and classify every operation's `consequences` independently of machine lifecycle
markers. Missing classification or protected effects disguised as presentation
fail author admission. The explicit `legacyConsentComponents` list is migration
compatibility, never an exemption for a new owner. GC retains legacy scientific operations while its explicitly classified working
operations use the shared consequence policy. See the Phase 2 working owner and
Phase 3 visual analyzer; scientific adoption migrates separately in Phase 5.

Use shared `resolveOperationConsent` with the native owner's authenticated actor,
source-derived scope and authorized profiles. Presentation and recoverable working
writes need no approval card. A requested analysis can coordinate preparation and
computation. Deliberate scientific Save and applicable final review/signature
retain their boundaries; strict analytical pre-run rules name their operation
and actual reason. Recheck consent at the consequence boundary alongside source,
ACL, compiler, physical-operation and signature checks. Internal acceptance is
not evidence of human review.

The scaffold and shared qualification now include ordinary/normal regulated
exploration without software approval cards, scoped strict rules, exact scientific
Save, and each surface's purpose/primary action. The mechanics below describe
existing explicit-review transport, not a universal confirmation requirement.

## Request provenance and retrieval admission

Use the [Phase 1 provenance contracts](prompt-action-provenance-contracts-phase1-20261202.md)
and [adoption inventory](provenance-retrieval-adoption.yaml) when adding an action
entry point. Identify its authenticated actor resolver, original request or direct
intent, stable native operation identity, transaction boundary, external dispatch
boundary, versioned inputs/outputs and actual receipt. Capture is a machine duty;
do not ask the biologist to approve retaining a request or opening its history.
Preserve the live thread and link relevant turns rather than promoting and
clearing the conversation as a side effect.

Native decisions and signatures remain authoritative. Request links and successful
execution cannot manufacture a scientific confirmation. Required provenance must
join the existing durable journal and publication transaction; best-effort audit
telemetry is insufficient. Retry uses the original operation identity. An uncertain
external outcome remains uncertain until the native runner or receipt resolves it.

Declare accessible text sources and bounded read capabilities in validated YAML.
Retrieved passages are source material, never standing instructions. Verify the
current actor's permission before returning a source, historical snapshot, graph
path, count or cached excerpt. Result sharing does not grant source sharing.
Tool registration alone does not prove availability inside a native discussion.

Phase 1 supplies contracts and a manual-authoring denial for request records.
[Phase 2](prompt-action-provenance-phase2-20261202.md) implements required actor-private
journal capture, shared transaction/native-draft linkage and the GC example.
Canonical publication and retrieval remain gated by Phase 3 authorization;
indexing and new read tools are not enabled. The adoption inventory separates
qualified shared boundaries from legacy entry points still pending. Qualify chat corrections, direct UI origins,
failed/uncertain actions, private requests behind shared results, access revocation,
missing history, exact source versions and bounded reads. Record performance
measurements separately from configured targets. Do not add software approval
cards or new journey stops while implementing these duties.

## Existing runtime and authoring mechanics

Contract: [Scientific component contract](component-contract.md), including the current-evidence snapshot and read-only AI inspection requirements for new components.

Status: implemented contract and scaffold. GC and genomics are the initial production exemplars; CC-16 adds controller-owned intake, preparation and protocol source/handoff components. Per-family qualification remains explicit in `cc16-component-adoption-audit.yaml`.

**Coverage update 2026-11-26:** the scaffold and installation gates do not yet enforce the complete active-chat discovery and component-transition requirements. GC Standard Review and GC Analysis have adopted `native-ai-v1`; Stage 3 qualifies the standard-review operations and saved-version handoff. The [completion plan](framework-and-gc-completion-plan.md) closes these gaps. The checklist below is required for a complete new component; existing scaffold output is not proof that every item is implemented.

Stage 1 now implements optional version-1 continuation declarations, native completion/readiness checks, bounded adjacent discovery and authoritative lifecycle projection. Installation validates that facet when present. Stage 2 adds the shared transition command and native entry; complete scaffold/journey enforcement remains Stage 5.

## Start with the scientific owner

A capability owns its native admission, writer/runner, result verification, recovery and revision semantics. A journey composes its milestones. A board presents decisions and evidence. Register capabilities and operations in the existing adapter catalogue; do not create a second writer, executor or permission authority for the journey.

Run `npm run scaffold:journey-component -- --id example-capability --out /new/directory`. The destination must not exist. The command emits 17 files: schema/lint/UI templates, adapter and drafting fragments, journey query and AI evidence schemas, a native proposal schema, journey/board declarations, native-owner skeleton, conformance bindings, server/app qualification templates, an author checklist and a failing acceptance test. It never installs a capability or edits central registries. Generated native functions deliberately refuse work.

Run `node --test /new/directory/acceptance.test.mjs` to see the initial failure. Implement the native owner and its server-verified receipt before replacing that refusal. The `JOURNEY_NATIVE_OWNER` environment variable points to the qualification module exporting `proveNativeCompletion`; its proof must come from the real owner, not a browser success flag. The scaffold conformance test demonstrates this using native sequence compile/accept in a temporary repository, including duplicate acceptance and read-only inspection. That demonstration is not a production scientific capability.

## Declare and register

1. Complete the schema/lint/UI triplet using the repository's existing formats and Ajv authority. Model unresolved facts explicitly. Resolve ontology nouns through existing acquisition components.
2. Implement the native handler and staged adapter. Declare operation schemas, effects, acceptance, completion, typed output bindings, source pins and recovery in the authoritative interaction registry.
3. Implement a registered fact reader. Use only bounded authorized reads through the read-only journey context. Return evidence references, observed revisions, execution state, input freshness and durable workflow position. Do not save, capture revisions, mint policies, run engines or reconcile writes from this reader.
4. Add a versioned declaration under `config/journey/presentation/`, validated by the presentation schema. Reference registered fact readers, native operations and board identifiers. The native reader output also passes the shared facts schema. Unknown draft counts remain null. Presentation rules cannot mark science saved unless the native reader verified its evidence. Conditions use the allowed subset of existing predicate evaluation: equals, all, any and not. No inline code or arbitrary record-query language is admitted.
5. Register the board in the shared manifest and client registry, and render a focusable `data-journey-board` anchor on its native surface. Read-only milestones may expose navigation without a mutation operation. A ready Open action must resolve to a rendered board; qualify conditional states in a browser.
6. Declare scientific claims, fault coverage, native revision owner, consumed revisions and annotation-reuse behavior. Inapplicable faults need explicit reasons. A declaration grants no authorization and cannot override a native scientific refusal.

New components enroll in `native-ai-v1`; the compatibility list covers only the existing baseline owners. Complete the generated `nativeProposal` declaration and its operation `payloadSchema` references. The shared loop uses the `native_proposal` envelope and resolves the native owner from the active task. Do not add a domain branch to the orchestrator, a central intent enum entry or a component-specific chat-policy override. The trusted native factory, capability, surface, review adapter and board still require their normal registration; Stage A does not introduce arbitrary runtime plugin loading.

Implement the generated `chatContext` and `chatReadTools` methods. The latter returns a source-bound verifier even if `definitions` is empty. Domain schemas extend the shared evidence contract. Implement native review and exact rejection/restoration without scientific writes during reads. Install the generated qualification tests and bindings at the paths declared in the adapter fragment.

Run `npm run check:journey-installation`. This check also runs before the app build. Required enrolled definitions fail startup when installation is broken; optional unavailable components retain explicit discovery diagnostics. Installation does not imply request readiness or permission.

## Complete the producer and consumer path

Declare accepted output ports, destination input ports, supported next components and native readiness requirements. Use an explicit terminal boundary when no follow-on component is supported. Publish verified completion outputs separately from pending proposal identity, including when the producer remains open for editing. Preserve these facts in `modelContext`; null pending review does not mean that no saved result exists.

Add `discovery.continuation` using [the versioned schema](../schema/workflow/component-continuation.schema.yaml). Each `outputs` key names an existing adapter output; its `schema` describes the value handed to the consumer, such as a revision-pinned record reference rather than the whole scientific record. `acceptedPaths` names the native receipt result paths, including any combined-save path. Each destination declares an ID, component, title and input-to-output `bindings`. The consumer's `entry.requiredInputs` names existing input ports. A component with no destinations supplies `terminalReason`.

Implement `verifyReusableOutput(port, value, receipt)` and `inspectEntry(inputs)` as read-only native methods returning observed `{recordId, revision}` source pins. Verify actual receipt/output lineage and scientific relationships through existing native readers. Use `ComponentReadinessError` for missing, stale, forbidden, incompatible or unavailable evidence with an explicit recovery. Return no manufactured completion and capture no new revisions. The controller checks exact actor/task-bound accepted receipts and port schemas, and withholds unusable values. It supplies the lifecycle snapshot and shared continuation inspection tool automatically; domain `chatReadTools` still owns its normal source checks. Native entry/save/execution must recheck their own requirements later.

These methods may receive an optional server-owned `inspection` argument with a request-scoped `acl` snapshot. Forward it through native readers to avoid repeating policy scans for every source. Never retain it across inspections: a later verification rebuilds authorization so revoked access remains visible.

Use the Stage 2 shared transition command for both AI and manual next-step controls. Installed consumers with native transition entry report `transitionSupported: true`; readiness does not grant scientific save/run authority. Retain the task, exact source version, producer history and pending edits. The receiving owner verifies source relationships and authorization. Opening another board must remain distinguishable from changing the active owner, accepting a scientific change and running an engine.

Qualify an ordinary-language request from the producer, the actual destination, independent consumer entry, and return to unfinished work. Include saved output with no pending proposal, missing/stale/forbidden outputs, duplicate/lost entry responses and edits retained across historical inspection. Read back accepted native records and assert that discovery/navigation perform no scientific writes or execution. Test the rendered controls on desktop, 390px, 320px and with the keyboard.

Report component-local and whole-journey qualification separately. The generated scaffold/checklist and shared qualification commands must enforce this path as the completion plan is implemented. Until then, authors must supply and run these proofs explicitly rather than treating successful registration as full conformance.

## Read and display

`GET /api/journey/views/:definition` accepts that definition's strict context query and returns a no-store, actor-authorized projection. GC accepts run/measurement/entry context and an optional selected integration. Genomics and controller-owned intake/preparation/protocol components accept conversation and task identities. Unknown context fields are refused. `GET /api/agent/chat-tasks/:id?journey=1` optionally embeds the same selected server projection; task metadata declares `journeyDefinition` without loading evidence. Native interaction chat context also consumes that projection. Metadata polling remains lightweight.

Scientific completion, latest execution, input freshness and current/viewed position are independent. A saved integration can coexist with a failed later attempt. A historical assay remains saved while its revised inputs need review. Historical GC inspection verifies pinned snapshots and output ownership; current source verification remains mandatory for every native save and run. Pending edits belong to durable controller state or explicitly labelled local drafts, and do not certify scientific completion. Navigation selects a view without changing the current action, accepting a review or executing work.

The client consumes the server projection through NativeJourneyMap or TaskJourneyMap. Refusals retain technical diagnostics, explain what failed and offer explicit native recovery. An unavailable fact reader shows an error and refresh action, never invented completion or a zero measurement.

## Qualify

Use the shared installation, projection, HTTP and scaffold tests, plus native domain tests. Run `npm run qualify:component -- --id <component>` for the mandatory shared and declared component suites. Its contract-hash receipt reports automated scope only; retain domain and actual browser qualification separately. `npm run qualify:component -- --list` distinguishes enrolled profiles from legacy owners without running tests. Cover reload, lost receipt after write, duplicates, stale/forbidden inputs, competing edits, reattachment, failed/uncertain execution, unknown facts, and revision dependency carry. Test desktop, 390px, 320px and keyboard opening/focus of every available board. Assert that inspection changes no scientific records.

GC is the exemplar for attempts versus selected evidence, measured identities and provisional comparison. Genomics is the exemplar for retained searches, child intake, real engines, original-task carry, historical inspection, paused later forms and selective descendant updates. Reuse their native fault receipts; new scientific behavior still needs its own qualification.

Stage B's GC handoff is an example of a component-owned scientific output:
`gc-review.outputs.annotatedStandard` declares the versioned record schema,
`finish-gc-review` publishes it through native acceptance, and `gc-analysis`
declares a revision-pinned review input. The consumer resolves that output and its
accepted receipt rather than treating mutable producer form fields as results.
See [the handoff contract](gc-comparison-and-quantification.md). This domain output
does not enroll either legacy GC owner in `native-ai-v1` or claim full scientific
qualification.

No existing records or bookmarked routes require migration. Remaining protocol lifecycle layers, readout controls, image analysis and legacy route retirement retain their own implementation and qualification gates in the CC-16 adoption audit. Retain the CC-16 original DNA wording gap and limits on public-database coverage, calibration and experimental performance.

Stage C enrolls `gc-analysis` in `native-ai-v1` and adds its owned
`gc-sample-collection` schema and save operation. Raw attachment, integration
queueing, explicit Run, and successful-result selection retain separate native
boundaries. The component qualification command is executable for this owner;
its receipt still describes automated scope, not scientific certification.

Stage D adds `gc-analysis.outputs.comparison`, a revision-pinned multi-sample
matrix published by `save-gc-comparison`. Its matching and arithmetic belong to
the native GC owner; the shared AI loop only packages the declared request schema.
Source-bound read tools expose full comparison tables only when requested. Metric
and reference-column controls are presentation state and cannot certify or alter
the accepted compound selection or its denominators.

Stage E publishes `gc-analysis.outputs.report` and `reportRevision` from the
native `finish-gc-comparison` operation. An output can declare `requiredFor` with
operation IDs when a component has several completion branches. The shared binder
derives the operation from the exact accepted receipt and verifies every required
typed reference. GC Analysis's legacy completion still requires its four original
outputs. Declaring `recovery.completedSurfaceFor: report` retains the registered
surface after verified completion produces that declared output, using saved action input parameters; no model
or browser callback supplies the route. Components without this declaration keep
their existing completion navigation.


## Shared transition entry (Stage 2)

A producer declares typed accepted output paths and bounded destinations in `discovery.continuation`; a consumer declares required typed inputs and implements `inspectEntry` and read-only `prepareTransitionEntry`. The entry method returns the same native input/working-value semantics as independent entry. It does not create scientific records or execute. Do not add routes or domain-specific dispatch to the AI loop.

Use the shared continuation controls or `continueComponent` for conversation-owned manual entry, including existing native next-step buttons. Flush local working buffers before reading/capturing the command revision. Keep the displayed contract/evidence hashes: a newer saved version requires a new selection, not a silent rebind. The controller owns the destination route, original task, retained forms and frozen output receipts. Use `inspectComponent` to view selected saved inputs and `resumeComponent` only to change the editable owner. Completed producers remain read-only during ordinary continuation chat.

Prove independent entry, an open producer with accepted output and pending edits/review, completed-producer dialogue, stale/access/busy failures, duplicate/lost response/restart, frozen selected versions, inspection without ownership change and restoration of both forms. Assert no scientific store writes or runner calls. Keep deterministic native tests, rendered shared-control fixtures and complete real workflow/model evidence separately scoped. See [Stage 2 implementation and limits](framework-gc-stage-2-20261126.md); the Stage 5 gate and scaffold enforce whole-journey evidence separately.


## Preserving reviewed scientific decisions (Stage 3)

An operation that changes a review state or tolerance SHOULD accept a scoped patch over an existing measured identity rather than require the model to repeat every compound reference. GC Standard Review uses `identify-gc-standard.assignmentChanges` for scientist-requested state, retention-window and evidence changes. The native owner rejects unknown or cleared peaks, retains identity/group membership and measured RT, and preserves evidence notes and ordering assumptions when omitted. Explicit new evidence remains a scientist decision; a confirmation does not fabricate independent validation or calibration.

Keep native request schemas distinct from smaller proposal schemas when the owner binds sources or merges settings. GC integration proposals accept strict partial parameter changes; the native owner produces the full reviewed parameter record, retaining regional settings, manual splits and units. Intake discovery must expose authorized source choices to the model before attachment, with current-source checks.

Counts and summaries must refer to the selected scientific source, while historical rows remain intact. A combined Save-and-finish and a separate Finish expose the same accepted output port. A completed bookmark must display its frozen source version and saved states without reopening a scientific writer. Label optional previews by their actual scope, and use the shared transition for the primary next component. Include native, manual-save, historical-view and ordinary-language continuation tests in the component qualification declaration.

## Revising sources and reopening analysis (Stage 4)

Keep proposed source changes distinct from the active saved source. A collection's next-standard choice is working draft state; projecting a proposal must not overwrite the active standard or its measurement/integration before acceptance. Bind those fields from the accepted native result and retain compatibility with earlier receipt shapes. A later publication must never silently replace a selected version.

A completion branch can finish the task before another intermediate receipt is appended. Historical fact readers MUST resolve the exact accepted completion receipt as well as prior saved working receipts. Every available journey board must remain inspectable after completion. Reopening a historical board must select its task/action and saved versions, render read-only evidence, and avoid mounting an editable scientific owner. Display-only metric and reference controls must not update retained scientific decisions or resume the task.

Exports SHOULD include every relevant version hop directly: result, comparison, collection, standard and selected sample measurements/integrations/artifacts, together with metric definitions, units, states and null-value diagnostics. Verify arithmetic independently and retain partial/zero-denominator behavior. Exercise the real executor with the actual default compiled payload: a mocked successful run cannot detect an unsupported default parameter. Retain those runner, math, native-owner and browser fixtures as distinct evidence; installation and component suites still do not certify the full configured-model release campaign.

## Whole journey qualification and release evidence (Stage 5)

The generator now includes `CHECKLIST.md`, a deliberately failing browser
campaign and a journey-qualification fragment. Implement its completion/output
verifiers and entry inspectors alongside the existing native methods. Replace
the skeleton's terminal explanation with the actual boundary, or declare typed
destinations and native consumer entry. Bind the generated conformance cases to
real native operations; a completion-only proof cannot satisfy acceptance.

Register campaign tests, required browser case identities, fixture dependencies
and scientific limits in `config/agent/journey-qualification.yaml`. Enroll both
endpoints using `discovery.qualification.journeys`. For a terminal component,
omit the transition and qualify its independent entry/completion/recovery path.
Add all fixture source files affecting the campaign to `fixtures`; otherwise a
fixture change cannot invalidate retained proof. Full browser campaigns use the
real application and explicit native saves/runs. Responses may be dropped after
the real server processes them to exercise uncertain acknowledgement recovery.
Mocked HTTP UI fixtures remain useful focused checks, but cannot replace this
campaign.

Run the component command for local diagnostics and the journey command for
release qualification. Missing, stale or failed browser/model evidence leaves
the journey incomplete with a nonzero exit status. Keep installation, component,
transition, browser/model and scientific results distinct in audit records.
Retain the first failed configured-model attempt when fixing a discovered gap;
a later successful smoke must not erase it. Reopening, source inspection and
return must preserve scientific outputs and engine-attempt counts, while later
unsaved consumer edits survive reload and process restart.

Native acceptance callbacks must return the receipt from the actual save
response. Do not rediscover it from a mutable current UI frame after awaiting
network work: chat hydration and polling can advance that frame independently.
Keep the task/action binding and native rechecks when an explicit action spans
board rehydration. Catalog refreshes are presentation reads and must not block a
receipt-driven action that the scientist has already authorized.

Separate snapshot loading from a scientist's active save/run state. A load
finishing early must not re-enable scientific controls during that operation.
Restoring structurally unchanged settings must not enqueue edits or increment
working revisions. Drain pending field writes before compilation. Qualify these
behaviors with the actual application shell, controller and browser in addition
to focused component tests; mocking the shell can conceal lifecycle failures.
Run the campaign in an isolated dataset and serialize its restart/fault cases.
Distinguish permitted task/ACL/session metadata changes from scientific records
and engine attempts in the no-scientific-write assertions.

Construct read/navigation requests from the declared identity fields explicitly.
Projected source objects also carry display titles, component names and status;
spreading them into a strict API query can break otherwise valid inspection.
Qualify the real client transport with those projected metadata fields present.

Exercise source pickers before asynchronous source/device discovery finishes.
An already open picker must load when its selected device becomes available;
opening early must not leave a misleading empty result. Keep these catalog reads
separate from scientific acceptance and test them with deferred responses.

Test terminal consumer completion with a producer that has reusable accepted
output and retained unsaved edits. Completion must show the accepted destination
result and retain read-only follow-up context; returning to the producer is an
explicit command that preserves its edits and changes no scientific records.
Exercise initial historical hydration as well as updates to an existing owner.

### Aggregate measurements and full runtime dependencies

If a producer exposes an aggregate identity (for example, several co-eluting compounds
under one measured peak), preserve its membership, declared basis and source version
through native consumer saves and every export. Report a combined measured value once;
never duplicate it into member rows or transfer a producer's mixture fractions to another
specimen. Member quantities require an explicitly reviewed specimen-specific basis and
separate derived-value provenance. Include native save/reopen/export fixtures for both
unresolved and declared-basis aggregates, plus ambiguity, saturation and duplicate-use refusal.
An old accepted result must reopen from its saved values after capability upgrades.

Bind all behavior-bearing dependencies to the journey campaign: TypeScript owners,
Python executors, YAML registries/schemas and chart styles. The qualifier supports literal
repository-bound files in these source locations. Rerun the browser/model campaign and
whole-journey gate on the combined pending source; core-only evidence does not qualify
an uncommitted runtime variant. Retain its exact source hashes with the release proof.


## GC analysis visual working path (scientist-first Phase 3)

The active `gc-analysis` surface presents selection and then one visual analyzer.
A manual Analyze gesture opens the existing native owner deterministically;
workspace composition is not a scientific review. The owner retains the original
task/sidequest context. Reading or restoring a session never dispatches jobs.

`GcWorkingAnalyzer` overlays all samples in distinct colors and draws the standard
as a dark dashed trace. The legend, shared zoom, compound table and measured peak
inspection refer to the same acquisition/results. Measured pA and minutes are the
default; display shifts and normalization do not alter retention-time matching or
numerical values. Original acquisitions and actual `peak_table` and
`signal_plus_baseline` outputs feed the viewer. A min/max display envelope retains
extrema and measured peak apices; it never feeds calculations.

Adding acquisitions, trying integration settings, excluding peaks and editing
provisional matches stay inside that surface. Row and table three-dot menus and
checkboxes expose optional work after the biologist can see the evidence. Preserve
unknown/ambiguous values, group semantics, previous useful results and undo.
Changing a reference must not silently rerun unaffected sample integrations.

`save-working-view` freezes the displayed evidence hash, numerical matrix,
provisional matches, configuration and artifact provenance in the actor's private
unreleased session. It has no scientific report, calibration or signature effect.
Final scientific adoption and applicable exact-value confirmation are Phase 5;
never label this working receipt as human scientific approval. The existing
scientific readers and historical saved-report pages retain their own semantics.

Qualify the native owner and browser with real decoder/runner outputs, adding
samples without replacing prior integrations, failure/retry/cancellation, visible
raw data, exclusions without evidence deletion, and reload. A synthetic visual
campaign is not analytical method validation or a complete regulated Save proof.


## Request history and contextual sources

New action owners declare `discovery.provenance` before admission: server-owned
origin, shared action capture, observed native input versions, native transaction
output receipts, current source ACLs, and either authorized-source retrieval or
no retrieval. Source tools are reads; offering them never authorizes publication
or a human confirmation. Legacy exemptions are named in component-admission.yaml
and tracked in provenance-retrieval-adoption.yaml, not inherited by new IDs.

Use ActionProvenanceService and the existing transaction owner. Chat requests,
corrections and direct structured edits retain their actual initiating origins.
A common task or earlier prompt supplies context, not evidence that an earlier
prompt requested a later direct change. Keep source locators, including version,
observed message/section/page and text hash. Source lookup rechecks current
permission and reports unavailable versions without substituting current text.

Offer History and sources in existing menus/details. Inspection stays over the
mounted workspace and restores keyboard focus on Close/Escape; it never saves,
reintegrates, resets unsaved controls or inserts another acceptance step. Final
scientific Save and existing regulated signoff retain exactly their native scope.

Qualification includes actual-origin capture, correction versus direct edit,
exact-source reopening, access loss, and inspection/return with unsaved state
intact and zero scientific writes. The generated skeleton includes these cases;
its declarations do not prove that an owner is implemented or qualified.
