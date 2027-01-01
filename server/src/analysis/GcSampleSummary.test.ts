import {describe,expect,it} from 'vitest';
import {computeGcSampleSummary,GC_SAMPLE_SUMMARY_CALCULATION_VERSION} from './GcSampleSummary.js';
const metric={id:'area_pa_min',label:'Integrated area',unit:'pA·min'};
const columns=[{id:'standard-reference',label:'Standard',role:'standard-reference'},{id:'EGG1',label:'EGG1',role:'sample'},{id:'EGG2',label:'EGG2',role:'sample'},{id:'EGG3',label:'EGG3',role:'sample'}];
const cell=(value:number|null,state='matched')=>({value,state,peak:value===null?null:1,diagnostic:state==='matched'?'':state});
function summary(values:Array<number|null>,opts:{metric?:typeof metric;state?:string}={}){
 return computeGcSampleSummary({columns,metric:opts.metric??metric,rows:[{standardPeak:7,label:'Synthetic reference',cells:Object.fromEntries(['EGG1','EGG2','EGG3'].map((id,i)=>[id,values[i]===undefined?cell(null,'unresolved'):cell(values[i],opts.state??'matched')]))}]}).rows[0]!;
}
describe('GC sample summary statistical contract',()=>{
 it('matches the signed-off numerical oracle table exactly',()=>{
  const three=summary([10,12,14]);expect(three.contributing).toBe(3);expect(three.total).toBe(3);expect(three.mean).toBe(12);expect(three.sd).toBe(2);expect(three.cvPercent).toBeCloseTo(16.666666666666668,10);expect(three.cvUnavailableReason).toBeNull();
  const missing=summary([10,null,14]);expect(missing.contributing).toBe(2);expect(missing.mean).toBe(12);expect(missing.cvPercent).toBeCloseTo(23.570226039551585,10);
  const one=summary([null,12,null]);expect(one.contributing).toBe(1);expect(one.mean).toBe(12);expect(one.cvPercent).toBeNull();expect(one.cvUnavailableReason).toMatch(/one sample/i);
  const zero=summary([0,0,0]);expect(zero.contributing).toBe(3);expect(zero.mean).toBe(0);expect(zero.cvPercent).toBeNull();expect(zero.cvUnavailableReason).toMatch(/zero or nonpositive/i);
 });
 it('averages percentage observations with equal weight (20/100, 40/400, 60/400)',()=>{
  const row=summary([20,10,15],{metric:{id:'selected_area_percent',label:'Percent of selected compound areas',unit:'%'}});
  expect(row.contributing).toBe(3);expect(row.mean).toBe(15);expect(row.sd).toBe(5);expect(row.cvPercent).toBeCloseTo(33.33333333333333,10);
 });
 it('keeps machine output at full precision and display rounding separate',()=>{
  const row=summary([10,12,14]);expect(row.mean).toBe(12);expect(row.cvPercent).toBeCloseTo(50/3,12);expect(Number(row.cvPercent!.toFixed(2))).toBe(16.67);
 });
 it('never lets the reference-standard column contribute and preserves genuine zeros',()=>{
  const row=computeGcSampleSummary({columns,metric,rows:[{standardPeak:1,label:'X',cells:{'standard-reference':cell(999999),EGG1:cell(0),EGG2:cell(0),EGG3:cell(0)}}]}).rows[0]!;
  expect(row.contributing).toBe(3);expect(row.total).toBe(3);expect(row.mean).toBe(0);expect(row.cvPercent).toBeNull();expect(row.values.map(v=>v.columnId)).toEqual(['EGG1','EGG2','EGG3']);
 });
 it('omits excluded-but-numeric and matched-null-denominator cells while keeping unresolved rows explicit',()=>{
  const row=computeGcSampleSummary({columns,metric,rows:[
   {standardPeak:1,label:'Excluded numeric',cells:{'standard-reference':cell(50),'EGG1':cell(30,'excluded'),EGG2:cell(12),EGG3:cell(null,'unresolved')}},
   {standardPeak:2,label:'Null denominator',cells:{'standard-reference':cell(null,'unresolved'),EGG1:cell(null),EGG2:cell(40),EGG3:cell(null)}},
  ]}).rows;
  expect(row[0]).toMatchObject({contributing:1,total:3,mean:12,cvPercent:null});
  expect(row[1]).toMatchObject({contributing:1,total:3,mean:40,cvPercent:null});
 });
 it('keeps duplicate display labels distinguishable by reference-peak row identity',()=>{
  const out=computeGcSampleSummary({columns,metric,rows:[1,2].map(p=>({standardPeak:p,label:'Duplicate label',cells:Object.fromEntries(['EGG1','EGG2','EGG3'].map(id=>[id,cell(p===1?10:20)]))}))});
  expect(out.rows.map(r=>r.standardPeak)).toEqual([1,2]);expect(out.rows.map(r=>r.mean)).toEqual([10,20]);
 });
 it('handles large values, constant positives and zero contributing samples',()=>{
  const big=summary([1e9,1e9+2,1e9-2]);expect(big.mean).toBe(1e9);expect(big.sd).toBe(2);expect(big.cvPercent).toBeCloseTo(2e-7,15);
  const constant=summary([7.5,7.5,7.5]);expect(constant.mean).toBe(7.5);expect(constant.sd).toBe(0);expect(constant.cvPercent).toBe(0);
  const none=summary([null,null,null],{state:'awaiting-integration'});expect(none).toMatchObject({contributing:0,total:3,mean:null,sd:null,cvPercent:null});expect(none.meanUnavailableReason).toBeTruthy();
 });
 it('binds output to the metric and states the explicit calculation version',()=>{
  const out=computeGcSampleSummary({columns,metric,rows:[{standardPeak:1,label:'X',cells:{'standard-reference':cell(1),EGG1:cell(1),EGG2:cell(1),EGG3:cell(1)}}]});
  expect(out.calculationVersion).toBe(GC_SAMPLE_SUMMARY_CALCULATION_VERSION);expect(out.metric).toEqual(metric);expect(out.sampleColumns).toEqual([{id:'EGG1',label:'EGG1'},{id:'EGG2',label:'EGG2'},{id:'EGG3',label:'EGG3'}]);
 });
});