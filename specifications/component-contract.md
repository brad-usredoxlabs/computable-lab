# Scientific component contract

See the [component developer guide](../docs/component-developer-guide.md) for a tested implementation.


**Version:** 1.5 · **Date:** 2026-11-29

**Interaction policy:** [Biologist intent and surface design](biologist-intent-and-surface-design.md)
and foundational principles 12/14 govern this contract. Phase 1 implements the
shared consequence declarations, evaluator, scoped settings and author admission.
Existing GC/UI dispatch paths remain explicitly `legacy-review` until migrated;
their technical receipt sequences are not universal human workflows.

**Status:** normative contract for new AI-enabled components. Shared evidence inspection was introduced at `76d741d41`; producing-engine semantics and GC decision inspection are included at `18ca8cbcc`. Existing components require explicit adoption and qualification.

**Coverage update 2026-11-26:** Stages 1–2 implement declared adjacent discovery, native-verified reusable completion facts, readiness and shared AI/manual transitions. Stage 3 adopts and qualifies GC Standard Review with scoped scientist decisions and exact-version continuation. Stage 4 qualifies GC Analysis entry, mixed-source collections, matching/matrices, source-pinned reports/exports and all six active/historical boards in scoped fixtures. Other component adoption and Stage 5 release/scaffold enforcement remain planned. The requirements below specify complete behavior; `native-ai-v1` installation or automated component qualification alone does not establish complete journey support. See [Framework and GC Component Completion](framework-and-gc-completion-plan.md).

This is the consolidated specification for a component that participates in native forms, the AI loop and composed journeys. The [original journey proposal](journey-component-contract.md) records the rationale; the [authoring manual](journey-component-authoring.md) describes installation. Existing schemas and native owners remain the executable authorities. A documentation requirement does not certify an unqualified implementation.

For the complete runtime walkthrough, including surface invocation, journey planning/navigation and task continuation, start with [How the AI works with components, journeys and surfaces](ai-component-journey-surface-runtime.md).

## 1. Scope and guarantee

A conforming component supplies its domain data and operations through a common interface. The runtime discovers the component, obtains its current evidence, offers its declared inspection tools, compiles proposed changes into its native review, and restores the same task after interruption. Adding a component MUST NOT require a component-specific branch in the shared AI discussion loop.

The scientist and AI MUST refer to the same selected evidence and observed revisions. This means access to the underlying evidence represented on the board; it does not require a screenshot. A filtered result table alone is insufficient when the board also displays signal, an image, an alignment or other underlying observations.

“MUST” denotes a conformance requirement; “SHOULD” denotes a default requiring a documented reason for deviation. Requirements below apply to new components. Legacy registration remains supported and MUST NOT be advertised as full conformance merely because it is installed.

## 2. Ownership

### Biologist workflow and consent

Phase 2 adds `user-request` as an operation acceptance marker for declared
working operations. Such owners MUST implement `performOperation` and
`operationScope`; the controller validates their payload and evaluates the
registered consequences against authenticated, source-derived scope. An empty
`produces` list is valid for software work that asserts no scientific output.
Legacy operation overrides are allowed only for owners already in the explicit
compatibility baseline. They cannot be used to enroll a new component.

Every journey surface MUST present one coherent workflow in biologist terms,
relevant evidence and an obvious primary action. Free-form editors retain their
purpose and preserve context through sidequests. Internal operation stages MUST
NOT dictate compulsory screens. Show analytical evidence before peak/parameter
choices; contextual and bulk controls belong in the viewer. Authors declare each
surface's intent, evidence, primary action and reason in `discovery.workflow`.

New components declare `interactionPolicy: {version: 1, mode: consequence-based}`
and each operation's `consequences`, separately from technical save/run/completion
markers. Only `legacyConsentComponents` in the admission policy may retain
`legacy-review`. Missing classifications or incompatible machine effects are
author errors, never fallback approval cards for the biologist.

The [consent schema](../schema/workflow/operation-consent.schema.yaml) and
[policy declaration](../config/agent/operation-consent.yaml) define the vocabulary
and effect coverage. Presentation and recoverable working data need no human
acceptance. A user request authorizes ordinary exploratory compute. Scientific
commitment requires deliberate Save/Apply; additional review follows
`settings.operationConsent` in the active bundle/scoped profiles. Strict analytical
pre-run rules must name a component, operation and reason. Physical commands,
destructive evidence operations, disclosure, actual scientific entity creation/
substitution and release retain their applicable controls.

