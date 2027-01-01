# Chat prompt and navigation baseline

Phase 1 captures the current request and the visible result of sending it. The comparison point for the next phase is the same prompt, model, template, and thread binding.

## Measured on December 4, 2026

The local model was `qwen4-35b-a3b-ud-q2_k_xl` on PolyStrata 0.1.66. Each row is one observed zero-cache request and its immediate repeat, with identical conversation inputs. All eight turns succeeded and used zero discovery lookups. Reuse varied between runs on the shared inference slot. These are individual samples.

| Scenario | Total prompt tokens | Cold prefill | Repeat reused tokens | Repeat prefill | Server outcome, cold / repeat |
|---|---:|---:|---:|---:|---:|
| Paper Intake navigation | 51,166 | 67.39 s | 38,912 | 19.89 s | 71.82 s / 23.15 s |
| Ordinary question | 51,197 | 66.35 s | 51,196 | 0.69 s | 69.22 s / 2.67 s |
| Attachment discussion | 27,230 | 33.86 s | 27,229 | 0.04 s | 38.34 s / 3.23 s |
| Native Paper Intake dialogue | 3,506 | 4.61 s | 3,505 | 0.04 s | 5.40 s / 1.32 s |

For the navigation prompt, the HTTP body was 240,447 bytes. The component catalogue accounted for 27,082 independently tokenized tokens, the intent schema for 12,113 and other system instructions for 10,495. Both calls selected `paper-intake`. In a separate repeat, 51,165 of 51,166 tokens were reused and the server delivered the action in 3.09 seconds. The real latency depends on how much of the prefix survives.

The wire report includes section sizes, measured prompt reuse, prefill, first answer/action event and terminal latency. The initial attachment samples carried their prose in the terminal result. Their first text-delta time is unavailable. Additional observations record that delivery time explicitly. [Wire measurements](wire.json)

## Browser results

In Chromium, “Take me to paper ingestion!” reached `/literature/paper-intake` with the original stale run binding. The live-model replay showed the intake receipt after **62.74 seconds** and the intake form after **64.46 seconds**. The provider reported 8,192 cached tokens on this draw. The explicit vendor protocol request showed its review receipt after 76.22 seconds and reached the correct run’s protocol workbench after Accept at 78.07 seconds.

**Open routing failure for Phase 2.** With “Take me to ingestion.” the live model chose the generic `ingestion` surface. CL emitted the navigation request, the browser reported a missing target ID, and the user stayed on `/splash`. The live clarification assertion failed. Keep this case in the release checks for the registry resolver. The four controlled Chromium cases passed, including a clarification supplied by the model fixture and a refused navigation. [Browser measurements](browser.json)

## Reproduce

Run these commands from `server/` in the integration checkout. The Chromium suite loads the application served at `:5174` and directs its API traffic to a temporary CL instance with an embedded Git repository. Its model responses are controlled by default. The installed Chromium build must match Playwright.

```sh
npm run test:chat-navigation-browser
CHAT_BASELINE_CONFIG=/path/to/local-profile.yaml \
  CHAT_BASELINE_REPORT=/tmp/cl-wire.json npm run test:chat-prompt-baseline
CHAT_BASELINE_BROWSER_CONFIG=/path/to/local-profile.yaml \
  CHAT_BASELINE_BROWSER_REPORT=/tmp/cl-browser.json npm run test:chat-navigation-browser -- -t 'paper|protocol|ambiguous'
```

The wire benchmark uses the local profile’s template metadata and tokenizer. For PolyStrata, set `CHAT_BASELINE_STRATA_TOKENIZER` to the serving model’s tokenizer directory, add its `terminal/tools` directory to `PYTHONPATH`, and put its Python virtual environment on `PATH`. For a backend serving `POST /tokenize`, the benchmark calls that endpoint directly. `CHAT_BASELINE_CASE` selects a single wire case. `CHAT_BASELINE_UI` overrides the frontend origin.

## What the measurements mean

- The server benchmark runs the application orchestrator and inference HTTP client with the registered tools, component discovery, a disposable scientific record store and synthetic inputs. The request observer sees exactly the serialized body sent by the client after provider normalization. The report saves byte counts, token counts, tool names and the prompt fingerprint. It omits raw prompts, replies and credentials.
- The cold and repeat arms request `cache_prompt=false` and `true` respectively. A cold measurement requires the provider to report zero reused tokens. Compare measured cache counts for each pair. The harness leaves the shared model slot intact. An immediate repeat measures available prefix reuse. Composer-triggered warming is a later implementation phase.
- Section counts come from tokenizing each section independently. The provider meters the rendered chat template, including wrappers around the tools and messages. Use its reported total for latency calculations.
- The server reports time to its first answer or navigation event and time to the terminal result. Chromium independently measures time from Send to a substantive visible receipt and to the outcome. For Paper Intake the outcome is the visible intake form. The protocol replay includes an automated click on the existing Accept button.
- The browser replay starts with the exported `event-editor` thread still scoped to the old run on `/splash`. The controller consumes the compiled, targetless Paper Intake action and projects the native page. The test checks that projection, the URL, the form and its chat receipt. The three sibling fixtures cover run-bound protocol acquisition, a clarifying question and a refused action that must leave the browser in place.
