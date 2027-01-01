# Interactive harness qualification and retirement

Compared clean integration revisions `e731fc88ad75a5aa56c23409708a4a748f22047e` (before Phase 5) and `974d9809957532ddc667def9ea60ed2a88f09f9c` on December 22, 2026. Machine-specific logs, private examples and model traces stay on premises.

## Local chat

The same driver ran three independent read-only cases twice against the local Qwen profile. Each invocation created a fresh orchestrator with an empty store, no external tools and no example retrieval. The expected results came from the request and fixture context. Success required the exact answer, no edit and no other intent. All 6/6 objectives succeeded in each revision. Each row had one inference call, zero retries and zero clarification rounds on each revision.

Each cell gives baseline / candidate. Times are milliseconds from orchestrator entry. Useful time measures the first nonempty reply delta for a successful answer. The terminal tool produced the answer near completion. Input counts include tool schemas, framing and cached tokens.

| Case | Input tokens | Cached tokens | Wire bytes | First useful | End |
|---|---:|---:|---:|---:|---:|
| Analysis first | 18381 / 8433 | 0 / 0 | 75256 / 32077 | 24938 / 12110 | 24938 / 12111 |
| Analysis repeat | 18381 / 8433 | 18380 / 8432 | 75256 / 32077 | 1158 / 1295 | 1158 / 1295 |
| Editor first | 24144 / 9604 | 12288 / 6144 | 97747 / 36319 | 18005 / 6073 | 18005 / 6073 |
| Editor repeat | 24144 / 9604 | 24143 / 9603 | 97747 / 36319 | 1237 / 1183 | 1237 / 1183 |
| Run first | 24879 / 10337 | 16384 / 8192 | 101309 / 39887 | 12783 / 4007 | 12783 / 4008 |
| Run repeat | 24879 / 10337 | 24878 / 10336 | 101309 / 39887 | 1101 / 687 | 1101 / 687 |

Total input fell from 134,808 to 56,748 tokens (58%). Nearest-rank end-to-end p50 and p95 follow. Cold means zero reported cached tokens. Warm includes partially cached prefixes. The provider kept the model loaded. These small samples and concurrent host load limit timing conclusions.

| Group | Failures per revision | Baseline p50 / p95 | Candidate p50 / p95 |
|---|---:|---:|---:|
| Cold | 0/1 | 24938 / 24938 | 12111 / 12111 |
| Warm | 0/5 | 1237 / 18005 | 1295 / 6073 |
| First | 0/3 | 18005 / 24938 | 6073 / 12111 |
| Repeat | 0/3 | 1158 / 1237 | 1183 / 1295 |

Both runs used Node v26.13.1 on Intel Core Ultra 9 185H, model `qwen4-35b-a3b-ud-q2_k_xl`, temperature 0, thinking disabled, 512 requested output tokens and registry tree `3dfa61dc69371a3692edd92e7117424a45093916`. Fixture SHA-256 was `ae28e85f4209eac0a84e32e0aeb5cd50a3006af7644eeaf907d6a1c431639167`. The provider returned 127 input tokens for cl-interactive-v1 with framing and a short probe. Its tokenizer endpoint returned 404. Separate framing cost, tokenizer revision, inference accelerator and other tokenizer profiles remain unverified.

## Private held-out corpus

The comparison checked identical split, fingerprint and case IDs. Neither revision passed the full suite. There were no case-level regressions or improvements. Document benchmarks exercise separate paths from the interactive driver.

| Suite | Passed on both | Baseline p50 / p95 ms | Candidate p50 / p95 ms |
|---|---:|---:|---:|
| Discovery | 5/6 | 9 / 58 | 14 / 93 |
| Comprehension | 4/5 | 1601 / 3665 | 2000 / 4276 |
| Retention | 12/12 | 6 / 385 | 14 / 992 |

Both revisions answered 5/5 correctly with adequate citation support for 4/5. Comprehension consumed 4308 input tokens per revision and 160 / 157 output tokens. Discovery and retention used no inference. All three measured p95 times increased. Repeat under controlled load before attributing this to code.

## Navigation and test migration

Chromium reached visible destination content on 11/11 routes with zero chat stream requests. From the submit click through two animation frames after destination content appeared, p50 was 158 ms and p95 was 326 ms. The routed app used isolated API fixtures, a fresh page per case and one worker. This measures rendering without live data latency.

Removed five unused Markdown templates, their loaders, surface preambles and the old forced-draft constants. The remaining editor formatter supplies task data. Interactive tool projections shorten descriptions while retaining structural validation constraints. The 47,180 character ceiling now covers the captured synthetic forced requests. The separate 500-token limit checks the permanent prompt against provider evidence.

Tests of retired paragraphs moved to effective request, scoped vocabulary, protocol context, actual event schema and parser assertions. The compiler preflight test now checks that a confirmation hold asks a question and withholds preview. Prefix checks cover 18 surface identifiers in both modes. The job boundary rejects substituted and duplicate system messages. The focused suite includes discovery extensions, task recovery and isolation, compiler feedback, native delivery and warmup. Live read-only cases cannot establish multi-turn scientific fidelity or exhaustive concurrent isolation. Those remain separate qualification needs.

## Reproduction

Use the candidate scripts in both clean worktrees. From each server directory with dependencies and registry available, run the same installed tsx with a local configuration. Keep logs outside Git.

```sh
umask 077
tsx "$CANDIDATE/server/scripts/qualify-interactive.mjs" "$CONFIG" > "$PRIVATE/$LABEL.chat"
CL_BENCH_CONFIG="$CONFIG" CL_BENCH_TSX="$(command -v tsx)" ../scripts/cl-benchmark run all --held-out
```

From the candidate server directory run the comparisons and prompt probe. The corpus runner exits nonzero on failed cases and still saves completed runs.

```sh
tsx scripts/compare-interactive.mjs "$PRIVATE/base.chat" "$PRIVATE/current.chat"
../scripts/cl-benchmark compare "$BASE_RUN" "$CURRENT_RUN"
node scripts/qualify-prompt.mjs "$CONFIG" computable-qwen4-35b
cd ../app
PLAYWRIGHT_BASE_URL=http://localhost:5223 node node_modules/@playwright/test/cli.js test chat-navigation --project=chromium --workers=1 -g 'without inference'
```
