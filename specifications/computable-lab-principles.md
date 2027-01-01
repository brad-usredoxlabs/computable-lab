# Engineering principles of Computable Lab

**Audience** · Developers and agents building or maintaining Computable Lab
**Last updated** · 2026-12-31
**Author** · Brad (Computable Lab founder)
**Status** · Canonical engineering contract

Engineering agents must read this document at startup. It governs how we build the system, expose capabilities and test scientific guarantees. The original principle numbers remain stable for cross-references.

The [scientific principles](../config/agent/scientific-principles.md) address the AI working with a scientist. The server and Pi-Lab load that document into their system instructions. Keep its language independent of any model, client or workflow. Maintain scientific guidance there and enforce validation, permissions and approval policy in shared services.

---

## The Problem We're Solving

Instrument vendors capture data but lock it into proprietary software. One license. One user. One physical computer. The data exists, but the user cannot express their freedom to analyze it, share it, or connect it to other experiments. This is a 1990s licensing strategy carried into the AI era.

Computable-lab is the alternative: **your data, your ontology, your knowledge layer**. Not trapped in binary files behind a paywall. Not siloed by vendor ecosystem. The data belongs to the scientist, expressed in open formats, queryable by AI, portable across instruments.

These principles exist because biology is complicated, and vendor software treats it like a CSV export.

## The Point

The whole point is to answer one question — **"what happened in the lab today?"** — in a way that is stimulating, not penalizing. There is no prewritten script; experiments are made up day to day, testing truth-for-the-day. Record each day faithfully, and as a few days become weeks, become months, become years, they compound into real knowledge.

**Biologist intent comes first in every surface.** Make its purpose, evidence and
next meaningful action clear. Each journey surface presents one coherent
workflow; free-form work retains an understandable purpose. The AI and software
coordinate the underlying complexity. Scientific commitment and applicable
regulatory signoff have explicit boundaries; routine software mechanics do not
become confirmation tasks. See principles 12 and 14 and their companion
[surface-design policy](biologist-intent-and-surface-design.md).

---

## 1. Context Is Everything in Biology

Represent the experimental system, its state, perturbations and detection method together. Make the dependencies of each scientific role inspectable. A named reagent alone cannot establish that a control worked.

## 2. Context Creates Materials

Preserve the context that produced a derived material. For conditioned medium, retain links to the source cells, their state, starting medium, duration, cell count and volume. Keep unknown inputs explicit so later evidence can complete the history.

## 3. The Knowledge Layer Captures WHY, Not WHERE

Represent the role of a control through its context and comparison. Keep location separately so moving a sample preserves its identity. An evidence link must let a reviewer trace the assertion to the measurement, the quantitative result and the conditions that justify the role.

## 4. Materials Are a Provenance Hierarchy

Keep concept, formulation, physical instance, aliquot and composition distinct. Link every layer to its sources. Preserve component concentrations, biological state and changes over time, including passage and differentiation. A stock solution, its preparation record and a portion stored in a cryobox must remain distinguishable.

## 5. Controlled Vocabularies Over Free Text

Resolve synonyms and changed labels to stable identifiers. Preserve the distinction between an exact ontology identity, a broader classification and a commercial product. Support local identifiers such as `cf:conditioned-medium` for concepts the lab defines. Expose the source and completeness of a search so that missing evidence stays visible.

## 6. Declarative Rules, Imperative Drools

If it can be data, it MUST be data. Declarative = YAML files that describe WHAT is true. Imperative = code that reads data files and creates records. Business logic lives in lint YAML. Code never makes policy decisions — it follows the rules declared in data.

```
Data (YAML) → Schema (YAML) → Lint (YAML) → Code reads all three → Creates records → Lints records
```

## 7. YAML Is King

Data files must be readable by both humans AND computers. Schemas, lint specs, UI specs, configuration, records — all YAML. Human-readable. Machine-parsable. No binary configs. If it can be expressed as data, it must be expressed as data.

## 8. Data Sovereignty Over Vendor Lock-in

Your experimental data belongs to you, not to a vendor's software ecosystem. Proprietary formats trap data in silos — one license, one user, one machine. Computable-lab liberates data: open YAML records, portable across instruments, queryable without paywalls. The system ingests from vendor software (pyLabRobot bridges the gap) but exports to open formats. The scientist controls the data, not the license manager.

