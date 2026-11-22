import {expect,it} from 'vitest';
import {computeConservationIntervals,conservationPolicy} from './conservationCompute.js';
import {declaration,alignmentRows} from './conservationTestFixtures.js';
const compute=(d:any,strings:string[],region={start:1,end:strings[0]!.length})=>{const r=computeConservationIntervals(d,alignmentRows(strings),region);expect(r.ok,JSON.stringify(r)).toBe(true);if(!r.ok)throw new Error(r.diagnostics.join());return r};
it('distinguishes identical-column fraction 3/4 from modal agreement 7/8 and reports their actual denominators',()=>{
 const rows=['AAAA','AATA'],a=compute(declaration(),rows).intervals[0]!,b=compute(declaration('modal_agreement_v1'),rows).intervals[0]!;
 expect(a.metricValue).toBe(.75);expect(a.numerator).toBe(3);expect(a.denominator).toBe(4);expect(a.uncertainty).toBe(.25);
 expect(b.metricValue).toBe(.875);expect(b.numerator).toBe(7);expect(b.denominator).toBe(8);expect(b.uncertainty).toBe(.125);
});
it('implements both gap denominators without letting missing data count as complete coverage',()=>{
 const a=compute(declaration(),['-AA','-A-']).intervals[0]!,c=conservationPolicy();
 const b=compute(declaration('identical_columns_v1',{metric:{...declaration().metric,denominator:'all_columns'},gap_policy:{treatment:'count_as_mismatch',denominator_effect:c.gapEffects.count_as_mismatch}}),['-AA','-A-']).intervals[0]!;
 expect(a.metricValue).toBe(1);expect(a.coverage).toBeCloseTo(1/3);expect(a.denominator).toBe(1);
 expect(b.metricValue).toBeCloseTo(1/3);expect(b.coverage).toBeCloseTo(2/3);expect(b.denominator).toBe(3);
 expect(compute(declaration(),['---','---']).intervals[0]).toMatchObject({metricValue:'unresolved',uncertainty:'unresolved',coverage:0});
});
it('treats IUPAC mass fractionally and refuses partial ambiguity for an identical-base statistic',()=>{
 const d=declaration('modal_agreement_v1',{ambiguity_policy:{treatment:'count_as_partial_match',codes:conservationPolicy().ambiguityCodes}});
 expect(compute(d,['R','A']).intervals[0]!.metricValue).toBe(.75);
 expect(compute(d,['N','A']).intervals[0]!.metricValue).toBe(.625);
 expect(compute(declaration(),['R','A']).intervals[0]!.metricValue).toBe('unresolved');
});
it('computes explicit target/outgroup separation, independent of a pooled conservation score',()=>{
 const groups={target:['sequence-0','sequence-1'],outgroup:['sequence-2'],excluded:[]};
 const d=declaration('target_outgroup_separation_v1',{groups});
 expect(compute(d,['AA','AT','CC']).intervals[0]!.metricValue).toBe(.75);
 expect(compute({...d,groups:{...groups,outgroup:['sequence-1'],target:['sequence-0','sequence-2']}},['AA','AT','CC']).intervals[0]!.metricValue).toBe(.5);
 const missing=compute({...d,metric:{...d.metric,denominator:'all_columns'},gap_policy:{treatment:'count_as_mismatch',denominator_effect:conservationPolicy().gapEffects.count_as_mismatch}},['AA','AA','--']).intervals[0]!;
 expect(missing.metricValue).toBe('unresolved');expect(missing.coverage).toBe(0);
});
it('retains below-threshold and one-column uncertainty as unresolved rather than zero',()=>{
 const v=compute(declaration('identical_columns_v1',{coverage:{threshold:.75,denominator:'all_columns',below_threshold:'unresolved'}}),['A-','AA']).intervals[0]!;
 expect(v.metricValue).toBe('unresolved');expect(v.coverage).toBe(.5);expect(v.uncertainty).toBe('unresolved');
});
it('weights duplicate declared taxa within each group, and refuses missing taxonomy',()=>{
 const d=declaration('modal_agreement_v1');d.metric.weighting='unique_taxa';
 const rows=alignmentRows(['A','A','G']);rows.forEach((row:any,i)=>row.taxonId=i<2?'NCBITaxon:1':'NCBITaxon:2');
 const r=computeConservationIntervals(d,rows,{start:1,end:1});expect(r.ok&&r.intervals[0]!.metricValue).toBe(.5);
 delete (rows[0] as any).taxonId;expect(computeConservationIntervals(d,rows,{start:1,end:1})).toMatchObject({ok:false});
});
it('keeps gaps, reverse orientation and discontinuous source positions explicit',()=>{
 const rows=[{sequenceId:'reverse',revisionId:'REV',strand:'reverse_complement' as const,aligned:'A-C',coordinateMap:[9,null,4]}];
 const r=computeConservationIntervals(declaration(),rows,{start:1,end:3});expect(r.ok&&r.intervals[0]!.perSequence).toEqual([{sequenceId:'reverse',revisionId:'REV',start:9,end:4,strand:'reverse_complement',convention:'one_based',positions:[9,null,4],segments:[{start:9,end:9},{start:4,end:4}],discontinuous:true}]);
});
it.each(['imputation','metric','denominator','uncertainty','convention','strand','groups','fractional','map'])('refuses unsupported or inconsistent %s before reporting a number',which=>{
 const d=declaration(),rows=alignmentRows(['AA','AA']),region={start:1,end:2};
 if(which==='imputation')d.gap_policy.treatment='impute';
 if(which==='metric')d.metric.numerator='all identical columns but use a modal calculation';
 if(which==='denominator')d.metric.denominator='weighted_bases';
 if(which==='uncertainty')d.uncertainty.method='jackknife';
 if(which==='convention')d.coordinate_mapping.convention='zero_based';
 if(which==='strand')d.coordinate_mapping.strand='reverse_complement';
 if(which==='groups')(d as any).groups={target:['sequence-0'],outgroup:['sequence-0'],excluded:[]};
 if(which==='fractional')region.start=1.5;
 if(which==='map')rows[0]!.coordinateMap=[1.5,2];
 expect(computeConservationIntervals(d,rows,region).ok).toBe(false);
});
