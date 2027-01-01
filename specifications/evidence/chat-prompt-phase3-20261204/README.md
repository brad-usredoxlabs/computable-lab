# Next-turn chat warming on port 5174

Chromium opened the served splash page and asked “Take me to ingestion.” The controller requested clarification. The browser typed an unsent marker, replaced it with “The paper one.” and clicked Send. All four replays opened Paper Intake. Each used a disposable controller and the configured Qwen4 model through a local measuring proxy.

| Replay | Speculative provider calls | Send to provider (ms) | Provider prefill (ms) | Tokens reused / input |
|---|---:|---:|---:|---:|
| Immediate Send | 0 | 818 | 100.9 | 24,676 / 24,677 |
| Send after completed warm | 1 | 392 | 98.5 | 24,676 / 24,677 |
| Send during warm | 1 | 417 | 170.1 | 24,676 / 24,677 |
| Immediate Send with cache_prompt=false | 0 | 395 | 159 | 24,676 / 24,677 |

The paused and in-flight requests matched their interactive partner on model, effective tool definitions, tool choice, template parameters, system instructions, both committed messages and private cache key. In the in-flight case the proxy observed the client disconnect and forwarded the cancellation upstream. The immediate case sent the interactive request during debounce. Browser request monitoring found zero transmissions of the unsent marker. [Recorded provider measurements](browser.json)

These are individual observations on a shared backend with an already-hot slot. Even the control that forwarded `cache_prompt: false` reported token reuse. The draws establish prefix parity, measured reuse and preemption. A cold-start latency improvement would require a separate measurement on an isolated slot.

## Operation

The shared composer uses a committed conversation ID, revision and optional thinking flag. Both automatic scheduling after a reply and the first keystroke use the same request. The server validates the actor, revision, pinned sources and citations, rebuilds the bounded conversation history and uses the interactive prompt builder. The warm endpoint accepts only revision metadata. Warm status is private. The chat scheduler retains fingerprints and counters in memory. Record changes, profile replacement and logout invalidate the applicable warm state.

Set `ai.warmup.chatEnabled` to control speculative chat prefill independently of surface discovery. Its default comes from `ai.warmup.enabled`. This release qualifies the single-slot PolyStrata 0.1.66 backend with a matching model and a reported template. Graph slot persistence must be off for private chat prefill. Other backends use their ordinary interactive caching behavior.

## Reproduction

From the integration checkout, run the following once for each timing case. For the additional cache-flag control, use `CHAT_WARM_CASE=immediate` and add `CHAT_WARM_COLD_CONTROL=1`. Omitting the configuration path runs the controlled provider fixture.

```sh
CHAT_WARM_CASE=paused \
CHAT_BASELINE_BROWSER_CONFIG=/home/brad/.local/state/computable-runtime/5174.yaml \
CHAT_BASELINE_BROWSER_REPORT=/tmp/chat-warm-paused.json \
npm --prefix server run test:chat-navigation-browser -- -t ambiguous
```

The other timing cases are `immediate` and `inflight`. Immediate uses a long debounce to exercise Send before prefill. In-flight waits for an outstanding provider request. Paused waits for a completed prefill.

The focused regression run passed 44 server tests and 17 shared-composer tests. The server tests include access revocation, another actor, stale revisions, changed graph records, provider eligibility, logout, slot replacement, and cancellation. On the deployed service, the surface index returned 200, anonymous warm status returned 401 and a warm request containing an unexpected field returned 400. Repository-wide type checks still report six existing Fastify multipart typing errors on the server and ten existing errors in frontend forms and tests.