## 9. The Hard Boundary: Never Hardcode

If the system can fake something by hardcoding it, that is a hard stop. The system MUST work if all hardcoded values are instantly ripped out. No passwords, no API keys, no test data, no stub responses, no mock configurations baked into code. The AI stops and asks the user — it does NOT fabricate.

## 10. Code Creates Records, Records Are Linted

The pipeline: Data → Schema → Lint → Code reads all three → Creates records → Lints records. Code never validates business logic — it follows rules declared in data files. Ajv is the single validation authority. No fake validation, no runtime Ajv mutation.

## 11. Schema-Driven Design

Every record type has three YAML specs: schema (structural validation), lint (business rules), UI (rendering hints). Before editing TypeScript, identify what belongs in schema/lint/UI specs. Specs first, code second. No hard-coded domain logic in TypeScript. No schema-name branching. No inline business rules.

## 12. Declarative Intent Is Compiled; Consent Follows Scientific Consequence

**In every workflow, the user should be able to tell the AI what they want, and the AI should be able to invoke the appropriate workflow and redraw the screen around that request.** This is foundational to computable-lab. It applies to page navigation, page composition, forms, event graphs, protocol editing, sequence analysis, tool setup, and every other AI-driven interaction. A request can span pages and operations, independently of the page currently open.

The AI expresses the requested page invocation, context, layout, proposed values, and actions as declarative structured intent. The system's UI and operation definitions describe what can be invoked and rendered. New capabilities extend those definitions so both human and AI interactions can use them. The AI can select and compose the screens needed to fulfill the user's request; the deterministic compiler determines their valid interpretation.

**Scientific rules must work independently of a model or conversation.** Once intent is explicit, chat, direct controls and automation must use the same deterministic services for resolution, calculation, validation and policy decisions. With equivalent intent, actor, source revisions, bindings, workspace state and policy, each path must produce the same scientific outcome or explain the same missing requirements. Keep scientific rules out of prompts, chat repair handlers and view components.

**Every AI return that invokes a page or proposes an action must pass through the deterministic compiler before it is applied or projected.** This applies equally to navigation and scientific operations. The compiler resolves references and context, normalizes intent, validates schemas and lint, applies policy, and produces the page projection and action plan. A schema-valid AI response alone grants no execution authority. Missing capabilities or facts become visible compiler diagnostics. Deterministic validation is a machine responsibility; it is not itself a reason to ask the biologist for confirmation.

```
User request → AI declarative page/workflow invocation → Deterministic compiler
             → Authorized view, working change or exploratory analysis
When committing scientific meaning → Deliberate Save/Apply + required review/signoff
```

The user sees the requested workflow and its actual evidence in native controls. Opening or composing a workspace, retaining recoverable working state and running a requested exploratory analysis do not require an Accept/Reject card merely because software changes state, writes records or runs an engine. Authorization, validation, provenance and source/version checks still apply. An Analyze request can authorize its ordinary intake, preparation and computation; opening a page alone does not authorize unrelated work or physical execution.

Working changes remain visible, revisable and recoverable. An unsolicited AI suggestion remains a suggestion until chosen. Trying parameters, matches, labels or exclusions in a working analysis does not silently change an adopted standard, an approved method or a saved scientific assertion. When committing scientific meaning, the deliberate, clearly scoped Save/Apply action expresses the user's decision. An additional review or signature is collected only when the applicable policy requires it, for the exact meaning being committed. Approval of software layout, navigation, internal storage or an engine receipt is never a substitute for that decision.

Where explicit proposal review is appropriate, the scientist can apply exactly the displayed proposal, discard it while retaining the prior working state, or revise it directly or through chat. Direct revisions recompile deterministically. AI revisions include current edits and compiler diagnostics and compile again. Applying an already compiled proposal requires no additional AI round trip. A technical draft-accept receipt does not prove that a human reviewed or signed anything.

Pending, invalid, stale or policy-blocked actions cannot commit. Superseded AI responses cannot replace newer working state; late computations cannot silently change the values under final review. Recheck current authority, sources and policy before commitment, and save exactly the reviewed values. Physical commands, destructive evidence operations, external disclosure and regulated release retain their applicable controls. Ordinary regulated exploration remains distinct from release; any stricter analytical pre-run gate must come from an explicit rule for that operation.

