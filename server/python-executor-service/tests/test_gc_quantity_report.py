import unittest
from computable_lab_analysis.gc_quantity_report import quantity_report
class QuantityReportTests(unittest.TestCase):
    def test_dilution_multiplies_once_and_units_remain_distinct(self):
        result=quantity_report([dict(compound_label='A',amount=8,reported_amount=8)],dict(dilutionFactor=100,multiplier=1,extractVolumeUl=1000,sampleMassMg=100),'amount')['rows'][0]
        self.assertEqual(result['vial_concentration_ng_ul'],8)
        self.assertEqual(result['prepared_sample_concentration_ng_ul'],800)
        self.assertEqual(result['fame_mass_ng'],800000)
        self.assertEqual(result['fame_mass_percent_of_original_sample'],.8)
    def test_missing_or_unresolved_facts_do_not_become_zero(self):
        result=quantity_report([dict(compound_label='A',amount=None)],dict(dilutionFactor=1,multiplier=1),'amount')['rows'][0]
        self.assertIsNone(result['prepared_sample_concentration_ng_ul']);self.assertNotIn('fame_mass_ng',result)
