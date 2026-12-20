# Durable conversation task runtime

The conversation owns the work. A surface is an interaction requested by that
conversation; its result belongs to the pending task. The agent chooses steps,
the existing compiler validates invocations and scientific proposals, and the
runtime preserves their lifecycle. A page route does not own task identity.

## Slice 1: persistent lifecycle

An actor-owned conversation identity points to an existing AI thread binding.
It is independent of the page currently displayed. Attachment to the same
binding reuses the identity; supplying that identity on another page or device
loads the same state. The transcript remains in AiThreadStore. Runtime state
lives under AI_THREADS_ROOT/_tasks/{actor}/{conversationId}.json, outside the
scientific record catalog. Legacy threads/checkpoints remain readable.

The state retains the original verbatim request, structured intent, original
working context, ordered actions, pending surface/input, editable review values,
native review reference, and action results. One task and one action are active
at a time in this first slice. Completed and cancelled work remains inspectable.
Statuses and permitted transitions are declared in config/agent/task-runtime.yaml.

Each command carries an idempotency key and expected state revision. The server
serializes across processes with the existing file lock and atomically replaces
the single state document, including its command receipts. Identical retries
return the current state without reapplying; reused keys with different commands
and stale writers get 409. Missing or corrupt state never adopts another thread.
The requesting actor is resolved through the shared identity service.

Results are typed observations, not browser claims that a scientific operation
executed. A selection references readable records at verified revisions. A saved
result must reference this action's linked native review; the server verifies
the draft's actor, revision, hash and accepted status, and copies its stored
result. Rejected, merely compiled, or incomplete reviews cannot claim success.
Cancellation and failures are retained as outcomes available to the agent.

Recording a result and consuming it are separate durable transitions. A restart
after recording leaves the task ready to continue. Consumption preserves the
observation in history and advances to active. A cancellation leaves prior saved
records untouched. Runtime commands never accept drafts, mutate scientific
records, call inference, execute capabilities, or navigate the browser.
Action requests are validated against the existing capability and surface
registries as declarations; persistence does not authorize dispatch or projection.
Execution remains governed by the existing compiler and dispatch boundary.

## HTTP contract

- POST /api/agent/conversations with {binding}: attach to a stable conversation.
- GET /api/agent/conversations/:conversationId: restore the actor's state.
- POST /api/agent/conversations/:conversationId/commands: submit a versioned
  start-task, set-intent, request-action, update-action, record-result,
  consume-result, begin-save, abort-save, complete-task, or cancel-task command.

All structural validation uses the registered agent-task-runtime YAML schema
through the existing Ajv validator. Command responses include state and replayed.
The workspace's last-writer-wins tab snapshot is not an authority for task state.

## Slice 2: conversation-owned material acquisition

Material clarification now attaches the parked original instruction to the
conversation runtime before projecting the declared material surface. Missing
and ambiguous nouns use the same path. The browser carries stable conversation
and task IDs; the server retains the original prompt, intent, wells, context,
thread binding and origin. A missing bookmark reports recovery instead of
silently opening independent library intake. Old unbound questions require a
new request; already accepted catalog materials remain available for selection.

Search, selection, mapped fields and ontology links persist as working values.
Extraction links its native review on the server before responding. Reloads and
other devices restore the selected product, evidence and edited mappings from
that review without repeating extraction. Stale writes are rejected. Actual
local edits retain their original revision until persisted, so a focus refresh
cannot silently overwrite them. Unchanged polling responses keep the form and
conversation mounted.

Saving first persists a saving state, then invokes the existing native adapter.
Its verified accepted result returns to the task. A restart recovers an
authorized in-progress save, including canonical acceptance before its task
receipt. A refusal before native writes restores an editable review; an
incomplete native write remains recoverable through that adapter. Intake is
never repeated merely because delivery was interrupted.

The material adapter continues through the existing checkpoint restorer,
orchestrator and deterministic compiler. It supplies authoritative material and
product references and retains answers from earlier ingredient interactions.
The compiled continuation is stored internally, published to the original
thread with durable delivery receipts, then consumed. Public task commands
cannot supply this continuation. Failed delivery can resume without another
compile or duplicate transcript messages.

The shared conversation controller chooses the next surface. Acquisition pages
report selections or native review receipts and do not choose a save-time
destination. The original editor mounts the stored continuation in its native
preview, retaining the scientist's request and selected wells. Mobile returns
reveal that reply. Plate events still require explicit acceptance; catalog
acceptance alone does not change the event graph. Acceptance or discard settles
the metadata task separately from the saved catalog intake. A lost final
acknowledgement can be reconciled from the matching saved event IDs.

The material path is the first surface adapter. Protocol, DNA, data analysis and
other journeys retain their existing paths until adopted. This does not migrate
an old in-flight question whose original context was never parked.

Material HTTP routes live under /api/agent/material-tasks: start attaches the
parked request; get/review restore state; update persists edits; select/save
report an interaction; advance recovers unfinished delivery; settle records the
native preview outcome. All resolve the actor and use registered YAML request
definitions. The per-conversation flow lock serializes continuation and native
acceptance; a separate extraction lock deduplicates overlapping initial intake.

## Slice 3: ownership begins at chat entry

Authenticated, thread-bound chat requests enter the durable runtime before
orchestration, compilation or attachment extraction. The saved request includes
the verbatim prompt, editor context, origin, surface and readable source versions.
The client receives an agent_task stream frame and retains its stable identity
on the working route. Material clarification attaches an action to that same
task instead of replacing it with another copy of the instruction.

Chat-turn metadata and terminal responses are server-owned and absent from the
public command schema. A per-request kernel lock serializes duplicate execution;
identical retries reuse the response and conflicting input is refused. New
requests supersede older idle tasks. Late output cannot replace the new task;
in-progress native saves must finish before another request can replace them.

