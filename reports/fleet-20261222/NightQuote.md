# NightQuote — supplied-page comprehension validation with a deterministic local stub

**Scope:** test-only evidence on the unchanged integration snapshot. Two new
untracked files only: `server/src/retrieval/NightQuote.test.ts` (runnable
Vitest suite) and this report. No product code, existing tests, scoring,
rollout flags, or dependencies were modified. No commits, no external
services — the "model" is a loopback HTTP stub on `127.0.0.1` with an
ephemeral port.

## What is exercised

The suite drives the real product reader
`server/src/benchmark/comprehension.ts` (`comprehension()`) end-to-end:
config resolution, page envelope construction, the inference request, grading
via `grade()`/`replySchema` from `contract.ts`, and the additive
`suppliedPage` diagnostic. Patterns are copied from
`server/src/benchmark/suppliedPage.test.ts`, which remains untouched and
passing (13/13) as the behavioral oracle.

**Fixtures (disposable, fictional, small, deterministic):** a Dusk-9 printer
manual with two pages of conflicting printed facts (Rev 2 drum code
`DUSK-VIOLET-4` only on page 1; Rev 3 supersedes with `DUSK-INDIGO-7` and a
missing printed firmware-slot field), plus a short Aurora-Cam field note
(including an untrusted embedded instruction that must never be followed).
No fixture string overlaps the ferry corpus in `suppliedPage.test.ts`. All
model replies are frozen queued stub payloads; the product itself pins
`temperature: 0`, asserted from the captured request body. The decoder is
mocked via `vi.hoisted` + `vi.mock('../benchmark/documents.js', …)` so pages
are exact; the mock intercepts the reader's transitive `./documents.js`
import by resolved module ID (verified working — see Observations).

## Coverage and assertions

Each case runs as a single-case suite so queued stub replies map 1:1.

1. **Unsupported answers**
   - Absence case (missing printed firmware-slot field), stub claims
     `answer: 'slot 3', quote: 'Firmware slot'` → asserts
     `unsupported: true`, `correct: false`, `cited: false`, `pass: false`,
     `referencePresent: true`, and diagnostic
     `{ correctPage: true, literalSupport: true, answerSupported: false,
     abstention: 'incorrect' }`; exactly one inference request.
   - Contrasting correct abstention (`null`/`null` on the same case) →
     `pass: true`, `unsupported: false`,
     `abstention: 'correct'`, `answerSupported: true`.
2. **Quote copied from another page**
   - Case supplies page 2 while the frozen evidence string exists only on
     page 1. Parses the captured request body: the user-message envelope
     contains exactly page 2 (`sent.page === PRINTER_PAGE_2`), does not
     contain the page-1 string, and carries the case question; request pins
     `temperature: 0`. Reader behavior: `correct: true`, `cited: false`,
     `pass: false`, `unsupported: true`, `referencePresent: false`, and
     diagnostic `{ correctPage: false, literalSupport: true,
     answerSupported: true, abstention: 'not-applicable' }` — the literal
     page-2 quote does not rescue `correctPage` and there is no page-1
     fallback.
3. **Malformed replies**
   - Non-JSON content (`'{not json'`) → `error` matches
     `/invalid model response/`, no `answer`, no `correct`, no `suppliedPage`,
     one request.
   - Schema-invalid payloads (extra field, wrong answer type, missing quote,
     missing answer) → same invalid-response failure per payload, each with
     exactly one request (no retries), no fabricated grade, no diagnostic.
   - Non-2xx (503) → `error` matches `/inference HTTP 503/`, no grade fields,
     one request.
   - Empty `choices` envelope at HTTP 200 → `/invalid model response/` and
     explicitly not an HTTP-stage error.
   - Reader failure path (camera document, nonexistent page 3) →
     `error === 'missing or oversized page'`, **zero** inference requests, no
     diagnostic.

## Commands run and actual results

Run from `/work` unless noted.

| Command | Result |
| --- | --- |
| `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightQuote.test.ts` | **PASS — 8/8 tests** (after one fix to a test-side assertion; see Discrepancies) |
| `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/benchmark/suppliedPage.test.ts` | PASS — 13/13 baseline oracle, unmodified |
| `cd server && npx tsc --noEmit` | PASS — exit 0, no output |
| `test -s NightQuote.md && git diff --exit-code HEAD && git diff --check` | PASS — report non-empty, zero tracked-file modifications, no whitespace errors |

Observed run output (final green run):

```
 ✓ src/retrieval/NightQuote.test.ts  (8 tests) 149ms
 Test Files  1 passed (1)
      Tests  8 passed (8)
```

## Discrepancies and minimal repro

No product discrepancies were found: the reader behaved exactly as the frozen
oracle describes for every covered path.

One **test-side** defect was found and fixed during development (no expectation
fudging — the underlying per-payload assertions were always correct):

- The schema-invalid-payload loop asserted `stub.requests` had length 4 after
  the loop, but `resetStub()` clears the capture list per iteration, so the
  final observed length was 1. Fix: assert `toHaveLength(1)` inside the loop
  (one request per payload, no retries). Repro of the original failure:
  `cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightQuote.test.ts`
  against the pre-fix file failed with
  `expected [ Array(1) ] to have a length of 4 but got 1`.

## Limitations

- The cross-directory `vi.mock('../benchmark/documents.js', …)` relies on
  Vitest intercepting the comprehension reader's `./documents.js` import by
  resolved module ID. It works here (all page-envelope assertions pass); if a
  future Vitest change breaks interception, the fallback is `vi.doMock` before
  the dynamic import rather than moving files.
- The suite proves reader behavior with a stubbed model; real decoding,
  source-hash identity, and live-model semantics are out of scope (proven
  elsewhere, e.g. `decoderIdentity.test.ts`).
- Coverage is per the acceptance brief only: unsupported answers, other-page
  evidence, malformed replies, one zero-request reader-failure path. Reader
  paths such as oversized pages and decoder/hash failures are intentionally
  not re-covered (already covered by `suppliedPage.test.ts`).
- `npm run check:journey-installation` was not run: no declarations changed.

## Changed files

- `server/src/retrieval/NightQuote.test.ts` — new, untracked, test-only.
- `NightQuote.md` — new, untracked, this report.