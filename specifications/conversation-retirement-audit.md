# Conversation retirement audit · 26 December 2026

Reviewed main at `0bd670419` against [principles 20–22](computable-lab-principles.md#20-give-the-ai-the-tools-to-solve-the-problem). This is a code audit of the shared chat path, including run planning. It does not certify every provider or surface.

## Decision

A reply is valid on its own. Only explicit tool calls request operations. A question, example, mention or correction in chat cannot itself select, authorize or commit anything. Keep the current task and draft while the conversation changes direction. Implement this in the existing runtime. Adding another router to decide whether a message is conversational would recreate the problem.

## Retirement order

### 1. Stop deriving task state from prose

- `server/src/agent-runtime/ChatTaskService.ts:423–428` calls `ai/closingQuestions.ts` on certain answer turns. English headings, paragraph breaks and question wording determine whether prose becomes structured requests. `TaskFacts.ts:65` and `TaskProjection.ts:85` can reconstruct those requests from saved replies. Remove all three inferences for new deliveries together. Preserve explicit historical requests and isolate any necessary old-record conversion in the legacy reader.
- `app/src/agent/ChatLog.tsx:161,640,815` treats the next user message as an answer for display. A follow-up can be a question or an objection. Only explicit resolution should change the displayed status of an actual pending field. Ordinary questions need no status.
- Use the same stored assistant text for streaming completion, reload and history. Compare `useAiChat.ts:1663,2380` with `ChatTaskService.ts:805–814`. Today they give different precedence to notes, prompts, IDs and fallback text. Keep diagnostics, suggested controls, pending facts and approval state separate from the reply. Preserve access and citation checks on replay.

### 2. Make text a first-class result on every interactive turn

- `server/src/api/handlers/AIHandlers.ts:300,405` forces draft tools on common paths. `ai/AgentOrchestrator.ts:1341,1455,1691,2947–49` also sets defaults, a sequences override and explicit tool requirements. Changing one configuration flag cannot fix this. The existing native dialogue branch at 3312 already accepts ordinary text. Bring that behavior to shared interactive turns while retaining the full authorized tool set.
- Remove the forced-mode suppression of text at 3018 and the dependence on a pending clarification for the special prose escape at 3557. First separate public text, model debug output and tool payloads at the provider boundary. Never stream raw tool arguments as public prose.
- Retire interactive prose-to-draft recovery and compliance nudges at 3544–3649. Keep schema validation for actual calls and explicit machine-output jobs. Providers lacking native tool calls need an unambiguous transport in their adapter. A YAML example in a reply must stay an example.
- Accept the existing answer tool for compatibility. Stop requiring a tool just to speak. Preserve structured authoring, validation and repair when explicitly requested.

### 3. Return compiler feedback through the same conversation

- `AgentOrchestrator.ts:3304–08,4498–4525` already returns incomplete draft feedback but switches to a limited reply path under narrow conditions. Reuse the tool exchange for validation outcomes across editors. Return accepted changes, remaining constraints and verified sources. Permit an answer, authorized lookup or corrected preview. Never turn a retry into a write. Keep cancellation, budgets and identical-call protection.
- Keep explicit selectors, conflict resolution, signatures and the deterministic submission path. Move legacy dual clarification representations and `clarificationText.ts` templates to compatibility and failure handling once normal replies round-trip. Repeated open fields are already tracked without the previous escalation. Do not rebuild that loop.

### 4. Make planning available on demand

- `ChatTaskService.ts:274–291` matches phrases such as “and then” and numbered lists to start an objective loop, and can resume saved plans. Lines 405–434 can buffer text and run additional objectives. Remove phrase-based activation after testing explicit plan creation and resumption. Preserve durable plans, verified checkpoints and task ownership.
- Review the graph fallback at 293 and composition auto-planning at 640 separately. Instrument when they invoke extra work before removing them. Preserve necessary dependencies for existing workflows. Do not redirect an unrelated follow-up to the original task simply because it remains unfinished.

## Acceptance before removal

Replay identical fixtures in run chat and another editor with a native tool provider and a text-only adapter. Compare observable results, not exact phrasing.

1. Start with a plain question. One model response suffices when the context is complete. No compliance retries or draft.
2. Ask about a saved item while another field is pending. Verify an authorized lookup, a direct reply, no selection, no write and the same pending draft after reload.
3. Vary paragraph breaks, language, numbered lists and quoted YAML. No new tasks, pending fields or operations from formatting.
4. Respond partially, disagree, or leave a measurement unknown. Keep unresolved facts and distinguish expected from observed data.
5. Submit an invalid proposal, correct it, then test a stale revision, denied read, cancellation and duplicate call. Preserve approval boundaries and verify zero duplicate writes.
6. Compare displayed text, persisted text and authorized history. Keep the opt-in live model inspection stream working independently.

Track forced retries, unexpected tool calls, model calls per turn, time to first public text and draft continuity. Establish the baseline failures separately before treating a changed test as a regression.

## Baseline on the audited revision

From server/, run `../node_modules/.bin/vitest run src/ai/AgentOrchestrator.freeformLegs.test.ts src/ai/AgentOrchestrator.shorthandChat.test.ts src/ai/conversationalClarification.test.ts src/agent-runtime/ChatTaskService.test.ts src/ai/discoveryReads.test.ts`.

150 passed and 7 failed in this environment before code changes. All failures were in AgentOrchestrator.shorthandChat.test.ts. Five routes expected a library-search fixture in the prompt at line 1193 but the library reported unavailable. The deck review lacked the expected blocked result at 1569. The pinned formulation case failed at 1869. Investigate fixture availability and behavior before changing assertions. These results do not establish the root causes.