The terminal response persists before thread publication and Done. Publication
uses the same message IDs and delivery keys on client and server. A broken
stream cannot let a local error bubble occupy the authoritative reply's key.
Reconnection repairs incomplete publication without inference. Thread metadata
retains the full structured response and original user-message context.

POST /api/agent/chat-tasks/attach discovers the active task from the existing
conversation binding, without a task-bearing URL. GET /api/agent/chat-tasks/:id
uses shared restoration and projection; the material GET remains compatible.
Native event previews and material clarifiers recover through the existing chat
and editor boundary. Each delivery mounts once; mobile restoration reveals it.
New thread and explicit thread selection release the current browser attachment
while preserving that thread's server-owned task.

Source changes during execution or before replay block an actionable native
proposal. Apply/Discard retains the ordinary scientific acceptance boundary.
An interrupted request remains pending and keeps its prompt; reconnecting never
automatically retries inference, and the scientist can resend it. Protocol, DNA
and other unsaved native forms still await their own durable surface adapters.
This slice establishes request ownership, not complete adoption of those forms.

The proposed remaining adoption sequence and full corpus coverage are recorded in
[the Conversation Controller rollout plan](../.hermes/plans/2026-11-20-conversation-controller-corpus-rollout.md)
and `test-prompts/conversation-controller-rollout.yaml`. Their planned cases do not
extend the implementation or verification claims above.

AI streaming now forwards the selected user and login session, matching record
and thread APIs. Actor resolution remains server-owned, with the session taking
precedence over the selected-user header. JSON and multipart transports preserve
their existing bodies and multipart boundary handling.

Required checks: restart before/after result consumption, no transcript copying,
exact original context and edited values, actor isolation, traversal and corrupt
state refusal, racing updates from separate instances/processes, duplicate and
conflicting retries, unknown declarations, stale/unaccepted/wrong-review results,
and zero catalog or event-graph changes during task transitions.

## CC-04: shared interaction contract

The user-facing name is **Conversation Controller**. The adapter contract is
declared, one file per component, in `config/agent/components/<component-id>.yaml`
and validated by the ordinary Ajv registry. It composes the admitted capability, surface and FormDraftService
adapter; it is not another tool catalogue or scientific writer. Only
`material-acquisition` was installed by CC-04. CC-05 adds `labware-creation` below. Future adapters explicitly report their
owning CC slice as unimplemented.

The common `/api/agent/interactions` dispatcher provides start, review, update,
select, save, advance and dependency operations. Legacy material routes remain
compatible. The installed handler owns its existing compiler, authorization,
native acceptance and continuation. Typed output bindings read actual native
receipts or selected records, verify semantic layers and declared relationships,
and observe revisions on the server. The material result has `selected` or
`saved` stage. Neither stage claims engine execution; analysis adapters and their
execution/run/artifact verification remain unimplemented.

Thread-bound sends now carry a typed turn purpose and task/action/revision.
Questions on an open review retain the original objective, selections, values
and native baseline. Discussion responses cannot dispatch navigation or stage
scientific effects. Native form controls still own field edits and deterministic
recompilation; this slice does not add an AI field-editing tool to that review.
Root preview revisions use the existing compiler and remain within the same
task. Explicit `new-task` replaces the objective; cancellation preserves saved
records and cancels the pending stack. New thread still releases the browser's
attachment without destroying the previous thread's work.

Each follow-up stores its reply before publication, including prose delivered
only through text-delta frames. Reload publishes/reuses that reply without
inference. A discussion preserves the latest native proposal separately, so
answering a question cannot clear or replace the scientist's pending preview.
An interrupted final Apply acknowledgement is reconciled from that proposal's
saved event IDs even after a later question.

Interaction revisions distinguish actual form changes from chat metadata.
The client flushes pending edits before binding a turn. Chat-only revisions
cannot make an unchanged form stale; competing field edits still receive 409.
Unchanged observation/focus checks retain mounted controls and dirty values.

Dependencies form a bounded sequential stack (depth declared in lifecycle YAML).
A declared slot and stable binding destination suspend the parent. A verified
child result is bound to `parent.boundInputs[bindingId]`; the exact parent values
and baseline restore, with review invalidation where declared. Retry/restart
reuses the child and its native receipt. A child does not compile/complete the
root objective. Parent-specific mapping of that result into preparation rows
belongs to CC-06; CC-04 exposes the typed binding without guessing a field edit.
Mixed material/labware compiler questions retain separate compatible bookmarks.
URLs include interaction identity so two consecutive uses of the same surface
restore their respective state.

The coverage ledger now inventories every local prompt document, shared variation,
policy and historic receipt, plus the older NAS corpus/policy proposals. Its 24
cases name owners, operations, required outputs and verification status. An Ajv
schema and coverage test prevent missing documents, source-hash drift, unknown
adapters or certification while cases remain unverified. Prompt 7's criteria use
the source's recorded final-10mL clarification; utterances are unchanged.

The configured `gc-fid-nas` provider exposes the two reference manuals, Restek
compound list and real `RES35077-5.D` / `20201023-COUNTRYSIDE-BUTTER.D` packages.
Provider-relative paths, sizes and SHA-256 fingerprints are recorded; raw data
remains outside Git. The newer workflow document is a design proposal with
synthetic mockups, not a current app acceptance receipt. The separately mentioned
original DNA prompt/`journey-architect.md` remains an explicit source gap after
bounded local/Git/NAS inspection. The architecture map and sequence specifications
cover the known vignette; they do not recover its missing original wording.
Prompt 8 still requires actual image-analysis scope. Full corpus certification
remains incomplete, and new domain adoption starts with CC-05.

## Verification — slice 1

The selected runtime, HTTP, thread/checkpoint, workspace-session, journey lifecycle,
and native draft suites pass 103 tests. The runtime tests exercise a real native
compile/accept and verify that only its accepted result can complete a linked
action. Task transitions leave the scientific record catalog unchanged.

