# Can Qwen do the work it discovers?

1 January 2027 · Integration checkout at `79a08472e` with local changes · port 5223

**Partly.** Pi owns ordinary conversation. CL still tells the model how to respond to some requests, and Pi can see native operations that it cannot invoke. The next priority is to expose the existing draft operations under the scientist's authority. Keep the compiler and review boundaries.

## Evidence and limits

I checked the [scientific and engineering principles](../specifications/computable-lab-principles.md) 20–29, both Pi entry points, the live catalogue, seven recent Qwen CLI sessions and the retained web conversation. I used public metadata and local tests. I did not borrow a session, call the live model, or submit a change to the lab.

- The web conversation found a paper after four queries. A navigation request failed, then Qwen reported the viewer missing. The archive retains tool names and error flags, so the original arguments and cause cannot be recovered from it. The current service lists the viewer. The navigation suite passes. This old exchange is a regression case, not evidence of a current model failure.
- The CLI sample contained 90 queries, 14 Gather calls and two proposals. Fourteen tool results were marked as errors. Examples included single-quoted strings, an unsupported CONTAINS expression, unavailable records and proposal inspection. One session made 40 queries. Historical errors need replay against current code, especially the old paper proposal path, which now has special handling. These sessions span versions and do not measure current model accuracy.
- The launcher test verified six shared tools and injection of the scientific principles, including all three governance axes. Web adds navigation, Python, display and three assay summaries. The configured Qwen profile advertises text and images. These observations verify wiring, not scientific performance.
- The [public inventory probe](../app/scripts/audit-pi-capabilities.mjs) found 17 native components, two preview components and three reserved entries. Of 82 operation declarations, 50 require native save, nine native run, two scientist selection, 18 user request and three preview. These are declarations, not distinct permissions. All three revision-pinned preview contracts resolved with execution unauthorized. The public CLL creation catalogue lists 22 record types. Actor-specific writable types may differ.
- [Navigation](surface-cleanup-results.md) offers 28 direct targets, nine prerequisite explanations and one native-only workbench. All 43 discovery and destination tests passed. Pi tests passed 33 with four optional sandbox cases skipped. Authenticated browser coverage uses a scripted model in a disposable lab.

## Findings in priority order

### 1. Qwen can read the paper but cannot edit the open review

[Pi selection](../server/src/agent-runtime/PiSelection.ts) verifies document, revision, page and part. The web selection omits the active finding, passage selection, draft owner and draft version. [SHOW COMPONENTS](../pi-lab/client.js) returns inventory. [SHOW OPERATIONS](../server/src/cll/chatRead.ts) lists design and bundle operations. Neither provides a general route into the [native working analysis and operation endpoints](../server/src/api/routes/material-tasks.ts). The preview endpoint rejected select-paper-source as expected. The proposal tool supports reviewed record writes, which do not by themselves edit the open draft.

Seven paper, six GC analysis and five GC review operations carry user-request acceptance. No general Pi invocation path was found for these. Some freeze state or start work, so that label alone is insufficient permission.

**First change.** Project the authorized current draft and its available operations through shared discovery. Return prerequisites, input schema, effect, required decision and a scoped reference. Bind actor, owner and revision on the server. Expose one typed operation interface shared by CLI and web, reusing existing handlers and consent checks. The CLI can select an authorized draft explicitly. Never give the model a generic URL dispatcher or approval credentials.

**Proof.** In Library, select a passage and ask Qwen to draft a claim, revise the wording and explain what remains uncertain. Verify that the same unpublished draft changes, the citation stays pinned and publication still needs the appropriate decision. Repeat with a stale draft, revoked access and another actor. Repeat a permitted operation in a second component without adding a special prompt.

### 2. Navigation failures are indistinguishable from missing capabilities

The [worker](../pi-lab/web/worker.mjs) converts any discovery failure to an empty list. The tool queues a request, the worker dispatches after the turn, and [the browser](../app/src/agent/PiChatPane.tsx) can decline it after a context change or pending review. The model gets no final arrival receipt. A successful queue therefore cannot establish that a page opened.

Return typed discovery errors and a browser acknowledgement with the final verified selection or a reason for staying put. Preserve the pending-review and changed-selection guards. Test an unavailable registry separately from a successful empty registry. Add tests for cancellation and a page change while the action is pending.

### 3. Instructions prescribe workflows and sometimes conflict

[Browser startup](../pi-lab/web/worker.mjs) requires immediate new_run invocation and prescribes what to say. [The extension](../pi-lab/index.js) embeds run creation, review and navigation, and separately handles protocol attachment. Browser instructions still name run-design while discovery prefers run. The shared proposal description mentions a CLI slash command even though web instructions prohibit it. The plate tool advertises local files in web where they are rejected. [Gather](../pi-lab/profile/SYSTEM.md) tells the model to end the turn after intake, even when the scientist also asked an independent question.

Keep new_run as an optional convenience backed by normal proposal and receipt handling. Describe effects and decision requirements once. Generate client-specific hints. Let Qwen continue independent work while Gather runs. Keep asynchronous notifications, duplicate protection, local file restrictions and explicit review. Test a compound request, an exploratory question about creation, and cancellation before save.

