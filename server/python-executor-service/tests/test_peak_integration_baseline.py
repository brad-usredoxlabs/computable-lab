"""Ground-truth tests for the declared baseline-estimation module
(``peak_integration_baseline``) and its single-path corrected integration.

Every fixture below is synthetic analytic truth (declared constants in this
file), and every numerical tolerance is DERIVED from the fixture's known
area, sample spacing and declared noise — never magic numbers. The method
registry, parameters, bounds and the library pin are data
(config/analysis/gc-baseline-methods.yaml); these tests also assert the
module refuses anything the registry does not declare.

Failure-class coverage: flat trace, short segment, non-finite input,
negative residuals, non-convergence, all-off masks, unknown method,
out-of-bounds parameters and library pin mismatch. Every failure returns a
NAMED diagnostic and leaves the sample's current integration untouched (the
corrected integration is simply never produced; the historical engines are
not modified — their exact replay is covered by test_peak_integration*.py).
"""
from __future__ import annotations

import math
import os
import random
import sys
import unittest
from unittest import mock

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(_HERE), "src"))

from computable_lab_analysis import peak_integration_baseline as pb  # noqa: E402
from computable_lab_analysis.ctx import Context  # noqa: E402

# Environment gate, announced not silent (same honesty rule as T1-13b):
# these tests need the pinned analysis libraries (pybaselines==1.2.1 + its
# numpy, and the pinned registry parser pyyaml) in THIS interpreter. The
# acceptance interpreter (python3 with the pinned libraries) runs every test
# below; an interpreter without them announces the skip and the stdlib-only
# gate stays green. Nothing here fabricates a pass.
try:
    import numpy  # noqa: F401
    import pybaselines  # noqa: F401
    import yaml  # noqa: F401
    _BASELINE_LIBS_REASON = ""
except ImportError as _exc:  # pragma: no cover - environment-dependent
    _BASELINE_LIBS_REASON = (
        "pinned baseline libraries are unavailable in this interpreter "
        f"({type(_exc).__name__}: {_exc}); run with the interpreter that "
        "provides pybaselines==1.2.1, pyyaml==6.0.4 and numpy"
    )
_requires_baseline_libs = unittest.skipUnless(
    not _BASELINE_LIBS_REASON, _BASELINE_LIBS_REASON
)

# ---------------------------------------------------------------------------
# Fixture ground truth — declared constants; tolerances derive from these.
# ---------------------------------------------------------------------------
DT_MIN = 0.05                      # native sample spacing (min)
T0_MIN, T_END_MIN = 0.0, 40.0      # acquisition window
BASELINE_0_PA = 100.0              # baseline at t0
DRIFT_PA_PER_MIN = 4.0             # late rising baseline slope
DRIFT_SPAN_PA = DRIFT_PA_PER_MIN * (T_END_MIN - T0_MIN)   # 160 pA total rise
PLANTED_RT_MIN = 20.0              # narrow peak on the rise
PLANTED_SIGMA_MIN = 0.15           # 3 samples at native spacing
PLANTED_AREA_PA_MIN = 800.0        # known planted area
PLANTED_HEIGHT_PA = PLANTED_AREA_PA_MIN / (PLANTED_SIGMA_MIN * math.sqrt(2 * math.pi))
BROAD_RT_MIN = 30.0                # broad unresolved feature (NOT an identity)
BROAD_SIGMA_MIN = 2.5
BROAD_AREA_PA_MIN = 1500.0
BROAD_HEIGHT_PA = BROAD_AREA_PA_MIN / (BROAD_SIGMA_MIN * math.sqrt(2 * math.pi))
NOISE_PA = 2.0                     # declared deterministic noise amplitude
# Tolerances derived from the fixture declarations:
#  - drift attenuation: the estimate must track the declared ramp within
#    5% of the declared drift span (8 pA), measured as the median absolute
#    deviation of (estimate − true baseline) away from features;
#  - planted-peak area: the GC-1 pinned 10% area tolerance on a known 800
#    pA·min area; retention within one native sample spacing (0.05 min);
#  - broad-feature removal: the estimate must remove at least half of the
#    declared broad feature area under the feature window (sensitivity is
#    REPORTED per method; no identification is implied).
DRIFT_TOLERANCE_PA = 0.05 * DRIFT_SPAN_PA
PLANTED_AREA_TOLERANCE_FRAC = 0.10
PLANTED_RT_TOLERANCE_MIN = DT_MIN
BROAD_WINDOW_MIN = (BROAD_RT_MIN - 2.5 * BROAD_SIGMA_MIN, BROAD_RT_MIN + 2.5 * BROAD_SIGMA_MIN)



