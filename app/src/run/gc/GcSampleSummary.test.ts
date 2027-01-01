/** The app imports the exact server calculation module (same import path
 * convention as working/types.ts), so these pins guard the app-side wiring
 * against drift from the architect's approved oracle table. */
import {expect,it} from 'vitest';
import {computeGcSampleSummary,GC_SAMPLE_SUMMARY_CALCULATION_VERSION} from '../../../../server/src/analysis/GcSampleSummary';

const col=(id:string,role='sample')=>({id,label:id,role});
const metric={id:'area_pa_min',label:'Integrated area',unit:'pA·min'};
const cells=(values:Record<string,number|null>)=>Object.fromEntries(Object.entries(values).map(([id,value])=>[id,{value,state:value===null?'unresolved':'matched' as const}]));

it('pins the architect oracle: contributing n/N, mean, sample SD and CV% with the standard excluded',()=>{
 const columns=[col('standard-reference','standard-reference'),col('a'),col('b'),col('c')];
 const summary=computeGcSampleSummary({columns,rows:[
  {standardPeak:1,label:'P1',cells:cells({'standard-reference':999,a:20,b:10,c:15})},
  {standardPeak:2,label:'P2',cells:cells({'standard-reference':null,a:20,b:null,c:40})},
  {standardPeak:3,label:'P3',cells:cells({'standard-reference':0,a:0,b:0,c:0})},
  {standardPeak:4,label:'P4',cells:cells({'standard-reference':null,a:null,b:null,c:null})},
 ],metric});
 expect(summary.calculationVersion).toBe(GC_SAMPLE_SUMMARY_CALCULATION_VERSION);
 expect(summary.sampleColumns.map(c=>c.id)).toEqual(['a','b','c']);
 // 20/10/15 → mean 15, sample SD 5, CV 33.33%
 expect(summary.rows[0]).toMatchObject({contributing:3,total:3,mean:15,sd:5});
 expect(summary.rows[0]!.cvPercent!.toFixed(2)).toBe('33.33');
 // 20/40/400 with a null middle → contributing 2, mean 30, sd 14.142..., CV ≈ 47.14%
 expect(summary.rows[1]).toMatchObject({contributing:2,total:3,mean:30});
 expect(summary.rows[1]!.cvPercent!.toFixed(2)).toBe('47.14');
 // genuine zeroes contribute; mean 0 → CV unavailable, never a fabricated number
 expect(summary.rows[2]).toMatchObject({contributing:3,total:3,mean:0,cvPercent:null});
 expect(summary.rows[2]!.cvUnavailableReason).toMatch(/zero or nonpositive/i);
 // nothing contributing → explicit unavailability, not zero
 expect(summary.rows[3]).toMatchObject({contributing:0,total:3,mean:null,cvPercent:null});
});

it('keeps excluded-but-numeric and pending cells out of the sample set',()=>{
 const summary=computeGcSampleSummary({columns:[col('a'),col('b')],rows:[{standardPeak:1,label:'P1',cells:{a:{value:5,state:'excluded'},b:{value:7,state:'matched'},}}],metric});
 expect(summary.rows[0]).toMatchObject({contributing:1,total:2,mean:7,cvPercent:null});
 expect(summary.rows[0]!.cvUnavailableReason).toMatch(/one sample acquisition/i);
});
