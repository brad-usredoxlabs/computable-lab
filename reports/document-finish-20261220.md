# Document ingestion engineering review · 20 December 2026

Branch `document-finish` starts at integration main `15c87cb4b`. The verified source is `420edc462`. Use the existing worktree at `~/Projects/computable-lab-document-finish` for review. Keep the integration checkout as the single deployment source. The separate main revision `f87033cc1` and the other session's in-progress changes were left alone. Recheck the combined revision before any promotion. No deployment, rollout switch, private corpus run, user data migration or model change was performed.

## Evidence and reproduction

Synthetic runs only, Node 26.13.1, existing linked dependencies. The original handoff and four checksum-verified candidates are under `~/Projects/qwen4-pi-fleet/reports/2026-12-20-document-fleet`. Local evidence is in the worktree's ignored `var/document-finish-20261220/`. It includes the Chromium trace and laptop screenshots in `browser/`, intake observations, sample and scale observations and test summaries. The code and this report can travel with Git. Browser outputs and logs stay local.

Run from this worktree with a disposable local environment. The browser script uses a loopback Vite server, synthetic route responses and an isolated browser context. The PDF test uses Node TypeScript support and Poppler. The DOCX probes use Python 3 to make minimal OOXML archives.

```bash
cd server
node node_modules/typescript/bin/tsc --noEmit --pretty false
node node_modules/vitest/vitest.mjs run --no-cache --minWorkers=1 --maxWorkers=2 src/retrieval src/benchmark src/ingestion/documentIntake.test.ts
node node_modules/vitest/vitest.mjs run --no-cache --minWorkers=1 --maxWorkers=2 src/benchmark --sequence.shuffle --sequence.seed=12345
node node_modules/vitest/vitest.mjs run --no-cache --minWorkers=1 --maxWorkers=1 src/api/routes/protocol-source-workbench.test.ts src/agent-runtime/SourceNativeDiscussion.test.ts
cd ../app
npm run typecheck
node_modules/.bin/vitest run --no-cache --minWorkers=1 --maxWorkers=2 src/ingestion
READER_EVIDENCE="$(mktemp -d)" node overnight-reader.mjs
```

Both typechecks passed. The integrated server run passed 143 of 144 collected tests in 163.77 s. The one conditional worker is launched by the seven passing persistence scenarios. The shuffled benchmark run passed 37 tests including the performance probes. The separate native routes and discussion run passed 11 tests. App ingestion passed 210 tests in 28 files. The shuffled run repeats coverage. A qualification test exceeded its 90 s limit in one early concurrent run. It passed without a timeout change in the final run in 75.52 s. Shared-machine timings vary.

## D1 · Index publication

`dffed1988` and `420edc462`. Reproduced 59 passes and three failures before repairs. The publication transaction takes the SQLite write lock before checking ownership and completeness. Each staged write also checks ownership under lock. Failed registration leaves the existing pointer and job intact. The worker retries without manual enqueue. Both ready-to-failed and failed-to-ready transitions invalidate cursors. Replaying the same immutable manifest in the same state preserves them. An extra two-connection test exposed startup cleanup erasing a live writer. Connection identities now include the local PID and unique writer ID. Startup reaps dead and legacy owners, close discards its own work, and retry supersedes abandoned staging for the same key. This assumes a local SQLite store and shared PID namespace. PID reuse can delay cleanup.

The batch limits remain 500 rows and 1 MiB of serialized citations. The policy adds per-source limits of 25,000 rows and 4 MiB of projected text. Oversized coverage stays partial. An isolated rebuild after reopening with a 137-row limit took 81.88 ms, produced 1,001 live and 1,001 FTS rows with zero staged rows, and found the final marker on page 1,002. The largest batch held 137 rows and 163,304 bytes. Peak process RSS was 274,100 KiB including the harness. The source payload is still read into memory. Atomic publication holds a writer lock for the complete bounded source even though transfer allocations are paged.

Recovery uses normal worker reconciliation or explicit service rebuild. A changed policy invalidates current pointers for re-projection and retains history. A tokenizer change rebuilds derived text indexes. Correct the input or policy before retrying permanent ceiling failures. Preserve the store and original revision history.

## D2 · Candidate selection

`d1f554f5b` and `89ab1956a`. The fleet version scored every match. The integrated ranker takes up to three windows of 501 authorized rows each, from the front, back and literal phrase index. The latter uses a lowercased trigram FTS projection, intersected with the original FTS predicate. Always rank the retained union with the existing per-row weights. The projection-generated citation ID includes the manifest key, so no service deduplication change was justified. Service tests inspect actual row order. The original candidate's tests for Unicode, private additions, revoked access and both search paths are retained.

The handoff scripts were run as temporary tests in separate base and candidate copies. Times are milliseconds for the positive query at the index boundary. Each sample includes a separate negative. All negatives passed and all overflowing positives were marked partial.

| Matching rows and order | Runs | Main top 1 | Final top 1 | Main p95 | Final p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 502, strong last | 30 | 0 | 30 | 9.53 | 7.29 |
| 502, strong first | 30 | 30 | 30 | 7.02 | 8.70 |
| 50,001, strong last | 10 | 0 | 10 | 40.28 | 32.04 |

Nearest-rank p95 for ten runs is the maximum. A separate quieter run measured 12.54 ms maximum. An intermediate query plan took up to 27.53 s before the literal table was made the outer loop. The first-order sample shows a latency regression. This remains a synthetic comparison.