`resolveOperationConsent` resolves trusted installed operations and current policy
using the native owner's authenticated actor, source-derived scope and authorized
profiles. Model/browser payloads supply neither classification nor consent.
`automaticPathEligible` is a consent decision only; ACL, source, compiler/lint,
execution and signature checks still apply. Legacy owners never become eligible
merely by adding metadata. Migrate their real working/scientific effects first.
Native owners re-evaluate policy at the commitment/execution boundary.

Technical acceptance and engine success MUST NOT be recorded as human review or
signature. A deliberate scientific Save can express consent. Additional review
binds exact displayed numbers, units, scope, sources and assumptions, with no
silent replacement by late computation. Historical receipts retain their meaning.

Mixed operations retain every `requiredActions` and `decisionScopes` requirement;
the summary chooses the pre-execution boundary when present. Scientific review
cannot defer a protected physical/disclosure action until final result saving.
`automatic-entity-creation` uses the existing `allowAutoCreate` policy for
machine-proposed scientific entities; deliberate human authoring retains its
qualified native authority. Technical working records are a different effect.

### Runtime and package ownership

| Shared runtime owns | Component package owns |
|---|---|
| Discovery, installation checks and routing to the registered owner | Capability, operation, schema, surface and restoration registrations |
| Context and tool-argument validation with Ajv | Scientific meaning, units, evidence limits and domain validation |
| Offering declared read tools and returning their results to the model | Authorized evidence reads, source verification and domain inspection |
| Proposal transport, common review identity and form projection primitives | Intent-to-field mapping, compilation, native writer and execution command |
| Durable task coordination and journey presentation | Verified completion, typed results, provenance and revision/recovery semantics |

The package MUST reuse the existing compiler, permission, writer and runner authorities. A journey, model response or browser success flag MUST NOT become a second authority for scientific writes or completion. Schema validation establishes structure; native verification establishes scientific and authorization claims.

## 3. Registration and discovery

Each component has exactly one authoritative declaration, [components/&lt;component-id&gt;/native.yaml](../components/), validated by [the declaration schema](../schema/workflow/component-declaration.schema.yaml). The shared discovery policy stays in [interaction-adapters.yaml](../config/agent/interaction-adapters.yaml) and is never a second copy of a component contract. A package MUST declare:

- A stable adapter ID, owner, capability, surface, native review adapter, restoration owner and start-input schema.
- Purpose, use cases, limitations, prerequisites and request readiness checks.
- Operations with request/payload schemas, machine effects, scientific consequences, technical acceptance/completion markers and produced outputs. Separate machine commands do not imply separate human confirmations.
- Typed input/output ports, their scientific meaning, requiredness, accepted receipt bindings, selection bindings and any relations or dependencies.
- Workspace, continuation or composition entry as applicable, plus native recovery and revision behavior.
- An AI evidence facet and any journey presentation/board declarations required for the component's supported surfaces.

The following is the complete AI-facet fragment under an adapter's `discovery` object; the surrounding adapter declaration remains required:

```yaml
aiContext:
  schema: https://computable-lab.com/schema/computable-lab/workflow/native-ai-context.schema.yaml
  selection: displayed-sources-at-observed-revisions
  readTools:
    - name: inspect_gc_trace
      effect: read-only
      scope: displayed-sources
```

Tool names are package-specific; the selection, effect and scope values above are contract constants. A component with sufficient inline evidence MAY declare an empty `readTools` array. It MUST explain any evidence visible on the board that it cannot expose for inspection.

Installation MUST resolve declared schemas and native handlers, typed outputs and relevant capability/surface registrations. Declaring inspection without its context schema or handlers makes that installation unavailable. Required journey installations fail their installation gate; optional unavailable components retain discovery diagnostics. Installed, ready for this request and authorized to execute are independent states.

`GET /api/agent/components` supplies the shared discovery catalogue. Discovery MUST NOT construct scientific results, run engines or certify request readiness. Registration does not imply dynamic loading of arbitrary package code: the native owner and client surface still require installation through existing registries.

New implemented owners must enroll in **`native-ai-v1`**. The explicit baseline compatibility list is `config/agent/component-admission.yaml`; absence of a profile is supported only for those existing owners and does not establish conformance. Discovery reports each owner's profile with qualification **not evaluated**. Unimplemented placeholders gain no exemption when implemented.

An enrolled component declares `discovery.conformanceProfile`, `aiContext`, `nativeProposal`, `qualification`, operations and recovery. `nativeProposal` supplies component-local guidance, a ready message and the IDs of reviewable operations. Each allowed operation must have a registered `payloadSchema` and `acceptance: native-save`. The runtime derives the model's proposal schema from those operation schemas; a new operation needs no central intent enumeration or domain branch. Explicit Run operations remain outside this proposal tool.

