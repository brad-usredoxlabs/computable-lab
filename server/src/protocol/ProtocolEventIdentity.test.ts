import {expect,it} from 'vitest';
import {buildLocalPlanGraph} from './localPlanGraph.js';
it('keeps local event identity stable across reorder and separate across protocol attachments',()=>{
 const steps=[{stepId:'first',kind:'other'},{stepId:'second',kind:'other'}];
 const build=(protocolId:string,steps:unknown[])=>{const result=buildLocalPlanGraph({protocolId,protocol:{steps},bindings:{}});if(!result.ok)throw new Error(JSON.stringify(result));return result.events};
 const first=build('LPR-FIRST',steps),reordered=build('LPR-FIRST',[...steps].reverse()),other=build('LPR-SECOND',steps);expect(first.find(event=>event.stepId==='first')?.eventId).toBe(reordered.find(event=>event.stepId==='first')?.eventId);expect(first[0]?.eventId).not.toBe(other[0]?.eventId);
});