**Every new AI-driven workflow must compile intent, expose the relevant evidence, and place consent at the meaningful scientific boundary.** This replaces the former universal requirement to ghost every page invocation behind Accept/Reject. Existing editor diffs and native reviews remain useful where they express a real scientific decision. See [Biologist intent and surface design](biologist-intent-and-surface-design.md) for the governing interaction policy and [AI drafting and native UI projection](ai-drafting-and-ui-projection.md) for adapter mechanics. This policy revision does not claim that existing runtimes have already migrated.

---

## 13. The AI Conversation Anchors Every Page

Computable Lab is an AI harness for biology. The conversation drives the main
pane and remains available on every routed page, including acquisition, creation,
settings and loading states. A journey detour retains the originating thread,
messages and unfinished composer text. Reloading a checkpoint-bearing door can
restore that thread. Navigating away removes the old surface's mutation handlers;
conversation continuity never authorizes writes to an unmounted editor.

Each tab has one active conversation. The scientist sets the goal and the AI
chooses the tools and views needed to pursue it. The conversation owns the
task, scientific maturity, answers, drafts and journey progress. A page supplies
observations and scoped controls. Switching pages must preserve the task and
its authorized capabilities. The compiler and policy retain authority over
scientific changes. Apply the [navigation test](../compiler-specs/12-conversation-ownership.md)
when changing any of these boundaries.

Material acquisition is the `/m` material search presented as a page: the same
resolver, ranking, provenance and progressive results. Materials have a named
ingestion entry and declared route. A clarifier detour shows only material search, review, confirmation and a return-to-conversation action; unrelated intake tabs and workspace navigation are absent. Browsing and choosing a result perform no
writes; explicit confirmation owns materialization. "Use material and return"
accepts the committed-record receipt as the answer to the originating material
clarification. Once that conversation and editor context are ready, deliver the
verified identity once and continue the original instruction. The dialogue shows
the saved material name and ontology identifier, including after reload. On
phones, reveal that dialogue when returning. Remaining questions stay explicit;
compiled plate changes still require Apply. A failed or stale receipt offers a
visible retry rather than silently repeating delivery.

Accepting a material identity also remembers the original material spelling as a
synonym on that saved concept or catalog product, using the ordinary authorized,
revision-checked record update. Subsequent instructions, threads and sessions
resolve that spelling through the shared resolver without repeating the identity
question. Search text alone never teaches a synonym. Keep the accepted provenance
level: a product alias names that product; an ingredient never becomes an alias
for a prepared mixture. Existing competing meanings still require clarification.

On phones, material confirmation stays within the visible task pane with a
touch-sized action. Results and long review details scroll independently above
it. Selecting a result dismisses the search keyboard; chat remains available.

In the event editor, the conversation gets the screen space. Keep workspace tabs and a compact
Working Focus header; run modes and deck tools belong in an on-demand menu,
never persistent toolbar rows above the conversation. Do not put source intake,
empty-source guidance or a thread picker above the transcript. Keep New thread,
history and a compact resume action beside Send. The message input starts small;
messages, clarifiers and proposals share the scrollable conversation so pending
reviews cannot squeeze replies out of view. Apply/Discard and any blocking
diagnostics remain readable and reachable in that conversation.

Conversation availability serves the current task. In an analysis viewer, the
chromatograms and tables occupy the main working area; chat remains available
without displacing the evidence or primary action.

Returning focus to the browser checks the shared workspace quietly. An unchanged
session, including a timestamp-only change from another client, must not replace
the mounted workspace, reset local navigation history, refetch the editor or
interrupt the conversation. Adopting a real remote change does not echo it back
as a new write. Hidden-page events do not refresh; overlapping focus/visibility
checks share one request. A stale pull cannot overwrite a local change made
while it was pending or waiting to save.

## 14. Biologist Intent Governs Every Surface

**Every journey surface must present one clearly defined, coherent workflow in the biologist's terms.** Its purpose, relevant evidence and next meaningful action must be apparent from the initial layout. Internal record types, compiler stages, engine preparation and persistence dependencies do not define the user's journey. Several coordinated charts, tables and controls can serve one workflow; each implementation step does not earn another screen.