A separate-process check races two independent Node processes against the same
state file: one update succeeds and the stale writer receives 409. Subsequent
fresh processes restore an unconsumed result and reuse its original command
receipt. Original selected wells remain intact. Private logs and receipts are
under ~/.local/state/computable-agent-runtime-20261119/.

Server type checking retains the six existing Fastify multipart typing errors;
there are no new type errors in this slice.

Deployed the API on :5174, :5192, :5193 and :5396; all four health checks pass.
An isolated live HTTP exercise on :5193 verified resolved identity, restoration
of edited working values, result recording/consumption, duplicate-result replay,
stale-device refusal, and completion. Fingerprints of the existing Bezafibrate
material/product and both scientist runs/event graphs were unchanged. No inference
or scientific acceptance was invoked. The isolated test state was archived in
the private verification directory and removed from live task storage. This is
API verification; browser integration remains slice 2.

## Verification — slice 2

The selected server suites pass 110 tests; UI suites pass 54 tests. They cover
missing and ambiguous entry, two ingredients,
native review refusal and recompilation, extraction reuse, and restart recovery
after acceptance, compilation and final editor acknowledgement. Thread delivery
receipts survive rotation and restart. UI suites cover task projection, cold
attachment, native preview delivery and legacy intake compatibility.

Browser tests use disposable actors, runs and records, a fixture starting
clarifier and fixture external vendor discovery/extraction. Task persistence,
native review compilation/acceptance, continuation and conversation delivery
use the running backend. Both missing and ambiguous material cases preserve a
98% grade choice across laptop reload and independent phone attachment. Saving
returns to the original thread with additions in E4 and F5 plus the original
incubation. Reload recovers that preview, with one intake and one save. The
scientific event graph remains unchanged because Apply is never clicked.

Private logs and browser receipts are under
~/.local/state/computable-agent-material-20261119/. Existing unrelated typecheck
and regression failures are recorded separately from these passing checks.

Deployment verification on 2026-11-19: :5174, :5192, :5193 and :5396 serve the
same implementation and all health checks pass. Both task browser scenarios
pass on :5193, including a fully visible mobile reply and native preview after
reload. Five existing vendor UI cases also pass (automatic legacy return and
320px/390px source review, ontology links and stored SDS in light/dark themes).
Those vendor compatibility cases use mocked backend responses; the task cases
exercise the live task/native-draft/continuation backend as described above.
All six tracked scientist material/product/run/event-graph revisions remain
unchanged. Disposable scientific fixtures are deleted before their test actor.

Type checking reports the existing six server multipart and ten app form/test
errors, with no new errors. A broader server regression selection retains two
failures reproduced on the untouched prior commit: the frozen surface-ID list
and a shorthand-cancel route fixture missing listDanglingReferences.

## Verification — slice 3

Selected server suites pass 127 tests, including request ownership before
execution, duplicates, conflicting retries, actor isolation, superseded output,
source changes, publication recovery and stable identity through material intake.
Selected UI regression suites have 98 passing checks, including the final
controller and legacy-stream relay checks. One older applied-note fixture fails
because it sends before thread hydration; the identical failure is reproduced on
the previous commit. Type checking retains the existing six server and ten app
errors, with no new errors from this slice.

A browser test uses the running chat/orchestrator/compiler with a disposable
actor and run. It sends a new request, discards the completed HTTP stream, and
opens the run in an independent 390px phone context with no task query. The
phone discovers the task and restores its material clarifier. Selecting a newly
available catalog material preserves the original task ID, returns E4/F5 as a
native preview and survives reload. The original user prompt appears once and
the browser sends one chat request. No plate proposal is accepted. External
vendor search is disabled in this case; material selection uses the live catalog.

Private verification logs and screenshots remain under
~/.local/state/computable-agent-material-20261119/ with the chat-entry prefix.

Deployment verification on 2026-11-20: all four instances (:5174, :5192, :5193,
:5396) run the same implementation and pass health checks. Eight browser cases
pass on :5193: the new live chat/stream-loss/device-handoff case, both material
review recovery cases and five vendor compatibility cases. The material review
cases fixture external vendor extraction; the compatibility cases mock backend
responses. The new chat-entry case uses the running orchestrator/compiler and
catalog. All six tracked scientist records retain their revisions; no scientist
plate proposals were accepted and disposable scientific fixtures were removed.

## Verification — CC-04

Tested code: `1f0d6a150`. Selected suites pass **147 server tests and 56 UI tests**.
These include the shared installed-adapter contract, typed result/layer checks,
actor-isolated HTTP dispatch, stale edits, bound questions/revisions, streamed-only
reply recovery, parent suspension/restoration and idempotent child retries.
The coverage test accounts for all 24 cases and every local prompt document.
The existing six server and ten app type errors match the previous baseline;
there are no new type errors.

Eight browser cases pass on :5193. The live chat case recovers a deliberately
discarded stream on a phone. The material case selects 98% in the native vendor
review, asks the running AI about the conflicting grades, and retains the same
task and values. It resolves a child material, restores the parent, restarts the
actual API process, reloads and opens an independent phone. The explanation,
98% choice and typed dependency survive. One explicit product save returns the
original E4/F5 additions and incubation as a native preview, without applying it.
The ambiguous-noun path also passes. External vendor discovery/extraction is a
fixture; native draft acceptance and continuation are real. Five standalone
vendor compatibility cases use mocked backend responses at 320px/390px in both
themes. These are shared-foundation checks, not full-corpus certification.

All four instances (:5174, :5192, :5193, :5396) serve the same tested code and
pass health checks after restart. All six protected scientist material/product/
run/event-graph fingerprints on :5193 are unchanged. Disposable scientific
fixtures were removed before their actors; their completed task/thread state
was archived outside the live application. Logs, screenshots, checksums and
deployment receipts are under `~/.local/state/computable-cc04-20261120/`.


