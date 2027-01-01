# Let the AI lead the conversation

Implementation plan for [Principles 20–22](computable-lab-principles.md#20-give-the-ai-the-tools-to-solve-the-problem). This extends the [harness architecture](ai-harness-architecture.md) while preserving its authorization, task isolation and approval boundaries.

## The first case to fix

The scientist asked whether a named material already existed. The proposed draft replaced an unresolved name with a record reference. A different field remained open. In `shorthandChat.ts`, a second occurrence of that field’s request ID sets an error. In `conversationalClarification.ts`, that error skips the conversational reply. Even on success the prose prompt asks the model to cover the open decisions and omits the change to the draft. The assistant never answered the question.

A good answer, **if lookup verifies the match**, could be “Yes, I found ‘DMEM plus 10% FBS’ in this run. Is that the one you meant?” If the user only wanted a lookup, the first sentence is enough. An uncertain match should be described as a possibility. The question alone authorizes no selection or write.

## 1. Preserve progress and answer the latest turn

- Capture a sanitized replay with two missing fields, one proposed match and one still missing. Exercise streamed output, saved delivery and reload. Start with a failing test. Include an unrelated editor example with different field names.
- In `shorthandChat.ts`, `clarificationLoopAsk.ts` and `AgentOrchestrator.ts`, separate open fields from failed automatic attempts. An unchanged field across user messages is ordinary draft state. Stop repeated identical tool attempts within a turn when arguments, evidence and outcome are unchanged. Retain cancellation and existing call limits. Never suppress a genuine validation or authorization failure.
- Pass the latest question, relevant prior exchange, verified findings, draft changes and remaining constraints into the reply path. Preserve useful model prose, including statements without a question mark. Keep proposed, verified, selected and applied states separate. Persist the same reply and draft through `ChatTaskService` and restore them together.
- Exit when the replay answers the lookup, keeps the other field pending, makes no write and allows a correction after reload. Repeated failure must terminate with a useful explanation and recoverable draft.

## 2. Expose the missing capabilities

Inventory existing resolvers and tools before adding any. For each capability, test what the model can discover and call with the current actor, task, surface and mode. Reuse the same services as direct controls.

| Scientist’s need | What the model can ask for | Evidence returned |
| --- | --- | --- |
| “Do we already have this?” | Search authorized records and inspect a candidate | Readable names, references, match evidence and ambiguity |
| “What do we know so far?” | Inspect relevant source, draft and current state | Provenance, revision, proposed changes and unknowns |
| “Can this wait?” | Inspect available inputs, saved plans and dependencies | Expected or observed status, declared units and permitted deferral |
| “Would this work?” | Validate a proposed change without applying it | Field-specific diagnostics, accepted parts and unresolved constraints |

Return bounded results and let the model request more detail. Distinguish no match, unavailable capability and access restrictions without disclosing protected records. Recheck permissions and revisions at use time. Keep provider-specific formatting in adapters. Add a tool only for a demonstrated gap.

## 3. Give the model the next turn

Use the existing task runtime. Give the model the goal, latest message, relevant evidence and allowed capabilities. Let it answer directly, investigate, ask a question or propose a change. A question about a draft can end in prose alone while the draft stays active. A partial answer can resolve several items or leave them unknown.

Return validation results to the model as tool results so it can correct its proposal or explain the limit. Preserve deterministic handling of explicit structured submissions. Keep approval and execution in the existing controller. Never infer consent from discussion or promote an expected observation to a measured value.

Retire the extra question-writing call in `askInConversation` once the normal response path handles tool results. Avoid automatic formula generation for unrelated questions. Keep a concise fallback when inference fails. Remove obsolete prompt rules and card-specific escalation paths as each replay passes.

## 4. Keep the transcript quiet

In `ChatLog`, `ChatActivity` and `useAiChat`, show one unobtrusive progress indicator while work is pending. Keep cancellation available. Put technical status, counts and tool traces in existing on-demand diagnostics. Surface actionable errors and required approvals immediately. Keep optional fields and editors accessible. Render old saved exchanges without replaying tools, rewriting history or inventing a verified answer.

## 5. Prove it generalizes

Run deterministic fixtures first, then isolated live trials with the configured model and a second provider where available. Cover run planning and another editor, including a provider without native tool calling if supported. Compare the same tasks before and after. Record answer relevance, unnecessary questions, tool calls, time to first useful answer, completion time and writes. Judge meaning and state changes independently of exact wording.

Required cases include lookup only, ambiguous and absent matches, multiple answers, changed premise, unknown future measurement, invalid proposal, tool failure, stale source, denied access, repeated calls, cancellation and reload. Verify zero unauthorized writes, no fabricated evidence and no duplicate actions. Check that explicit edits still work and approvals remain enforceable. Use disposable fixtures throughout.

Ship the first replay fix independently. Expand tool access and remove redundant orchestration incrementally behind the existing runtime boundaries. If a case regresses, isolate the failing path and inspect missing context, capability or diagnostic before adding a prompt rule. Document any untested provider or surface.

## Implementation notes

The task runtime exposes `search_records` for readable titles and exact IDs, and `inspect_plan` for the current run’s bounded formula catalog. Catalog results describe the available subset. An empty search cannot establish that a record does not exist elsewhere. Record candidates carry revisions, and the runtime rechecks sources. Existing compiler and approval paths still govern proposals.

Direct answers leave pending drafts attached. An incomplete shorthand submission can include a reply. If the model omits it, the same inference loop can use the compiler result and remaining authorized reads to answer. This continuation cannot submit a replacement action. Structured submissions still fold deterministically. Historical ask counts remain available for diagnostics.

The targeted replay uses synthetic records. Provider trials must use a disposable task and a read-only fixture. A live trial on the configured provider verified one record lookup on the analysis surface. Other providers, long conversations and every combination of editor and model have yet to be exercised.

### Conversation changes · 26 December 2026

An interactive response can end with public text alone. Tool schemas describe available operations. The JSON and streaming chat handlers leave tool choice open. Structured machine jobs and repair of an explicit submission retain their output contracts. Reasoning and tool arguments have their own inspection channels.

Only explicit structured requests create fields. The browser and task runtime no longer derive requests from punctuation, headings or a later user message. A prose turn can keep the same task active. Authorized conversation history supplies context for discussion. Explicit field submissions retain their own evidence and revision checks.

Project chat can request `plan_work` for dependent objectives or `resume_plan` for an unfinished set. The controller supplies the available tool, checks sources on resume and enforces review boundaries. A structured response to a pending objective can also resume it. Scientists can still request a reviewable plan with `/plan`. Numbered lists, repeated messages and phrases such as “and then” have no special planning meaning.

The compiler remains authoritative. Its incomplete draft can accompany a direct response or be returned as feedback for an authorized lookup and reply. The feedback turn is read-only. A requested revision goes through the normal proposal and validation path. Existing optional editors, explicit decisions, approvals and legacy stored fields remain available.