def _true_baseline(t: float) -> float:
    return BASELINE_0_PA + DRIFT_PA_PER_MIN * t


def _gaussian(t: float, rt: float, sigma: float, area: float) -> float:
    return area / (sigma * math.sqrt(2 * math.pi)) * math.exp(-0.5 * ((t - rt) / sigma) ** 2)


def egg_like_trace(with_planted: bool = True, with_broad: bool = True):
    rng = random.Random(20240315)  # declared seed — deterministic fixture
    n = int(round((T_END_MIN - T0_MIN) / DT_MIN)) + 1
    axis, values = [], []
    for i in range(n):
        t = T0_MIN + i * DT_MIN
        v = _true_baseline(t) + rng.uniform(-NOISE_PA, NOISE_PA)
        if with_planted:
            v += _gaussian(t, PLANTED_RT_MIN, PLANTED_SIGMA_MIN, PLANTED_AREA_PA_MIN)
        if with_broad:
            v += _gaussian(t, BROAD_RT_MIN, BROAD_SIGMA_MIN, BROAD_AREA_PA_MIN)
        axis.append(t)
        values.append(v)
    return axis, values


def _base_params(**over) -> dict:
    p = {
        "baseline_correction": "vertical_drop",
        "baseline_window_s": 12.0,
        "peak_width_s": 12.0,
        "slope_sensitivity": 0.001,
        "min_width_factor": 0.2,
        "max_width_factor": 3.0,
        "saturated_top_fraction_of_max": 0.005,
        "saturated_min_plateau_points": 50,
        "backend": "stdlib",
    }
    p.update(over)
    return p


def _area_within(values, axis, lo, hi):
    total = 0.0
    for i in range(len(axis) - 1):
        if lo <= axis[i] <= hi or lo <= axis[i + 1] <= hi:
            total += 0.5 * (values[i] + values[i + 1]) * (axis[i + 1] - axis[i])
    return total


@_requires_baseline_libs
class TestBaselineRegistry(unittest.TestCase):
    def test_registry_declares_four_methods_and_pin(self):
        registry = pb.load_registry()
        self.assertEqual(sorted(registry["methods"]),
                         ["arpls", "asls", "rolling-ball", "snip"])
        self.assertEqual(registry["library"]["name"], "pybaselines")
        self.assertTrue(registry["library"]["pin"])

    def test_unknown_method_is_a_named_failure(self):
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(*egg_like_trace(), "magic-estimator")
        self.assertEqual(cm.exception.code, "UNKNOWN_METHOD")

    def test_undeclared_parameter_is_rejected(self):
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(*egg_like_trace(), "arpls", {"lam": 1.0e5, "frobnicate": 3})
        self.assertEqual(cm.exception.code, "PARAM_INVALID")

    def test_out_of_bounds_parameter_is_rejected(self):
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(*egg_like_trace(), "arpls", {"lam": -1.0})
        self.assertEqual(cm.exception.code, "PARAM_OUT_OF_BOUNDS")

    def test_library_pin_mismatch_is_refused(self):
        registry = pb.load_registry()
        registry["library"] = {**registry["library"], "pin": "0.0.0-not-installed"}
        with self.assertRaises(pb.BaselineError) as cm:
            pb.probe_libraries(registry)
        self.assertEqual(cm.exception.code, "LIBRARY_PIN_MISMATCH")