```yaml
conformanceProfile: native-ai-v1
nativeProposal:
  operations: [review-example]
  instruction: Answer from the current evidence; propose requested changes for native review.
  readyMessage: Review the proposed fields before saving.
  contextSources: []
qualification:
  server: [src/components/example/qualification.test.ts]
  app: [src/components/example/qualification.test.tsx]
```

Native handler admission requires context, a source-verification bundle, compilation, review, update, rejection, save and read-only restoration methods. The shared evidence schema is checked in addition to any domain schema. `chatReadTools` must supply `verifyCurrent` even when no detailed read tools are offered. Installation checks methods and declarations; domain behavior still needs qualification.

### Discovery across component boundaries

A component MUST declare its supported destinations and typed output-to-input relationships, or explicitly identify a terminal boundary. The runtime MUST make compact installed-destination metadata available during active native dialogue. Restricting the current component's mutation operations MUST NOT make its declared destinations undiscoverable.

Installation, input readiness, source access and execution permission MUST remain separate facts. A server-owned readiness inspection MUST verify saved outputs, revisions, actor access and consumer requirements before presenting an executable transition. Type compatibility alone does not establish scientific compatibility. Discovery MUST remain bounded; detailed operation and scientific evidence may be read on demand.

Stage 1's executable declaration is `discovery.continuation`, validated by [component-continuation.schema.yaml](../schema/workflow/component-continuation.schema.yaml). Version 1 declares reusable output values through existing output-port names, registered value schemas and accepted receipt paths; destinations bind those values to the consumer's existing typed inputs. A consumer declares its required entry inputs. An empty destination list requires a `terminalReason`. Installation checks schemas, port compatibility and the native `verifyReusableOutput` / `inspectEntry` methods. Existing components without this facet report completion as `not-declared`; their migration remains explicit.

`InteractionController` adds a schema-checked `lifecycle` snapshot and preserves it across owner-defined model projections. It includes pending review, accepted outputs with native receipt and observed source revisions, completion availability, execution, task/action position and destination readiness. Historical viewed position remains unknown until supplied by a view owner. Saved inputs can be ready in an open producer; this does not finish the task. Combined and standalone completion paths resolve against the actual native receipt, never a copied working result. Failed latest candidates do not silently fall back to older outputs.

Declared components also receive the shared read-only `inspect_component_continuation` tool, with completion, destinations and one destination's full contract available separately. It rechecks source access, revisions, lifecycle and installation before returning details or publishing the answer. Native field-change checks remain authoritative; presentation-only changes need not invalidate a response. Destination metadata is bounded to declared neighbors. `executionAuthorized` remains false. Stage 2 reports `transitionSupported` only for installed consumers with a native `prepareTransitionEntry`; readiness grants no scientific save/run authority.

The generic envelope is `agent_intent` with `{intent: native_proposal, proposal: {operation: ..., ...domainFields}, text?: ...}` or a direct answer. Actor, component, task, action and revision binding come from the server. The registered payload schema and allowed operation are validated again before the native compiler is called. Generic proposals do not emit a domain-specific browser proposal event: the compiled native review and projected fields arrive through the existing task transport. Stale or invalid results cannot authorize a review, save or execution. Answer text for this profile is held until current-source and active-task checks pass.

## 4. Current evidence snapshot

The native owner implements `chatContext(conversationId)` and returns a server-owned snapshot conforming to [native-ai-context.schema.yaml](../schema/workflow/native-ai-context.schema.yaml):

| Field | Required meaning |
|---|---|
| `contextVersion` | `1` for this snapshot format |
| `fields` | Current native working values, including synchronized unsaved edits |
| `displayedSources` | Selected source roles, record IDs, observed revisions and associated artifact roles/IDs/revisions |
| `evidenceLimits` | Explicit limits on what is known, measured, filtered, inferred or unavailable |

The snapshot permits domain extensions. Each source requires `role`, `recordId`, `revision` and `artifacts`; each artifact requires `role`, `recordId` and `revision`. Revision values are observed identity/content tokens, not browser assertions of success. Artifact arrays MAY be empty when the source has no separate artifacts.

An owner MAY provide `modelContext`, a semantic projection for inference. The shared loop uses it instead of duplicating the entire snapshot and unrelated surface state. The projection MUST preserve current working facts and selected evidence identities, declare omissions and provide a read path for relevant omitted detail. It MUST NOT silently cap measured rows or invent summaries of scientific evidence. GC retains all working values, accepted peak rows and reference components while omitting unrelated historical assignments and file manifests; `inspect_gc_context` exposes the complete owner sections on demand.

