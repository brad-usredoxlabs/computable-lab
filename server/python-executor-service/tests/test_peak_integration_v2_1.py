"""Resolved-valley scientific truth and frozen-detector compatibility."""
import math
import os
import unittest
from types import SimpleNamespace
from computable_lab_analysis.peak_integration import _detect, integrate_peaks as legacy
from computable_lab_analysis.peak_integration_v2 import integrate_peaks as v2
from computable_lab_analysis.peak_integration_v2_1 import detect_resolved, integrate_peaks


class MemoryContext:
    def __init__(self):
        self.metrics = []
        self.artifacts = {}
    def manifest(self):
        return SimpleNamespace(metrics=self.metrics)
    def metric(self, name, value, **kwargs):
        self.metrics.append({"name": name, "value": value, **kwargs})
    def log(self, *args, **kwargs):
        pass
    def publish(self, name, value, **kwargs):
        self.artifacts[name] = value
    def publish_file(self, name, path, **kwargs):
        os.unlink(path)
    def view(self, *args, **kwargs):
        pass


def parameters():
    return {"baseline_correction": "vertical_drop", "baseline_window_s": 8,
            "peak_width_s": 12, "slope_sensitivity": .001,
            "min_width_factor": .1, "max_width_factor": 3,
            "saturated_top_fraction_of_max": .005,
            "saturated_min_plateau_points": 250, "backend": "stdlib",
            "area_reject_pa_min": 1.666667, "height_reject_pa": 0,
            "timed_events": [{"at_min": 40, "integration": "on",
                              "peak_width_s": 15, "slope_sensitivity": .002}]}


class ResolvedValleyTests(unittest.TestCase):
    def test_complete_pipeline_recovers_tall_resolved_pair_despite_15_second_spacing(self):
        axis = [40 + i / 1200 for i in range(4801)]
        values = [14 + .03 * (t - 40) +
                  272 * math.exp(-.5 * ((t - 42.6086) / .021) ** 2) +
                  267 * math.exp(-.5 * ((t - 42.8144) / .024) ** 2) for t in axis]
        signal = {"signal": {"axis": axis, "values": values}}
        old = v2(MemoryContext(), signal, parameters())
        ctx = MemoryContext()
        result = integrate_peaks(ctx, signal, parameters())
        self.assertFalse(any(abs(r["rt_min"] - 42.8144) < .01 for r in old["rows"]))
        self.assertEqual(len(result["rows"]), 2)
        self.assertAlmostEqual(result["rows"][1]["rt_min"], 42.8144, places=3)
        self.assertGreater(result["rows"][1]["height_pa"], 260)
        self.assertGreater(result["rows"][1]["area_pa_min"], 15)
        decision = min(ctx.artifacts["peak_decisions"]["rows"], key=lambda r: abs(r["rt_min"] - 42.8144))
        self.assertEqual(decision["measurements"][0]["status"], "accepted")
        self.assertEqual(decision["status"], "candidate")
        self.assertEqual(decision["spacing_s"], 15)

    def test_spacing_still_suppresses_competing_maxima_inside_one_above_floor_region(self):
        seg = {"start": 0, "end": 5, "state": "on",
               "eff": {"peak_width_s": 15, "slope_sensitivity": .002}}
        decisions = {}
        found = detect_resolved([0, 100, 50, 99, 0], [0] * 5, [seg], 1/60, decisions)
        self.assertEqual([i for i, _, _ in found], [1])
        self.assertEqual(decisions[3]["status"], "suppressed_spacing")
        self.assertEqual(decisions[3]["blocking_sample_index"], 1)

    def test_return_to_floor_resolves_regions_and_retains_edge_and_plateau_candidates(self):
        seg = {"start": 0, "end": 7, "state": "on",
               "eff": {"peak_width_s": 15, "slope_sensitivity": .002}}
        values = [100, 0, 99, 99, 0, 98, 0]
        found = detect_resolved(values, [0] * 7, [seg], 1/60)
        self.assertEqual([i for i, _, _ in found], [0, 2, 5])
        self.assertEqual([i for i, _, _ in _detect(values, [0] * 7, [seg], 1/60)], [0])

    def test_area_gate_still_rejects_small_features_and_records_the_actual_reason(self):
        axis = [40 + i / 1200 for i in range(1201)]
        signal = {"signal": {"axis": axis, "values": [14 + 10 * math.exp(-.5*((t-40.5)/.025)**2) for t in axis]}}
        ctx = MemoryContext(); result = integrate_peaks(ctx, signal, parameters())
        self.assertEqual(result["rows"], [])
        measured = [m for d in result["decisions"]["rows"] for m in d["measurements"]]
        self.assertTrue(any(m["status"] == "rejected_area" for m in measured))

    def test_explicit_hooks_do_not_change_legacy_results(self):
        axis = [i/600 for i in range(1201)]
        signal = {"signal": {"axis": axis, "values": [10 + 100 * math.exp(-.5*((t-1)/.04)**2) for t in axis]}}
        params = parameters(); params["timed_events"] = []
        a = legacy(MemoryContext(), signal, params)
        b = legacy(MemoryContext(), signal, params, _detector=None, _decision_sink=None)
        self.assertEqual(a, b)
