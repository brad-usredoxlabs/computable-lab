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

The [controller regression](../server/src/agent-runtime/ChatTaskService.test.ts) exercises staying on and switching between Project and a labware workspace while answering questions. It checks task continuity, intended use, preview eligibility, source presence, answer identity and retry behavior. This covers the server boundary only.

Remaining work in dependency order

1. Move shared planning and retrieval eligibility out of the page checks in `ChatTaskService` and `useAiChat`. Resolve it once on the server from the authorized conversation. Verify equivalent capabilities on Project, labware, settings and an empty workspace. Include denial after access is revoked.
2. Keep the session and draft host above page mounts. Limit `SurfaceChatSession` and `AgentTaskBridge` page readiness checks to context and editor delivery. Browser-test manual navigation, AI navigation, a second tab and an unfinished message.
3. Resolve return destinations through the task and registered capabilities. Test reload during a detour, duplicate and stale receipts, an unavailable editor and a late reply after switching threads. Verify zero unintended writes and no duplicate review.
