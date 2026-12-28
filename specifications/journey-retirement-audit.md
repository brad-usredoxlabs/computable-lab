# Journey retirement audit · 27 December 2026

Scope includes the integration working tree at base `0bd670419`, including local chat changes. This is a dependency and behavior audit under [Principles 23–25](computable-lab-principles.md#23-the-conversation-belongs-to-the-scientist-and-the-ai). The original findings below describe the pre-change baseline.

## Implementation follow-up

Ordinary chat no longer runs a route classifier or creates a composition after delivering a reply. A question and a request to describe a plan can both end with an answer. The model can request navigation through the existing validated workspace action. Explicit plans, protocol order, native review and resume are still supported.

In web chat, use `/compose` with optional instructions to propose a plan for pending requests on the active task. Other clients can use the authenticated composition compile endpoint. A proposal leaves the task awaiting review. Start requires the reviewed hash. The old threshold survives only in the version 1 hash calculation so existing reviews keep their identity.

HTTP and MCP accept `view=contracts` for component discovery. This skips map installation and reports contract installation and surface installation separately. The ordinary model section lookup uses this projection. The default administrative response retains map information. Neither projection grants permission to execute. Task maps opt in through presentation declarations. Saved destinations must match the producing adapter's registered paths. Native code owns alignment receipt verification.

Existing checkpoint doors still validate saved creation requests. Existing plan readers and progress writes remain for reload. The public dispatch endpoint remains available because repository search cannot rule out external consumers. Required presentation checks still run at server startup. A client that lacks the required native review cannot bypass it.

### Follow-up verification

- Repaired dispatch fixtures, checked the shipped catalogue IDs, registered paper intake in the adoption inventory and compared concurrent evidence writes against the actual winning payload. Qualification beyond the recorded checks remains unevaluated.
- Tested questions, plan descriptions and explicit starts on the three former classifier origins with controlled responses. A Chromium replay verified navigation and plan-only behavior.
- Checked duplicate delivery, explicit compilation, correction, restart and reviewed start. Checked browser and terminal HTTP reads of the same pinned material results for existing and newly saved records. The terminal check uses Node HTTP against a disposable backend.
- Seven additional shorthand tests failed both with these changes and with the previous routing and composition code restored in a separate fixture checkout. Five concern library discovery text. Two concern deck review and formulation handling.

## Decision

Retire automatic route selection first. Keep the ability to request a plan, verify prerequisites, resume a draft, follow a chosen procedure and inspect progress. Those responsibilities currently share the word “journey” but have different owners.

The clearest test is a scientist who already has a suitable result. They should be able to use it directly, even if they never visited the screen that normally produces it. The receiving service must check its type, revision, permissions and suitability. Visiting that screen proves none of those facts.

## What currently controls a conversation

1. **Before the ordinary reply**, [AgentOrchestrator](../server/src/ai/AgentOrchestrator.ts#L1711) can call [surfaceDiscovery.journey](../server/src/ai/surfaceDiscovery.ts#L311). The [policy](../config/agent/surface-discovery.yaml) admits only `/`, `/splash` and `/runs/*/gc`, with a short prompt containing a connector such as “and” or “then”. Further checks exclude follow-ups and other contexts. Installed routes are enumerated up to six steps. An extra model call with an eight-second timeout chooses a route and start/describe mode. A match returns a templated path and may open the entry screen. A miss falls through. **This classifier could not have intercepted the reported Step 8 turn at `/runs/<id>`.** The supplied trace instead shows a repeated clarification after the material changed.
2. **During a turn**, [ObjectiveLoop](../server/src/agent-runtime/ObjectiveLoop.ts) tracks a model-proposed work plan, verifies outcomes and stops at review boundaries. [ChatTaskService](../server/src/agent-runtime/ChatTaskService.ts#L283) supports explicit resume with source checks. Preserve these checks while evaluating which plan tracking the agent actually needs. Removing journey lookup alone leaves this mechanism intact.
3. **After a reply**, [ChatTaskService](../server/src/agent-runtime/ChatTaskService.ts#L652) may invoke [CompositionService.autoPlan](../server/src/agent-runtime/CompositionService.ts#L62). [Policy](../config/agent/interaction-adapters.yaml) sets a minimum of two distinct eligible creation requests for run workspace, event editor or project details. Eligibility requires verified checkpoints. A missing numeric argument alone does not count as a second creation checkpoint. The proposer must cover the supplied requests in sequence. Starting still requires a reviewed plan hash. Make proposal generation an explicit capability. Retain review and validation.
4. **On reload**, [InteractionController](../server/src/agent-runtime/InteractionController.ts#L213) separately resumes running compositions and checks stored prompt journeys. The [runtime schema](../schema/workflow/agent-task-runtime.schema.yaml#L274) persists the latter. Stop creating unsolicited plans before retiring readers for old sessions.

## What blocks independent clients

The [component declarations](../components/) contain 20 entries, 17 marked implemented, 17 with a surface, nine with continuation contracts and five outgoing handoffs in total. Two declare a compiled surface as their chat entry. These are declaration counts. Installation, authorization and readiness must each be checked separately.

The five handoffs form two chains. GC review leads to GC analysis. Sequence library leads to DNA alignment, sequence regions, primer design and sequence specificity. Keep these as examples of compatible outputs and useful suggestions. Relax any requirement to follow an edge only after the receiving component can verify equivalent inputs from another origin.

| Dependency | Finding | Disposition |
|---|---|---|
| [InteractionAdapters](../server/src/agent-runtime/InteractionAdapters.ts#L139) | Installation reads the journey capability catalogue and checks the registered surface, review owner and verifier. | Separate scientific admission from client availability. Continue requiring a qualified viewer wherever the decision needs one. |
| [ComponentCatalogue](../server/src/agent-runtime/ComponentCatalogue.ts#L17) | Component discovery also loads journey presentation definitions and validates their installation. | Let discovery describe scientific operations even when an optional presentation is unavailable. Keep explicit reasons for unavailable reviews. |
| [CompositionCompiler](../server/src/agent-runtime/CompositionCompiler.ts#L44) | Candidate admission checks the original thread, request, revisions and access, then matches a journey door to a capability and surface. | Move the capability binding into the component contract before removing doors. Keep old checkpoint references readable. |
| [PromptJourney](../server/src/agent-runtime/PromptJourney.ts#L123) | Progress checks native receipts and revisions. It also contains domain-specific alignment verification. | Move verification to native owners using [ComponentContinuation](../server/src/agent-runtime/ComponentContinuation.ts). Require the same evidence for every route. |
| [TaskJourneyDefinition](../server/src/journeys/TaskJourneyDefinition.ts) and [TaskProjection](../server/src/agent-runtime/TaskProjection.ts#L34) | Component IDs select a genomics map and task projection reads a separate transition file. | Derive optional views from component metadata. Keep URLs and navigation in client adapters. |
| [JourneyViewService](../server/src/journeys/JourneyViewService.ts) and [browser map](../app/src/journeys/taskJourneyMap.ts) | The service already rechecks evidence on read. The map also reads pending actions, compositions and prompt plans. | Reuse the read-only evidence projection. Separate proposed steps, verified outcomes and viewing position. |
| [Dispatch endpoint](../server/src/api/routes.ts#L413) | Compiles a manifest, checks capability availability and returns a policy decision. It does not execute the named scientific operation. No app caller was found in the source search. | Check external usage before deprecation. Preserve default denial, governed write checks and historical evidence retrieval. |
| [Checkpoint restoration](../server/src/compiler/journey/checkpointRestoreCheck.ts) and [task runtime](../server/src/agent-runtime/AgentTaskRuntime.ts#L632) | Protect original revisions, pending edits, review hashes and retry behavior. | Retain and generalize. A route change must never silently apply a draft. |

**Persistence risk.** The start branch can emit navigation before [ChatTaskService](../server/src/agent-runtime/ChatTaskService.ts#L497) stores the plan. Plan and provenance failures are logged and the reply can still succeed. Whenever a user requests a durable plan, acknowledge persistence only after it succeeds. Test a failed save and a retry. Existing success-path tests do not establish failure-path ordering.

## Retirement sequence and release checks

1. **Repair test coverage.** Resolve the failures below. Preserve historical schema fixtures, saved drafts and evidence before migration.
2. **Remove the pre-reply classifier from ordinary chat.** Offer explicit planning and navigation through existing discoverable tools. Test a question, a plan-only request and an explicit start on all admitted origins. Only the start should navigate. Preserve old plan reload and avoid extra model calls for incidental conjunctions.
3. **Make composition optional.** Replace automatic post-reply planning with an explicit tool. Test two independent missing records, a partial answer, a correction and an interruption. Verify that supplying one fact never forces the other or discards completed work.
4. **Separate admission, verification and display.** Demonstrate one operation using an existing record and a newly created one, across browser and terminal. Compare pinned evidence and outcomes. Reject stale, inaccessible and incompatible records. Require the appropriate review even when a client changes.
5. **Retire redundant state last.** Compare reload, cancellation, failed execution and duplicate submission against saved fixtures. Keep protocol ordering, explicit workflows, provenance, permissions and approvals. Remove legacy plan writers and map-specific routing only after continuity is demonstrated. Check usage before deleting any public endpoint.

For Pi-lab, expose discovery, reads, proposals and explicit resume without a mandatory route classifier. Compare task completion and unnecessary prompts against browser sessions using the same records. No live provider comparison was performed in this audit.

## Verification

The following checks used local fixtures. Chromium ran against the integration UI on port 5223 with a disposable backend and controlled model responses.

| Scope | Outcome |
| --- | --- |
| Server journey compiler, journey views, surface discovery, component continuation and discovery parity, objective loop, prompt plans and genomics continuation | 259 passed, 9 failed across 37 files |
| Browser journey components and maps | 56 passed across 14 files |
| Component registry split | 8 passed |
| Composition proposer and service | 37 passed, including checkpoint recovery, explicit review and stale input checks |
| Chromium journey start and plan-only cases | Both passed. Five unrelated navigation cases were excluded. |
| Evidence store rerun | All 9 passed. One check is order-sensitive. |

Across 371 distinct tests, 362 passed on the first run. The evidence rerun cleared one intermittent failure. Eight failures remain unresolved.

### Failure analysis

- **Five dispatch checks never reached the endpoint.** The [test fixture](../server/src/compiler/journey/journeyDispatch.test.ts#L237) failed during [route registration](../server/src/api/routes.ts#L319) when binding `recordHandlers.previewMoves`. Restore the fixture's handler coverage, then rerun allowed, forbidden, unavailable and missing-policy cases. These failures leave the HTTP protections unverified.
- **Two catalogue checks expect nine descriptors.** The shipped catalogue returned 22. Reconcile the additions against the approved capability list before changing the expected IDs in [labware](../server/src/compiler/journey/capabilityCatalogue.labwareDef.test.ts) and [catalogue falsification](../server/src/compiler/journey/genomicsMinFalsification.test.ts) tests.
- **One adoption check omits paper intake.** The [adoption inventory](cc16-component-adoption-audit.yaml) lists 19 families against 20 registered declarations. Add the missing family and assess its actual coverage before claiming completion.
- **One evidence concurrency check assumes the first writer wins.** The first save received `revision_exists`, the second succeeded and its bytes were stored. The [test](../server/src/compiler/journey/journeyEvidenceStore.test.ts#L117) compares the stored bundle with the first input unconditionally. Compare against the fulfilled promise's input while retaining the single-winner and refusal assertions. This run showed no overwrite.

### Reproduction

Run from the integration checkout with dependencies installed and the UI available for the Chromium cases.

```bash
(cd server && node_modules/.bin/vitest run src/agent-runtime/{ComponentContinuation,PromptJourney,ObjectiveLoop,ComponentDiscoveryParity,GenomicsContinuationService}.test.ts src/compiler/journey/ src/journeys/ src/ai/surfaceDiscovery.test.ts --maxWorkers=2)
(cd app && node_modules/.bin/vitest run src/journeys/ src/journey/ --minWorkers=1 --maxWorkers=2)
(cd server && node_modules/.bin/vitest run src/compiler/journey/journeyEvidenceStore.test.ts src/agent-runtime/ComponentRegistrySplit.test.ts --maxWorkers=2)
(cd server && CHAT_BASELINE_BROWSER=1 CHAT_BASELINE_UI=http://127.0.0.1:5223 node_modules/.bin/vitest run src/ai/ChatNavigationBrowser.test.ts -t journey --minWorkers=1 --maxWorkers=1)
(cd server && node_modules/.bin/vitest run src/agent-runtime/Composition{Proposer,Service}.test.ts --maxWorkers=2)
```
