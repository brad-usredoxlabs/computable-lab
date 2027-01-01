"""Bounded plateau semantics; fixture thresholds are explicit test data."""
import unittest
from computable_lab_analysis.peak_integration_v2 import plateau_length

class PlateauTests(unittest.TestCase):
    def test_higher_signal_is_not_within_the_peak_top_band(self):
        self.assertEqual(plateau_length([100,100,1000,1000],1,0,3,.01),2)
    def test_plateau_cannot_cross_a_peak_window_or_off_boundary(self):
        self.assertEqual(plateau_length([100]*10,5,4,6,.01),3)
    def test_genuine_flat_top_remains_detectable(self):
        self.assertEqual(plateau_length([0,10,100,100,100,10,0],3,0,6,.005),3)
    def test_negative_signal_top_uses_a_positive_tolerance(self):
        self.assertEqual(plateau_length([-100,-100,-200],1,0,2,.01),2)
