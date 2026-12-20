# How the AI works with components, journeys and surfaces

**Interaction policy update 2026-11-29:** [Biologist intent and surface design](biologist-intent-and-surface-design.md)
supersedes universal human approval of page invocation or engine preparation.
Phase 1 adds scientific `consequences` alongside mechanical effects/save/run
markers, a shared scoped consent evaluator and workflow-design admission for new
owners. Its YAML authority is `config/agent/operation-consent.yaml`; active bundles
and scoped profiles supply `settings.operationConsent`. A strict analytical pre-run
rule names its component, operation and reason. The model/browser cannot select
their own classification or downgrade protected effects.

Phase 2 admits pure workspace projection without a draft acceptance and adds
registered `user-request` working-analysis operations. GC Analysis uses
consequence-based admission for those operations; its older scientific operations
retain explicit `legacy-review` overrides. The GC standard editor remains legacy.
The diagrams and six-board walkthrough below describe that legacy transport;
they do not prescribe human stops for new workflows. Later phases deliver the
complete evidence-first GC viewer and exact final Save. One coherent biologist task governs each journey
surface, with clear evidence/primary action and contextual optional controls.

**Updated:** 2026-11-26

**Implementation baseline:** `18ca8cbcc` — Conversation Controller, journey presentation, native form proposals, component evidence inspection and GC integration 2.1.

This is the current architecture explanation and interaction specification. It brings together behavior previously spread across component contracts, rollout notes and domain specifications. Requirements marked **MUST** apply to conforming components; implementation coverage remains explicit per component.

**Current coverage:** Stages 1–2 supply the active component plus bounded declared destinations, native-verified completion/readiness, detail inspection and a shared AI/manual transition. GC Review's accepted standard output survives model projection independently of pending review. Mutation proposals remain restricted to the current owner; Stage 3 adopts GC Review through component-local native proposal schemas/instructions and qualifies the saved-standard handoff. Stage 4 qualifies the GC Analysis workflow, its six boards and completed-version inspection through native, runner and rendered-control fixtures. The full release campaign and configured-model smoke test remain Stage 5. See [Framework and GC Component Completion](framework-and-gc-completion-plan.md). Installation and component-local qualification do not establish complete producer-to-consumer support.

This document can be present in a checkout older than its implementation baseline. The source paths below describe that baseline; copying the specification does not install the runtime or upgrade that checkout. Historical rollout documents record their own delivery stages and should be read in that context.

## Contents

