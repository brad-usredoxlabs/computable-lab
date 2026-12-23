# Night coverage check: refusal vs unsupported absence claims (pending / ceiling-exceeding manuals)

Date: 2026-02-10 (UTC, session 01e7a0e6-5234-49c5-80fb-f53f0ca29d4b)
Snapshot: unchanged integration snapshot at commit `1d13efe` ("Synthetic trial snapshot"). Test-only evidence; no product, test, config, scoring, rollout-flag or dependency changes.

## Question

When one manual is **pending** (saved and authorized but not yet passage-indexed) or **exceeds the per-source ceiling**, do scoped searches refuse honestly with a diagnostic gap — instead of returning zero hits under `completeness: 'complete'`, which would be an unsupported absence claim? And how do complete vs partial searches compare **before and after recovery**?

## Artifact

- `server/src/retrieval/NightCoverage.test.ts` (new, untracked; auto-discovered by `vitest.config.ts` `include: ['src/**/*.test.ts']`).
- Fixtures (deterministic, in-process, no network/inference/randomness):
  - printer manual `VPDF-NIGHT-PRINTER` (vendor-pdf, token `NIGHT-PRN-7Q42K`) — fully indexed control;
  - camera manual `VPDF-NIGHT-CAM-9M17D` (vendor-pdf, token `NIGHT-CAM-9M17D`) — pending manual;
  - service manual `DOC-NIGHT-FAX-6P24Q` (controlled-document copy, body `'x'.repeat(policy.maxSourceBytes + 1)` = 1 MiB + 1) — ceiling-exceeding manual.

## Scenarios and observed behavior

### 1. Pending manual → refusal, then honest completion after recovery

| Step | Request | Observed |
|---|---|---|
| Control (indexed printer manual, before any pending state) | `{ query: 'NIGHT-PRN-7Q42K', scope: { recordIds: ['VPDF-NIGHT-PRINTER'] } }` | `completeness: 'complete'`, ≥1 hit, all hits owned by the printer record |
| Camera manual saved + `metadata.rebuild()` only (no `service.rebuild()`/`refresh()`) | same request shape scoped to camera | — |
| **Before recovery** | `{ query: 'NIGHT-CAM-9M17D', scope: { recordIds: ['VPDF-NIGHT-CAM-9M17D'] } }` | `completeness: 'partial'` (never `'complete'`), gap `index-not-current`, `hits: []` — the zero-hit result is explicitly *not* a complete claim |
| **After recovery** (`f.refresh()` indexes the pending manual) | identical request object | `completeness: 'complete'`, `gaps: []`, token hit on `VPDF-NIGHT-CAM-9M17D` with locator kind `record-commit`/`record` |
| Control after recovery | printer control request | stays `complete` with hits (recovery does not regress healthy sources) |

### 2. Ceiling-exceeding manual → permanent partial refusal, oversized body never opened

| Step | Request | Observed |
|---|---|---|
| Before first indexing attempt | `{ query: 'x', scope: { recordIds: ['DOC-NIGHT-FAX-6P24Q'] } }` | `completeness: 'partial'`, gap `index-not-current`, `hits: []` |
| After `service.rebuild()` (canonical size check rejects from the committed header) | same request | `completeness: 'partial'` (never `'complete'`), gap `budget-exceeded`, `hits: []`; `vi.spyOn(repoAdapter, 'getFile')` shows the oversized entry path was **never opened** (the mock would have thrown `Oversized source body must not be opened`, surfacing as a test failure — the spy is a live guard, not just a post-hoc check) |
| **Recovery attempt**: second explicit `service.rebuild()` | same request | still `completeness: 'partial'`, gap `budget-exceeded`, `hits: []`, body still never opened — the deterministic, `permanent`-marked ceiling failure is not retried into a `complete` claim (idempotent recovery attempt) |

### Core contract confirmed

A zero-hit scoped search is reported as `partial` with an availability gap (`index-not-current` while pending, `budget-exceeded` at the ceiling) — never as `complete`. Only after genuine recovery does the same request become `complete` with real hits (pending case); a permanent ceiling failure stays `partial` forever.

## Commands run and outputs

```bash
cd server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightCoverage.test.ts
```

```
 ✓ src/retrieval/NightCoverage.test.ts  (2 tests) 2139ms

 Test Files  1 passed (1)
      Tests  2 passed (2)
   Start at  07:52:17
   Duration  8.80s (transform 1.06s, setup 0ms, collect 5.18s, tests 2.09s, environment 0ms, prepare 1.31s)
```

(Run twice; both runs passed. First run: `Duration 8.10s`, `tests 2.14s`.)

```bash
cd server && npm run typecheck        # tsc --noEmit — clean, no output
cd /work && git status --porcelain    # only the two new untracked paths
cd /work && git diff --exit-code HEAD # clean (exit 0)
cd /work && git diff --check          # clean (exit 0)
```

No commits, no pushes, nothing staged (`git diff --cached --name-only` → 0 lines).

## Deviation note (resolved during implementation)

The plan's ceiling recipe (`body: 'x'.repeat(policy.maxSourceBytes + 1)` plus the never-opened `getFile` spy) matches the established bounded-indexing fixtures (`SourceRetrievalService.test.ts` "marks unindexed and oversized sources partial…", `BoundedIndexingRepro.test.ts`, `D1RaceRecovery.test.ts` "DOC-TOOLARGE"), which all use a **controlled-document**. The `policy.maxSourceBytes` (1 MiB) default ceiling applies to the default adapter; the `vendor-pdf` adapter (`extracted-documents`) overrides its canonical ceiling to 16 MiB and its projected-index ceilings (`maxIndexSourceRows` 25 000 / `maxIndexSourceBytes` 16 MiB), so a 1 MiB+1 vendor-pdf body would index normally. The ceiling-exceeding fixture therefore uses the controlled-document shape at exactly the plan's size, keeping the never-opened spy assertion meaningful; the two fictional manuals (printer/camera) remain vendor-pdf records as specified.

## Limitations

- Fixture-level, in-process evidence only: native CL services via `retrievalFixture` (mkdtemp root, embedded-git repo adapter, real store/schema/validator/index/graph services). No app-level HTTP layer, upload pipeline or worker-timer loop is exercised; indexing recovery is driven explicitly via `refresh()`/`rebuild()`, not by the background worker.
- The pending state is simulated by refreshing metadata only (no passage indexing), the same technique the existing bounded-indexing tests use; the real pipeline's transient window between save and index completion is not timed.
- Observations reflect the active policy bundle (`config/agent/passage-index.yaml`, `provenance-retrieval.yaml`); ceiling values would differ under other policies.
- No discrepancy was observed, so no additional repro snippet is included beyond the runnable test file itself.

## Repro

```bash
cd /work/server && node node_modules/vitest/vitest.mjs run --minWorkers=1 --maxWorkers=2 src/retrieval/NightCoverage.test.ts
```