The biologist's intent is front and center in every design. Show the evidence needed for the current task before demanding analytical choices about it. Make the primary action obvious, use sensible visible defaults, and keep optional or advanced actions contextual. The AI and software handle the underlying coordination. Complexity may remain behind the scenes; scientific assumptions, uncertainty and consequential changes must remain visible.

A free-form surface has one stable overarching purpose rather than a forced linear wizard. The event editor lets the biologist design an experiment or describe what happened in the lab, keeping planned and observed events distinct. Conversation, direct editing, interspersed journeys and sidequests support that purpose. A detour has its own clear task and return path and preserves the parent conversation, selection and unfinished work. It does not make the biologist reconstruct the experiment to continue.

Signoffs belong to clearly described scientific commitments and specific policy requirements. They never ask the biologist to approve how the software draws a surface or coordinates its work. A successful design lets the biologist get to useful evidence and complete the intended scientific task with the fewest necessary decisions. These requirements govern specifications, shared components, AI instructions, authoring templates and design review. The companion [Biologist intent and surface design](biologist-intent-and-surface-design.md) spells out the contract and examples.

## 15. Labs Must Be Able to Troubleshoot AI On Premises

**When a model emits a thinking or reasoning stream, Computable-Lab must let authorized lab users inspect and copy that output locally.** A lab running its own AI must be able to diagnose a failure without sending its research to a vendor or relying on a developer with server access.

Make the full stream available in an expandable view during generation and after the response. Preserve the beginning, let users scroll back without losing their place, and support copying a selection or the whole output as plain text. Show which turn and attempt produced it so users can compare it with the instructions, supplied context, tool arguments and compiler diagnostics. A progress counter or summary alone is insufficient. If the provider supplies no reasoning stream, say so. Never fabricate one.

**Why this matters.** In a serial dilution design, the scientist specified 30,000 cells per well. Qwen returned schema-valid shorthand that omitted the count. The chat JSON showed the omission. Qwen’s visible output showed that it had noticed the count and repeatedly weighed restoring it against CL’s instruction to “Keep every other action unchanged.” That gave the lab a specific hypothesis to test by checking the draft CL supplied and the instruction attached to it. The final tool call alone could not distinguish a missed detail from an instruction conflict.

Treat emitted reasoning as diagnostic evidence. It can be wrong and cannot establish a scientific fact or authorize an action. Keep it separate from the scientific record and routine chat exports. The lab controls access, retention and any sharing beyond its premises.

## 16. A Missing Compiler Input Is Not Necessarily a Scientist Decision

Operation schemas declare who supplies each value and when it matters. Ask scientists for choices that affect their design. Derive implementation quantities from declared dependencies, resolve resource requirements through selection or provisioning, and preserve deferred decisions without inventing defaults.

For example, a scientist can specify a destination format before a physical plate exists. Final well volume and transfer volume have distinct meanings. A preview implementation that requires a replicate count may block that preview while the experimental design remains open.

**A plan can depend on a measurement that does not yet exist.** Record its expected type, unit where applicable, producing step and consumers. Preserve dependent expressions and identify the point at which each value is required. Save and reload the plan with these dependencies intact. A missing measurement remains unknown, even when a preview needs a number. Block the dependent operation when it requires the value. Recheck affected calculations when an input changes and preserve the history of earlier observations.

A declaration alone grants no authority to create inventory, claim evidence, or execute a design.

## 17. Working with a Scientific Object Is Separate from Approving It

**When a scientist asks to use something, bring it into the work at hand.** Resolve the source and destination, ask only for choices that matter, and show the object in the native workspace as soon as the available evidence permits. Where policy allows, a scientist can plan with a source before deciding whether to adopt it as a reusable lab standard.

A provisional association records which source and revision the plan uses. Keep that association visible, revisable and recoverable. Preserve the source evidence and unresolved choices. A later source revision must never silently replace the one the scientist chose.

**The existing QMS governs lifecycle states, transitions, approvals and signatures.** “Provisional” describes the association in this plan. It creates no new lifecycle state. Linking an object to a plan neither changes its governed status nor authorizes execution. Apply the existing rules at each operation, including any restriction on planning itself. If policy blocks an action, explain what is blocked and why. Never require publication or an extra save solely to move between screens.