Example with illustrative record and revision tokens:

```json
{
  "contextVersion": 1,
  "fields": {
    "gc.selectedRunId": "ANR-GC-EXAMPLE",
    "gc.parameters": {"min_width_factor": 0.1}
  },
  "displayedSources": [{
    "role": "displayed",
    "recordId": "ANR-GC-EXAMPLE",
    "revision": "observed-run-token",
    "artifacts": [
      {"role": "accepted-peaks", "recordId": "AOUT-PEAKS", "revision": "observed-peaks-token"},
      {"role": "signal", "recordId": "AOUT-SIGNAL", "revision": "observed-signal-token"}
    ]
  }],
  "evidenceLimits": [
    "The peak table contains accepted peaks only.",
    "A visible signal feature may be absent from that table.",
    "Assigned names are provisional identities."
  ]
}
```

The owner MUST also supply, inline or through declared inspection:

- Settings and input revisions that produced saved results, distinguished from current proposed settings.
- Verified reusable output references, their accepted native receipts and revisions, and readiness of declared next decisions. These facts MUST survive model projection and remain distinct from pending review identity. A null pending review MUST NOT be interpreted as missing scientific completion. Combined save-and-finish and standalone completion paths MUST expose the same reusable output contract.
- A producing-engine contract that defines parameter mathematics, units, scope, coupling and limits. Labels such as “width” or “sensitivity” MUST NOT substitute for their definitions. Unknown engines remain explicitly unsupported for decision replay.
- Per-feature decision evidence when the engine can provide it. Distinguish saved decisions from a qualified replay and from an unverified hypothesis. Supply compact graph/decision reads alongside full-resolution access; explicitly label aggregation and filtering.
- Table/axis definitions, units, coordinate conventions, stable row identities and relevant filters. Table order MUST NOT silently imply scientific order.
- Separate identities for comparison sources, historical evidence, reference libraries and working results. The displayed selection takes precedence over “latest result” or a previous chat turn.
- Selection or region details needed to interpret the question, such as a selected row, time interval or image region, when supported by the native surface.

The client MUST synchronize relevant working values and selection through the native owner before requesting assistance. The runtime cannot know an unsynchronized browser edit or viewport automatically. Browser-supplied context MUST NOT replace authoritative evidence or inject executable callbacks.

Missing accepted results MUST NOT be described as missing underlying observations. Unknown facts MUST remain unknown rather than zero. Reference values MUST remain distinguishable from observations under the current method. Disagreement with the scientist's description is a reason to inspect or report a limit, not proof that the scientist is viewing another version.

## 5. Read-only inspection

When detailed inspection is needed, the owner implements `chatReadTools(conversationId)` using [NativeReadTools](../server/src/ai/NativeReadTools.ts):

```typescript
interface NativeReadTools {
  definitions: ToolDefinition[];
  verifyCurrent: () => Promise<void>;
  execute: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}
```

`definitions` contains function tools with JSON Schema arguments. `execute` returns JSON-serializable evidence. The bundle is created on the server for one actor, task and selected source set; an HTTP request cannot supply its executor.

The inspection owner MUST:

1. Bind reads to the displayed source IDs and observed revisions captured for the turn. Comparison tools MUST distinguish sources explicitly.
2. Recheck selection, identities, revisions and read permission before returning evidence. Verify referenced artifact ownership and integrity using existing artifact readers.
3. Implement `verifyCurrent()` so the runtime can refuse publication if the captured selection or evidence changed during inference. Previously selected historical evidence remains valid when it is still the explicitly selected source.
4. Accept bounded domain queries, such as an interval or region, rather than arbitrary filesystem paths, free-form queries, engine commands or unrestricted record IDs.
5. Return source identities, units, coverage and limitations with the evidence. Preserve saved resolution within the requested range when claiming a full-resolution result; never fabricate samples or baselines.
6. Report any filtering, aggregation, pagination or truncation and provide a way to inspect omitted evidence. A limit MUST NOT silently turn partial evidence into an apparently complete result. Oversized requests MAY be refused with a narrower-query recovery.
7. Perform no scientific writes, draft acceptance, engine submission or authority minting. Read tools MUST NOT fall through to the general execution bridge.

The runtime MUST refuse undeclared tools and validate arguments with Ajv before calling the owner. Tool schemas do not themselves enforce read-only behavior; package qualification MUST prove it. Observational measurements or estimates returned by inspection MUST NOT be promoted into accepted results or confirmed identities without the native scientific workflow.