### 4. The model can still lose evidence or context

The legacy DESCRIBE PAPER shortcut in [client.js](../pi-lab/client.js) selects the latest revision. The tool description advertises it alongside versioned DESCRIBE DOCUMENT. Prefer the pinned path and require an explicit edition change when working from an earlier selection. Never infer the latest edition is the cited one.

[History](../pi-lab/web/history.mjs) keeps summaries for privacy. Restore passes only the last 16 messages, then clips serialized history to 12,000 characters. A busy investigation can lose the original question and the specific reason a tool failed. Preserve validated source references and compact error codes alongside the user goal. Recheck access on resume. Keep sensitive outputs out of the archive.

### 5. Redundant runtime machinery and limits need evidence before removal

[HarnessChatPane](../app/src/agent/HarnessChatPane.tsx) selects Pi under the flag. [App](../app/src/App.tsx) still mounts [SurfaceChatSession](../app/src/agent/SurfaceChatSession.tsx), including conversation sync, continuation and task bridges. Pi still consults this session for pending review. There is no evidence that Classic intercepts every Pi message. Extract the pending-review and task ownership dependencies, instrument residual traffic, then retire redundant conversation syncing where parity is proven.

The worker pins one model, duplicates the tool list across registration, activation and event handling, caps a request at 16 model turns and sets a four-minute timer. The CLI's 40 queries do not imply 40 model turns. Keep resource bounds. Distinguish timeouts, step limits, cancellation and tool errors. Test a long investigation and preserve progress so the scientist can continue. Generate tool lists from one approved manifest and retain the isolation check.

## What stays

Keep actor-scoped reads, source pins, receipt reconciliation, review of consequential changes, operation-specific consent, independent governance checks, compiler validation, restricted browser file access, sandboxing and asynchronous jobs. Keep native interfaces where people must inspect or decide. The Library governance inspector is useful for document use. It does not demonstrate that every operation can report all three axes for a particular actor and purpose. Test that coverage independently.

## Reproduce

From the integration checkout, run

```sh
node app/scripts/audit-pi-capabilities.mjs http://127.0.0.1:5223/api
node app/scripts/audit-pi-navigation.mjs http://127.0.0.1:5223/api
PI_LAB_PI_BIN="$PWD/pi-lab/web/node_modules/.bin/pi" node --test pi-lab/test/*.test.js pi-lab/web/*.test.mjs
(cd app && node_modules/.bin/vitest run src/agent/piDiscovery.test.js src/agent/piNavigation.test.ts --maxWorkers=2 --minWorkers=1)
```

The next acceptance metric is whether Qwen can complete an authorized request in the same draft, with the correct evidence, without unnecessary questions or unrequested writes. Count failed calls, repeated calls and interventions, and compare scripted coverage with actual Qwen sessions.

## Implementation follow-up, 1 January 2027

1. The CLI and browser share `lab_draft`. Eight declarations opt in across paper intake, GC analysis and GC review. The native handler, version checks and consent policy remain authoritative. Draft validation runs before the confirmation dialog. The browser takes the owner from the workspace. The CLI lists paper drafts and accepts explicit owners for other components.
2. Paper inspection returns the current finding, pinned edition, passage IDs, attached evidence, roles and gaps. The browser verifies a selected passage against that edition. A switch of drafts cancels a pending confirmation.
3. Tool summaries retain outcome codes. The next browser request reports whether the requested route matches, was blocked or could not be verified. A matching route cannot establish that the user saw the content. A catalogue outage no longer implies that a destination is absent.
4. The browser and CLI share the scientific profile. Tool descriptions carry invocation details. The browser has one approved tool manifest, bounded transcript restoration and distinct stop conditions. The step limit defaults to 16 and accepts PI_LAB_MAX_STEPS from 1 through 64.
5. With VITE_PI_WEB enabled the app skips the Classic thread runtime, conversation sync and task bridge. Native review remains under AgentTaskProvider. Legacy preview consumers still use one local hook with no thread endpoint. The flag-off deployment retains Classic.
6. Live Qwen first requested confirmation for invalid input, then omitted the draft hash on a subsequent attempt. The tool now validates before confirming and retains the pin itself. On the successful synthetic replay Qwen described the draft, inspected the finding and edited it. The test confirmed that the new wording persisted with the same three evidence references and no publication. The fixture supplies one test confirmation, uses a temporary repository and never loads a custom PDF.

To rerun the optional live test with a configured local Qwen profile, run this from the integration checkout.

```sh
cd server
PI_LIVE_DRAFT=1 node_modules/.bin/vitest run src/knowledge/paper/PaperClaimDraft.test.ts -t 'live Qwen' --maxWorkers=1 --minWorkers=1
```

The live test sends synthetic paper data to the configured model. It tests the Pi worker and the lab API. Chromium coverage uses a scripted model. The CLI check used public discovery and preview, with access correctly denied for two signed-in reads. A single successful replay gives no reliability estimate.
