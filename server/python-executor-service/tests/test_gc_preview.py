"""Read-only preview parity: real integrator, declared regional settings and diagnostics."""
import math
import unittest
from unittest.mock import patch
from computable_lab_analysis.gc_preview import handle_request, _segments_from_events, _detection_diagnostics

class PreviewTests(unittest.TestCase):
    def test_regional_rejection_preserves_early_peak_and_reports_effective_settings(self):
        axis = [i / 100 for i in range(6001)]
        signal = [14 + 100 * math.exp(-.5 * ((t - 10) / .04) ** 2) + 25 * math.exp(-.5 * ((t - 45) / .04) ** 2) for t in axis]
        request = {"mode": "preview", "fid1aChBase64": "eA==", "areaRejectPaMin": 0, "minWidthFactor": .1}
        with patch("computable_lab_analysis.gc_preview.d_reader.read_ch_bytes", return_value={"axis": axis, "values": signal}):
            before = handle_request(request)
            after = handle_request({**request, "timedEvents": [{"atMin": 40, "integration": "on", "heightRejectPa": 30, "peakWidthS": 15, "slopeSensitivity": .002}]})
        self.assertEqual(before["summary"]["peakCount"], 2)
        self.assertEqual(after["summary"]["peakCount"], 1)
        self.assertAlmostEqual(after["peaks"][0]["rtMin"], 10, places=2)
        self.assertTrue(all(math.isfinite(b["noisePa"]) for b in after["diagnostics"]["drift"]))

    def test_diagnostic_floor_uses_persisting_regional_override_and_each_peak_own_segment(self):
        axis = list(range(11))
        values = [0, 100, 0, .5, 0, 0, 10, 0, .5, 0, 0]
        events = [{"at_min": 5, "integration": "on", "slope_sensitivity": .5}, {"at_min": 8, "integration": "on"}]
        segments = _segments_from_events(axis, events)
        d = _detection_diagnostics(axis, values, [0] * len(axis), [True] * len(axis), segments, .001, 0, 0)
        self.assertEqual([f["floorPa"] for f in d["floors"]], [.1, 5, .25])
        self.assertFalse(any(p["rtMin"] == 3 for p in d["suppressedCandidates"]))
        self.assertFalse(any(p["rtMin"] == 8 for p in d["suppressedCandidates"]))
