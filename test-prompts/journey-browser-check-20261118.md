# Journey browser verification, November 18

Follow-up: the real A58941 case and run conversation continuity subsequently passed. See [Prompt 1b end-to-end verification](prompt-1b-end-to-end-20261118.md). The observations below describe the earlier partial drive.

This receipt covers the first labware detour slice on branch `journey/creation-recovery`, including corrections found while driving Chromium against the real app and API. The complete architecture plan and remaining corpus journeys are still pending.

## Environment

- Source worktree `/home/brad/Projects/computable-lab-journeys`, following commit `4fdec7148`.
- Private app `http://127.0.0.1:5394`, API `http://127.0.0.1:3294`, Chromium CDP on localhost port 9225.
- Disposable copy of preview data and private Git storage under `/home/brad/.local/state/computable-journey-browser-u7d_9gom`.
- Chromium 155 with Playwright. The configured model was `deepseek/deepseek-v4.1-flash-1017` through OpenRouter. Initial requests used live inference. Successful returns folded deterministically without another inference call.
- Screenshots, SSE responses and record envelopes are in that state directory's `evidence/` folder. Its `config.yaml` contains credentials and must stay private.

## Browser results

| Case | Observed result |
| --- | --- |
| Exact generic prompt, “Place a 96-well plate on the deck.” | Proposal, Apply and reload passed. Read-back linked one instance to `lbw-def-generic-96-well-plate`, with 8×12 addressing. Run `RUN-2026-11-18-run-r0we`, graph `EVG-mwly3jgq-yvsb`. |
| Exact A58941 corpus prompt | Created the definition and vendor product, using the manufacturer's stated 16×24 array and selected BAO:0000515 anchor. Name, URL, manual fields and anchor survived reload. Both creates recovered after the browser deliberately dropped their successful POST responses. |
| A58941 geometry prerequisite | The manufacturer page supplied no capacity and extraction returned no proposals. Capacity stayed absent. Placement remains blocked until a verified value is supplied. The geometry precheck now leaves the original question unanswered and retryable, issuing no assist request. This negative behavior was reproduced with the synthetic case below. |
| Synthetic 384-well product, incomplete definition | A missing capacity produced a visible error, zero answer requests, an enabled retry button and a working link back to the saved creation attempt. After completing its explicitly stated test capacity and reviewing the new revision, the same attempt could resume. |
| Complete synthetic 384-well product after API restart | Original prompt and creation identity survived return. Resume produced exactly one vessel and one event for separate Apply. Apply and cold reload passed. Record assertions verified 16×24 addressing and the graph → instance → definition and instance → vendor-product → definition links. The saved event points at that exact placed vessel and carries `labwareType: definition`. |

The complete synthetic request was:

> Place a synthetic Browser Recovery Final 384 Test Plate on the deck. This is a fictional vendor product used only for browser testing. Its test definition has 16 rows, 24 columns and 100 uL maximum well volume.

Its records are:

- Run `RUN-2026-11-18-run-vjx0`
- Graph `EVG-8d9a5c66-72d8-50d0-a734-cc85969aa040`
- Placed vessel `lbw-placed-8d9a5c66-72d8-50d0-a734-cc85969aa040`
- Instance `LAB-INST-8D9A5C6672D850D0A734CC85969AA040`
- Definition `LW-8D9A5C6672D850D0A734CC85969AA040`
- Product `VPR-8D9A5C6672D850D0A734CC85969AA040`, vendor Browser Fixture, catalog BR-384-FINAL

The synthetic capacity is test data. It is not an A58941 specification. The authoritative product page used for the real case was https://www.thermofisher.com/order/catalog/product/A58941.

## Corrections from this drive

- A list-valued vocabulary domain now produces the appropriate typed labware clarification. A compiler-confirmed missing labware exposes the creation door.
- A model `create_record` response with explicit placement now parks the bounded placement through the existing compiler and checkpoint path.
- Transcript append/clear writes serialize through the existing kernel file lock. A regression with simultaneous appends through separate store instances retains every message.
- Conversation loading disables Send and prevents direct callbacks from starting a turn before its durable identity and transcript have restored.
- Returned definitions are checked for renderable geometry before the original clarification is consumed.
- Preview and persistence bind returned placement events through the same function. This fixes the browser-observed case where the deck showed 384 wells but chat Apply persisted a generic 96-well event placeholder without the vessel ID.

## Validation and remaining work

The final focused server run passed 58 tests in 8 files. The final focused app run passed 179 tests in 22 files. Logs are `/tmp/cl-browser-server-checked.log` and `/tmp/cl-browser-app-checked.log`. Typechecks retain the baseline 6 server and 10 app errors, with no new diagnostics.

A broader shorthand run reproduced 7 failures in 4 files on both this branch and the original integration checkout. The provisional-scope tests were updated to assert the new loading gate and use a bounded failure response rather than an empty successful reply that also generates a persisted system message.

One existing UI limitation remains visible after the first graph save. The chat switches from the unsaved scope to the graph scope, showing the accepted-result summary instead of the earlier transcript. The earlier thread persists in its original scope. Stable conversation access across this scope change needs a separate correction.

This drive does not claim the real A58941 placement has passed, or that DMEM alternatives, the remaining corpus, sequence/alignment or readout-scoped plate roles are complete. Cross-process checkpoint and stale-input tests from the earlier slice remain separate from these live browser observations.