The server MAY pass its already validated snapshot to `chatReadTools(conversationId, snapshot)` to avoid rebuilding it. Source verification SHOULD compare the current selection, authorization and observed record/artifact revisions directly. It MUST retain freshness checks before inspection and publication. Independent declared read-only calls in one model response MAY execute concurrently, with results returned in the requested order; write and terminal proposal calls remain separate.

## 6. AI turn lifecycle

1. Resolve the authenticated actor, conversation, active task, action and installed owner.
2. Build and validate fresh native context. Offer only the owner's declared, currently available inspection tools and native proposal intent.
3. Let the model inspect and then answer a question or propose an edit. Ordinary questions MUST be allowed to return prose without forced event-graph compilation.
4. Execute reads through the server-owned inspection bundle. Read and terminal proposal calls are separate steps; a response cannot use a read result before it is returned.
5. Verify current sources before publishing an answer from an inspection-enabled turn. On mismatch, return an explicit refusal with refresh/retry guidance; do not publish the answer as current evidence.
6. Route a requested mutation through the installed native compiler and review path. Reading evidence grants no write or execution authority.

An unavailable snapshot/tool, invalid argument, missing artifact or provider interruption MUST produce an explicit limitation or failure. The model MUST NOT invent unavailable evidence. An incomplete response MUST NOT be coerced into a compiled edit. Explicit operator output budgets apply; otherwise the runtime uses the provider's advertised allowance when available, without a hidden native-dialogue cap.

## 7. Proposals, native review and execution

An AI edit is a typed intent compiled into the native form. The owner MUST preserve unrelated working values, expose the actual scope of each change, and validate cross-field and scientific constraints. A regional threshold change MUST identify the affected region; a global change MUST be presented as global.

When supplied context suffices, an ordinary edit SHOULD require one model request followed by deterministic compilation. Detailed inspection is for a missing fact or a feature diagnosis, not a mandatory extra pass. Formatting existing labels MUST preserve identity assignments, scientific states and evidence; GC supports root `labelFormat` with pinned `referenceRevision`, `libraryId` and selected `analysisRunId`, without another order-based mapping.

The chat bubble SHOULD show one changing progress status. The full activity trail remains inspectable on demand. A follow-up MUST await queued review writes before capturing its revision. The client MUST prevent rejecting its native review during an active bound AI response. An owner MAY publish a server-computed `proposalBasis` covering proposal-relevant working values, review identity and execution state. The server may tolerate a changed action revision only when a freshly computed basis matches; source checks and native compilation still run. Presentation-only peak selection can then change without discarding a valid response, while scientific edits and review rejection still invalidate it.

The native owner MAY publish self-contained input property schemas in `formProposal.propertySchemas`. The shared dialogue tool overlays those properties onto its native proposal envelope, so the model receives the owner's actual types, enum values and field descriptions. The native compiler remains the validation authority. The GC owner currently publishes its complete `mapping` and `labelFormat` property schemas this way; this does not claim that every legacy operation has adopted complete input-schema transport.

Executable formatting MUST have a typed option and a deterministic implementation. Free-text instructions and evidence are provenance, not executable commands. Scientific identity, display labels and evidence MUST retain their separate meanings. For example, GC bulk mapping uses `mapping.labelFormat: structure-name-without-methyl` to produce `C6:0 caproate` from the library's declared structure and name, while retaining its methyl-ester compound ID. Unsupported formats or missing structural data are explicit errors. The original mapping instruction remains in the review and saved ordering assumption; per-peak evidence records the mapping position and pinned sources rather than repeating display instructions.

The shared review identity is actor-bound draft ID, revision and review hash. Acceptance MUST recheck sources, policy and reviewed values. Manual field changes recompile the pending draft deterministically without another model request. A late AI response MUST NOT overwrite newer edits. Rejection restores the prior dirty baseline, including absent fields; reload restores the pending review and projected values.

The default review presents a compact change summary, readable before/after values and one prominent action for the decision. Detailed settings and diagnostics remain available on demand. The scientist MUST NOT need to locate acceptance inside an unrelated settings menu. See [AI assistance in native forms](ai-form-proposals.md).

Saving and running may retain distinct native commands while one Analyze request
coordinates their ordinary exploratory sequence. Passive inspection, restoration
and navigation MUST NOT start unrelated computation or physical work. Requested
analytical trials may compute without intermediate review under the consequence
policy. Existing legacy review paths retain their guards during migration.
Technical acceptance MUST NOT imply chemical confirmation, calibration, human
review or a regulated signature; those require their actual scientific evidence
and applicable deliberate decision/signoff.

