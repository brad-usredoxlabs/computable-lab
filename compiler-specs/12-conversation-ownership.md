# 12 — Conversation ownership

**Computable Lab is an AI harness for biology.** The scientist sets the goal. The AI directs the workspace through the harness. The compiler determines what a proposal means and whether it can proceed.

This contract implements [foundational principle 13](../specifications/computable-lab-principles.md#13-the-ai-conversation-anchors-every-page). It governs new work. Existing gaps are listed below.

## The navigation test

Hold the actor, active conversation, task revision, authorized sources, policy and request fixed. Change only the page. The same task, goal, answers, library access, design capabilities and available next steps must survive. Compare the inputs and decisions the harness controls. Model prose can vary.

A visible selection can change what “this” refers to. A page can offer specialized tools. A write can require a particular editor to be mounted. None of those conditions changes who owns the task. When a required editor is absent, the harness can open it and wait for readiness without losing the request.

## Ownership

| Owner | Responsibility |
| --- | --- |
| Scientist | Choose or change goals, navigate freely, switch threads, pause, correct, approve or decline. |
| Tab | Hold one active conversation binding. Preserve the composer through navigation. A new tab has independent selection. Explicitly opening another thread or authorized scope can change the binding. |
| Server conversation controller | Persist task identity, intended use and its source, answers keyed by question, source revisions, drafts, checkpoints, pending reviews and delivery receipts. Recheck access on restore. |
| AI | Interpret the request, consult authorized sources, propose a next action and choose a registered view that helps the scientist. Work from the saved task even with an empty transcript. |
| Harness | Resolve allowed capabilities from the task, actor, policy and registry. Validate proposals, route to the requested view, and deliver each result once to its originating task. |
| Main pane | Render the requested view, publish visible selections and expose scoped editor operations. Release handlers on unmount. |
| Compiler and policy | Determine requirements, bindings, diagnostics and permitted effects. Keep every existing consent, revision and execution check. |

## Turn and return

1. Resolve the conversation and task before reading the visible page. Treat URL identifiers as requests to locate saved state. Verify the binding and access before using it.
2. Build the available library and planning tools from authorized task context. Supply page observations separately. A prefilled name from a prior task carries no authority in a fresh thread.
3. Let the AI request a registered view. For a design request, show the compiler's eligible draft as soon as available. Keep unresolved details visible under [scientific maturity](55-scientific-maturity.md). A request to see a draft grants no permission to create inventory.
4. For a necessary detour, save the question and return target before opening the tool. Resume by task and checkpoint identity. Validate the receipt, respect explicit resume when required and recompile. A stale receipt leaves a recoverable question.
5. Back, manual navigation and reload preserve submitted work. Restore saved state without replaying side effects. Never force navigation back on a manual page change. A late response for a different thread must never take over the active pane.

## Review and migration

A change to routing, tool selection, chat or a journey must demonstrate the navigation test for affected behavior. Reject a page-specific workaround when it makes a shared capability depend on a pathname or mounted editor.

### Phase 1 — Shared project context

[ConversationProject](../server/src/agent-runtime/ConversationProject.ts) resolves a project from the selected thread's scope and the authenticated actor's access to its study. The thread response advertises planning for that binding. The controller independently checks access at attach, on each turn and during prompt preparation. The capability flag is transient. A new thread in the same project gets the same access with a fresh task history. An unbound chat stays unbound.

Shared context includes saved reasoning, library retrieval, intended use, previous answers and the eligible draft. Additional editor observations can identify a selected record. Project access alone grants no editor write, native receipt or execution permission. Shared planning can resume while the main pane stays on a manually selected page. Native delivery still requires a compatible editor.

The [controller tests](../server/src/agent-runtime/ChatTaskService.test.ts) cover page changes among Project, Labware, Settings and an empty workspace, question identity, retry, and access revocation. The [library test](../server/src/retrieval/ManualUpload.test.ts) checks saved evidence in independent conversations. The [session tests](../app/src/agent/SurfaceChatSession.test.tsx) cover unfinished input, binding continuity and releasing callbacks. The [provider tests](../app/src/agent/AgentTaskProvider.test.tsx) cover restoring a project task without navigation.

### Phase 2 — Capability discovery

The [conversation catalogue](../config/agent/conversation-capabilities.yaml) describes shared capabilities, their inputs, outputs, permissions and presentation. Optional goals restrict suggestions by intended use. [Discovery](../server/src/ai/capabilityDiscovery.ts) combines these entries with installed component contracts for the current turn. It checks the offered tools and server context. Presentation describes where a result belongs and does not require that page to be open.

A fresh project request receives short suggestions from the request text and a separate indication of available library evidence. The suggestions stay outside the reusable prompt prefix. For example, a request to navigate to a plate layout and design an experiment should surface both draft compilation and the plate preview. The compiler determines preview eligibility.

The AI can call `lookup_capabilities` with a short query or up to three IDs. Forced turns use the same read through `agent_intent` with `intent: discover`. The read shares the existing inspection budget. It does not grant access, bind a record, start a component, change the active view or replace preflight. A failed component lookup leaves shared discovery available.

The [discovery tests](../server/src/ai/capabilityDiscovery.test.ts) cover ranking with no history, page independence, scoped results, installation failure and retention of the terminal proposal schema after inspection.

### Phase 3 — Conversation-owned draft presentation

The [conversation session](../app/src/agent/SurfaceChatSession.tsx) keeps [temporary draft corrections](../app/src/event-editor/projects/DraftLayout.tsx) above the routes in each browser tab. An eligible compiler review opens a **Design · Draft** deck in the authorized project. The [project workspace](../app/src/event-editor/projects/ProjectWorkspacePage.tsx) uses its existing event editor, bench and labware focus. Closing the draft restores the underlying workspace. **Show draft layout** reopens the same review after navigation.

Only containers with a known or explicitly chosen grid appear on the bench. The chat lists every container and the outstanding requirements. Highlighted wells come from the review. **Add wells to chat** and **Add corrections to chat** update the composer and require explicit submission. Changing the review resets temporary edits. The provisional placements stay local to the viewer, outside the saved workspace, graph history, adoption and execution. The projection creates no events.

The [workspace executor](../app/src/shared/session/workstateExecutor.ts) reads the verified record type from a compiled open-surface action and checks it against the registered route parameters. The workspace represents a study as a project. Review-required surfaces still require approval.

The [Chromium test](../app/e2e/conversation-draft.spec.ts) uses a fixture with the session, shell and navigation handler. It checks manual and AI navigation, temporary corrections, unfinished text and independent browser tabs with a simulated conversation and zero API writes. Temporary layout edits live in memory for the current review. Reload restores submitted work through the controller.

### Phase 4 — Journey returns

The server records the authorized project on a new conversation task. [Journey destinations](../server/src/agent-runtime/JourneyDestination.ts) use that binding and a saved source revision. A project composition can start on a different page. For a registered project or run return, the controller fills the registry path from saved task data. The original page remains in the task for provenance. Checkpoints, source access, revision checks, native receipts and compiler review still govern resumption.

A restored interaction can follow a completed detour back to review. Passive refresh respects a page the scientist opened independently. A conversation can receive shared questions without an editor. The [delivery bridge](../app/src/agent/AgentTaskBridge.tsx) waits for a compatible editor before delivering a graph. A saved proposal remains visible as a pending review in the meantime. Changing threads invalidates pending deliveries.

[Composition tests](../server/src/agent-runtime/CompositionService.test.ts) cover restart, duplicate selections, changed sources and a partial return from a different workspace. [Controller tests](../app/src/agent/AgentTaskProvider.test.tsx) distinguish a detour bookmark from manual navigation. [Bridge tests](../app/src/agent/AgentTaskBridge.test.tsx) cover missing handlers and duplicate delivery. [Chat tests](../app/src/shared/hooks/useAiChat.taskDelivery.test.tsx) cover late replies and explicit acceptance.

### Phase 5 — Fresh conversation checks

Run `npm run test:conversation` from the repository root with the app and server dependencies and Playwright Chromium installed. The [runner](../app/scripts/check-conversation.mjs) starts a local Vite instance for Chromium and closes it after the test. It needs no running API or inference service.

The [fresh conversation test](../server/src/ai/AgentOrchestrator.shorthandChat.test.ts) starts the same project request with an empty history from Project, Labware with an unrelated journey, Settings and the home page. It checks the first model input for layout and library guidance. After a page change it reopens the conversation, answers a question and retries the submission. Each case must preserve the question, answer and design goal on one task, deliver the same two-container preview, defer inventory and leave project records unchanged.

The suite also exercises [PDF retrieval](../server/src/retrieval/ManualUpload.test.ts) in a temporary library, journey returns, compiler checks, review delivery and tab isolation. The model replies are scripted and Chromium uses simulated API responses. Evaluating a particular model's tool choices still requires a live model run.