## CC-05: conversation-owned labware creation and placement

`labware-creation` is installed through the shared interaction registry. Its
native save adapter stages the ordinary record authoring handler through
FormDraftService; it retains the same schemas, lint, lifecycle, actor permissions
and acceptance path. `config/agent/labware-creation.yaml` declares the definition
and product phases, their record schemas, outputs and reference binding. The
placement overlay requires complete addressing and an ontology anchor or visible
unanchored reason. Unknown capacity stays unknown. Missing array facts never
imply a single well. The existing ontology spine includes the local LWO source
in `../lab-ontologies`; the definition and product remain different identities.
The generic governed-write capability executor remains unimplemented; this
installed native adapter does not claim to implement that executor.

The controller creates stable definition/product identities and retains both
native reviews under one root objective. Definition acceptance and opening its
product review are one atomic metadata transition. A process interruption cannot
strand an accepted definition behind another create form. Each native Save is
explicit, idempotent and recoverable after its response is lost. The product must
point to the exact readable definition at its reviewed revision. Changed inputs,
foreign reviews, wrong semantic outputs and competing edits remain refusals.

`LabLabwareNewPage` and its inline product form use server-owned creation fields
when bound to a task. Geometry, name, source URL/extracted proposals, ontology
selection or unanchored reason, vendor and catalogue values survive acknowledged
edits, device changes and restart. Queued field patches merge against the latest
working values; an older acknowledgement cannot erase subsequent typing. Save
flushes those edits. Chat questions retain the same task and form. Standalone
library creation and old bookmarked return links remain compatible. The native
surface reports its save; only the controller projects the next surface.

Once both records exist, the controller restores the original checkpoint, folds
its verified product answer into the original instruction and stores the compiled
continuation. The original run receives its native placement preview with full
saved topology and pinned definition/product revisions. Existing generic
placement reads the actual saved definition and creates no replacement definition.
Restoration of owned previews fails closed if their saved geometry cannot be
read. Concurrent delivery attempts mount the same preview once.

Applying the native preview remains a separate scientific action. A stable
placement identity reuses an instance after an interrupted graph save. The graph
retains placement → instance → definition, plus vendor product where appropriate.
Original source versions are checked before writes and at the graph owner. The
first Apply can lock its run's deck before saving the graph. Its stable receipt
and original payload snapshot distinguish that exact bookkeeping transition from
unrelated run edits; a retry never generally ignores changed source versions.
Native failure text retains the staged preview and acknowledges saved
intermediate records instead of falsely asserting that nothing was written.

Completion requires saved events, layout placements, real instances and their
matching definitions/products. A browser acceptance flag or instance alone is
insufficient. Reattachment can reconcile a lost Apply acknowledgement, including
the first event graph of a run and compiler proposals whose container event
carries its definition only in the resolved-labware output. A cold run/deck holds
sending until its actual surface/context is published and the deck is ready.

This slice covers the labware boundary of Prompt 1/1b and reservoir creation.
Reservoir review displays declared capacity and interior dimensions; tool spacing
and orientation remain required evidence for channel fit. It does not certify
Prompt 7's preparation/transfer or the complete easy1 aliquot-transfer vignette;
those cross-domain campaigns remain explicit CC-09 gates.

## Verification — CC-05

Tested implementation: `069f51bd9` plus `4a246b2e2`. Selected suites pass
**180 server and 186 UI tests**. They cover the previous material contracts,
native labware recovery, actor/revision checks, acknowledged form values,
explicit alias identity, concurrent preview restoration, existing deck-key reuse
and cold-surface readiness. Unreadable new library definitions remain refusals;
an already placed vessel needs no definition lookup to receive material events.

Twelve distinct Chromium cases are verified on :5193: four labware cases and
the eight previous material/chat/vendor compatibility cases. The material cases
were rerun after fixing restoration of existing deck keys. Live generic and
canonical A58941 requests use the running AI; A58941 selects LWO:0000132 from
the real local ontology lookup. Phone checks cover 320px/390px, saved product
identity and geometry, dropped native save responses, an actual API restart and
a graph-write interruption after instance creation. Named-product absence and
reservoir geometry also use deterministic fixtures; the compiler, native saves
and Apply are real. External material vendor extraction remains a fixture.

Saved-record proofs retain all four deployed labware graphs, instances,
definitions/products, task states, native repository commits and checksums in
`~/.local/state/computable-cc05-20261120/scientific-readback/`. These confirm one
new backed instance, exact definition/product links, native topology, unknown
A58941 capacity and preservation of the original plate/placement. Saved records
were recovered read-only from repository history after fixture cleanup; the
browser performs the original assertions before cleanup. Labware screenshots,
material phone screenshots, test logs and deployment receipts share that evidence
root. Scientific fixtures were deleted before their actors; completed test
thread/task metadata is archived outside the live app.

All four instances (:5174, :5192, :5193, :5396) serve the same implementation
and pass health checks. All six protected scientist material/product/run/graph
fingerprints on :5193 are unchanged. The existing six server and ten app type
errors match the prior baseline exactly. A broader existing
`eventGraphPersistence.test.ts` hydration assertion expects no `equipments` key,
although the unchanged hydrator returns `equipments: {}`; its other 17 assertions
pass. That unrelated baseline expectation is retained.


## CC-05a: discoverable component contracts

`config/agent/components/<component-id>.yaml` is the single declaration for each
component, validated by the existing Ajv registry; `config/agent/interaction-adapters.yaml`
holds only the shared discovery policy. Its discovery metadata names purpose,
use cases, input/output schema URIs and meanings, prerequisites, effects, native
acceptance, completion stage and recovery. Output schemas are also validated
when binding actual saved results. Concept, product, definition, prepared stock
and physical placement retain their native semantic layers.

