import unittest
from computable_lab_analysis.gc_relative_profile import relative_values

class RelativeProfileTests(unittest.TestCase):
    def setUp(self):
        self.standard=[dict(peak=1,area_pa_min=10,saturated=False),dict(peak=2,area_pa_min=20,saturated=False)]
        self.sample=[dict(peak=7,area_pa_min=20,saturated=False),dict(peak=8,area_pa_min=10,saturated=False)]
        self.matches=[dict(standardPeak=1,samplePeak=7,nominalFraction=.04,compoundRef={'id':'test:a','label':'A'}),dict(standardPeak=2,samplePeak=8,nominalFraction=.02,compoundRef={'id':'test:b','label':'B'})]
    def test_independent_ratio_and_selected_denominator(self):
        result=relative_values(self.standard,self.sample,self.matches)
        self.assertAlmostEqual(result['rows'][0]['relative_response'],.08)
        self.assertAlmostEqual(result['rows'][1]['relative_response'],.01)
        self.assertAlmostEqual(result['rows'][0]['response_corrected_fraction_pct'],800/9)
        self.assertAlmostEqual(result['rows'][0]['signal_fraction_pct'],200/3)
        self.assertNotIn('concentration',result['rows'][0])
    def test_duplicate_assignment_is_not_silently_counted_twice(self):
        with self.assertRaisesRegex(ValueError,'DUPLICATE_MATCH'):relative_values(self.standard,self.sample,[self.matches[0],self.matches[0]])
    def test_null_or_saturated_area_is_not_zero(self):
        self.sample[0]['area_pa_min']=None
        with self.assertRaisesRegex(ValueError,'UNUSABLE_AREA'):relative_values(self.standard,self.sample,self.matches)
        self.sample[0]['area_pa_min']=20;self.sample[0]['saturated']=True
        with self.assertRaisesRegex(ValueError,'UNUSABLE_AREA'):relative_values(self.standard,self.sample,self.matches)
