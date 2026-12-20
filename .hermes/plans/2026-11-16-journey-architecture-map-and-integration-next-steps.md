# Journeys: implementation map and integration next steps

Date: 2026-11-16. Audience: Brad and the local CL agents.
Status: source audit and proposed integration sequence; not a queue edit or implementation authorization.

**CL already has the foundation for AI-authored, typed, composable journeys. The next work is to connect it to real execution, durable human completion, and a small interface on existing work surfaces. Do not start another journey framework.**

This corrects the earlier discussion, which undercounted lane 2 by inspecting the main checkout. The [plate knowledge vision](2026-11-16-plate-knowledge-decoration-and-guided-journeys.md) remains the product direction; this document identifies the existing machinery that should implement it.

## 1. Audit boundary and how to read the evidence

Reviewed the November 2–16 history, lane 2 task records and reports, architect references, and implementation. Most of the new journey infrastructure landed November 12–14.

* Main checkout: `/mnt/vast/home/brad/git/computable-lab`, HEAD `0776eb94b` at inspection.
* Implementation checkout: `/mnt/vast/home/brad/git/cl-integration-2`, branch `cl/integration-2`. Core inspection used HEAD `854416e69716cfa1a8ec750b8c0b1d6c7d72f6b7`; the final snapshot is `c08b93cfe2f3a1a57627559e8089d7118dca28dd`. The intervening product-identity fix did not change the journey integration files discussed here.
* Unless qualified, code paths below are relative to **the lane 2 checkout**. Recheck HEAD and ancestry before acting.
* Job authority: [lane 2 task list](/home/brad/.hermes/cl/lanes/2/task-list.md); reports are under its sibling `reports/` directory. A job marked `done` is not proof its titled user journey works end to end.
* Product canon: [creation journey](/mnt/vast/home/brad/git/computable-lab/test-prompts/creation-journey.md), [CL principles](/mnt/vast/home/brad/git/computable-lab/specifications/computable-lab-principles.md), and the [November 15 noun-creation ruling](/mnt/vast/home/brad/git/cl-integration-2/.hermes/plans/decisions/NOUN-CREATION-JOURNEY-EXECUTION-l2-20261115.md).
* Architecture doctrine: [journey architecture](/home/brad/.hermes/profiles/architect/skills/software-development/computable-lab/references/journey-architecture.md) and [journey plan architecture](/home/brad/.hermes/profiles/architect/skills/software-development/computable-lab/references/journey-plan-architecture.md). These describe intended behavior; implementation coverage below is narrower.

This is a source and call-site audit, not certification of `computable:5193` or its served revision. An attempted read-only compiler probe could not run because module dependencies were unresolved in the lane checkout; no runtime probe or new test pass is claimed. Historical test results in job reports belong to their recorded revisions. No product code, queues, or lane branches were changed.

The [machine-readable source snapshot](evidence/2026-11-16-journey-source-snapshot.json) records the nine descriptors' status fields and hashes of 43 inspected source/configuration files. It supports drift checks; it is not a runtime test result.

## 2. The architecture we should finish

The biologist states an objective. The AI proposes a bounded plan using declared capabilities. The compiler checks that plan and its concrete inputs. Existing services perform operations under their existing permissions and acceptance rules. A human task appears on the appropriate work surface; its committed result lets the journey continue. A checkpoint carries the original intent through detours.

```mermaid
flowchart TD
    U[Biologist: What do you want to do?] -. compose .-> J[Versioned journey document]
    C[Capability catalogue and typed ports] --> S[Structure compiler and manifest]
    J --> S
    S --> E[Step envelope and policy guard]
    E -. execution adapter needed .-> O[Existing tools and governed services]
    S -. task integration needed .-> H[Human choice on existing surface]
    H -. committed output and receipt .-> P[Pending-intent checkpoint and context delta]
    O -. retained outputs and receipts .-> P
    P -. restore and recompile .-> U
    O -. capture wiring needed .-> A[Journey evidence store]
```

Solid arrows represent existing local contract/compiler connections. Dotted arrows identify integration work or connections not established by this audit. The diagram does not imply a running general journey executor.

Keep three concepts separate:

