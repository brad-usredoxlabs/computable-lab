import {expect,it} from 'vitest';
import {gcTraceWindow} from './GcTraceInspection.js';
it('reads full-resolution evidence for a narrow feature even when it is absent from an accepted peak table',()=>{
 const axis=Array.from({length:1201},(_,i)=>42.76+i/12000),values=axis.map(t=>14+267*Math.exp(-Math.pow((t-42.8144)/.0008,2)));
 const result=gcTraceWindow({axis,values,baseline:axis.map(()=>14),axis_units:'min',value_units:'pA'},42.76,42.86);
 expect(result.sampleCount).toBe(1201);expect(result.truncated).toBe(false);expect(result.maximumSignalSample![1]).toBeCloseTo(42.8144,3);expect(result.maximumSignalSample![2]).toBeGreaterThan(280);expect(result.maximumSignalSample![3]).toBe(14);
 expect(result.samples[1200]).toEqual([1200,axis[1200],values[1200],14]);
});
it('does not invent a baseline or samples outside the requested interval',()=>{
 expect(gcTraceWindow({axis:[1,2,3],values:[10,20,10],axis_units:'min',value_units:'pA'},1.4,1.6)).toMatchObject({samples:[],maximumSignalSample:null,sampleCount:0,columns:['sample_index','time_min','signal']});
 expect(()=>gcTraceWindow({axis:[2,1],values:[10,20],axis_units:'min'},1,3)).toThrow(/unordered/);
 expect(()=>gcTraceWindow({axis:[1,2],values:[10,20],baseline:[0],axis_units:'min'},1,3)).toThrow(/baseline/);
 expect(()=>gcTraceWindow({},2,1)).toThrow(/interval/);
});