The read-only projection joins admitted capabilities, declared surfaces, native
review configuration/code, registered schemas and the dispatcher's actual handler
factories. Discovery never instantiates a handler, scans records, starts a task,
accepts a review, or executes an engine. A declaration alone cannot install code.
An invalid registry reports unavailable; broken component references produce
explicit diagnostics while healthy components remain discoverable. Declarations
are re-read on each call, without a second persistent catalogue.

`GET /api/agent/components` and `GET /api/agent/components/:componentId` expose
this projection. The AI/MCP tool `component_catalogue` uses the same service.
Optional query fields are `query`, `componentId` and `availability` (`all` or
`installed`); unknown fields are rejected. Unknown detail IDs return 404.
Responses contain configuration contracts, not user data, source credentials or
sample record IDs. Schema details remain available through `schema_get`.

Normal chat and document discussion receive deterministic component grounding;
forced `agent_intent` turns see the contracts without adding execution tools.
Warm and real prefixes use the same renderer. Discovery failure explicitly says
availability is unknown while leaving chat usable.

Availability is installation-scoped: prerequisites, external services, actor
permissions and current source revisions have not been evaluated. Native material
and labware handlers are installed; their referenced generic governed-write
capabilities still report their existing disabled status separately. Standalone
protocol/DNA/GC features do not imply installed controller adapters. Planned
adapters expose their owners and limitations. Unregistered qPCR is absent.

To describe a future analysis component, add discovery metadata to its existing
adapter declaration and reference registered input/output schemas. Declare real
prerequisites, native review/execution effects, queue versus successful completion
and recovery evidence. Mark it unimplemented until its native handler, surface,
capability and review registrations exist. Adding prose or a YAML entry neither
creates an analysis engine nor grants authorization. The same generic discovery
reader accepts the declaration without a qPCR-specific branch.

Arbitrary composition and advancement remain CC-05b. This delivery changes no
prompt completion statuses and adds no imperative journey planner.

## Verification — CC-05a

Implementation: `8b3130f33`, with a subsequent catalogue wording clarification
that controller adoption is distinct from the existing native feature inventory.
Selected suites pass **208 server tests and 23 UI tests**. Discovery tests cover
fresh declarations, installed versus planned components, unknown qPCR, broken
capability/surface/review/handler/schema/output registrations, inherited-property
lookups, query validation, HTTP/tool parity and absence of record access or native
handler construction. Bound outputs must satisfy their declared Ajv schemas.
Outbound inference capture proves identical warm/real grounding and retained
forced `agent_intent` boundaries. Existing controller, source revision, actor,
native vendor, labware and capability-catalogue regression suites pass.

Type checks reproduce the exact baseline: six server Fastify multipart errors
and ten app RJSF/Ajv/test typing errors; no new errors were introduced.

Four Chromium cases pass on :5193: live catalogue discussion on a 390px phone,
live generic plate placement, named A58941 definition/product creation with
dropped save/Apply responses, and material intake with task-bound discussion,
dependency return, reload and phone handoff. Discovery discussion also passes
on :5174. The model identifies material/labware installation, absent qPCR and
unimplemented arbitrary controller composition without scientific writes or
opening a native interaction. Generic placement and discussion use live AI;
named-product absence and external vendor extraction use fixtures. Native
review, saves, compiler continuations and placement Apply are real. This does
not certify live external vendor downloads, other corpus families or CC-05b.

All four instances (:5174, :5192, :5193, :5396) serve matching component catalogues
and healthy APIs. Six existing scientist-record payloads and revisions remain
unchanged. Tests remove scientific fixtures before deleting their actors;
conversation/task metadata is archived only after verifying actor 404.
Logs, catalogue snapshots, browser JSON/record proofs, screenshots, typecheck
comparisons, fingerprints and deployment receipts are retained privately in
`~/.local/state/computable-cc05a-20261120/`.


## CC-05b: compiled component composition

The LLM proposes bounded sequential combinations of installed components for a
server-owned parked instruction. This is a compiled proposal, not a library of
prewritten routes. The existing compiler kernel/pipeline validates registration,
native start schemas, input/output schema compatibility, prerequisite order,
coverage of the available requests and the configured step limit. Native review
inputs are collected on their ordinary surfaces rather than required up front.
The planner receives request identities and contracts; the controller retains
the original checkpoints and supplies native origin inputs. For compatibility,
an exact origin echo is normalized away. Invented origins, forwards/cycles,
unsupported components and semantic layer mismatches remain refusals.

Composition and revision history, contract/schema hashes, original source
revisions, current step, actual results and command receipts persist in the original conversation
task. Continue journey accepts the compiled invocation; individual native Save,
selection and Apply remain the scientific boundaries. Revisions are explicit and
preserve completed steps, the current interaction and its working values. An
explicit revision of the original instruction retires its older route atomically,
preserving that history and its accepted records before compiling a new route
under the same root. Rejected
proposals restore the individual clarification controls. Navigation and recovery
never start an unreviewed save or engine run.

The Conversation Controller consumes a component only after its native owner
reports a verified typed result at its declared completion boundary. Labware's
definition/product phases remain internal to that component. The next step opens
under the same root without compiling or delivering an intermediate experiment
preview. Completed replies and the final continuation are repairable after lost
acknowledgements. Every saved result is checked again before native Apply; a later
source or contract change requires review rather than a silent rebase.

Origin resumption is owned by registered native resume handlers, selected from
the original surface through YAML, never by the LLM. The installed
`creation-checkpoint` owner resumes the existing event compiler with all verified
material/labware answers and return contexts. Other domains add their native
origin owner and component handlers in their adoption slices; the generic
composition controller does not contain an engine or scientific-domain router.
Installed creation handlers currently own only the origin start port. Generic
schema-compatible output bindings are interpreted for a handler's declared start
ports; native review fields cannot be forged as start inputs. Existing standalone
features retain their own contracts. This slice installs no DNA/protocol/analysis
adapter or qPCR engine and does not certify the remaining prompt corpus.

