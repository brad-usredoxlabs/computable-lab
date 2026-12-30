# Pi-Lab in the Computable Lab web application

**28 December 2026 · Browser pilot accepted for further development**

> **Implementation update** — The material save, structured receipt, record viewer and context integration have landed in the preview worktree. The live Tailscale check created one disposable clofibrate material and verified its identity, provenance and revision. Search before testing again. Chat snapshots now support same-session recovery. See the [current guide](README.md) for retention, test commands and Classic coverage. The sections below describe the original pilot and acceptance criteria.

Brad tested the sidebar over Tailscale and liked the result. Keep the existing scientific workspace and use Pi as the conversation engine inside it. The next milestone is a complete, verifiable transaction in the browser. A scientist should be able to propose a material, inspect it, approve it, and open the exact record CL saved.

## Resume here

- Work in `~/Projects/pi-lab-web/worktree` on Computable, branch `pi-lab/web`. The base is integration main at `9b39a8099`. Commit `68cd266e7` introduced the pilot and `334d32821` fixed tab IDs on HTTP origins. Both are local. Check branch status before editing.
- Read the [preview setup and browser checks](README.md) and the [Pi-Lab guide](../README.md). The December architecture handoff lives in the integration checkout at `~/Projects/computable-lab-integration/specifications/architecture-handoff-2026-12-28.md`. It is outside this branch.
- Open [Projects over Tailscale](http://100.101.101.80:5228/projects). From `~/Projects/pi-lab-web`, run `./status` or `./start`. The latter starts missing services after a reboot. The web server proxies to the loopback API on port 3228. Tailscale carries HTTP to a listener bound to Computable’s tailnet IP. Keep the API private.
- Another session owns the instance on **5223**. Keep its checkout, service, and data untouched. The pilot has a separate snapshot, login sessions and local Git remote. It still uses the real model gateway and can call external providers. Use disposable records and public search terms for tests. Keep launchers, keys, logs and data under private local storage, outside Git.

## Division of responsibility

| Owner | Responsibility | Code to start with |
|---|---|---|
| Web application | Workspace, selection, conversation display, native editors, review controls and navigation | [AppShell](../../app/src/shared/shell/AppShell.tsx), [HarnessChatPane](../../app/src/agent/HarnessChatPane.tsx), [PiChatPane](../../app/src/agent/PiChatPane.tsx) |
| Browser session service | Verify login, isolate tabs, serialize turns, relay tool events and bind decisions to a live dialog | [Fastify registration](../../server/src/server.ts), [routes](routes.mjs), [SDK worker](worker.mjs) |
| Pi and Pi-Lab | Run the conversation, choose tools, ask questions and propose changes using the same extension as the CLI | [Extension](../index.js), [client](../client.js), [review](../review.js) |
| Computable Lab | Define capabilities, authorize access, check revisions, apply review policy, persist records and issue receipts | [CLL reads](../../server/src/cll/chatRead.ts), [insert review](../../server/src/agent-runtime/InsertReviewService.ts), [task runtime](../../server/src/agent-runtime/AgentTaskRuntime.ts) |

Keep ordinary conversation free of prescribed journeys. Preserve checkpoints, source revisions, required viewers, ordered work and approval rules. Retain explicit planning through the [composition service](../../server/src/agent-runtime/CompositionService.ts). Keep scientific guidance in the [shared principles](../../config/agent/scientific-principles.md). Reuse registered CL contracts when adding capabilities so CLI and browser agree on the meaning of an operation.

## What works today

The feature flags are `CL_PI_WEB=1` and `VITE_PI_WEB=1`. On pages using HarnessChatPane the scientist can switch between Pi-Lab and Classic. The browser posts to `/api/pi/chat` and polls for changes during a turn. The server binds a worker to the authenticated actor, session and tab ID. The worker loads Qwen4 and four tools, `lab_query`, `lab_plate`, `lab_preview` and `lab_propose`. Shell and local file imports are unavailable.

A single supported CLL read such as `SHOW OPERATIONS;` runs directly. Natural language goes to Pi. Keep actual tool output inspectable. In testing, Qwen once supplied plausible operation names without querying CL. A model reply alone cannot establish that an operation exists or a write succeeded.

Chromium exercised sign-in, direct discovery, a natural-language clofibrate proposal, review across reload and **Keep pending**. A separate browser check used the Tailscale IP for sign-in and discovery. The last full pilot run passed 15 Pi-Lab tests and 60 Classic sidebar tests. Both changed React files passed scoped TypeScript checks. These checks did not cover a final browser save or the entire application.

Chats are in memory, limited to six workers and expire after 45 minutes idle or an API restart. Reload can reconnect to a live worker. Drafts use browser session storage. Classic history is separate. Use **New chat** to release an unused worker. Query CL for pending work after losing a chat.

## Implementation order

### 1. Prove the write path before expanding the UI

Start with a browser regression test using a disposable signed-in account and an isolated workspace. Check for an existing clofibrate record first. If present, use a fresh fixture for creation. Never hardcode a prior session’s ontology anchor.

1. Ask Pi to add clofibrate. Compare the proposed identity and source with the selected ontology hit. Keep supplier products separate.
2. Type “Approved” in chat. Confirm through `SHOW PROPOSALS;` and a record query that the proposal is pending and no record was created.
3. Open **Review**, inspect the proposed fields, reload, and choose **Keep pending**. Reopen review and approve through the explicit save control.
4. Capture the CL receipt. Retrieve the saved record by ID and verify its revision, identity and provenance. A saved record may still have curation status `proposed`.
5. Exercise a duplicate click, stale dialog, second user, and a lost response after saving. Reconcile with CL before retrying. Require exactly one saved record and no cross-user access.

Use deterministic fixtures for repeatable CI checks and retain one live Qwen smoke test. Compare outcomes across CLI and web without prescribing tool order. If the receipt is only available as prose, expose it as structured data through the extension and worker.

### 2. Give Pi the current workspace context

Start with one selected project and one material. Pass a small typed selection from the owning page through the sidebar with each turn. Include project ID, record kind, record ID and revision when known. Resolve access and current values on the server. Treat browser selection as a hint. Keep credentials, whole page contents and unsaved edits out of the prompt.

Show the active selection in the sidebar. Pin each turn to its starting selection. Switch projects during a turn and verify that the previous response stays associated with the original record. Clear inaccessible selections and require fresh review after a revision conflict.

### 3. Open real records and native reviews

Add an **Open material** action to the verified receipt. Resolve the typed record reference through the application’s registered destinations and permission checks. Reuse the existing viewer. Preserve dirty edits and conversation state across navigation. Reject unknown destinations and arbitrary model-supplied URLs. If a required viewer is unavailable, offer a handoff to a capable surface.

Once the material flow passes, extend it to project records and protocol steps. Let the native protocol workspace own step order, progress and checkpoints. Pi can explain the selected step and request supported actions.

### 4. Persist conversations and recover safely

Evaluate the existing CL thread store against Pi session requirements before adding storage. Persist authorized conversation events, tool summaries and record references with project and user ownership. Define retention and redaction before storing raw tool output. On resume, reauthorize access and reload pending proposals from CL. Never replay a prior approval. Verify restart recovery, sign-out, tab isolation and permission changes.

### 5. Decide when to retire Classic

Inventory remaining Classic workflows with their owners. Cover source intake, linked evidence, explicit planning, native review and ongoing tasks. Mark each workflow as retained, replaced or intentionally retired with a browser acceptance check. Keep the toggle until those decisions are made. Remove obsolete orchestration only after checking other callers.

Before rollout, reconcile with current integration main in this worktree, rerun both test suites, exercise remote access and concurrent sessions, and review production hosting and authentication. Deploy one integrated build through the existing deployment process. The preview data copy stays disposable. Both flags default off for rollback.

## Repeat the focused checks

From the worktree root with the Pi CLI installed and dependencies available, run

```sh
PI_LAB_PI_BIN="$(command -v pi)" node --test pi-lab/test/*.test.js pi-lab/web/*.test.mjs
(cd app && node_modules/.bin/vitest run src/agent/HarnessChatPane. --maxWorkers=2 --minWorkers=1)
```

On Computable the tested Pi binary is `~/.local/share/mise/installs/pi/latest/pi/pi`. Repeat browser checks on the Tailscale URL. Localhost can mask browser API differences on HTTP origins.