## 8. Results, journeys and recovery

Completion MUST be derived from server-verified native records and typed references, including the relevant revisions. A transient receipt, model statement, local progress flag or workflow position is insufficient. Declared outputs MUST resolve to their native records and carry the evidence required by downstream consumers.

Scientific completion, latest execution state, input freshness and current/viewed workflow position MUST remain independent. A failed newer attempt does not erase a selected successful result. Inputs revised later do not retroactively make historical evidence disappear.

Journey presentation MUST use registered, actor-authorized fact readers and existing operation/board identifiers. Opening a step selects/focuses a board without accepting or executing work. Fact readers MUST NOT write records, capture revisions or run engines. Missing facts remain unavailable, with a recovery action. Board registration/build checks and browser qualification both apply.

The owner MUST declare recovery for reload, lost response after write, duplicate submission, competing edits, stale sources, permission denial, reattachment and failed/interrupted/uncertain execution. Reattachment MUST NOT replay an accepted mutation or restart work implicitly. Unsupported faults require explicit reasons. Native revision rules MUST identify consumed revisions, affected descendants and permitted annotation reuse; this contract does not introduce universal rollback or automatic scientific invalidation.

### Declared component transitions

Stage 2 implements [component-transition.schema.yaml](../schema/workflow/component-transition.schema.yaml) through `InteractionController.transition`. The AI envelope is `{"intent":"component_transition","transition":{"transitionId":"declared-id"}}`. It contains no route, source reference, actor or entry payload. Shared manual controls submit the same transition with the displayed contract/evidence hashes after flushing buffered and queued native edits. The server checks the exact revision; it MUST NOT silently refresh the chosen saved output on a stale click.

A receiving native owner MUST implement read-only `prepareTransitionEntry({inputs, source, task, conversationId})`, returning its ordinary `input` and `workingValues`. It MUST reuse native source/relationship validators and independent-entry semantics. This method MUST NOT compile/accept a review, capture new scientific revisions, publish a record or run an engine. The shared controller uses the registered surface projection and atomically changes task metadata only. Installation rejects a declared destination whose native transition entry is missing.

The command retains a pending producer as suspended, including its review and edits. A completed producer stays consumed; follow-up chat receives a read-only saved-output context until a declared transition opens a consumer. The consumer stores exact typed inputs, accepted output receipts and source pins in `componentTransition`. Deterministic consumer identities plus durable command receipts prevent duplicate entry and preserve later consumer edits. Contract/access/native checks still apply on replay and return.

`GET /agent/interactions/:id/continuation` supplies actor-bound lifecycle and server routes; `POST .../transition` changes the owner; `POST .../resume` restores a retained editable action. The shared `/agent/inspect/...` route reads saved references without mounting an editable producer. A consumer-specific inspection selector MUST use that consumer's frozen output receipts, even after the producer publishes another version. Return to current work is view navigation only. Resume edits is a separate explicit owner change. Existing completed native boards and independent bookmarks remain supported.


AI-requested and manual next-step controls MUST use the same declared, controller-owned transition path. The server resolves the registered destination and typed source bindings, verifies the actual accepted output and rechecks actor access and source revisions. Shared AI code MUST NOT require component-specific navigation branches or guessed routes.

The transition MUST preserve the originating conversation/task unless the scientist explicitly requests a new objective through the existing lifecycle. A producer's accepted output may remain reusable while its editing interaction is open. Pending edits and historical inspection MUST remain recoverable; a transition MUST NOT implicitly accept or discard them, republish an output, rerun science or certify task-wide completion.

View-only navigation and changing the active native owner MUST have distinct declared effects. Pure workspace projection MUST NOT require layout acceptance. An entry that also changes a scientific binding retains its declared scientific review boundary. Duplicate transition requests and lost responses MUST restore the same consumer action and source version. A later producer revision MUST NOT silently replace a consumer's selected version. Missing or forbidden sources MUST produce a recovery action, not an alternative source selected without review.

## 9. Refusal behavior

| Condition | Required outcome |
|---|---|
| Missing registration, schema or handler | Unavailable component with an installation diagnostic |
| Displayed selection or observed source changed | Refuse stale interpretation or acceptance; refresh and review current evidence |
| Forbidden source or artifact | Deny the read; do not substitute another source |
| Missing underlying evidence | Identify the gap; do not treat a filtered table as the underlying data |
| Invalid inspection arguments or undeclared tool | Refuse before executing the read |
| Rejected scientific operation | Preserve the native diagnostic and offer an applicable recovery |
| Failed run or lost response | Report attempt/verification state; retain previously saved evidence |
| Provider truncation or incomplete proposal | Report failure without acceptance or execution |