## Verification — CC-05b

Implementation: `b1e5fea75`.

Selected suites pass **204 server tests and 48 UI tests**. Composition checks
cover installed native boundaries, request ownership, incompatible inputs,
unsupported components, cycles, explicit revisions, concurrent devices, stale
contracts/results, linked run/graph sources and authenticated HTTP admission.
Lost acknowledgements after step completion and continuation persistence recover
without repeating compilation or native effects. Explicit original-instruction
revisions retain one root, accepted records and the earlier plan history. The
native mixed-component check preserves a single source pin and the placement
receipt baseline for the original run. The inference capture verifies that
checkpoint inputs stay with the controller rather than the model.

Typechecking reproduces the exact baseline: six server Fastify multipart errors
and ten app RJSF/Ajv/test typing errors. The existing RunWorkspacePage ghost-mount
test also fails identically on the clean `700516226` baseline (expected one preview
callback, observed zero); its assertion is unchanged.

Two ad-hoc compositions pass in Chromium on both :5174 and :5193: acquire two
material identities, and combine material acquisition with native labware
definition/product creation. Initial extraction and component proposals use the
live configured provider. Every case restarts the actual API between components,
switches from laptop to a 390px phone, reloads the combined native preview and
uses one explicit Apply. Saved read-backs verify exact material references,
1/2 µL volumes, E4/F5 targets, original plate/layout preservation and the new
384-well definition/product/instance links. Reload does not duplicate events.

Six cases pass on :5193, including those compositions, named A58941 save/Apply
acknowledgement recovery, generic placement, material intake with dependency
return/restart/device recovery and live read-only component discussion. Named
absence and external vendor extraction in the compatibility cases are fixtures;
native reviews, saves, compiler continuations and Apply are real. No external
vendor-download or scientific-analysis engine claim follows from this receipt.

Initial intent extraction remains a separate limitation: two early live mixed
prompts omitted the placement action. The successful mixed prompt explicitly
names both action types. These checks prove composition of the actual typed
requests, not complete interpretation of every compound natural-language prompt.

All four ports (:5174, :5192, :5193, :5396) serve the implementation with matching
component catalogues and healthy APIs. Six existing scientist payloads and
revisions remain unchanged. Disposable scientific records are removed before
their actors; task/thread metadata is archived only after actor 404 and no
remaining scientific fixture files. Logs, failed and successful live attempts,
screenshots, record proofs, baseline comparisons, cleanup and deployment receipts
are retained privately in `~/.local/state/computable-cc05b-20261120/`.

## CC-06 contract: local preparation and creation

The installed preparation component owns the native formulation review under the
original task. Its working fields, stable component-row identities, ontology
links and compiled review live in the actor-scoped controller. Missing ingredients
use declared child material interactions; their verified identities bind to the
exact parent field while quantities, units and roles survive. Root completion
still requires the original event editor's Apply.

Planning saves the reviewed concept, material specification and recipe only.
Physical preparation remains an explicit, dated attestation with a positive
prepared quantity; only that path creates an instance and derivation. Cell source
density retains its origin, growth mode and attached protocol parameter in the
recipe, including assumed densities. A source return replaces the whole source
of the selected original action, retaining its dose, targets and other actions.

Local concept/product/sample and equipment creation use their existing schema
forms and ordinary native reviewed writes. The controller derives result types,
relationships and observed revisions from accepted records. Creating a reusable
concept never claims a physical sample exists; sample/stock preparation or receipt
requires the corresponding explicit native attestation. Navigation, hydration,
rejection and discussion perform no scientific writes.

### CC-06 verification and deployment — 2026-11-20

Implementation `ce58d6bf5` installs `formulation-preparation`,
`local-record-creation` and `local-equipment-creation` beside the existing material
and labware components. Native sample creation now has a material-instance UI
specification; local-product creation exposes only declared authoring fields,
retaining the document/evidence and server-identity boundaries. Equipment-only
AI record authoring completes from its actual native Save. Equipment placement,
multiple-record authoring and subsequent protocol/analysis adapters remain
separate capabilities.

Targeted verification: **114 backend tests in 14 suites**, **79 UI tests in 12
suites**, and **9 browser tests on :5193** pass. Backend coverage includes both
planned and attested preparations running inside a compiled composition: the
whole-source step covers the two original ingredient facts, advances from actual
native outputs, restores the cold held instruction and compiles its 16 additions
once. Cell-source tests preserve the assumed 483 cells/uL, attached protocol
parameter, passage and source state; the original 10,000-cell dose becomes
10000/483 uL in exactly 32 wells. Planning creates no physical instance or
derivation. Native source-revision, actor, interruption and concurrency tests
remain part of the selected suites.

The deployed browser run exercises planned formulation, explicitly attested
stock, liquid mixture, cell suspension, local concept, local product and physical
sample. It verifies native fields/review on laptop and phone, separate ingredient
detours, lost Save acknowledgements, reload before Apply, one original editor
Apply, and an API restart after prepared-stock Save. The cell browser case uses
separate vendor-product sources for the 50/45/5 trypsin/DMEM/FBS composition and
retains its assumed density and protocol parameter. The dose, wells, actual
stored specification/recipe and typed output revisions are read back.

Starting intents/clarifiers and source records in these preparation checks are
explicit fixtures. Native compile, Save, child selection, persistence,
continuation and Apply use the real services; child result selection uses the
native HTTP selection API. Separate **live-provider browser checks** ground a
chat answer in the five-component catalogue and take an AI-proposed equipment
record through native review/attestation/Save without the old parallel Apply.
These receipts establish component-family adoption; they do not certify the
entire preceding DMEM/plate vignette, all final-concentration tooltips, protocol
acquisition, or the full prompt corpus. The coverage ledger retains those gaps.