| Concept | Existing owner | Meaning |
|---|---|---|
| Capability | `config/journey/capabilities/*.yaml` | A declared operation, its ports, effects, implementation binding and availability. |
| Journey | `config/journey/declarations/*.yaml` and `journey-document.schema.yaml` | An objective expressed as ordered steps, choices, completion and return contracts. |
| Surface | Existing surface registries and navigation compiler | Where a scientist inspects an artifact or makes a decision. Opening a page is not executing an operation or completing a task. |

The plan language is bounded data. Continue after observations or human choices by compiling a new segment while retaining prior history. Do not add model-authored code, arbitrary loops, or a capability that secretly contains an entire journey.

## 3. What has actually landed

| Component and lane job | Source to reuse | Present implementation and boundary |
|---|---|---|
| Typed ports — `L2-JOURNEY-PORTS-1` | `schema/workflow/journey-port.schema.yaml`; `server/src/compiler/journey/ports.ts` | Six versioned reference shapes: sequence set, alignment, material, labware definition, committed record and staged draft. Binding checks distinguish provenance layers and staged versus committed outputs. The broader doctrine's units/cardinality/coordinate constraints are not all represented here. |
| Capability catalogue — `L2-JOURNEY-CAPABILITY-CATALOGUE-1` | `capability-descriptor.schema.yaml`; `capabilityCatalogue.ts`; `config/journey/governed-writes.yaml` | YAML schema admission plus handler-id membership. Descriptors carry effects, permissions, availability, retry/idempotency/reconciliation and evidence declarations. Admission does not invoke or health-check a handler. |
| Plan document — `L2-JOURNEY-DOC-1` | `journey-document.schema.yaml`; `journeyDocumentLint.ts`; `app/src/journey/JourneyDraftCard.tsx` | Request anchor, parameters, steps, alternatives and return contract. The card renders a plan; no production mount was found. Lint has important limits described below. |
| Compilation — `L2-JOURNEY-COMPILER-1` | `journeyCompiler.ts`; `journeyEnvelope.ts` | Structural manifest, readiness reasons, per-step version comparisons, authorization/freshness helpers and invalidation helper. These are components, not a connected scheduler. |
| Human tasks — `L2-JOURNEY-HUMANTASK-1` | `human-task.schema.yaml`; `humanTaskContract.ts`; `humanTaskCompletion.ts`; `humanTaskDisposition.ts` | Registry-aware task validation and pure completion/cancel/defer decisions. Completion currently supports `versioned_selection`; governed-write completion needs its real integration. |
| Checkpoints — `L2-JOURNEY-CHECKPOINT-1` | `PendingIntentStore.ts`; `PendingIntentHandlers.ts`; `checkpointContract.ts`; `checkpointRestoreCheck.ts`; `returnPayloadClassification.ts` | File persistence, revision-checked resume, origin-record checks and context-delta validation. HTTP handlers are mounted. Delta retention and UI/accept integration remain incomplete. |
| Policy — `L2-JOURNEY-POLICY-1` | `schema/governance/policy-set.schema.yaml`; `server/src/policy/policySetEvaluator.ts`; `journeyDispatch.ts` | Declarative policy evaluation and restrictive dispatch guard. The dispatch endpoint returns a decision; it does not run the operation. |
| Audit evidence — `L2-JOURNEY-EVIDENCE-1` | `journeyEvidenceBundle.ts`; `journeyEvidenceStore.ts`; `journeyEvidenceCitation.ts` | Bundle construction, retained revisions, integrity verification and a read endpoint. No production execution-to-save call site was found. |
| Domain execution | `server/src/sequences/SequenceService.ts`; `sequenceRuntime.ts`; `server/src/drafts/FormDraftService.ts`; existing tool registry | Real operations and draft acceptance already exist. Bind journeys to these owners; do not duplicate their writes or runners. |

Compiler filenames in this table are under [`server/src/compiler/journey/`](/mnt/vast/home/brad/git/cl-integration-2/server/src/compiler/journey), unless another directory is specified. Checkpoint store files are under `server/src/ai-threads/`, handlers under `server/src/api/handlers/`, and workflow schemas under `schema/workflow/`.

Useful history anchors: ports `d9f354782`; catalogue loader `dd161c3ab`; document lint `20297efa2`; structure compiler `43784775c`; envelopes `d5f3cdf36`; human contracts/receipts `4fbd203ee` / `edcb1549c`; checkpoints `168f803ba` / `0f6861193`; evidence `8a8cd9bf1` / `5cf5892fb`; alternative wiring `7996c94a2`. These are merged history anchors, not claims of full user-flow certification.

