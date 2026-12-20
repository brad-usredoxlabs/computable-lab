# Chat prompt, surface discovery, and next-turn cache plan

**Implementation plan · December 4, 2026.** A scientist on the splash page should be able to say “Take me to paper ingestion!” and land on Paper Intake. A scientist who then types a follow-up should benefit from the context CL already knows. These are two separate release checks. A warm cache can make an incorrect routing decision arrive faster.

## Starting point

I traced the integration checkout at `5e7acbe5d`, which includes the Paper Intake navigation fix. Use that behavior as a regression fixture.

| Area | What the checkout does today |
|---|---|
| Surface registry | `schema/registry/surfaces/surfaces.yaml` feeds the server registry and `GET /api/surfaces`. The intent tool already lists surface IDs. The registry has 28 entries. Sorted UTF-8 lines containing `id\|label\|path` occupy 1,438 bytes before instructions or tool framing. |
| Grounding and tools | `AgentOrchestrator.ts` requests broad component grounding on ordinary and attachment-discussion paths. Native component dialogue can request scoped grounding. `component_catalogue` accepts a query or one component ID. `inspect_component_continuation` can read a specific declared destination in controller context. Forced-intent turns expose only `agent_intent`. |
| Chat history | The prefix builder defaults to the last four normalized user or assistant messages. Lookup results from a tool loop need an explicit retention policy to remain useful across turns. |
| Warming | `PromptWarmupManager` already debounces, hashes prefixes, yields to existing interactive traffic, and supports local slot reuse. Run mutations can request a warm. The app defines `warmAiContext` for `POST /api/ai/context/warm`, but I found no chat caller. The existing cache key is based on the run or event editor and optional deck scope. It is too broad for private thread history. |

## Delivery order

### 1. Capture the baseline and the routing regression

**Implemented December 4, 2026 in the integration checkout serving port 5174.** The wire benchmark measures the serialized provider request and times cold and repeat inference. The Chromium replay uses the served frontend, a disposable CL backend and the exported run-bound thread. The commands, observations and release checks are in [the Phase 1 qualification report](/home/brad/Projects/computable-lab-integration/specifications/evidence/chat-prompt-phase1-20261204/README.md).

Replay the exported prompt from `/splash` with the old analysis thread still bound to a run. Check the actual browser route, the executor result and the chat receipt together. The expected destination is `/literature/paper-intake` with no target ID. Also replay an explicit protocol request, a genuinely ambiguous ingestion request, and a routing failure. The success receipt requires a successful browser action.

On one fixed model, template and representative conversation, measure the serialized request by section, including tool schemas. Record cold and warm prompt tokens, reused tokens where available, prefill time, time to first visible response, lookup count and time to the requested outcome. Include ordinary chat, attachment discussion, native dialogue, and a forced-intent turn. Treat the reported 51.6k tokens and 64 seconds, and the projected 18–19k and 25 seconds, as comparison points until reproduced.

### 2. Ship compact grounding and lookup together

**Implemented December 4, 2026 in the integration checkout for port 5174.** Compact registry grounding, capped contract inspection and scoped decision replay are enabled. The live-model replay now asks which intake workflow the scientist wants and opens Paper Intake for the explicit paper request. Navigation used 24,759 prompt tokens. [Phase 2 measurements and rollback](/home/brad/Projects/computable-lab-integration/specifications/evidence/chat-prompt-phase2-20261204/README.md)

The live Phase 1 replay of “Take me to ingestion.” selected generic `ingestion`, emitted a targetless action and left the browser on `/splash`. This case should ask which intake workflow the scientist wants. Keep the explicit paper and vendor protocol cases passing while correcting this failure.

| Level | Contents and decision rule |
|---|---|
| L0 · surface index | Render every generally discoverable surface as a stable, sorted `id \| label \| path` row. Place the index and short lookup instructions in the static prefix. A unique exact ID, label, path or registered alias resolved against the registry satisfies the lookup rule immediately. |
| L1 · describe a surface | Resolve ordinary language using the same registry, including paths, labels, curated aliases and role text. Prefer exact alias matches over partial matches. Accept a query or up to three IDs. Return at most three ranked candidates with match reason, role, object types, selectable kinds and target requirements. A tie gets a short disambiguation. An empty result produces no action. |
| L2 · inspect a component or journey | Fetch the selected contract sections only when the request depends on inputs, outputs, a saved result or a transition. Reuse `component_catalogue` and controller-bound `inspect_component_continuation`. Batch static contract reads for up to three components. Resolve live readiness against the active actor and action at the point of use. |

