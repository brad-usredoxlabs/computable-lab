# AI drafting, declarative page invocation, and native UI projection

Status: compiler and native-projection contract for [Foundational Principles, principle 12](computable-lab-principles.md#12-declarative-intent-is-compiled-consent-follows-scientific-consequence). Interaction policy revised 2026-11-29 under [Biologist intent and surface design](biologist-intent-and-surface-design.md). Compilation applies to every AI-driven invocation; human acceptance is not universal. The first form adapter and adoption inventory below describe existing mechanisms, not completed migration to the revised policy.

## Boundary

A user describes the desired outcome. A model proposes structured, declarative page
and workflow intent: the page or pages to invoke, context, layout, proposed values,
and operations. It can select and compose the screens needed by the request,
independently of the currently open page. The deterministic compiler resolves,
normalizes, validates, evaluates policy, and projects that intent onto the native UI.
The native surface serves one coherent biologist workflow and shows the relevant
evidence and working values. Requested navigation, recoverable working changes
and exploratory analysis use authorized paths without an intermediate acceptance
card. Deliberate scientific commitment and applicable regulated signoff remain
distinct. A schema-valid model response is not a compiled plan or authority to
execute work.

Use the existing CompilerKernel, CompilationResult, diagnostics, provenance, and YAML
compile-pipeline runner. Domain adapters supply normalization, binding, projection,
and ordinary persistence; do not introduce a second validation or policy authority.
Action vocabulary, field contracts, and domain rules live in schema/lint/UI YAML.

## Declarative page invocation

Page selection, composition, context binding, and action invocation belong to the
same declarative contract. The compiler validates the complete invocation before
the renderer redraws the page. UI and operation definitions
are extensible so requests can span workflows and pages. Unsupported capabilities
or missing context produce diagnostics; the model cannot claim they were invoked.

Identify the requested context and scientific effects. Do not ask the scientist
to approve a page layout or an internal preparation stage. An Analyze request may
authorize intake, preparation and exploratory computation as one workflow;
navigation alone does not authorize unrelated work. Working changes remain
revisable and recoverable, and unsolicited proposals remain optional.

Where explicit proposal review applies, show the actual editable fields or graph/
diff, with apply, discard and revision through chat. Discard restores the prior
unsaved baseline. Direct edits recompile without inference; AI revisions include
those edits and compiler diagnostics and compile again. Apply saves exactly the
reviewed proposal without another AI call, subject to current authority, policy
and concurrency checks. A native Save/Apply can itself express the decision;
additional review/signature follows the applicable rule, not the existence of a
compiled draft or storage write.

The lifecycle below describes the first form adapter's explicit-review path.
Its acceptance endpoint and sequence-specific fields are not prerequisites for
opening a view or exploring data. Shared runtime migration remains planned in
the [analysis implementation plan](scientist-first-analysis-implementation-plan-20261129.md).

## Explicit-review draft lifecycle

1. Capture the target and its version plus the current unsaved working form as a
   separate baseline. Submit the structured proposal to `POST /api/drafts/compile`.
2. Compile without canonical writes, revision captures, tool execution, or inference.
   Draft/session history may be persisted. Return CompilationResult plus draft ID,
   revision, review hash, field projection, dependencies, and pipeline trace.
3. Project the proposal into native controls. Mark proposed fields with borders and
   labels, never low-opacity text. Keep Accept and save / Reject visible. Diagnostics
   belong beside the review; raw YAML is optional collapsed inspection.
4. A direct field edit deterministically recompiles. Pending or blocked drafts cannot
   be accepted. Follow-up chat receives the current working proposal and diagnostics
   and revises the same draft. Discard superseded responses; switching targets
   invalidates pending responses. Reject restores the unsaved baseline exactly.
5. Accept sends draft ID, revision, and reviewed hash. The server rechecks actor,
   source versions, policy, and the deterministic plan. Prevalidate the entire write
   set before the first canonical write. No additional AI call is permitted.
6. Commit exactly the reviewed values. Creation retries reuse stable IDs and receipts;
   concurrent duplicate Accept cannot duplicate records. A partial storage failure
   remains incomplete and retryable, never successful. Do not describe a multi-record
   filesystem commit as atomic. After success, show the saved object in the editor,
   remove proposal styling, and refresh the library.

Drafts are bound to their authenticated actor. Client-provided identity, success flags,
write plans, and policy decisions are never trusted. A stale source requires explicit
reload/review; never silently rebase or re-propose. Existing authorization, immutable
revision, lifecycle, and regulated signoff gates remain authoritative.

## Sequence adapter

`save_sequence` and `create_oligo` project into sequence name, alphabet, topology,
residues, modification position/label/role/base index, and vendor. Sequence edits
create a new sequence with an immutable parent revision; they never rewrite a sequence
used by prior analyses. All modified fields and preserved provenance are inspectable.
A combined oligo proposal plans its sequence, immutable sequence revision, oligo,
oligo revision, and receipt together. FAM/QSY chemical modifications belong on the
oligo; primer/probe meaning and instrument channel relationships remain contextual
assay assignments. No fabricated chemistry, assay role, or detection evidence.

The latest user request accompanies an AI authoring proposal through compilation
and persisted review history. A new oligo does not inherit the selected record's
parent revision, bases, or modifications. Explicit revisions may preserve those
fields; selection alone is not a derivation request. The sequence adapter checks
unambiguous literal bases against that request using its declared fidelity rule.
A mismatch blocks acceptance and is eligible for bounded AI correction before
projection. Direct user edits supersede the earlier request and recompile.

The adapter uses a staging store to run the existing authoring implementation without
I/O writes. By default it exposes reads and validated staged creates. Adapters
declaring allowUpdates in configuration may also stage validated, permission-checked
updates with their original envelopes and optimistic version checks. Accept rechecks
dependencies, policy and permissions under source locks. An interrupted retry accepts
only the reviewed before/after states, never an unrelated edit. Other mutations fail
closed. Only YAML-registered authoring operations may run there. This keeps
normalization and persisted values identical to manual authoring.

## Adoption and parallel work

| Surface | Adoption |
| --- | --- |
| Sequence/oligo authoring | First native form application, compile/accept API |
| Project DNA ingestion and reference collections | Focused native forms, staged batch import and immutable collection review |
| Primers/probes on saved alignments | Native selection, bases and role review; staged frozen run, explicit acceptance and existing MAFFT fragment execution |
| Event graph drafting | Existing draft preview and accept/discard are the reference pattern |
| Protocol edits (lane 2 PROTO-AI) | Existing ChangesPanel remains the review surface; no new per-op rail approvals |
| Cross-page invocation and composition | Universal contract specified; runtime adoption must be tracked by surface and is not supplied by the first form adapter |
| Discoverable controller components | CC-05a exposes schema-bound material/labware contracts and installation diagnostics to chat and a read-only tool; CC-05b compiles bounded combinations of installed components and advances verified native results |
| Durable conversation task lifecycle | Thread-bound chat owns the request before execution and restores stored replies; material acquisition and labware definition/product creation preserve that task through native preview per [task runtime contract](agent-task-runtime.md). Other journeys await durable surface adoption |
| Generic AiDraftBar / record drafting | Legacy; migrate through a registered adapter in a later change |
| Sequence assays, analysis, endpoints, imports, knowledge | Existing explicit structured review/manual controls; native projection is later work |

Lane 2's approved decisions are binding: ordinary write paths, expectedSha, identical
human/AI gates, and “Someone changed this protocol - reload and try again.” No automatic
re-proposal. Protocol roles remain reusable; concrete instances belong to run bindings.
This contract does not change the lane's router spike, deployment, or approval scope.
QMS approval is distinct from accepting an editor draft; acceptance does not confer a
regulated signature or authorize a lifecycle transition.

## Required verification

Opening a newly created run must settle its conversation under the run identity,
including before its first event graph exists. A provisional scope may hold
conversation I/O temporarily, but settling must resume any hydration that was
held. Preserve an already restored conversation without refetching or clearing
its transcript when the same scope becomes provisional and settles again.
Verify the routed shared conversation runtime under StrictMode as well as the
standalone hook: after restoration completes, the composer must enable Send.
Context publishers must restore their published slice when React replays mount
effects; cleanup during that replay must not leave a mounted run without its
required deck context.

For the explicit-review adapter, prove no proposed scientific records or revisions
change before apply or on discard. Recoverable working state and computational
provenance are separate authorized effects. Verify
exact FAM/QSY fields, direct-edit recompilation and acceptance without inference,
actor isolation, stale draft/source rejection, superseded responses, partial failure
and retry, retained unsaved baseline, visible review controls, keyboard operation,
and readable light/dark inputs. For page invocation adapters, also prove compilation
precedes the redraw, the requested context and primary task are visible, and
ordinary navigation does not require approval. User-directed analytical requests
may run their authorized exploration; passive navigation cannot launch unrelated
work. Verify working-state recovery and revision compilation, and test scientific
commitment and required signoff separately. Report unimplemented adapters as such.
