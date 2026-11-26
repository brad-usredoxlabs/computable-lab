import {expect,it} from 'vitest';
import {gcDialogueContext} from './GcDialogueContext.js';
import {nativeDialogueContext} from '../ai/nativeDialogue.js';

it('omits unrelated history and duplicate surface state while retaining every measured row, working value and reference component',()=>{
 const assignment=(run:string)=>({label:'C6:0 caproate',compound_ref:{id:'FAME-LOCAL:caproate'},reporting_basis_ref:{label:'Scientist evidence'},provenance:{source_run_ref:{id:run},source_peak_label:'1'}});
 const rows=Array.from({length:501},(_,i)=>({peak:i+1,rt_min:i/10})),fields={'gc.parameters':{peak_width_s:12},'gc.draftNames':{'1':{evidence:'Keep this manual scientific note'}}},components=[{position:1,compoundId:'FAME-LOCAL:caproate',name:'Methyl caproate'}];
 const lifecycle={pendingReview:null,acceptedOutputs:{annotatedStandard:{status:'ready',value:{id:'STANDARD',revisionRef:{id:'SAVED-VERSION'}}}},completion:{status:'available'}};
 const full={component:'gc-review',lifecycle,fields,displayedIntegration:{analysisRunId:'CURRENT'},method:{id:'METHOD',analysis:{compound_assignments:[assignment('CURRENT'),...Array.from({length:100},()=>assignment('OLD'))]}},measuredPeaks:{rows,total:501,truncated:false},referenceTable:{components},acquisition:{id:'ACQ',files:Array.from({length:100},()=>({path:'original-file',checksum:'hash'}))}};
 const projected=gcDialogueContext(full),before=JSON.stringify(full);
 expect(projected.fields).toEqual(fields);expect((projected.measuredPeaks as any).rows).toEqual(rows);expect((projected.referenceTable as any).components).toEqual(components);
 expect((projected.method as any).assignments).toHaveLength(1);expect((projected.method as any).historicalAssignmentCount).toBe(100);
 expect(projected.lifecycle).toEqual(lifecycle);
 expect(JSON.stringify(projected).length).toBeLessThan(before.length/2);
 const text=nativeDialogueContext({labwares:[],availableVerbs:[],eventSummary:'UNRELATED_PLATE_STATE',traceData:{values:Array(2000).fill(99)},nativeInteraction:{...full,journey:{currentStepId:'identify'},modelContext:projected}} as any);
 expect(text).not.toContain('UNRELATED_PLATE_STATE');expect(text).not.toContain('traceData');expect(text).toContain('"peak":501');expect(text).toContain('"currentStepId":"identify"');expect(JSON.stringify(full)).toBe(before);
 const {lifecycle:_omitted,...incompleteProjection}=projected;
 expect(nativeDialogueContext({nativeInteraction:{...full,modelContext:incompleteProjection}} as any)).toContain(JSON.stringify(lifecycle));
});