Use one resolver for deterministic routing and model-assisted lookup. Register “paper ingestion” with Paper Intake using existing registry metadata or an explicit YAML alias. Keep generic ingestion and run-bound protocol acquisition distinct. In forced-intent mode, resolve the navigation phrase server-side before the terminal tool call. If deeper inspection is needed, run a bounded read-only discovery stage and then the existing constrained action stage. An exact navigation match should add zero model round-trips. A path in the index is a route pattern. The compiler and browser executor still bind required targets, check access and determine whether navigation succeeded.

Remove blanket catalogue rendering from ordinary and document-only turns once those paths have an alternative. Retain the current component's necessary instructions in native dialogue. Keep aliases, lookup requirements, batch sizes, and output budgets in validated registry or policy YAML. Derive tool descriptions and enforce limits from the same data. Read-only discovery runs without a confirmation dialog.

Within a turn retain the tool call and result needed to finish the action. Across turns carry a compact decision with the resolved IDs, source revision and any unresolved choice. A starting budget for replay is two decisions and 512 tokens total, tunable in policy. Replace superseded decisions immediately and discard them on a scope change. Keep the full transcript and provenance in their existing records. A changed contract or a new readiness question triggers a fresh read.

### 3. Restore next-turn warming while the scientist types

**Implemented December 4, 2026 on port 5174.** The shared composer schedules a memory-only prefill from the settled conversation revision. Warm and interactive requests share the server-authorized history, prompt builder, tool choice and actor-scoped cache key. Send preempts speculative inference. The rollout switch is `ai.warmup.chatEnabled`, which defaults to `ai.warmup.enabled`. Chromium replay results and provider timings are in the integration checkout. [Phase 3 verification](/home/brad/Projects/computable-lab-integration/specifications/evidence/chat-prompt-phase3-20261204/README.md)

Use one provider-facing request builder for actual sends and warm prefixes. Once the prior reply settles, prepare the shared prefix through the latest committed message. Include the effective tool schemas and choice, stable instructions and index, active component context, and the bounded history the next send will actually use. Have the server load authorized context for the current thread revision. The new draft, new attachments and prompt-dependent lookups enter only on Send. For modes that depend on the unsent question, warm their longest predictable common prefix.

On an active conversation, schedule one low-priority warm after the completed turn. First composer activity can trigger it if still outstanding or after a restored thread becomes active. Coalesce by revision and prefix hash. Keystrokes send no draft text. Send proceeds immediately, even during debounce or inference. Supersede stale jobs and yield or cancel ongoing warm work when an interactive request needs the backend.

Give chat warming its own actor- and thread-scoped cache namespace. Include authorization scope, effective model/provider, template and tool-policy versions, surface and current context revision when validating reuse. Keep slot affinity across compatible turns and use the exact prefix hash for deduplication. Revalidate access on warm, real send and warm-status reads. Expire private entries on access changes or logout. Start with memory-only chat history warming because the existing optional disk manifest can store prefix contents. Enable speculative prefill only on verified cache-capable backends. For provider-managed caching, use the same stable prefix and report cache hits only when the provider exposes them.

### 4. Trim the intent schema once discovery and warming are measured

After measuring phases 2 and 3, project `agent_intent` from declared surface capabilities, extending the existing sequence-specific gating. Preserve shared navigation, clarification and other cross-surface intents. Use the same projection for cold, warm and interactive requests. Replay the intent coverage matrix before enabling this separately.

## Release checks on :5174

| Check | Pass condition |
|---|---|
| Navigation and journeys | The splash-page replay opens Paper Intake, protocol acquisition binds the appropriate run, ambiguous input gets a clarification, and a failed action produces an accurate receipt. A GC review-to-analysis request inspects the declared transition and its saved prerequisites before offering it. |
| Cold cost | Ordinary navigation carries the compact index and zero full component contracts. Compare end-to-end cold p50 and p95 on the same backend with warming disabled. Publish observed numbers alongside the baseline. |
| Warm benefit | Compare an immediate next send, a send after a typing pause, and a send while a warm is in flight. The eligible warm and real requests share the same serialized prefix through committed history. The real inference reports reused tokens or lower measured prefill, and an immediate send never waits on the warm job. |
| Bounded and isolated context | Replay six successive lookup-heavy turns and enforce the configured history budget. Switch threads, change permissions, switch model and edit the graph. Each next send receives current authorized context. Verify that draft keystrokes produce no content-bearing network requests. |

Land compact discovery and chat warming behind independent rollout switches. The first implementation slice is the splash-page replay plus instrumentation for the real serialized request. It gives both changes a common correctness and latency baseline.