For example, when a scientist asks to attach a protocol to a planned run, show one numbered list of steps. Preserve subprocedures in context. Make each step’s source passage available on hover, keyboard focus or tap, and offer a link to the protocol editor. Keep uncertainties beside the affected steps. When the association changes, update that same view without duplicating the procedure or its review history.

Chat and direct controls must use the same declared capabilities for resolution, association, provenance and policy checks. Object-specific definitions supply scientific structure and validation. A new object type must not require a separate conversation flow or approval system.

## 18. The Physical Workspace Reflects the Event History

**A physical object keeps its identity as its location, contents and state change.** The workspace shows those objects at a selected point in the run. A plate on the bench, inside an instrument and in a robot slot is the same plate throughout its journey. Moving it preserves its contents and provenance.

**Lock the infrastructure. Allow the contents to evolve.** A run can fix the platform, deck geometry and available surfaces while scientists add labware and equipment. Describe existing objects separately from placement constraints. The current inventory tells the AI what is already present. It never defines the complete set of objects the scientist may introduce.

Manual and robotic workspaces share one location model. A manual workspace gives the bench the primary view. A robotic workspace can show the deck alongside a compact supporting bench. Surface and equipment definitions declare valid locations, capacity, compatibility and supported operations. Chat, direct controls and the compiler must use those same declarations.

Record physical moves as events with the object's identity, origin, destination and provenance. Derive the workspace, equipment occupants and labware views from the same initial state and event history at the selected time. Preserve unknown locations explicitly. Keep planned moves distinct from observed moves. Zooming, rearranging the display or navigating the timeline never records a physical move.

## 19. Scientific Intent and Its Realization Are Traceable

**Preserve the connection between an instruction and what it produced.** For each protocol-derived event, persist the source revision, stable step identity and occurrence within the run. Preserve the parent and child path for nested procedures. A step may produce several events, and the same procedure may be invoked more than once. Keep those occurrences distinct across reordering, edits and retries.

From a saved run alone and its authorized records, a scientist must be able to find the events for an instruction, trace an event back to its instruction and identify downstream dependencies. Chat history, display order and label matching cannot establish identity. Mark uncertain historical links as unresolved until reviewed. Keep independently authored events distinguishable.

## 20. Give the AI the Tools to Solve the Problem

**Assume the AI can solve the problem until evidence shows otherwise.** Give it the scientist’s goal, relevant context, authorized tools and a clear description of the expected output. Leave the method open unless the scientist or a governing rule specifies it.

When a proposal fails, first check what the AI could see and do. If it guessed an unsupported unit, expose the unit registry. If a tool rejected its proposal, return the specific diagnostic. Add guidance about how to solve the problem only when a reproducible failure persists with the necessary information and tools available.

CL still validates every proposal. The scientist retains control over consequential actions.

## 21. Build Scientific Capabilities Once and Expose Them Across Surfaces

Give scientists and agents access to the same authorized sources, units, validation and provenance. Keep provider differences in adapters and interaction choices in each surface. A change of model or editor must preserve the meaning of a saved plan.

Test the same representative case through each supported path. Document any limitations and make unavailable capabilities visible. Planning can identify where a future measurement will come from. Execution supplies the observation.

## 22. Conversation First, Structure on Demand

Ask for missing information in ordinary language. Let the scientist answer several questions at once, correct the premise, raise a concern or leave a measurement for execution. Keep the discussion attached to the draft.

Offer structured editors when they help with precision, inspection or record selection. CL validates proposed changes and keeps approval separate from discussion.

## 23. The Conversation Belongs to the Scientist and the AI

Computable Lab provides context, capabilities, memory and scientific guarantees. The AI determines how to conduct the conversation. **Ordinary language is a complete and valid response.** Introduce structure when an operation requires it.

Conversational restrictions require demonstrated evidence of failure. Limit each restriction to the specific failure it addresses.

## 24. Scientific Capabilities Are Independent of Presentation

**A scientific operation has the same meaning in every client.** Components declare their inputs, outputs, prerequisites, consequences and evidence. The authorized service validates the operation and records its provenance. Clients choose how to present the same underlying facts and decisions.

Provide structured projections that a browser, terminal, AI agent or program can inspect. A specialized viewer may be essential for a particular review. If a client cannot present the evidence needed for that decision, explain the limitation and preserve the task, selection and revision when handing off to a capable client.

## 25. Capabilities Compose Dynamically