Native refusal tokens and technical diagnostics MUST remain available, with a concise explanation and actionable recovery in the UI. This table specifies behavior, not a new universal error-token vocabulary.

## 10. Versioning and compatibility

The scientific operation/review contract and AI evidence facet are separate compatibility concerns. `contextVersion: 1` identifies the shared snapshot format; a domain schema may add validated domain fields. Incompatible snapshot changes require an explicit version/schema transition.

The composition contract hash excludes `discovery.aiContext` inspection metadata. Adding read-only inspection MUST NOT by itself invalidate an existing scientific composition plan. Scientific operation contracts and their referenced input/output schemas remain part of the existing hash and revision/review checks. Inspection still validates its live declaration, actor and source revisions on use; hash exclusion is not permission to change scientific behavior through a read tool.

Existing records and bookmarked routes require no migration merely to add the evidence facet. Legacy components MAY remain available with their existing behavior, but discovery and adoption records MUST distinguish that from qualified support for this specification.

## 11. Qualification and admission

A new package MUST supply evidence for the following before claiming full conformance:

| Area | Required qualification |
|---|---|
| Installation | Registrations, schemas, typed bindings, owner methods and rendered board resolve; missing dependencies fail explicitly |
| Current context | Board and AI select the same source; saved producing settings differ clearly from unsaved edits; reload preserves selection |
| Evidence | Units/coordinates and filters are explicit; a visible observation missing from an accepted result table remains inspectable |
| Inspection | Valid queries return actual saved evidence; invalid/undeclared queries, forbidden artifacts and corrupt content are refused |
| Freshness | Source/selection changes before a read and during inference refuse stale publication; explicitly selected historical evidence works |
| No scientific side effects | Snapshot, inspection and navigation change no scientific records and invoke no engine |
| Review | Deterministic edits, exact rejection recovery, late-response protection, source invalidation and actor-bound acceptance |
| Execution/recovery | Duplicate and lost-response handling, restart/reattachment, uncertain/failed attempt state and retained successful evidence |
| Presentation | Compact acceptance, accessible board opening/focus, desktop, 390px, 320px and keyboard interaction |
| Scientific limits | Unknown and unavailable cases, reference/observation distinction, and each claimed domain operation |
| Completion context | Pending review, verified reusable outputs, execution and workflow position remain distinct; saved outputs remain visible when review is null |
| Component transitions | Every declared destination is discoverable and usable through AI/manual entry with exact output bindings, retained task/edits, independent entry and recovery |
| Complete journey | At least one ordinary-language producer-to-consumer scenario, persisted native read-back, a negative transition case, and actual rendered destination/return controls |

Use `npm run check:journey-installation` and the shared `npm run test:journey-components` suites alongside native domain and inspection tests. Shared checks are necessary but do not qualify every scientific claim. Include a fixture expressed in the scientist's language, with evidence read back from the real native owner.

`npm run qualify:component -- --list` reports registered profiles. `npm run qualify:component -- --id <component>` refuses legacy or unavailable owners, then runs the mandatory shared suites plus that component's declared server/app suites. Test entries must be existing files inside their respective workspaces; shell arguments, globs and escaping paths are refused. The output binds the automated result to the declared contract hash and names its scope. It does not certify domain scientific claims or substitute for browser qualification. The shared journey-component command also includes these AI transport, inspection and review checks.

The authoring scaffold supplies a starting point, not automatic conformance or installation. A package author must implement the domain snapshot, any inspection adapter, native operations, facts and fault qualification. Once those are registered, the shared AI loop discovers them without bespoke discussion routing.

Qualification and authoring gates MUST distinguish installation, component-local tests, transition tests and whole-journey/browser evidence. Every declared transition requires a positive case and applicable missing/stale/forbidden-source, pending-edit, duplicate and interrupted-entry cases. Generated acceptance fixtures MUST fail until their declared transitions are implemented, or the component explicitly declares a terminal boundary. Contract and transition versions and the tested scope MUST be retained with qualification evidence. The Stage 5 shared qualification and scaffold enforce these additions; existing automated receipts retain their original limited scope. See [the Stage 5 receipt](framework-gc-stage-5-20261126.md).

## 12. Implementation boundary and exemplars