@_requires_baseline_libs
class TestFailureClasses(unittest.TestCase):
    def test_short_segment(self):
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline([0.0, 0.1, 0.2], [1.0, 2.0, 3.0], "arpls")
        self.assertEqual(cm.exception.code, "SHORT_SIGNAL")

    def test_non_finite_input(self):
        axis, values = egg_like_trace()
        values[100] = float("nan")
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(axis, values, "arpls")
        self.assertEqual(cm.exception.code, "NON_FINITE_INPUT")

    def test_flat_trace_is_a_named_diagnostic(self):
        axis, _ = egg_like_trace()
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(axis, [50.0] * len(axis), "arpls")
        self.assertEqual(cm.exception.code, "FLAT_TRACE")

    def test_mask_all_off(self):
        axis, values = egg_like_trace()
        with self.assertRaises(pb.BaselineError) as cm:
            pb.fit_baseline(axis, values, "arpls",
                            off_regions=[{"startMin": 0.0, "endMin": None}])
        self.assertEqual(cm.exception.code, "MASK_ALL_OFF")

    def test_negative_residuals_are_refused(self):
        axis, values = egg_like_trace()

        class Overcorrected:
            def __init__(self, x_data=None):
                pass

            def arpls(self, data, **kwargs):
                over = [v + 100.0 for v in data]  # estimate far above the signal
                return over, {}

        with mock.patch("pybaselines.Baseline", Overcorrected):
            with self.assertRaises(pb.BaselineError) as cm:
                pb.fit_baseline(axis, values, "arpls")
        self.assertEqual(cm.exception.code, "NEGATIVE_RESIDUALS")

    def test_non_convergence_is_refused(self):
        axis, values = egg_like_trace()

        class Exploding:
            def __init__(self, x_data=None):
                pass

            def arpls(self, data, **kwargs):
                raise RuntimeError("solver did not converge")

        with mock.patch("pybaselines.Baseline", Exploding):
            with self.assertRaises(pb.BaselineError) as cm:
                pb.fit_baseline(axis, values, "arpls")
        self.assertEqual(cm.exception.code, "NON_CONVERGENCE")

    def test_non_finite_estimate_is_refused(self):
        axis, values = egg_like_trace()

        class NaNFactory:
            def __init__(self, x_data=None):
                pass

            def arpls(self, data, **kwargs):
                return [float("nan")] * len(data), {}

        with mock.patch("pybaselines.Baseline", NaNFactory):
            with self.assertRaises(pb.BaselineError) as cm:
                pb.fit_baseline(axis, values, "arpls")
        self.assertEqual(cm.exception.code, "NON_CONVERGENCE")