**Scientists and AI agents may combine discoverable capabilities as the work unfolds.** Each component declares what it needs and what it produces. The receiving component verifies that the supplied result satisfies its requirements. A developer need not enumerate every possible route to a valid input.

Require a sequence only where a scientific dependency, governing procedure or explicit choice by the scientist calls for it. Preserve the freedom to pause, ask questions, revise a plan or reuse an existing result. Check permissions, evidence, revisions and required approvals on every path. Record what actually happened so the work can be resumed and reproduced.

## 26. Governance Follows Use

**Ask for a decision when the work changes what an object will be used for, who can see it, or who is responsible for it.** A scientist should be able to read a paper, cite it and explore a method without administering a document lifecycle. When a table becomes the basis of an acceptance criterion, show the table beside the criterion. Ask what the scientist means if that is unclear. Request any necessary review at that point.

Every governed class and operation must describe itself through CLL. Its declaration identifies applicable relationships, evidence, authority, scope, permitted effects and outstanding decisions. The AI can discover the class, gather authorized facts, recognize a change in use, inspect the compiler's requirements and help the appropriate person resolve them. A model inference, a frequently cited source and a chat acknowledgement confer no authority.

**The deterministic compiler evaluates each proposed effect under current policy.** It distinguishes clarification, consent, independent review, authenticated signature and prohibition. The authorized service applies the exact reviewed proposal after checking its dependencies again. Preserve the decision, scope, source revision, attribution and receipt independently of chat. A change of purpose, audience, revision or custody requires a new evaluation. Reuse valid decisions within their scope and leave unrelated work available.

Apply this rule to discovery, sharing, ownership, method adoption and controlled execution. A PI's oversight comes from a declared mandate. A shared publication can have private annotations and competing interpretations. Every required decision must also be possible with inference disabled. See the [implementation plan](library-use-governance-implementation-plan.md).

## 27. The Three Axes of Scientific Governance

**Every scientific object and proposed operation must be describable along three independent axes.** Principle 26 tells us when to ask for a decision. These axes tell us which questions to ask.

| Axis | Governing question | What determines the answer |
|---|---|---|
| **Control** | How must the work be conducted? | The intended use, maturity of the process, applicable procedures, validation requirements, signatures and change controls. |
| **Stewardship** | Who has rights and responsibilities over the work? | Authorship, ownership, custody, access, sharing, oversight and obligations to preserve the work. |
| **Scientific Authority** | What conclusions or actions can the evidence legitimately support? | Provenance, experimental context, evidence quality, corroboration, conflicting findings and applicability to the specific claim or use. |

Evaluate each axis in context. Never collapse them into a single score or lifecycle stage. A change on one axis prompts a check of the others without predetermining their answers.

For example, two investigators can read the same paper and disagree about whether its findings apply to their instrument. Preserve both interpretations with their authors and evidence. If one investigator proposes using a published value as an acceptance criterion, assess its applicability and apply the review required for that use. Approval covers the specified use. It neither settles the scientific disagreement nor expands access to either investigator's private notes.

**CLL must let the AI and the native interface inspect each axis separately** for the current actor, object revision and proposed use. Expose the authorized facts, applicable rules, uncertainties and outstanding decisions. The AI may gather evidence and explain what would change. The deterministic compiler enforces policy and checks required human decisions before the service acts.

## 28. The Library Is a Foundational Scientific Resource

Every acquired document has a persistent identity, provenance and version history. Document classification describes what a document is. Context, collections and relationships describe how people use it. Scientific conclusions remain independently reviewable and traceable to the exact source version and passage, figure or table. Adding a document to the Library implies no scientific endorsement.

## 29. Scientists and Agents Share Navigation

Every component a scientist can navigate to must be discoverable and navigable by the agent under the same permissions. Register the destination and its supported selections alongside the component. Use stable identifiers for the object, version and location so a scientist can see exactly what the agent inspected.

The application resolves the destination and checks access again before opening it. Preserve pending work, review requirements and human decisions. Opening a view grants no permission to modify, sign or execute. Distinguish requesting navigation from successfully displaying a result. Test discovery and navigation together whenever a component is added or changed.

## Engineering acceptance checks

For each changed scientific capability, provide evidence for the applicable checks in review. Identify the code path and test for each claim. Explain any limits on coverage.