Typechecking retains exactly the prior **6 server and 10 app diagnostics**, with
messages compared against `5a45f1699` apart from line numbers. The unrelated
Component API fixture still cannot boot its incomplete registry, and the
writable-identity UI assertion still fails on that unchanged baseline. Two
existing generic record-form suites need a test-only resolver alias to the
installed server Ajv package; all 16 checks pass with that real dependency.
Their source assertions and project dependency configuration were not weakened.

All four worktrees (:5174, :5192, :5193, :5396) serve the same implementation,
healthy APIs, matching five-component catalogues and native controller UI. The
six protected scientist record revisions and payload fingerprints remain
unchanged. Disposable scientific fixtures are removed before their actors;
task/thread metadata is archived only after actor 404 and no remaining fixture
files. Logs, baseline comparisons, screenshots, stored record proofs, deployment
and cleanup receipts are retained privately under
`~/.local/state/computable-cc06-20261120/`.

## CC-06a: accepted protocol lifecycle contract and audit

The protocol rollout now follows `specifications/protocol-lifecycle-contract.md`
and its schema-validated `protocol-lifecycle-audit.yaml`. This is a completed
contract/audit slice: seven requirements, ten open gaps, thirteen planned
acceptance scenarios and explicit existing-code reuse/consolidation decisions.
Source branches, lab edits, run bindings and actual deviations have separate
owners. Stable identity supersedes positional step/event correspondence in the
target contract; cumulative replay and reusable graph revision pins are explicit.

CC-07 retains source/branch/controller adoption. CC-08 owns save/attach/select;
new CC-08a–d slices own local method consolidation, step realization/playback,
reusable method/graph publication and instantiation, and durable execution with
milestone foundations. Data/analysis/contextual-evidence joins remain with
CC-12/13/15 and complete lifecycle proof with CC-16. Existing schemas/runtime
constraints remain effective until their implementation slices supply migration.

Verification: 108 targeted server checks and 25 UI checks pass. The existing
local-plan graph suite's 27-versus-28 event-type setup failure is reproduced on
baseline `0c72dce2e`; six existing server typecheck errors remain unchanged.
This slice supplies no new scientific workflow/browser PASS and leaves protocol
controller availability unchanged. The protocol contract contains the detailed
receipt; private evidence is under `~/.local/state/computable-cc06a-20261120/`.

## CC-07 contract: protocol source and branch review

A native accepted workspace invocation may enter an installed interaction through
its declared tab/scope binding. The form draft records its original actor-scoped
conversation/task identity at compilation; Accept rechecks that identity and the
compiled native result before starting the interaction. Hydration restores the
same interaction and native workbench without starting acquisition or inference.
Standalone native workbenches retain their existing explicit paths.

The protocol source component retains search query/results, source selection and
stored-document/extraction/family versions, branch choices and native working
fields under one root. Native IO is fenced by interaction identity/revision and
its existing source/workbench tokens. In-flight work persists an explicit retry
state; a lost response is recovered by reading saved receipts. Source replacement,
competing edits, actor changes and stale extraction/family revisions remain
visible refusals. Source bytes and whole-family evidence stay in their existing
stores, with observed identities in the controller.

A task-bound chat revision may propose protocol-edit operations against the
current source draft. Those operations use the existing edit vocabulary and
native change review. A deterministic preview validates the resulting branch
against the registered protocol schema and source-branch identities before
native Accept; acceptance saves only the native working draft. Rejection, discussion and
reload do not apply it. Pending proposal identity and its base versions survive
cold/phone recovery. Canonical protocol saving, attachment, local-method
publication, execution and analysis remain the later owning slices.

Search and raw native fields live in the action's working values; document bytes
and extraction/family records stay in their existing stores. Restored pending
fields expose explicit validation rather than starting a write on hydration.
The installed source component has a declared workspace entry and no automatic
composition completion contract until typed handoff is implemented.

Verification and release receipt:
`test-prompts/conversation-controller-cc07-20261120.md`.

CC-07 release: implementation `e42f27ad2` is installed on :5174, :5192, :5193
and :5396. The source component is the sixth installed component; canonical
handoff remains unavailable. Selected regressions pass 151 server and 62 UI
checks. Recovery browser cases pass on :5174 and :5193 with declared cache
fixtures and live AI revision, including restart and a dropped edit response.
A separate live-source/native-acceptance recovery is recorded in the receipt.
Six protected scientist records remain unchanged; temporary scientific records
and users were removed before their thread/task metadata was archived.

## GC standard review (CC-12)

The `gc-review` interaction opens from an accepted native workspace proposal for
an existing run. Its focused run tab keeps the originating chat mounted. Native
fields, Review/Reject/Accept and AI `gc_review` field proposals share the original
conversation action. Persisted AI delivery identities prevent a replay from
replacing later scientist edits.

Attachment, integration settings, provisional naming and completion reuse the
`gc-review` FormDraftService adapter. Intermediate accepted reviews continue the
same action. Accepting integration queues a frozen run; only the explicit native
Run action invokes AnalysisRunner. Recovery reconciles saved status and exact
reviews, including interrupted saves; it never starts the engine on a read.
Completion returns `GcStandardReference` with pinned measurement/method/run and
artifact references. Calibrated comparison, reanalysis and Analyzed are CC-13.

Original files and supplied manuals stay in their storage provider with source
paths and checksums. Experimental actuals are pinned when verified; archived
files without that history remain explicitly historical. GC derivation snapshots
are scoped to the scientist, and newly generated output records/binary references
use the configured creator ownership policy.

## CC-10: DNA intake, immutable collections and MAFFT