After reopen with 37-row windows, the middle document was outside both end windows. Four phrases repeated ten times scored 40/40 distinct-document top 1, top 3 and correct evidence page within three passages. Negatives were 40/40, positive partial rate 40/40, p95 0.66 ms. All three tables contained 297 rows. Candidate materialization is bounded. SQLite posting-list traversal and ACL filtering still depend on corpus shape. Short or unquoted terms and very common literal matches can miss middle results under overflow. The extra index adds disk and write cost. Heading, continuity and repetitive header weighting remain unevaluated experiments. No new weights were adopted.

## C1 · Supplied pages

`75a2b1793`. Normal and shuffled benchmark runs passed 34/34 before adding P1. The additive version 1 diagnostic reports reference presence, literal quotation, answer correctness and abstention separately. A null quote on a missing-field case satisfies the expected no-quote contract. Incorrect non-null answers to answerable questions record abstention as not applicable, including the genuine-quote counterexample. This differs from the proposed tests that conflated wrong answers with incorrect abstentions. A correct answer can coexist with the wrong page. Legacy grading and pass thresholds remain unchanged. Reader errors propagate before inference. HTTP and malformed-response failures get no invented grade. The real decoder spy checks one invocation for two cases and replies reset per test. Diagnostic semantics still need reviewer approval before use as a scoring contract.

## R1 · Persistence

`74b828b30`. All seven parent scenarios passed. Access snapshots bracket reads. Exact 404 historical denials, saved citations, revisions, pins, independent reopen, cross-owner replay, revocation and deletion are exercised. The minting owner gains another document. A control hides only that new membership in the same commit and scoped query, proves the cursor works, then restores actual visibility. Removing the membership field from cursor context broke this replay. Injecting a canonical write between snapshots independently failed the no-write assertion. Both mutations ran only in a temporary copy. No storage changes were needed.

## P1 · Intake comparison

`039c4158f`. The real PDF intake, native source validation, semantic pass, disposable record store and reopen are exercised. The transport returns deterministic fixture responses. A uses full responses, B changes requested inference settings, C expands compact references before the two native passes, and D supplies both interpretations from one mock response. D still runs native semantic guards. The inputs are one identical two-page synthetic ferry PDF in order ABCDDCBA. Values below are medians in ms for two runs per variant. Preview measures stored bytes being available. First chunk and supported result are cumulative from intake. Validation measures candidate schema time and is included in supported result. Draft includes semantic processing and storage. Reopen uses a new store instance in the same process. A includes cold initialization.

| Variant | Preview | Decode | First chunk | Supported | Validation | Candidate persistence | Draft | Reopen | Response bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 0.23 | 49.16 | 50.72 | 68.16 | 17.09 | 130.27 | 171.03 | 102.48 | 1644 |
| B | 0.09 | 3.86 | 4.50 | 4.62 | 0.04 | 131.00 | 163.55 | 96.30 | 1644 |
| C | 0.20 | 4.15 | 4.88 | 5.00 | 0.04 | 126.51 | 165.76 | 103.06 | 400 |
| D | 0.10 | 4.75 | 5.41 | 5.53 | 0.03 | 119.09 | 164.82 | 99.03 | 410 |

The separate repair case discarded a two-byte invalid response and required one retry. Queue delay, model time to first token, generated and discarded tokens, throughput and inference quality remain unmeasured. No speedup or replacement path is qualified. Separate DOCX paragraph and table probes both returned DOCX_TOOL_MISSING. The configured reader requires Pandoc and its present output is flat text. Structural locators, model-backed compact interpretation, focused fallback, authorized derived-cache reuse and model comparisons remain open.

## U1 · Reader

`90af7d3a7`. Chromium at 1366 × 768 exercised the actual workbench with journey configuration, real client and synthetic routes. A local PDF page rendered while the POST was held. The browser checked duplicate upload, stopping the wait, preserving a new edit against a late response, reload, keyboard selection, partial coverage, complete-text negative, retry, resume and access loss on focus. PDF.js rendered the exact second page alongside the selected text. Stopping a wait does not retract an already submitted backend operation. Search is local to the authorized extracted pages with a 20-page display limit. The standalone browser fixture excludes shell, chat, history and drafting components. Separate native tests cover authorization, injected mutations, explicit acceptance, validation and pinned attachment. Live chat and control parity, real backend browser behavior and human acceptance are unverified.

## Fleet and release boundary

The six earlier Mistral-led attempts ended blocked. Their elapsed seconds and repair counts were D1 3355/2, D2 3653/0, C1 1802/0, R1 6291/1, P1 1483/0 and U1 2255/0. D2 needed review redelivery. C1 had no completed review in its result. P1 and U1 stopped during writing. No earlier fleet approval carried forward.

Appliance-2's previous boot ended without a clear shutdown cause. Later health checks returned 200, including one from Thunderbeast, and uptime reached 50 minutes. The authenticated gateway listed the coder but both bounded synthetic tool-call probes returned no bytes within 22 and 24 seconds. A later gateway snapshot showed one of one coder slots active. No job was killed, restored or relaunched. There is no successful new fleet execution or independent fleet sign-off. Check slot ownership and upstream completion before dispatching a new sandbox from the reviewed revision. Do not restart the old control-copy series.

Engineering checks do not authorize release. Keep the current path until private qualification, performance and access review, and human acceptance are separately approved.
