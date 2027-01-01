# Compact chat grounding on port 5174

The December 4 replay used the same Qwen4 profile, template, prompts and run-bound splash thread as Phase 1. Chromium loaded the served frontend and sent chat traffic to a disposable application backend. The live model opened Paper Intake in 24.58 seconds. The Phase 1 replay took 64.46 seconds. “Take me to ingestion.” displayed a choice between Paper Intake and Protocol workbench in 0.83 seconds, with zero inference requests and no workspace action. Replying “The paper one.” in that same thread opened the intake form in both the controlled and live-model replays. The explicit vendor protocol prompt reached the correct run's workbench after Accept. The controlled browser replay also verified the missing-target diagnostic. [Browser observations](browser.json) · [Phase 1](../chat-prompt-phase1-20261204/README.md)

| Provider request | Phase 1 tokens | Phase 2 tokens | Phase 2 prefill | Tokens reused on this draw |
|---|---:|---:|---:|---:|
| Paper Intake navigation | 51,166 | 24,759 | 31.90 s | 0 |
| Ordinary question | 51,197 | 24,762 | 3.78 s | 22,528 |
| Attachment question | 27,230 | 1,026 | 1.38 s | 0 |
| Native Paper Intake dialogue | 3,506 | 4,297 | 5.10 s | 0 |

Each row is one observation from the first arm of the two-request benchmark. Ordinary chat reused a prefix even with caching requested off. The native turn carries its active contract, the index and the discovery tools. On the navigation turn, cold prefill fell from 67.39 seconds to 31.90 seconds. All eight requests completed with zero extra model lookups. Sample size and slot reuse limit the latency comparison to the individual observations shown. [Wire measurements and repeat timings](wire.json)

## Routing and inspection

A registry alias identifies the intended Paper Intake surface before the forced terminal call. The compiler binds route parameters and checks target access. The browser or native controller reports the outcome. The surface lookup can return a ranked keyword search or descriptions for up to three IDs. A batched component inspection returns the requested overview, inputs, outputs or transitions. Current readiness remains a controller read against the active action and its authorized sources.

The default allows two static inspection rounds with an 8,000-byte result limit per round. An actor-bound thread can carry up to two decision summaries, including source revisions and pending choices. The replay budget uses UTF-8 bytes as a conservative ceiling on tokens. Component content and live readiness require a fresh read. The switch, instructions and budgets are in [the discovery policy](../../../config/agent/surface-discovery.yaml). Set `enabled: false` and restart the API to restore the previous grounding path.

## Verification

The [Phase 1 reproduction commands](../chat-prompt-phase1-20261204/README.md) run the wire and browser comparisons. The discovery tests exercise a real component-registry read inside a forced turn, batched I/O, ambiguous and empty matches, follow-up choice, source revisions and the terminal call after the inspection budget is spent. The task service tests exercise six consecutive turns, scope changes and thread isolation. The continuation tests exercise actor-bound evidence and transition checks.

