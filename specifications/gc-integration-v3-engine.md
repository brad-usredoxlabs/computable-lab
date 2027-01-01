# GC integration engine v3 — drift-aware baseline and noise-relative detection

**Date:** 2026-11-22
**Status:** proposed (design only; v1/v2 remain the shipping engines and stay frozen)
**Read with:** `gc-fid-workflow-simplification.md`, `gc-peak-group.md`, `computable-lab-principles.md` (§5, §9)

---

## 1. The failure this fixes

Long GC-FID runs drift: the baseline rises (column bleed, detector drift, late-eluting matrix). Two
consequences the current engines handle badly:

1. **Drift reads as signal.** With a low minimum peak area (needed to find a faint minor constituent),
   the rising floor clears the threshold everywhere and the tail of the run fills with "peaks".
2. **One threshold cannot serve the whole run.** A value chosen for the flat early region is far too
   sensitive in the drifted tail; a value safe for the tail hides 11:0 at the front.

The immediate, data-only mitigation already ships: **per-window settings** declared as timed events
(`slope_sensitivity`, `peak_width_s`, `area_reject_pa_min`, `height_reject_pa`), applied from that event
until the next, plus a **drift readout** (residual median and local noise per time band) so the scientist
can see *where* the floor is rising. Measured on `20201025-RESTEK-H-COUNTRYSIDE.D`: with the run-level
threshold at 0, 78 peaks are found after 40 min; a region from 40 min with 1 / 5 / 20 pA·min yields
30 / 4 / 0. That is a declaration, not an algorithm change.

v3 makes the *engine* drift-aware so the scientist does not have to hand-tune every region.

---

## 2. Scope and compatibility

- v3 is a **new engine version** (`ENG-PEAKINTEG-3`, `peak_integration_v3.py`), selected by a new recipe.
  v1 and v2 keep their exact semantics for accepted runs and for reproducibility of frozen methods.
- No change to the peak-table CONTRACT (§A1 columns, units, declared-null reason codes). v3 adds
  diagnostics; it does not change what a row means.
- The artifact remains immutable; the recipe/revision pins the engine, so a v3 run is reproducible on
  its own terms.

---

## 3. Declared parameters (new; all optional, absent = v2 behaviour)

| Parameter | Type | Meaning |
|---|---|---|
| `baseline_mode` | enum: `rolling_min` (default, = today) \| `anchored` \| `robust_drift` | how the baseline is estimated |
| `baseline_band_min` | number > 0 | robustness band (minutes) for `robust_drift`; the scale over which drift is tracked |
| `baseline_percentile` | number in [0,1] | quantile used as the floor inside each band (default 0.10) |
| `baseline_anchors` | array of `{at_min}` | declared baseline anchor points (`anchored` mode only); a piecewise-linear baseline is built through them |
| `threshold_mode` | enum: `absolute` (default) \| `noise_relative` | how reject thresholds are interpreted |
| `noise_sigma_multiple` | number > 0 | with `noise_relative`: minimum area/height = `k × local σ` |
| `width_model` | enum: `fixed` (default) \| `rt_scaled` | expected peak width |
| `width_rt_slope_s_per_min` | number ≥ 0 | with `rt_scaled`: expected width grows linearly with retention time |

Rules: `anchored` requires `baseline_anchors` (≥2, sorted, inside the trace) — missing anchors is a NAMED
failure. `noise_relative` ignores the absolute reject values **and says so** in the artifact's
`effective_parameters` (no silent substitution). Unknown *combinations* (e.g. `anchored` +
`noise_sigma_multiple` without `threshold_mode`) are refused, never guessed.

---

## 4. Algorithms

### 4.1 `robust_drift` baseline
1. Partition the trace into bands of `baseline_band_min`.
2. In each band take the `baseline_percentile` quantile of the (band-local) signal — robust to a tall peak
   occupying a small fraction of the band.
3. Smooth the band levels with a monotone-safe interpolation (no overshoot below later peaks), producing a
   **continuous** baseline.
4. Report the band levels in diagnostics (see §5).

Analytes bias the estimate only if they occupy more than `1 − percentile` of a band; that is declared, and
the `anchored` mode exists for cases where it is not acceptable.

### 4.2 `anchored` baseline
1. Build a piecewise-linear baseline through the declared anchors (declared by the scientist, or accepted
   from a suggestion).
2. Within each anchor interval, apply the same vertical-drop refinement the current engine uses, so peaks
   between anchors still get an honest floor.