### Catalogue at this snapshot

There are **nine descriptors**, all with `browser_certified: false`:

| Capability suffix after `journey.` | Implemented | Available now |
|---|---|---|
| `material-library-search`, `ontology-lookup`, `vendor-web-search`, `ncbi-gene-search`, `ncbi-nucleotide-search` | true | true |
| `noun-create-from-document` | true | false |
| `material-create`, `labware-definition-create`, `labware-instance-place` | false | false |

These are declared statuses, not freshly measured service health. The four write descriptors reference `records.create`, whose registry entry names the existing record handler and store. The catalogue combines tool allowlist ids with governed-write registry ids; that membership check alone does not prove the descriptor's port/effect contract matches the real handler.

Three journey declarations exist: `labware-definition.yaml`, `noun-create.yaml`, and `journey-genomics-min.yaml`. Preserve declared/implemented/available/browser-certified as separate states in both agent reasoning and UI.

## 4. The integration gaps that matter

### A. Typed chaining exists, but producer binding is incomplete

`journeyDocumentLint.ts` pairs output port index *i* on one step with input port index *i* on the next. It checks compatible shapes, not an explicit source step/output identity. It checks capability membership without comparing each step's declared ports to that capability's declared input/output contract.

`compileJourneyStructure()` calls lint without the surface registry, so its HTTP compile path omits the registry-dependent human-task and alternative-surface checks. A standalone test passing the registry exercises a stronger path than that compiler call.

The compiler records the currently admitted capability version; the journey document does not pin an expected capability version. Its top-level `completion_contract` is an array of strings, not an executed completion predicate. Versioned task/output validation must establish completion rather than treating those statements as fulfilled automatically.

**Next:** make explicit producer bindings and capability-port compatibility part of this existing compiler. Inject the existing registry at the production boundary. Preserve a bounded ordered plan; a new general graph language is unnecessary. Require actual source identity, lifecycle role and revision, not merely two compatible-looking objects.

### B. Dispatch is currently authorization, not execution

In [`server/src/api/routes.ts`](/mnt/vast/home/brad/git/cl-integration-2/server/src/api/routes.ts:406), `/journey/dispatch` loads the catalogue, compiles, checks availability and policy, and returns the decision. It never invokes a tool or governed handler, retains its output, or advances a journey.

The route accepts `current_inputs` from the request. The envelope helper compares versions supplied by its caller; it does not resolve records itself and does not reject every `NOT_READY` reason. No production wiring for `journeyPolicySetDir` or `journeyEvidenceRootDir` was found in `server.ts`; the routes refuse when those options are absent.

**Next:** connect an execution boundary to existing operation owners. Resolve inputs and permissions on the server; check readiness, freshness and policy immediately before execution; capture outputs and receipts; reconcile retries through the owning service. Wire configuration explicitly. A successful policy response must not be reported as a completed operation.

### C. Human completion and the actual collection format disagree

`humanTaskCompletion.ts` expects each selected member to contain `revisionRef.id` and a selectable biological record type. `SequenceService.save_collection` stores **direct record-revision references** produced by `pin()`, with `type: record-revision`. Passing those real members directly to the helper cannot satisfy its current contract.

**Next:** resolve the existing revision records through `RecordRevisionService` and supply a canonical completion view carrying source identity and pinned revision. Prove completion against a collection created by the real service. Do not invent another collection representation just to satisfy a unit fixture.

### D. Checkpoint storage does not yet close the detour

`PendingIntentStore` persists a checkpoint and uses a concurrency revision plus an in-process lock for resume. Its `attachDelta()` validates the payload and named checkpoint, then **returns the delta without writing it**. The pure return classifier is not connected to a production caller on inspected trunk. One checkpoint file per thread is also not a general multi-journey state store.

**Next:** durably retain accepted outputs, context deltas and completion acknowledgements; connect the actual draft acceptance path to that checkpoint. Restore the original message, exact well identities and surface state, then produce a fresh proposal bound to returned record identities. Resume must not execute the original action. Cover interruption after commit but before acknowledgement and two competing resumes; the in-process lock alone does not establish multi-process safety.

### E. Evidence components need execution call sites