The installed `dna-alignment` workspace interaction owns one project objective
through native DNA import, reviewed collection saving and explicit execution.
`DnaAlignmentTaskService` retains working fields, checksum-pinned source-artifact
references, full native reviews, receipts and execution identities. Its combined
FormDraft adapter delegates to the existing ingestion and collection staging
owners. Scientific writes and execution remain with SequenceService and
AnalysisRunner. A question does not replace the task or discard its open review.

Import and collection acceptance remain intermediate results. Run separately pins
the endpoint/settings and records a durable request before submission. Restoring
an accepted save or completed run reconciles existing facts without accepting a
new draft or invoking an engine. Confirmed failures retain their attempt and need
an explicit new Run. Completion checks the successful run and saved artifact
against the exact pinned bases and coordinate maps, then returns observed typed
references to the original conversation. See
`test-prompts/conversation-controller-cc10-20261121.md` for evidence and limits.

## CC-11a: genomics capability and scientific contract audit

The [genomics contract](cc11-genomics-contract.md) and checked inventory
`specifications/cc11-genomics-audit.yaml` define S1–S8 and the remaining
CC-11b–f acceptance scenarios. Existing native oligo comparison, authoring and
specificity owners are reused. Conservation has pure helpers and a declared save
action without native dispatch; its metric/uncertainty/convention policies need
scientific reconciliation. Primer/probe authoring is not an implemented design
algorithm. Historical conservation wiring mentioned by the architecture map is
not present locally and must be reconciled before replacement.

This slice changes audit contracts and coverage metadata only. It does not install
`oligo-comparison` or `genomics-design`, execute engines, or certify the longer
workflow. Native source/artifact read-backs, durable child/revision recovery and
the simplified UI/Journey Map remain the owning implementation slices' gates.
See `test-prompts/conversation-controller-cc11a-20261122.md` for verification.

## CC-11b: fixed-backbone oligo comparison

The installed `oligo-comparison` interaction starts from an accepted scoped
workspace proposal. `OligoComparisonTaskService` retains the immutable backbone,
selected oligo revisions, contextual roles, label, endpoint, native reviews and
execution receipts under the original task. Missing supplied bases open an
`oligo-intake` child; save returns a typed frozen oligo reference to the retained
parent, while cancel creates no oligo. Intake preserves modifications and applies
the same native DNA/length eligibility as placement.

Scientist Run compiles, accepts and executes the native placement in one gesture.
Scientist Save similarly commits supplied oligo fields once. AI proposals still
require visible adoption. Explicit authoring uses the existing human-reviewed
creation classification and all policy checks. Reading, refreshing, opening a
Journey Map milestone or inspecting a historical comparison cannot accept a
draft or execute an engine. Accepted/queued/succeeded receipts reconcile without
creating another run; uncertain execution refuses a blind retry, and a confirmed
failure requires an explicit new attempt.

Completion verifies the accepted scoped review, frozen run inputs/method,
actor-authorized artifact, unchanged backbone, both orientations, scores and
every original base map before returning `OligoComparisonReference`. An explicit
Revise appends a fresh decision to the completed original task and preserves
its previous results. Inspection selects the saved action separately from the
current action; only the native Revise/Run boundaries change scientific state.
This is comparison revision, not the broader descendant reconciliation assigned
to CC-11c–f. See `test-prompts/conversation-controller-cc11b-20261122.md`.

## CC-11c: conservation region decisions

`sequence-regions` adopts the existing native sequence owner and FormDraft review.
The task pins the successful alignment/artifact and source revisions; AI proposes
scientific choices, while the scientist uses one Save. Server checkpoints retain
question, groups, calculation policies, integer regions, notes and retained
searches. Preview and historical inspection perform no scientific write.

`ConservationRegionsReference` is returned only after native append-only region
records and their exact scientific inputs are read back under the actor. Lost
Save/search acknowledgements reconcile existing scoped native receipts without
accepting an unfinished draft during read or advance. Explicit revision retains
the prior result and appends a dependency review for exact readable descendants.
The Journey Map shows question/groups, selected regions, saved regions and
retained search branches. See `specifications/cc11-genomics-contract.md` and the
CC-11c receipt for registered formulas, refusals and verification limits.

## CC-11d: primer/probe design and assay decisions

`primer-design` adopts the exact saved conservation-region decision under the
original task. Editable fields carry explicit reference/window, engine and
constraints; server-owned receipts carry preparation/execution and prior attempts.
One native Run prepares and executes the qualified Primer3 method. Run completion
leaves candidate selection open. One native Save creates the chosen assay and
returns `PrimerDesignReference` after exact source, artifact, candidate, role,
readout and chemistry read-back. No manually supplied bases are relabelled designed.

Interrupted accepted preparations/saves reconcile their scoped receipts. Reads
never accept unfinished drafts or start a queued/uncertain run. Completed results
remain read-only; explicit revision appends a superseding native decision under
the original task and retains prior results/manual work. Specificity inputs are
prepared pinned references; actual BLAST/PCR adoption belongs to CC-11e.

## CC-11e: bounded assay specificity

`sequence-specificity` pins a saved design/assay under the original task and keeps
editable comparator choices, exclusions, selected checks, settings and notes in
controller working state. The server owns immutable scope and execution receipts.
One native Run prepares and executes selected existing BLAST/PCR jobs; one native
Save findings returns `SpecificityReference` only after scoped native read-back.

Complete raw BLAST query reports distinguish zero reported hits from truncation,
subject limits and ambiguous/unsearched sources. PCR preserves original oriented
and wrapped coordinates and refuses product overflow. Inspection validates saved
evidence without submitting jobs or scanning references. Lost acknowledgements
reconcile accepted scoped receipts; no read accepts unfinished reviews or starts
queued/uncertain work. Explicit revision appends a superseding decision, retaining
prior evidence and original assay chemistry. Unchanged science reuses runs.