@_requires_baseline_libs
class TestGroundTruthFits(unittest.TestCase):
    """All four registered methods on the same declared fixture. Numeric
    tolerances derive from the fixture constants declared above."""

    METHODS = {
        "arpls": {},
        "asls": {},
        "snip": {},
        "rolling-ball": {"halfWindowMin": 1.0},
    }

    def _fit(self, method):
        axis, values = egg_like_trace()
        return pb.fit_baseline(axis, values, method, self.METHODS[method])

    def test_drift_attenuation_all_methods(self):
        for method in self.METHODS:
            with self.subTest(method=method):
                axis, values = egg_like_trace()
                fit = self._fit(method)
                self.assertEqual(len(fit["baseline"]), len(axis))
                # Measure away from the planted peak and the broad feature.
                devs = [
                    abs(fit["baseline"][i] - _true_baseline(axis[i]))
                    for i in range(len(axis))
                    if abs(axis[i] - PLANTED_RT_MIN) > 1.0
                    and not (BROAD_WINDOW_MIN[0] <= axis[i] <= BROAD_WINDOW_MIN[1])
                ]
                median_dev = sorted(devs)[len(devs) // 2]
                self.assertLess(
                    median_dev, DRIFT_TOLERANCE_PA,
                    f"{method}: median baseline deviation {median_dev:.2f} pA "
                    f"exceeds the declared {DRIFT_TOLERANCE_PA:.1f} pA",
                )
                # The rising baseline must be attenuated, not merely shifted:
                # the estimate's own span must cover most of the drift span.
                est_span = max(fit["baseline"]) - min(fit["baseline"])
                self.assertGreater(est_span, 0.5 * DRIFT_SPAN_PA)

    def test_planted_peak_area_and_retention(self):
        for method in self.METHODS:
            with self.subTest(method=method):
                axis, values = egg_like_trace()
                fit = self._fit(method)
                corrected = fit["corrected"]
                area = _area_within(corrected, axis,
                                    PLANTED_RT_MIN - 5 * PLANTED_SIGMA_MIN,
                                    PLANTED_RT_MIN + 5 * PLANTED_SIGMA_MIN)
                self.assertLess(
                    abs(area - PLANTED_AREA_PA_MIN),
                    PLANTED_AREA_TOLERANCE_FRAC * PLANTED_AREA_PA_MIN,
                    f"{method}: planted area {area:.1f} vs truth {PLANTED_AREA_PA_MIN}",
                )
                # Retention: the corrected maximum lands within one native
                # spacing of the planted RT (native times are preserved —
                # the correction never moves the axis).
                best_i = max(range(len(corrected)), key=lambda i: corrected[i])
                self.assertLessEqual(abs(axis[best_i] - PLANTED_RT_MIN),
                                     PLANTED_RT_TOLERANCE_MIN)

    def test_broad_feature_removal_fraction_is_reported_without_identification(self):
        """Method sensitivity on the broad feature is REPORTED per method.
        The removal fraction is measured against the fixture's declared known
        feature area; nothing here may assert what the feature IS — a
        retention match is not an identity. Ground-truth findings pinned here:
        the asymmetric estimators are conservative (arPLS removes almost none
        of a broad feature; asLS/SNIP partial), while the morphological
        estimator removes nearly all of it — a quantitative difference
        scientists must see before choosing a method."""
        removal = {}
        for method in self.METHODS:
            axis, values = egg_like_trace()
            fit = self._fit(method)
            in_window = [
                i for i in range(len(axis))
                if BROAD_WINDOW_MIN[0] <= axis[i] <= BROAD_WINDOW_MIN[1]
            ]
            feature_area = sum(
                _gaussian(axis[i], BROAD_RT_MIN, BROAD_SIGMA_MIN, BROAD_AREA_PA_MIN)
                for i in in_window
            ) * DT_MIN
            removed = sum(fit["baseline"][i] - _true_baseline(axis[i]) for i in in_window) * DT_MIN
            removal[method] = removed / feature_area
            self.assertTrue(math.isfinite(removal[method]))
        # Declared ground-truth expectations from the fixture:
        self.assertLess(removal["arpls"], 0.2,
                        "arPLS is declared conservative on broad features")
        self.assertGreater(removal["rolling-ball"], 0.5,
                           "the rolling ball removes most of a narrow-window feature")
        # Sensitivity is visible: the methods genuinely disagree about how
        # much of an unresolved broad feature the estimate removes.
        self.assertGreater(max(removal.values()) - min(removal.values()), 0.5)

    def test_off_region_masking_honours_declared_policy(self):
        axis, values = egg_like_trace()
        off = [{"startMin": 18.0, "endMin": 22.0}]  # hide the planted peak
        fit = pb.fit_baseline(axis, values, "arpls", off_regions=off)
        self.assertEqual(fit["fitSampleCount"],
                         sum(1 for t in axis if not (18.0 <= t < 22.0)))
        self.assertEqual(len(fit["offRegions"]), 1)
        # hold-nearest: masked samples carry the nearest fitted value.
        masked = [i for i, t in enumerate(axis) if 18.0 <= t < 22.0]
        for i in masked:
            nearest = min((j for j in range(len(axis)) if j not in set(masked)),
                          key=lambda j: abs(j - i))
            self.assertAlmostEqual(fit["baseline"][i], fit["baseline"][nearest], places=9)

    def test_time_parameters_translate_to_native_spacing(self):
        axis, values = egg_like_trace()
        fit = pb.fit_baseline(axis, values, "snip", {"maxHalfWindowMin": 2.0})
        declared = fit["effectiveParams"]["maxHalfWindowMin"]
        self.assertEqual(declared["nativePoints"], int(round(2.0 / DT_MIN)))


@_requires_baseline_libs
class TestCorrectedIntegration(unittest.TestCase):
    def test_single_correction_path_integrates_the_planted_peak(self):
        """The corrected integration consumes the estimate with
        baseline_correction='none' (no second baseline) and still measures the
        planted peak within the declared area tolerance."""
        axis, values = egg_like_trace()
        sig = {"axis": axis, "values": values,
               "meta": {"contentHash": "sha256:" + "0" * 64}}
        ctx = Context()
        result = pb.integrate_with_baseline(
            ctx, {"signal": sig}, _base_params(),
            baseline_method="arpls",
        )
        rows = result["rows"]
        self.assertTrue(rows, "the planted peak must still be detected")
        rt = min(rows, key=lambda r: abs(r["rt_min"] - PLANTED_RT_MIN))
        self.assertLessEqual(abs(rt["rt_min"] - PLANTED_RT_MIN), PLANTED_RT_TOLERANCE_MIN)
        self.assertLess(abs(rt["area_pa_min"] - PLANTED_AREA_PA_MIN),
                        PLANTED_AREA_TOLERANCE_FRAC * PLANTED_AREA_PA_MIN)
        # Provenance is complete and reproducible by declaration.
        prov = result["baselineProvenance"]
        self.assertEqual(prov["sourceContentHash"], "sha256:" + "0" * 64)
        self.assertEqual(prov["baselineMethod"], "arpls")
        self.assertTrue(prov["library"].startswith("pybaselines=="))
        self.assertEqual(prov["reproducibility"], "exact-from-recipe")
        self.assertEqual(prov["offRegions"], [])
        # The applied peak table comes from the SAME engine the working
        # surface pins (peak_integration_v2_1 / ENG-PEAKINTEG-2-1), and the
        # provenance records the engine's own self-declared version.
        self.assertEqual(prov["engine"]["module"],
                         "computable_lab_analysis.peak_integration_v2_1")
        self.assertEqual(prov["engine"]["engineVersion"], "2.1.0")
        # The engine publishes its peak_decisions diagnostics alongside the
        # fit artifact; the v2.1 decision rows carry per-peak measurements
        # (the working surface's peak_table artifact keeps the core rows).
        decisions = [a for a in ctx.manifest().artifacts if a.name == "peak_decisions"]
        self.assertEqual(len(decisions), 1)
        self.assertEqual(decisions[0].value["engine_version"], "2.1.0")
        self.assertTrue(decisions[0].value["rows"])
        self.assertTrue(all(isinstance(r.get("measurements"), list)
                            for r in decisions[0].value["rows"]))
        # The published fit artifact carries the same provenance.
        published = [a for a in ctx.manifest().artifacts if a.name == "baseline_fit"]
        self.assertEqual(len(published), 1)
        self.assertEqual(published[0].value["provenance"]["engine"]["engineVersion"],
                         "2.1.0")

    def test_non_monotonic_axis_is_refused_by_name(self):
        """The native-spacing derivation requires a strictly increasing axis;
        a non-monotonic axis is a named failure, never a silent assumption."""
        axis, values = egg_like_trace()
        bad_axis = list(axis)
        bad_axis[100], bad_axis[101] = bad_axis[101], bad_axis[100]
        with self.assertRaises(pb.BaselineError) as raised:
            pb.fit_baseline(bad_axis, values, "arpls")
        self.assertEqual(raised.exception.code, "PARAM_INVALID")
        self.assertIn("strictly increasing", raised.exception.message)

    def test_failed_fit_leaves_the_integration_untouched(self):
        """A named fit failure propagates before any integration is produced;
        the caller keeps the sample's current integration (this test asserts
        the engine is never invoked: no rows are returned)."""
        axis, values = egg_like_trace()
        sig = {"axis": axis, "values": values}
        ctx = Context()
        with self.assertRaises(pb.BaselineError):
            pb.integrate_with_baseline(
                ctx, {"signal": sig}, _base_params(), baseline_method="no-such-method")
        self.assertEqual(ctx.manifest().artifacts, [])


class TestGcPreviewBaselineDispatch(unittest.TestCase):
    """The HTTP baseline-preview route reaches the executor through
    ``gc_preview.handle_request`` (mode == 'baseline'). These tests pin the
    driver contract the server handler depends on: no acquisition bytes are
    required for this mode, both fit and integrate shapes are returned, and
    failures pass through as named codes."""

    def _request(self, **over):
        axis, values = egg_like_trace()
        req = {
            "mode": "baseline",
            "axis": axis,
            "values": values,
            "method": "arpls",
            "params": {},
            "offRegions": [],
        }
        req.update(over)
        return req

    @_requires_baseline_libs
    def test_fit_mode_needs_no_acquisition_bytes(self):
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request(self._request())
        self.assertTrue(result["success"], result)
        fit = result["fit"]
        self.assertEqual(fit["method"], "arpls")
        self.assertEqual(len(fit["baseline"]), len(fit["fitAxis"]))
        self.assertGreater(fit["nativeSpacingMin"], 0)
        self.assertIn("reproducibility", fit)

    @_requires_baseline_libs
    def test_integrate_mode_returns_rows_and_provenance(self):
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request(self._request(
            integrate=True, parameters=_base_params()))
        self.assertTrue(result["success"], result)
        self.assertGreaterEqual(len(result["rows"]), 1)
        self.assertTrue(result["provenance"])
        rt = [r for r in result["rows"] if abs(r["rt_min"] - 20.0) < 0.2]
        self.assertEqual(len(rt), 1)
        # The planted peak's area is recovered within the fixture's declared
        # noise tolerance (same derivation as the integration tests above).
        self.assertAlmostEqual(
            rt[0]["area_pa_min"], PLANTED_AREA_PA_MIN,
            delta=PLANTED_AREA_PA_MIN * PLANTED_AREA_TOLERANCE_FRAC,
        )

    @_requires_baseline_libs
    def test_failure_passes_through_as_a_named_code(self):
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request(self._request(axis=[0.0, 1.0], values=[1.0, 2.0]))
        self.assertFalse(result["success"])
        self.assertEqual(result["code"], "SHORT_SIGNAL")
        self.assertIn("minimum", result["error"])

    @_requires_baseline_libs
    def test_unknown_method_is_refused_by_name(self):
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request(self._request(method="no-such-method"))
        self.assertFalse(result["success"])
        self.assertEqual(result.get("code"), "UNKNOWN_METHOD")

    def test_without_pinned_libraries_the_mode_names_the_gap(self):
        """On an interpreter without the pinned libraries the baseline mode
        announces LIBRARY_UNAVAILABLE — it never synthesizes a fit. On the
        acceptance interpreter the gated tests above cover the fit path and
        this test announces its skip."""
        try:
            import numpy  # noqa: F401
            import pybaselines  # noqa: F401
            import yaml  # noqa: F401
        except ImportError:
            pass
        else:
            self.skipTest(
                "pinned libraries are present; the gated fit-path tests cover this mode"
            )
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request(self._request())
        self.assertFalse(result["success"])
        self.assertEqual(result["code"], "LIBRARY_UNAVAILABLE")

    def test_trace_mode_still_requires_acquisition_bytes(self):
        """The baseline dispatch must not weaken the existing contract: the
        trace/preview modes still demand the decoded CH bytes."""
        from computable_lab_analysis import gc_preview

        result = gc_preview.handle_request({"mode": "trace"})
        self.assertFalse(result["success"])
        self.assertIn("fid1aChBase64", str(result.get("error", "")))


if __name__ == "__main__":
    unittest.main()