The bundle builder and store exist. Searches found no production caller that constructs and saves a bundle after execution/human completion. A readable evidence endpoint is not evidence capture.

**Next:** record the request, plan/capability versions, resolved inputs, external observations, policy/acceptance, operation receipts and retained outputs at the existing boundaries. Keep journey audit evidence distinct from scientific `evidence` records: proving which operation ran does not prove a biological claim.

## 5. Carry forward work already in progress

### Noun creation: two different jobs

`L2-JOURNEY-NOUN-CREATE-1` is the older, done declaration/alternative/availability work. **`L2-NOUN-CREATION-JOURNEY-1` is the newer, in-progress user-flow integration.** Do not treat them as interchangeable.

The [u1journey report](/home/brad/.hermes/cl/lanes/2/reports/L2-NOUN-CREATION-JOURNEY-1-u1journey-v3-l2t2700-report.md) describes declared door extraction, resolver/chat UI integration and a pure return helper. It explicitly leaves persisted checkpoint and request/accept call sites to the next unit, `u2resume`. Commits `2fe105a79` and subsequent fix `98c56803f` were not ancestors of the inspected lane HEAD. The task list records additional fixes/review on that branch.

Retrieve the latest accepted branch/review before writing overlapping code. Apply the November 15 ruling: acquisition strategies express provenance intent; requirements are scoped to **operation × lifecycle stage × acquisition strategy**; completion means outputs in required lifecycle roles, possibly several records. An arbitrary newly created id is insufficient.

### Genomics: the titled journey is not implemented end to end

`L2-JOURNEY-GENOMICS-MIN-1` is marked done, but its own queue note says “u2+ remain.” The declaration currently has only `resolve-marker` and `nucleotide-search`, both with empty input-port lists. Even the resolved marker's output is not explicitly bound to search.

Candidate retention, collection creation and MAFFT are commented out because these capability ids are absent:

* `journey.sequence-candidate-record`
* `journey.sequence-collection-create`
* `journey.sequence-alignment-run`

`genomicsMinFalsification.test.ts` deliberately checks refusal of those missing capabilities. That is useful negative coverage, not proof of a completed sequence-selection/alignment journey. The declaration also retains stale F1-unavailable prose after nucleotide search was admitted in `1513b1d67`; reconcile that data.

### Conservation: implementation exists on both sides of an integration gap

Merged trunk contains `conservationAnalysisDecl.ts`, `conservationCompute.ts`, and `conservationPersist.ts`: declarations, pinned-artifact reading, computation and persistence planning. `save_conservation_intervals` is in the action schema, but the inspected `SequenceService` switch does not implement it.

The [u3wire report](/home/brad/.hermes/cl/lanes/2/reports/L2-JOURNEY-CONSERVATION-1-u3wire-report.md) names service implementation commit `eaeb112d09a790ad80e15c905b8e55ded7646c16`, with store writes blocked by the interval schema rejecting envelope metadata. The [u4envelope report](/home/brad/.hermes/cl/lanes/2/reports/L2-JOURNEY-CONSERVATION-1-u4envelope-report.md) reports the schema fix at `7453abef4a8a4beb836da2191d5ec42695ea86b5`. Those objects were unavailable in this local checkout; their reports are not local merge verification.

Reconcile/retrieve that work before reimplementing it. `L2-JOURNEY-CONSERVATION-1` is parked/blocked in the inspected queue. `L2-JOURNEY-PRIMER-CARRY-1` is todo with a newer release note and older parked wording. Resolve current scheduling through lane authority; this map does not unpark either item.

## 6. Map the scientist's examples onto existing components

### Sequences → alignment → discriminatory regions → primers → specificity