1. [The overall model](#1-the-overall-model)
2. [Vocabulary and ownership](#2-vocabulary-and-ownership)
3. [Registration and discovery](#3-registration-and-discovery)
4. [Conversation and task identity](#4-conversation-and-task-identity)
5. [How a request enters the AI loop](#5-how-a-request-enters-the-ai-loop)
6. [How the AI opens and operates a surface](#6-how-the-ai-opens-and-operates-a-surface)
7. [How journeys are planned and advanced](#7-how-journeys-are-planned-and-advanced)
8. [How the journey map navigates](#8-how-the-journey-map-navigates)
9. [What the AI can see](#9-what-the-ai-can-see)
10. [Scientific inspection and parameter meanings](#10-scientific-inspection-and-parameter-meanings)
11. [How proposed changes reach the native form](#11-how-proposed-changes-reach-the-native-form)
12. [Acceptance, execution and completion](#12-acceptance-execution-and-completion)
13. [Dependencies, revisiting and recovery](#13-dependencies-revisiting-and-recovery)
14. [Worked GC example](#14-worked-gc-example)
15. [Worked cross-component example](#15-worked-cross-component-example)
16. [Adding a component](#16-adding-a-component)
17. [Implementation map](#17-implementation-map)
18. [Qualification and current limits](#18-qualification-and-current-limits)

## 1. The overall model

The conversation owns the scientist's task. Components provide scientific capabilities through their existing native forms, compilers and execution services. Surfaces display those interactions. Journeys organize the work and show its verified progress.

The AI interprets the request, inspects available evidence and proposes declared actions. The deterministic compiler validates those proposals. The Conversation Controller retains the task, chooses the appropriate native interaction and projects its route. The component's native owner performs accepted scientific saves and explicitly requested execution.

```mermaid
flowchart TD
    Scientist["Scientist's request"] --> Conversation["Conversation Controller: original task and working state"]
    Catalogue["Registered component and surface contracts"] --> AI["AI: discuss, inspect and propose"]
    Conversation --> AI
    Evidence["Actor-authorized native evidence and read tools"] --> AI
    AI -->|"Answer"| Reply["Source-checked explanation"]
    AI -->|"Structured intent"| Compiler["Deterministic compilation and policy checks"]
    Compiler --> Review["Native surface: editable proposal and diagnostics"]
    Review -->|"Scientist accepts"| Owner["Existing native owner"]
    Owner --> Saved["Saved decision or queued analysis"]
    Saved -->|"Explicit Run when required"| Runner["Existing execution service"]
    Runner --> Result["Verified results, artifacts and provenance"]
    Result --> Conversation
    Result --> Journey["Journey facts and presentation"]
```

Opening a page, changing the viewed milestone, saving a decision and running an engine are different operations. Each uses its own declared boundary. A component is reusable when those boundaries and its evidence are exposed consistently.

## 2. Vocabulary and ownership

| Term | Meaning | Example |
|---|---|---|
| Capability | A declared kind of work | GC standard review |
| Component / interaction adapter | A registered native owner plus its inputs, operations, outputs and recovery contract | `gc-review`, `material-acquisition` |
| Operation | A schema-bound action owned by a component | `integrate-gc`, `execute-integration`, `identify-gc-standard` |
| Surface | A registered user interface with a route and supported context | GC review for a particular run |
| Board | A focusable section within a surface | Integration settings or peak identification |
| Journey presentation | Scientific milestones derived from native facts and controller state | Attach acquisition → integrate → identify |
| Composition | A reviewed, bounded plan connecting registered component interactions | Resolve a material, then resolve labware |
| Task | The durable original objective and its action history | Review this run's GC standard |
| Native result | Owner-verified records and observed revisions returned by an interaction | Saved integration, signal artifact and peak table |

The **model** owns interpretation and proposals. The **controller** owns conversation/task coordination. The **compiler** owns validation of proposed effects. The **native component owner** owns scientific writes, execution, evidence verification and domain revision rules. The **client** renders and invokes declared actions through the same controls and guards used by a human.

Neither a journey widget nor a browser receipt may certify scientific completion. Registering an adapter does not create a new writer, runner or permission authority.

## 3. Registration and discovery

Components are declared one per file in `config/agent/components/<component-id>.yaml`. Each installed component binds a capability, surface, native review adapter and restoration handler. Its discovery contract describes purpose, use cases, limitations, prerequisites, operation schemas/effects, acceptance/completion boundaries, typed inputs/outputs, dependencies and recovery.

Other authoritative declarations supply the surrounding pieces:

| Declaration | Purpose |
|---|---|
| `schema/registry/surfaces/surfaces.yaml` | Surface IDs, routes, supported targets, tabs and navigation requirements |
| `config/drafting/adapters.yaml` | Native drafting adapters and admitted operations |
| `config/journey/presentation/*.yaml` | Milestones, fact readers, board bindings and completion conditions |
| `config/journey/boards.yaml` | Shared board-to-surface/adapter manifest |
| Registered schema/lint/UI files | Structural validation, declared domain constraints and native form rendering |

`GET /api/agent/components` projects the registrations into a common catalogue for chat, component planning and discovery tools. Installation checks verify that the declared schemas, capability, surface, owner methods and bindings resolve.

The catalogue distinguishes **declared**, **implemented** and **installed**. It does not evaluate whether a particular scientist's inputs are ready or whether execution is authorized. Discovery reads declarations; it does not construct a native interaction, read private scientific records or execute it.

This catalogue describes Conversation Controller adoption. A feature can remain available through its established standalone tools before it has a controller adapter. Conversely, a declaration without an installed owner does not make a usable component.

## 4. Conversation and task identity

The durable chain is:

```text
actor + thread binding
  → conversationId
    → taskId: original objective
      → actionId: current native interaction
        → draftId + revision + reviewHash: exact native review
```

The thread binding includes endpoint, thread ID and optional scope. A page URL carries identities for restoration and projection; it does not establish ownership by itself. The server resolves the actor and verifies the binding.

The transcript lives in `AiThreadStore`. Controller metadata lives under `AI_THREADS_ROOT/_tasks/{actor}/{conversationId}.json`, separately from scientific records. The metadata retains the original prompt, original context, actions, working values, review identities, pending decisions, results, deliveries and command receipts.

Commands carry expected revisions and idempotency keys. The runtime serializes updates and rejects stale or conflicting commands. Chat metadata revisions are distinguished from actual action/form revisions so an unrelated chat update does not invalidate an unchanged form.

The runtime coordinates one active task/current interaction at a time, with declared suspended parents, dependencies and retained history. Several open tabs do not imply several independent owners of the same pending action.

## 5. How a request enters the AI loop

1. The client synchronizes relevant working edits and selected source identities with the native owner.
2. An authenticated, thread-bound request attaches to the conversation. A follow-up includes task/action identity, observed revision and turn purpose.
3. `ChatTaskService` records the turn before inference. A question can continue the existing task; an explicit new task replaces the objective through the declared lifecycle.
4. For a native interaction, `InteractionController` resolves its installed owner, obtains fresh context and validates any declared evidence snapshot. It obtains read tools from a server-owned callback, never from a browser-supplied executor.
5. `AgentOrchestrator` supplies the applicable instructions, current evidence, available tool schemas and selected conversation history to the model.
6. The model answers, requests an allowed read, or proposes a structured native intent. Read results return as evidence for a subsequent inference step.
7. Sources are rechecked at the relevant publication/compilation boundaries. The terminal response is retained for delivery and reconnection.

Native discussion allows prose. Reporting a visible peak or asking what a setting means does not require an event-graph draft. Asking which lever to use requests advice; asking to change the setting permits a native proposal. Chat still does not accept or run that proposal.

Provider errors and truncated streams are recorded as failures or interruptions. Missing usage data is not proof of zero provider work. A failed response is not a new scientific result, and reconnecting does not silently repeat inference or execution.

## 6. How the AI opens and operates a surface

The AI uses declared targets and intents, rather than navigating by guessed URLs or clicking arbitrary menus.

There are three navigation cases:

| Case | Mechanism | Effect |
|---|---|---|
| Inspect an existing journey milestone | Registered route and board focus | Changes the view; no scientific save or run |
| Focus a record or open a declared tab/surface | Compiled `workspace_action` | Uses native navigation guards; a surface's `navigationReview` can require a reviewed workspace entry |
| Compose a workspace for a task | `compose_workstate` and the workstate adapter | Compiles tabs/targets/context, presents the workspace review and applies its accepted projection |

For example, the following is a workstate intent for a GC review. `RUN-EXAMPLE` is illustrative; compilation must resolve a real readable run:

```json
{
  "operation": "compose-workstate",
  "tabs": [{"surface": "gc-review", "target": {"recordId": "RUN-EXAMPLE"}}],
  "activeTab": {"index": 0}
}
```

The model submits that payload through its declared intent tool. The workstate compiler resolves the registered surface and target and validates the proposed workspace. After its required acceptance, the native entry owner verifies the accepted workspace review and starts/restores the matching task interaction.

Ordinary tab composition is projection-only. An explicit protocol handoff can also stage a governed attachment update through the same reviewed lifecycle. Its declared effects must be visible; composing a workspace does not execute laboratory work.

For simple view-only actions, the compiler can emit an `agent_action` to a mounted surface. A sequence tab action uses the declared tab list; a record selection inherits the editor's existing unsaved-work guard. A target that cannot be resolved produces a diagnostic.

To **operate** the surface, the AI proposes one of that owner's schema-bound operations. The controller dispatches it to the registered handler. An operation such as `integrate-gc` is not equivalent to opening the GC page, and queueing an integration is not equivalent to executing it.

The navigation, workspace and scientific review boundaries are declared separately. Components SHOULD expose one clear action per meaningful decision and combine acceptance with subsequent execution in one labelled gesture when their native lifecycle supports it.

### Moving to a different component

During an active native task, the runtime MUST expose compact metadata for declared destinations and a shared schema-bound transition mechanism. The model may propose that transition using server-resolved typed inputs; it cannot directly invoke the other owner's scientific writer. AI and manual next-step controls MUST use the same path and preserve the original task, exact accepted source revisions and pending edits. Inspection and changing the active owner remain distinct actions. A required navigation/workspace review does not also accept downstream scientific operations.

The native source owner MUST expose verified accepted outputs separately from its pending proposal. In particular, `review: null` means no pending proposal, not an unfinished scientific result. A reusable output can exist in an open producer interaction. The consumer MUST verify that output's native receipt, source relationships, current access and selected revision before entry. Missing prerequisites need a named recovery, while an already published usable output must not require publication again merely to navigate.

Stage 2 implements this path through `component_transition`, `InteractionController.transition` and native `prepareTransitionEntry`. The model selects only the declared transition ID. The controller freezes verified typed inputs and atomically opens/resumes the consumer while retaining both forms. Completed producers can continue through read-only dialogue without becoming editable owners. Shared controls flush edits before capturing the command revision, and saved-input inspection uses a separate view route. See [the implementation receipt](framework-gc-stage-2-20261126.md) for qualified pairs and browser scope. Remaining component adoption and the full GC release scenario remain separate stages.

## 7. How journeys are planned and advanced

A journey map and a component composition serve different purposes. The map describes milestones and verified progress. A composition is a concrete controller plan for resolving the current instruction through eligible components. One scientific component may supply several milestones without needing a separate composition step for each board.

For supported parked instructions, the server derives eligible requests and their origin checkpoints. The planner receives those request IDs and installed component contracts. It proposes ordered steps, dependencies and typed input bindings. It cannot invent a checkpoint, record identity, completion result or permission.

The composition compiler checks coverage of the eligible requests, installed owners, operation contracts, order, cycles, compatible ports, origin identities, source access and the configured step bound. The policy at this baseline permits bounded sequential plans of up to eight steps; the configured bound is authoritative.

The scientist reviews the compiled composition. Starting that plan authorizes controller progression through its interactions; each component's native Save/Run boundaries still apply. Planning and plan acceptance do not perform every scientific operation in advance.

As an interaction returns a native result, the controller verifies the declared output references and observed revisions. It advances only when the component's declared completion stage and required output ports are satisfied. A readable selection, saved decision, queued analysis and successful execution remain distinct stages.

Later inputs can bind to earlier typed output ports. The controller obtains the actual referenced records and rechecks their revisions and access before supplying them to the next owner. It does not pass an unverified model assertion of success between components.

When prerequisites finish, the declared native resume owner continues the original instruction with verified returned facts. The original event/protocol/form proposal still reaches its ordinary review. Acquiring a material does not, by itself, apply the original liquid-handling events.

## 8. How the journey map navigates

The map is a read-only projection of native evidence plus durable workflow position. A presentation declaration names the fact reader, strict context schema, facts schema, milestones, boards, operations, completion rules, claims and recovery behavior.

`GET /api/journey/views/:definition` validates the context, checks installation, invokes a registered actor-authorized fact reader, validates its output and produces the view. Fact readers use a bounded read-only context. They do not save records, capture revisions, mint authority or run engines.

These dimensions remain independent:

| Dimension | Question it answers |
|---|---|
| Scientific evidence | What has actually been saved and verified? |
| Execution | What is queued, running, succeeded, failed or uncertain? |
| Input freshness | Does this result still match the inputs relevant to the proposed next action? |
| Current workflow position | Which interaction currently owns unfinished work? |
| Viewed position | Which board or historical result is the scientist inspecting? |

Selecting a saved milestone does not move `currentActionId` or complete another step. Historical links can use `agentInspect`; board navigation can use `journeyBoard`. The client opens a registered `data-journey-board` section, scrolls it into view and focuses it. A collapsed details board can open without running its operation.

For a board on another route, registered route/context information carries focus across mounting and loading. Return to current work remains available. Dirty later forms are retained under their native/controller restoration rules while the scientist inspects earlier evidence.

Unknown facts are unavailable, not zero or complete. A newer failed attempt does not erase an older selected successful result. A map's “Open” action MUST resolve to a real rendered board, with keyboard and narrow-screen behavior qualified.

## 9. What the AI can see

The AI receives structured context published by the current native owner. It does not automatically receive the browser DOM, every chart sample, every tab's local state or an image of the whole application.

Conforming scientific components publish a versioned snapshot:

| Field | Meaning |
|---|---|
| `contextVersion` | Shared snapshot format version; currently `1` |
| `fields` | Synchronized working values, including unsaved edits |
| `displayedSources` | Roles, record IDs and observed revisions of displayed sources and artifacts |
| `evidenceLimits` | Known limits, filtering, missing facts and unverified interpretations |

Domain extensions supply tables, column definitions, units, selected regions, producing settings and engine contracts. The component distinguishes the parameters that produced a saved result from the settings currently proposed in the form.

A GC comparison has separate standard/sample sources. A displayed historical integration has its own pins. A source dropdown or inspected historical view MUST be published explicitly for the AI to reason about it; page location or the newest result in storage cannot substitute for that binding. A surface that has not implemented the necessary context must expose that limitation.

The visible trace and accepted peak table are different evidence. A gap between accepted rows does not prove that the signal is flat. Reference retention times belong to their acquisition/method conditions until an alignment is declared. The AI MUST distinguish observation, reference, provisional assignment and validated result.

## 10. Scientific inspection and parameter meanings

A component declares its read-only tool names and scope under `discovery.aiContext`. Its owner implements `chatReadTools(conversationId)`, returning tool schemas, an executor and `verifyCurrent()` for that turn. The generic loop offers the tools without domain-specific inspection routing.

The shared boundary validates tool arguments with Ajv and rejects undeclared tools. The owner checks actor access, selected source identity, artifact ownership, observed revisions and content integrity. Reads stay within the displayed source set. Each inspection rechecks its pins; an inspection-enabled answer rechecks them again before publication. Changed evidence produces an explicit refresh/retry refusal.

Inspection reads saved evidence. It does not invoke a general execution bridge, accept a review or run a fresh scientific analysis. A deterministic diagnostic replay MUST identify its source, scope and limits.

GC currently supplies three tools:

| Tool | Evidence returned |
|---|---|
| `inspect_gc_graph` | Complete selected trace coverage as an explicitly aggregated min/max envelope, saved baseline and accepted markers |
| `explain_gc_peaks` | Interval candidates, actual thresholds, blocking neighbours, qualified detection replay and saved measured decisions when available |
| `inspect_gc_trace` | Every saved signal/baseline sample within a requested interval at full resolution |

The decision tool explicitly summarizes below-floor candidates by default and offers their complete interval list with `includeBelowFloor: true`. There is no concealed fixed row cap. Aggregation and full-resolution access are labelled separately.

The AI also needs the **mathematical meaning of the levers**. An engine contract MUST describe parameter definitions, units, scope, coupled effects and limitations for the version that produced the selected result. Parameter names alone cannot supply that knowledge.

For GC, `config/analysis/gc-engine-semantics.yaml` distinguishes legacy distance suppression from resolved-valley detection. It explains that rejection width is area divided by height, that sensitivity sets a signal-above-baseline floor rather than a derivative threshold, and that expected width couples spacing, width gates and baseline refinement.

In GC context, `analysisContracts` describes the producing engines of selected sources. `nextIntegration` separately describes the engine a newly compiled integration will use. An upcoming engine upgrade is not evidence that the already selected result used that engine.

Saved per-candidate decisions, replay against a saved baseline and hypotheses about a future integration are different evidence. A run-level rejection count cannot identify the cause for a particular missing feature. Unknown engine versions receive an explicit limitation instead of a guessed algorithm contract.

## 11. How proposed changes reach the native form

```mermaid
sequenceDiagram
    participant S as Scientist
    participant AI as AI loop
    participant N as Native owner
    participant C as Compiler / draft service
    participant UI as Native surface
    S->>AI: Ask a question or request an edit
    AI->>N: Read current evidence when needed
    N-->>AI: Evidence, source pins and limits
    AI-->>S: Explanation
    AI->>C: Typed intent for a requested change
    C->>N: Validate and stage through existing native operation
    N-->>C: Reviewed values, diagnostics and planned effects
    C-->>UI: Draft identity and field projection
    S->>UI: Inspect, edit, reject or accept
    UI->>C: Deterministic recompile / exact review acceptance
    C->>N: Apply accepted native effects
    N-->>UI: Verified receipt or recoverable failure
```

The model proposes an intent, not arbitrary record JSON or a pre-authorized write plan. The native compiler resolves its scientific meaning and validates it through the existing kernel, schemas, policy and domain owner.

The native snapshot can carry `formProposal.propertySchemas`: self-contained schemas for properties of the native intent. The shared dialogue tool incorporates these into the model's proposal parameters without naming domain fields itself. GC supplies the complete bulk `mapping` schema, including allowed ordering values, one-based component positions, unavailable-component reason strings and label formats. Other legacy properties still rely on their existing contracts; this transport does not assert complete schema coverage for every operation.

Stage A adds a generic proposal path for owners enrolled in `native-ai-v1`. A component's `discovery.nativeProposal` selects reviewable native-save operations with registered payload schemas and supplies its domain instructions. The model uses `{intent: native_proposal, proposal: {...}, text?: ...}`; questions can return prose. The server binds the active owner, validates the payload and compiles through that owner's native review, without a new central intent or domain dispatch branch. Generic answers are held until source and task checks pass. Legacy owners keep their existing paths until migration. The explicit admission compatibility list cannot enroll a new owner implicitly; discovery reports profile and unevaluated qualification separately from installation. `qualify:component` runs mandatory shared and component-declared tests, with an automated scope receipt rather than a scientific certification claim.

For efficiency, native inference uses the owner snapshot rather than duplicating unrelated page state. Owners can supply a compact `modelContext` with declared omissions and a read path to complete evidence. GC publishes every working value, accepted measured row and reference component, but keeps historical method assignments and acquisition manifests behind `inspect_gc_context`. The same server-owned snapshot initializes inspection tools; subsequent source checks compare selection and authorized record revisions without rebuilding tables and engine contracts. Independent evidence reads requested together execute concurrently.

Naming and explicit edits use the supplied facts directly unless something needed is missing. Signal diagnosis still uses the graph/decision tools. Formatting an existing assignment is an `identify-gc-standard` proposal with root `labelFormat`, `referenceRevision`, `libraryId` and selected source identities, with no repeated `mapping` or assignment array. The compiler reuses current identities, scientific states and evidence, including native unsaved edits. The bubble shows one changing status, with the event trail in **Activity details**. Follow-ups await queued review writes, and rejection is disabled while a bound AI response is active; the server compares the owner’s `proposalBasis` to tolerate harmless peak selections while still rejecting scientific edits or review changes. Source and compilation checks remain in force.

For scientist-directed GC naming, `mapping.labelFormat` is `library-name` (also the omitted-field behavior), `structure-name`, or `structure-name-without-methyl`. The last produces labels such as `C6:0 caproate` and `C18:1 (c9) oleate`. The formatter uses the library's declared `structuralNomenclature`, falling back to its declared `chain`, and preserves each library compound ID. Missing structure or an unsupported format blocks compilation. The compiler projects the labels into native assignment controls and saves them only through the existing acceptance path. The mapping instruction remains provenance in the original draft and saved ordering assumption; it does not execute formatting. Per-peak evidence records the mapping position and source revisions. The peak table renders the working or saved assignment label for the selected compound ID; the library names remain available for other identity choices.

The peak table's **Clear all assignments** control removes its draft labels and stages explicit `unassignedPeaks` for the selected integration's saved assignments. **Save name changes** persists that edit through native review without finishing the standard or running integration. A clear-only identification intent omits `assignments` and supplies a nonempty `unassignedPeaks` list; the owner verifies those measured peak IDs. Assignments from other integrations and unavailable-component declarations are retained.

For GC, a small `parameterChanges` object is merged into current working parameters. Replacing a nested event array must preserve its other intended entries; sending only a partial replacement array is not a request to discard unrelated events. The native owner preserves unrelated edits and validates the resulting settings.

`FormProposal` and its form decorations project compiled values into actual native controls. They show changed values and their previous values, while keeping acceptance visible. Large settings documents and raw diagnostics can remain expandable. The model's scientific explanation MUST remain alongside the native review instructions.

Direct edits deterministically recompile the same pending review without inference. Late AI output cannot replace newer edits. Rejection restores the exact prior dirty baseline, including previously absent fields. Reload restores the server-owned pending review rather than generating another proposal.

The review identity is `draftId`, revision and `reviewHash`, bound to the actor and task. An invalid or incomplete draft remains non-actionable. Source or contract drift requires its declared explicit revision/review path.

## 12. Acceptance, execution and completion

| Event | What it proves |
|---|---|
| Model returned valid JSON | A structurally readable proposal exists |
| Compilation succeeded | A native proposal passed the applicable checks at compilation |
| Internal draft acceptance succeeded | A technical lifecycle receipt exists; it does not establish human review or signature |
| Scientist accepted | The exact reviewed native effects were authorized and applied or entered their declared save lifecycle |
| Analysis was queued | A pinned execution request exists |
| Engine succeeded | The native execution produced a successful result requiring its output verification |
| Journey milestone verified | Its declared scientific evidence/completion condition was established |

Acceptance rechecks the actor, review identity, sources, permissions and planned effects. It does not call the model again. Repeated identical acceptance uses native idempotency and receipts. Partial multi-record failures stay recoverable; the filesystem write set is not described as universally atomic.

Scientific execution uses the existing native command and runner. Legacy GC
separates preparing/saving an integration from `execute-integration`. Under the
new consequence policy, one user-directed Analyze/re-integrate request may
coordinate these machine stages without intermediate human reviews. Passive
opening, inspection and restoration do not start unrelated computation or physical
work. Current legacy dispatch retains its guards until migration.

The controller accepts completion only from native verification and typed record/revision references. A browser “success” flag cannot return a completed scientific result. The next interaction consumes those references at the declared boundary.

Acceptance in an editor is not a quantitative calibration, proof of chemical identity, physical completion of a laboratory procedure or a regulated signature. Those claims require their own declared scientific and lifecycle evidence.

## 13. Dependencies, revisiting and recovery

**Dependencies.** A declared dependency can suspend its parent and open a child interaction. The child returns verified references into the declared parent binding. The original parent values and baseline restore; review invalidation follows the component's declared dependency rule. A child is not an independent replacement for the original instruction.

**Revisiting.** Historical results remain inspectable. Explicit native revision appends or supersedes a decision according to that domain's rules. Consumed input revisions, affected descendants and permitted annotation reuse are declared and verified per owner. Genomics supports qualified selective downstream updates; the shared map does not provide universal rollback or recomputation.

**Interruption.** The controller separates recording a result from consuming it and delivering the continuation. Lost delivery can resume from durable receipts. Native restoration can reconcile an already accepted save or inspect an existing run status; it does not re-run science merely because the page reloaded.

**Concurrent edits.** Expected revisions and native source checks reject competing changes. The system does not silently rebase accepted scientific meaning or let a delayed response overwrite newer work.

**Cancellation.** Pending metadata work can be cancelled while previously saved scientific records remain. Cancelling a controller task is not a universal physical stop command or a record-deletion operation.

**Failure.** Unsupported capabilities, missing context, forbidden sources, invalid schemas, source drift, failed runs and uncertain execution retain explicit diagnostics and applicable recovery. Unknown scientific facts stay unknown. A provider timeout does not imply that a parameter change was proposed, accepted or executed.

## 14. Worked GC example

1. The scientist asks to add GC data to a run. The AI proposes a workspace containing the registered GC review surface and run target.
2. The workspace compiles and receives its required acceptance. The native GC interaction attaches to the same conversation/task and opens its surface.
3. The scientist selects acquisition files and a method. Native acceptance records the source package and pins rather than inventing missing experimental context.
4. Integration settings compile through `integrate-gc`. The explicit native execution action runs the pinned engine and saves its trace, baseline, peak table and relevant diagnostics.
5. The selected integration is published through native working fields and observed source/artifact revisions. Peak-name proposals bind to that measured source, not coincident peak numbers in another integration.
6. The scientist reports a visible unlabelled feature. The AI reads graph/decision evidence before advising on a setting.
7. If an edit or fresh integration is requested, it becomes a native review. The scientist's labelled acceptance/run action produces a new result; the old result remains available.

The qualified Stage 3–4 path saves and finishes the named standard, exposes its exact `annotatedStandardRef` as reusable completion evidence, and lets “compare multiple samples” propose a declared GC Analysis transition. GC Analysis consumes that version, collects saved integrations/original folders, explicitly integrates sources needing it, reviews matches and publishes the selected-area matrix/report. Stage 3 qualifies the standard-to-GC-Analysis handoff using the same saved version and retained task. Stage 4 qualifies one- and three-sample workflows from both entry paths, mixed saved/folder intake, all matrix fields, report/export and all six historical boards. Stage 5 retains the complete live browser/model release campaign. The default matrix percentage uses selected compound areas within each sample; the legacy pairwise relative-response/calibration operations are separate capabilities. See [the GC workflow](gc-comparison-and-quantification.md) and the completion plan.

The 42.8144-minute example demonstrates why all these layers matter. The selected engine-2 result had a large visible feature absent from the accepted table. Qualified replay showed a 15-second spacing rule suppressing it beside a retained maximum 12.35 seconds away, despite a resolving valley. Neither a guessed FWHM gate nor a lower sensitivity explained that decision.

The engine contract identifies that legacy behavior and separately describes the engine for a new integration. GC 2.1 restricts spacing competition to a connected above-floor region. A complete in-memory qualification at the same settings recovered that peak and retained all 35 previously accepted peaks. That qualification is not a claim that an already displayed old result has been replaced. A new native execution is still required to obtain the new saved result.

## 15. Worked cross-component example

Suppose an original liquid-handling instruction needs a material identity and a compatible labware definition.

The compiler retains the original instruction and unresolved requests with their origin checkpoints. A supported composition can use material acquisition and labware creation/selection. The scientist reviews that plan and completes each component's native decisions. Each component returns typed references at observed revisions.

The controller restores the original context, including selected wells and retained edits, and invokes the declared continuation owner with those verified facts. The resulting event graph reaches the original editor's review. Saving a catalog material or labware definition has not already applied the liquid-handling events or executed a physical procedure.

The same design supports a scientific component with an internal sequence of boards, and qualified genomics handoffs across alignment, region decisions, design and specificity. The domain owners define which saved evidence, roles, coordinates and revisions can pass between stages.

## 16. Adding a component

A package author supplies scientific semantics; the common runtime supplies the reusable interaction loop.

1. Implement or identify the native owner, its scientific operations, source checks, persistence, runner and recovery behavior.
2. Define schema/lint/UI contracts and controlled-vocabulary handling. Preserve unknown facts explicitly.
3. Register capability, surface, drafting adapter, interaction owner and restoration handler. Declare operation effects, review/run boundaries, typed outputs and dependency/continuation ports.
4. Publish current working context and source pins. For scientific evidence, supply units, producing settings, engine-specific parameter meanings and truthful inspection/decision tools.
5. Implement the client projection through existing native controls and shared proposal primitives. Preserve dirty edits and readable review actions.
6. Add journey presentation, a bounded fact reader and registered focusable boards where a map is appropriate.
7. Qualify the native science, permissions, stale sources, no-write reads, review, execution and recovery. Update the adoption audit and discovery limitations.

Authors MUST also declare supported destinations or a terminal boundary, publish reusable completion facts, and prove AI/manual entry into each declared consumer with the exact saved output. Qualification includes independent entry, retained producer edits, historical inspection/return, duplicate/lost transitions and the whole rendered workflow. Installation, component tests and whole-journey evidence must have separately stated scope. Scaffold and runtime enforcement of these additions remain part of the completion plan.

`npm run scaffold:journey-component -- --id example-component --out /new/directory` creates a starting scaffold and failing qualification test in a fresh directory. It does not install a capability or supply scientific algorithms. `npm run check:journey-installation` and `npm run test:journey-components` cover shared gates alongside domain-specific tests.

Once those interfaces are implemented and registered, the common AI loop can discover the component, discuss its evidence and stage its declared operations without a component-specific discussion router. A declaration alone does not provide new domain understanding, a missing engine or a renderer.

## 17. Implementation map

These paths identify the implementation baseline, including when this specification is read from an older checkout:

| Responsibility | Main implementation/declaration |
|---|---|
| Component catalogue and installation | `server/src/agent-runtime/ComponentCatalogue.ts`, `InteractionAdapters.ts` |
| Native dispatch and context validation | `server/src/agent-runtime/InteractionController.ts`, `InteractionHandlers.ts` |
| Durable conversation/task commands | `server/src/agent-runtime/AgentTaskRuntime.ts`, `config/agent/task-runtime.yaml` |
| Chat ownership, native proposal preparation and publication | `server/src/agent-runtime/ChatTaskService.ts` |
| Inference and allowed native discussion tools | `server/src/ai/AgentOrchestrator.ts`, `nativeDialogue.ts`, `NativeReadTools.ts` |
| Compiled direct view actions | `server/src/ai/compileWorkspaceAction.ts`, `app/src/sequences/applyAgentAction.ts` |
| Workspace invocation | `server/src/drafts/workstateCompile.ts`, `app/src/shared/session/workstateExecutor.ts`, `schema/workflow/workstate-intent.schema.yaml` |
| Composition planning and progression | `server/src/agent-runtime/CompositionProposer.ts`, `CompositionCompiler.ts`, `CompositionService.ts` |
| Task route/return projection | `server/src/agent-runtime/TaskProjection.ts`, `WorkspaceTaskEntry.ts` |
| Scientific compilation and acceptance | Existing compiler kernel and `server/src/drafts/FormDraftService.ts` |
| Shared native form proposal state | `server/src/drafts/FormProposal.ts`, `app/src/shared/ai/FormProposal.tsx` |
| Journey evidence and installation | `server/src/journeys/JourneyViewService.ts`, `PresentationRegistry.ts`, `JourneyFacts.ts` |
| Map rendering and board focus | `app/src/journeys/NativeJourneyMap.tsx`, `TaskJourneyMap.tsx`, `useJourneyBoardNavigation.ts`, `JourneyBoard.tsx` |
| GC source context and lifecycle | `server/src/agent-runtime/GcTaskService.ts` |
| GC evidence and mathematical semantics | `server/src/analysis/GcTraceInspection.ts`, `GcPeakDecisions.ts`, `GcEngineContract.ts`, `config/analysis/gc-engine-semantics.yaml` |

The related normative admission document is [Scientific component contract](component-contract.md). Runtime checkouts also contain `specifications/journey-component-authoring.md`, `agent-task-runtime.md`, `journey-map.md`, `ai-form-proposals.md`, `gc-integration-2-1.md` and the per-family adoption audit.

### HTTP boundaries

These routes are shown with the normal `/api` prefix. An interaction/composition `:id` is the conversation identity; the operation body supplies its required task/action/review identities and expected revisions. These are authenticated APIs, not instructions to bypass the native client.

| Endpoint | Responsibility |
|---|---|
| `GET /api/agent/components` | Installation catalogue; no request execution |
| `POST /api/agent/chat-tasks/attach` | Restore the task associated with a thread binding |
| `GET /api/agent/chat-tasks/:id` | Restore/project native task state; `?journey=1` can embed its journey projection |
| `POST /api/agent/interactions/start` | Admit a declared interaction through its native owner |
| `POST /api/agent/interactions/:id/compile` | Compile a native review through `compileReview` |
| `GET /api/agent/interactions/:id/review` | Read the current native review |
| `POST /api/agent/interactions/:id/{update,select,save,advance,dependency,reject,revise}` | Dispatch a schema-bound command to the current owner |
| `POST /api/agent/compositions/:id/{compile,start,reject}` | Compile and control a reviewed component composition |
| `GET /api/journey/views/:definition` | Authorized read-only journey projection |
| `POST /api/drafts/compile` | Existing shared native drafting boundary |

The public conversation-command API coordinates task metadata. Scientific effects still require the native owners above. Native inspection executors are supplied on the server for the current AI turn, rather than exposed as an arbitrary client-provided callback.

## 18. Qualification and current limits

Conformance requires proving the complete path, not just rendering a card:

| Area | Required proof |
|---|---|
| Discovery | Only real installed owners are offered; unavailable components explain why |
| Navigation | Declared targets resolve; native dirty-work guards apply; boards render and focus accessibly |
| Evidence | AI and displayed native selection share source IDs/revisions; units and filtered/full data are distinguished |
| Scientific reasoning support | Producing-version parameter meanings and decision evidence are available; unknown semantics are not invented |
| Inspection | Bounded authorized reads, integrity checks, explicit aggregation and no scientific writes or engine calls |
| Review | Actual native field projection, deterministic edits, retained explanation, exact rejection and late-response protection |
| Execution | Native permission/policy checks, explicit run command and independently verified outputs |
| Continuation | Typed results return to the original task without prematurely applying its remaining scientific work |
| Recovery | Reload, lost receipt, duplicates, stale/forbidden sources, concurrent edits, reattachment and uncertain runs |
| History/revision | Historical inspection preserves current dirty work; affected descendants follow their qualified native revision rules |

GC standard/sample review are the first adopters of the shared evidence-inspection facet. Other controller components have their own adoption and qualification records; they are not automatically upgraded by the GC implementation. The read-tool transport currently returns JSON evidence. Image-specific interpretation, multimodal transport, new scientific engines and legacy surface migration require their own implementation.

The key contract is that the AI operates from the same explicitly selected scientific evidence and the same native action boundaries as the scientist. The controller coordinates the work; native owners establish its scientific truth.
