import {expect,it} from 'vitest';
import {gcDetectionReplay,gcGraphEnvelope} from './GcPeakDecisions.js';
import {gcEngineContract} from './GcEngineContract.js';

const parameters={peak_width_s:15,slope_sensitivity:.002,min_width_factor:.1,max_width_factor:3,area_reject_pa_min:1.666667,height_reject_pa:0};
it('explains a legacy spacing exclusion across a resolved valley and distinguishes the corrected engine',()=>{
 const trace={axis:[0,1,2,3,4,5,6].map(i=>42.6+i/60),values:[0,272,0,267,0,10,0],baseline:[0,0,0,0,0,0,0]};
 const old=gcDetectionReplay(trace,parameters,'legacy-distance');expect(old.available).toBe(true);
 expect(old.decisions!.find(row=>row.signal_pa===267)).toMatchObject({status:'suppressed_spacing',blockingPeak:{signal_pa:272,separation_s:expect.closeTo(2),resolved_valley:true}});
 const corrected=gcDetectionReplay(trace,parameters,'resolved-valley');expect(corrected.decisions!.find(row=>row.signal_pa===267)).toMatchObject({status:'candidate',effective:{minimum_width_s:1.5,maximum_width_s:45}});
 expect(old.origin).toContain('no baseline rebuilding');
});
it('replays timed overrides, global fallback, flat tops and off windows without confusing equivalent width with FWHM',()=>{
 const trace={axis:[0,1,2,3,4,5],values:[0,10,10,0,20,0],baseline:[0,0,0,0,0,0]},params={...parameters,peak_width_s:12,timed_events:[{at_min:3,integration:'off',peak_width_s:15}]};
 const result=gcDetectionReplay(trace,params,'legacy-distance');expect(result.decisions).toMatchObject([{sample_index:1,effective:{peak_width_s:12,minimum_width_s:expect.closeTo(1.2)}},{sample_index:4,status:'integration_off',effective:{peak_width_s:15}}]);
 expect(gcDetectionReplay({...trace,baseline:undefined} as any,params,'legacy-distance').available).toBe(false);
 expect(gcDetectionReplay(trace,params,'unknown').available).toBe(false);
});
it('retains narrow signal and baseline extrema in an explicitly aggregated complete-graph envelope',()=>{
 const axis=Array.from({length:10000},(_,i)=>i/1000),values=axis.map(()=>14),baseline=axis.map(()=>14);values[5555]=1000;baseline[6666]=10;
 const result=gcGraphEnvelope({axis,values,baseline,value_units:'pA'});expect(result.fullResolution).toBe(false);expect(result.sourceSampleCount).toBe(10000);expect(result.samples.some(row=>row[0]===5555&&row[2]===1000)).toBe(true);expect(result.samples.some(row=>row[0]===6666&&row[3]===10)).toBe(true);expect(result.samples.length).toBeLessThanOrEqual(640);
});
it('binds parameter semantics to the producing engine and refuses unknown versions',()=>{
 const contract=gcEngineContract({engineProvenance:{engineRecordId:'ENG-PEAKINTEG-2',engineVersion:'2.0.0'}});expect(contract).toMatchObject({known:true,detection:'legacy-distance'});expect(contract.parameterSemantics.min_width_factor).toContain('never FWHM');
 expect(gcEngineContract({engineProvenance:{engineRecordId:'ENG-PEAKINTEG-2-1',engineVersion:'2.1.0'}})).toMatchObject({known:true,detection:'resolved-valley'});
 expect(gcEngineContract({engineProvenance:{engineRecordId:'ENG-PEAKINTEG-2',engineVersion:'99'}}).known).toBe(false);
 expect(gcEngineContract({}).known).toBe(false);
});