| Scientist's activity | Existing implementation | Remaining journey connection |
|---|---|---|
| Find related sequences | NCBI tools; `sequenceSources.ts`; nucleotide-search descriptor | Retain query, accession/version, retrieval and coverage/truncation evidence. Bind resolved intent into search; retain observations as inspectable inputs. |
| Choose a comparison set | Sequence browser; `SequenceService` operations `save_sequence` and `save_collection`; revision service | Human selection contract and receipt using the real collection representation; declare the governed capability. Preserve target and comparison-set intent. |
| Align the set | `run_mafft`; `sequenceRuntime.ts`; `config/sequence-analysis/capabilities.yaml`; `app/src/sequences/SequenceResults.tsx` | Expose the existing operation through the journey catalogue; consume the pinned collection; retain engine identity and alignment artifact. Engine configuration is not a journey descriptor. |
| Inspect conservation and differences | Conservation declaration, compute and persistence planner; alignment artifacts carry coordinate maps | Finish the existing persistence integration; expose intervals on the alignment surface. Current results rendering is basic, not a finished region-selection interface. |
| Carry a selected region into primers/assay | `create_oligo`, `save_assay`; oligo/assay schemas; `L2-JOURNEY-PRIMER-CARRY-1` | Retain region/source revisions, strand and coordinate mapping; define selection/acceptance and capability bindings. Existing record creation is not proof of an implemented primer-design algorithm. |
| Assess specificity | Existing `run_blastn` and `run_virtual_pcr` operations | Bind the proposed assay and explicit comparison database/set; retain database coverage, parameters, engine and result artifacts. Computational specificity evidence does not establish wet-lab performance. |

There is already a sequence draft review path in `app/src/sequences/nativeDraft.ts`, with server operation validation and execution. Use that path's review and stale-input behavior. Do not construct a second MAFFT/BLAST runner or a parallel oligo store.

The first executable genomics slice should stop at **retained search → human-selected committed collection → MAFFT → visible alignment → return with selection intact**. Complete that before claiming the longer primer journey. Region discrimination requires the scientist's target/comparator intent; an alignment alone does not determine what “unique” should mean.

### Plate decoration and readout-scoped controls

The existing model already separates much of what the discussion needs:

| Meaning | Existing schema/code |
|---|---|
| Stable named well membership | `schema/lab/well-group.schema.yaml` |
| Measurement setup, source and equipment | `schema/lab/measurement-context.schema.yaml` |
| Physical channel/readout | `schema/lab/readout-definition.schema.yaml`; `schema/registry/readout-definitions/` |
| Role of subjects in a measurement context | `schema/lab/well-role-assignment.schema.yaml`, including optional `readout_def_ref`, target and expected behavior |
| Contextual scientific meaning and support | `schema/core/context.schema.yaml`; `schema/knowledge/context-role.schema.yaml`, `claim`, `assertion`, `evidence` |
| Existing mutation and workspace projection | `server/src/api/handlers/SemanticsHandlers.ts`; `server/src/run-workspace/RunWorkspaceService.ts`; `app/src/graph/hooks/useResultsMode.ts` |

`POST /api/semantics/well-role-assignments` already creates assignments and linked knowledge records. That is a real operation to examine and adapt, not a reason to invent a second role-assignment model. The registry even includes a far-red readout used for ROS. A readout's label or physical channel does not by itself establish biological specificity.

Three concrete seams need attention before presenting this as the new knowledge UI:

1. `contextRoleRefForAssignment()` in `SemanticsHandlers.ts` contains special cases for a particular far-red readout id and constructs other role ids from strings. Establish role identity from declared, resolvable scientific context; do not let a channel id decide the biological role.
2. `generateKnowledgeRecords()` maps expected behavior into `assertion.outcome.direction`. Make intended role/expectation and observed performance visibly and structurally distinct. An assignment receipt must never be presented as proof that the control worked.
3. `useResultsMode.ts` combines biological-context and active-context assignments, and its expectation checks use fixed numerical thresholds. Audit scope through the selected readout/metric and declared comparison criteria before reusing those checks. Do not certify biological success using those generic percentages.

The short journey is: select wells → state the intended control and readout → inspect inferred context and proposed comparison → accept the appropriate assignment/knowledge records. Ask only about consequential ambiguity. The persistent plate view should then answer **which controls, for which readout, and why**. Switching readouts changes the applicable role decoration; it should not redefine well-group membership.

`L2-JOURNEY-ROLE-LANDING-1` already names the missing URL-addressable ontology-role landing. Reuse that work item and existing surfaces; distinguish ontology linking from the complete contextual-control journey.

## 7. Proposed next steps for agents

These are architectural dependencies, not a replacement for the lane's dispatch order. Prefer one owner for a complete user operation across its contracts, server and UI. File-sized helpers are not independent evidence of a finished journey.

### 1. Reconcile the inventory and finish the active noun-creation slice