The current implementation resides in [InteractionAdapters](../server/src/agent-runtime/InteractionAdapters.ts), [InteractionController](../server/src/agent-runtime/InteractionController.ts), [ChatTaskService](../server/src/agent-runtime/ChatTaskService.ts) and [NativeReadTools](../server/src/ai/NativeReadTools.ts). The adapter schema deliberately leaves `aiContext` optional for legacy compatibility; new-package conformance is stricter than that compatibility minimum.

GC standard review and sample analysis are the first evidence-inspection adopters. [The GC tool declaration](../config/agent/gc-trace-inspection.yaml) and [GcTraceInspection](../server/src/analysis/GcTraceInspection.ts) expose saved full-resolution signal/baseline intervals, source pins and accepted peaks. Their qualification includes signal features absent from the accepted table, stale-source refusals, permission checks and no scientific writes. Aggregate rejection counts alone do not establish why a particular feature was omitted.

The current read-tool transport returns JSON evidence. Image regions, spectra, sequences and other domains require their own truthful adapters; multimodal model input and rendering require corresponding transport support. Registering this contract does not automatically teach scientific interpretation, expose every legacy surface, diagnose a rejected feature or qualify a new analytical method.

### Whole-journey gate (Stage 5)

A component qualification result reports installation, automated component suites,
transition coverage, browser evidence and scientific limits separately. A local
pass MUST leave unrun transition/browser dimensions unqualified. Qualification
requires a continuation declaration, including an explicit terminal boundary when
there is no follow-on component. Every destination MUST enroll in a declared
campaign in `config/agent/journey-qualification.yaml`, with both endpoints enrolled
under `discovery.qualification.journeys`.

Run `npm run qualify:journey -- --id <journey> --evidence <receipt.json>` for the
whole path. Without a matching retained campaign receipt the command exits
unsuccessfully, even when all automated suites pass. The fingerprint includes
both native endpoint contracts, transitive destinations, bundled input/output
and transition schemas, component tests, campaign tests and declared fixture
files. Changed fingerprints require new browser evidence. Use `--plan <file>`
to obtain the current fingerprint without running science or tests.

Browser receipts MUST identify actual browser versions, independent native
read-back checks and hashed proof files. Configured-model smoke attempts are
retained separately, including failures. A model answer is never a scientific
receipt. Models may receive one bounded correction for an invalid transition
envelope; validation and native admission remain mandatory. The shared loop
must not repair navigation by inventing references or executing domain work.

The scaffold's initial acceptance and browser fixtures MUST fail until real
native completion, ordinary-language entry, independent entry, retained
producer/consumer recovery and full browser proofs exist. A hardcoded
`verified: true` object MUST NOT make the generated acceptance fixture pass.
Terminal components still need their own independent-entry browser campaign;
terminal declarations alone are not evidence.

Native save transports MUST return the accepted response's receipt, rather than
looking it up in a later UI frame. Snapshot loading MUST NOT end an active
scientific save/run state or enqueue unchanged restored values. Pending native
field writes MUST settle before compilation. An already authorized explicit
operation may finish across board rehydration through its original native owner,
which rechecks task, actor and source scope. Presentation catalog refreshes MUST
remain independent of scientific acceptance and execution.

Read/navigation transports MUST project declared identity fields explicitly;
display metadata on a projected source MUST NOT leak into strict native queries.

Source chooser readiness MUST account for asynchronous catalog/device arrival.
An open chooser must react to its newly available selected source, preserving
explicit selection and the no-scientific-write boundary.

A terminal destination's accepted result MUST remain visible after scientific
completion. Retained producer edits stay suspended until an explicit return;
completion must not silently reactivate their writer. Keep unfinished task state
distinct from completed scientific output. Read-only terminal chat and historical
hydration must preserve the selected saved surface, including initial hydration.


### Aggregate identities in analytical components

When an identity describes several members of one measured feature, downstream consumers must
retain the aggregate's identity, membership, basis and source pin. A consumer may compare the
combined measured value without resolving member quantities. It must not duplicate that value
into member rows or apply a producer's composition fractions to a different specimen. Derived
member quantities require an explicit specimen-specific basis and separate provenance. Native
save/report and every export must preserve this distinction; acceptance tests must cover both
unresolved and declared-basis aggregates, missing/ambiguous/saturated matches and double counting.

Whole-journey fingerprints must include declared non-TypeScript runtime dependencies too:
Python executors, data registries/schemas and styles affecting the qualified controls. Dependency
paths remain literal, repository-bound files with allowed source types; a source-only TypeScript
fingerprint cannot qualify a changed engine, registry or rendered layout.