1. **Model independence.** Submit explicit intent to the shared service with model access disabled.
2. **Equivalent outcomes.** Hold inputs fixed and compare direct and AI entry points, including bindings, quantities, repeated events, diagnostics and policy decisions. Check both success and refusal.
3. **Durable provenance.** Reload without chat history. Trace both directions after reordering steps and invoking a child procedure twice. Verify that retrying a save creates no duplicates.
4. **Deferred values.** Save and reopen a plan with a missing measurement. Verify that the dependent operation waits, independent work remains available and supplying the result resolves the dependency.
5. **AI guidance.** When adding instructions that prescribe a method, show the failure that motivated them, what the model could access and how the same task performed with and without the guidance.
6. **Presentation independence.** Compare the same revision in two supported clients. Verify that the evidence, permitted decisions and saved result agree. Exercise a handoff when a client lacks a required viewer.
7. **Dynamic composition.** Reach the same operation through a different valid route or a previously saved result. Verify that a missing, stale or unauthorized input still blocks the dependent operation and that unrelated work can continue.

Run `npm run test:scientific-contracts` for the baseline checks on step save payloads, event identity, revision inspection and preview requirements. Extend coverage for the changed behavior. Passing this subset alone does not demonstrate end-to-end compliance.

## Examples

### Example: What Creates a Positive Control for ROS?

```
Rotenone alone                          → nothing happens
Rotenone + DMEM                         → nothing happens
Rotenone + dead cells                   → nothing happens
Rotenone + living cells, dead mito      → nothing happens
Rotenone + living cells, functional mito + CellROX dye + plate reader at 644/665
                                        → ROS detected ✓
```

The knowledge layer captures:
- **Context** = HepG2 + DMEM/10%FBS + rotenone + CellROX dye + 37°C
- **Context-Role** = "positive-control" (requires: living system + functional machinery + perturbation + detection)
- **Assertion** = "This context produces elevated ROS"
- **Measurement-Context** = source=plate, instrument=SpectraMax, channel=644/665
- **Evidence** = "Fluorescence 3.2x over vehicle control (CV=8%, n=8 wells)"

**Hacks say:** "Well A1 is the positive control."

**Computable-lab says:** "This context — HepG2 cells with functional mitochondria, treated with rotenone at 10µM, detected via CellROX Far Red — produces elevated ROS. I assert this. Here's the evidence from the measurement."

### Example: Conditioned Medium as a Material

```
Adipocytes + DMEM → 48h → 2x10^6 cells/5mL → differentiated
  → Context of creation → Conditioned medium (MATERIAL)
  → Now add to HepG2 → What happens?
```

The conditioned medium **is** the context. You can't describe the material without describing its provenance.

---

## Maintaining the scientific instructions

Edit the [scientific principles](../config/agent/scientific-principles.md) once for all clients. Keep examples and implementation checks here. The scientific document is included verbatim in model context. It should explain the reasoning that matters across experiments and leave the conversation to the scientist and the AI.

After changing the shared text, requalify the permanent prompt with `server/scripts/qualify-prompt.mjs` against the configured local model and record its measured digest and token count in `server/src/ai/promptBudget.test.ts`. Check both the server prefix and Pi-Lab launcher tests. Repack standalone Pi-Lab distributions so they include the updated document.

## References

- [Architecture of record](architecture-of-record.md) — what is implemented today vs specified-not-shipped, the four pillars, the superseded-ideas ledger, and the "where truth lives" index. Read before authoring or implementing against any pillar; §7 ledger items are dead ideas and must not be resurrected.
- [AI drafting, declarative page invocation, and native UI projection](ai-drafting-and-ui-projection.md) — implementation contract and adoption inventory for principle 12
- [Biologist intent and surface design](biologist-intent-and-surface-design.md) — governing interaction policy for principles 12 and 14; workflows, exploration, scientific commitment and regulatory signoff
- `docs/knowledge-layer-canonical-example.md` — PPARα → ROS hypothesis worked through the full record graph
- `schema/knowledge/` — knowledge layer schemas (claim, context, assertion, evidence, context-role)
- `schema/lab/` — lab schemas (measurement-context, well-group)
- `server/src/foundry/` — ontology search infrastructure
- `cl-appliance/` — local ontology search (neighboring repo)