Start with `L2-NOUN-CREATION-JOURNEY-1`, its latest review and `u2resume`, following the November 15 ruling's vendor-backed labware sequence. Reuse the door extraction and UI work awaiting integration. Connect real draft acceptance, checkpoint persistence, completion receipt, return and fresh preview.

**Acceptance:** interrupt before commit and after commit/before acknowledgement; reopen; preserve the original prompt and exact selected wells; handle cancellation and wrong lifecycle-role outputs; detect changed/deleted dependencies; return to one fresh proposal; accepting it produces one original operation. Neither a page visit nor a pure helper test is sufficient.

### 2. Close compiler and execution gaps in support of that slice

Extend the existing compiler/capability/checkpoint jobs' machinery: explicit source bindings, descriptor-to-step port validation, production surface validation, server-resolved inputs, readiness/freshness checks, operation dispatch and durable receipts. Wire policy/evidence configuration and retention. Keep existing operation owners authoritative for effects.

**Acceptance:** reject an unknown capability, an unavailable capability, an uncommitted output, the wrong producer identity, an invalid human surface, an unresolved input and a stale revision. Exercise the actual HTTP-to-handler path and prove exactly one effect across retry/restart. Existing negative compiler tests should remain meaningful alongside a successful real path.

### 3. Complete the minimal genomics journey using existing services

Recover the unfinished `L2-JOURNEY-GENOMICS-MIN-1` scope. Declare candidate retention, collection creation and alignment against real handlers. Resolve the collection/completion representation mismatch. Replace the commented-out placeholder steps with executable contracts and accurate availability.

**Acceptance:** the retained search observation identifies the source; a real committed collection has pinned members; MAFFT consumes that collection; its artifact renders; return preserves selection and identity. A changed collection must invalidate dependent work or require an explicit new revision. Retain a replayable evidence chain. Then reconcile conservation branches and continue `L2-JOURNEY-PRIMER-CARRY-1` when scheduled.

### 4. Put a small task interface on the current work surface

Use the existing chat/draft cards, `openSurface.ts`, `compileWorkspaceAction.ts`, and surface registries. `schema/registry/surfaces/surfaces.yaml` is the semantic work-surface registry loaded by `loadDefaultSurfacesRegistry`; `config/ui/surfaces.yaml` describes UI hosts/panes and checkpoint state. Do not silently treat them as one contract or create a third registry.

The UI should show the current objective, the decision needed now, the artifact being acted on, and a concise next action. Reuse `JourneyDraftCard` where it fits, but mount it against validated state. Keep full plan/provenance inspection available without displaying a workflow diagram or all future fields by default. Navigation should happen when the work needs a different artifact surface, not after every prompt.

**Acceptance:** the same surface supports ordinary direct use and journey-guided use; reload restores the task; unavailable paths explain what is missing; accepted output remains inspectable after chat history is collapsed. Do not hide currently useful controls until this path can do their work.

### 5. Add contextual next-action suggestions, then the plate knowledge journey

The missing product layer is a small projection over **current artifact + stated objective + admitted capability contracts + availability + journey state**. Initially, declare compatible follow-ons in journey data. After alignment, suggest inspecting discriminatory regions or designing primers when that serves the objective. Do not claim “people also did this” without usage evidence.

A suggestion starts or extends a plan; it does not authorize writes or imply the required data exists. Newly required input should produce a short question or a checkpointed detour. This uses the same machinery as noun creation.

For controls, reuse the assignment/measurement/knowledge records above and the companion plate vision. Prove one example in which the same group has different legitimate roles for two readouts, with an inspectable justification and separate observed outcome. Evolve that path before widening to every control type or an all-purpose form engine.

## 8. Instructions to carry into a local agent task

> Work from the current lane 2 implementation and this map's named source owners. Verify accepted-but-unmerged work before coding. State which existing operation performs the effect, which artifact/revision satisfies each input, what committed output completes the human task, and how the exact origin is restored. Keep the user's original intent intact. Implement and verify one complete user path, including interruption and stale-input behavior. Report declared, implemented, integrated, deployed and browser-verified separately. Do not introduce a second journey language, tool catalogue, domain store, scientific engine runner or surface registry.

For each delivered slice, provide the served revision, the actual user interaction, output record/artifact identities, the return behavior and the retained evidence. Report partial completion as partial completion even if the component's unit tests and task marker are green.