3. Anchors are part of the pinned parameters; the artifact records them, so a reader can see exactly which
   points defined the baseline.

### 4.3 Noise-relative thresholds (`noise_relative`)
1. Compute the residual `signal − baseline`.
2. Estimate **local** noise per band: `σ = 1.4826 × MAD(residual)` over samples outside detected windows.
3. A candidate peak must exceed `noise_sigma_multiple × σ_local` in **height** and its integrated area must
   exceed `k × σ_local × expected_width` (a threshold in pA·min derived from the same σ, not an independent
   magic number).
4. Rejections are counted and reported with their reason (`BELOW_LOCAL_NOISE`), never silently dropped.

### 4.4 RT-scaled expected width (`width_model: rt_scaled`)
`expected_width_s(rt) = width_at_t0_s + width_rt_slope_s_per_min × rt`. `width_at_t0_s` is the existing
`peak_width_s`. Used for the minimum inter-peak distance and the width gate (§A3.4), so the late region is
not over-segmented by a width tuned for the front.

---

## 5. Diagnostics (added to the artifact and the preview)

`diagnostics.drift` already ships per band: `startMin`, `endMin`, `medianResidualPa`, `noisePa`. v3 adds:

- `baselineMode`, `anchorsUsed` (echo of declared anchors), `bandLevelsPa`;
- `thresholdMode`, and per band `localSigmaPa`, `effectiveMinAreaPaMin`, `effectiveMinHeightPa`;
- `rejections`: `{ belowLocalNoise, belowAbsoluteArea, belowAbsoluteHeight, widthGate }`;
- `widthModel`: `{ mode, at0S, slopeSPerMin }`.

Every value in the diagnostics is derived from declared parameters and measured data; none is inferred
from a filename, a library order or a previous run.

---

## 6. Invariants that must survive

1. **Determinism**: same inputs → byte-identical digest/table (existing bait #11 discipline).
2. **No silent defaults**: absent parameter → v2 behaviour *and* the artifact says which mode ran.
3. **Declared-null discipline** (§A1) is unchanged: a saturated peak keeps RT+height, loses area/width.
4. **Areas additivity**: a declared split of a window still sums to the unsplit area.
5. **No invented anchors**: `anchored` only uses declared anchors; a missing anchor is a named refusal.
6. **Reproducibility**: a run pins engine + parameters; selecting a saved run never re-runs an engine.

---

## 7. Acceptance tests

| Test | Assertion |
|---|---|
| V3-1 drift fixture | a synthetic linear drift (10→60 pA over 60 min) with 6 small peaks on top: `robust_drift` finds all 6; `rolling_min` at the same absolute threshold finds >12 (spurious tail) |
| V3-2 noise-relative | same fixture with `noise_relative` and `k=5`: exactly the 6 peaks; a peak at 4σ is rejected with `BELOW_LOCAL_NOISE` |
| V3-3 anchored | three declared anchors on a drifting run: baseline equals the declared segments within 1%; a 4th under-peak anchor changes the local floor as declared |
| V3-4 anchors missing | `baseline_mode: anchored` with no anchors → `BASELINE_ANCHORS_MISSING` |
| V3-5 RT width | late broad peak (σ 0.12 min at 55 min) is not split when `width_model: rt_scaled`; is split with `fixed` at 12 s |
| V3-6 compatibility | the v2 fixture corpus produces byte-identical results under v2, and v3 with all new params absent equals v2 exactly |
| V3-7 regional + engine | a declared late-region `area_reject_pa_min` composes with `robust_drift` (both applied; `effective_parameters` echoes both) |

Each test declares its own parameters; no test relies on a module default.

---

## 8. Migration

1. Ship `peak_integration_v3.py` + `config/analysis/gc-integration-v3.yaml` + engine record
   `ENG-PEAKINTEG-3` (same capability declarations as v2 until v3 proves them).
2. The review board offers v3 as the **default recipe for new standards**, with v2 listed as a saved,
   selectable engine for reproducing older work.
3. Existing runs keep their pinned recipe; nothing is retro-upgraded.
4. Only after V3-1…V3-7 pass on the real standard **and** the Restek/Kerrygold pair does the default flip.

---

## 9. Non-goals

- No deconvolution; a co-eluting pair stays a group (`gc-peak-group.md`), not two peaks.
- No automatic anchors inferred from peak shoulders without a declared rule.
- No calibration or quantification changes: thresholds decide *which peaks exist*, not how much they are.
