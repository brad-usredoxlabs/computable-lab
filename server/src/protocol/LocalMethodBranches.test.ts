import {expect,it} from 'vitest';
import {effectiveLocalMethod,deriveLocalEdits,sourceRoles} from './LocalMethod.js';
it('selects every applicable branch before local insertions and preserves common source identities',()=>{
 const steps=['common','adherent-live','adherent-fixed','suspension-live'].map((stepId,i)=>({stepId,ordinal:i+1,kind:'other',label:stepId,description:stepId}));
 const source={kind:'protocol',recordId:'PRT-BRANCH',title:'Source',steps,branch_axes:[{axisId:'cells',conditions:[{id:'adherent',then_stepIds:['adherent-live','adherent-fixed']},{id:'suspension',then_stepIds:['suspension-live']}]},{axisId:'state',conditions:[{id:'live',then_stepIds:['adherent-live','suspension-live']},{id:'fixed',then_stepIds:['adherent-fixed']}]}]};
 const branch_resolution=[{axisId:'cells',matched:true,branchIds:['adherent']},{axisId:'state',matched:true,branchIds:['live']}];
 const selected=effectiveLocalMethod(source,{branch_resolution}).protocol;expect((selected.steps as typeof steps).map(step=>step.stepId)).toEqual(['common','adherent-live']);
 const working={...selected,steps:[...(selected.steps as typeof steps),{stepId:'local-wash',ordinal:3,kind:'other',label:'Local wash',description:'Reviewed local wash'}]};
 const local={branch_resolution,method:{version:1,sourceSteps:['common','adherent-live'],sourceRoles:[],metadata:{},edits:deriveLocalEdits(selected,working,'Reviewed wash')}};
 expect((effectiveLocalMethod(source,local).protocol.steps as typeof steps).map(step=>step.stepId)).toEqual(['common','adherent-live','local-wash']);
 expect(()=>effectiveLocalMethod(source,{method:{version:1},branch_resolution:[{axisId:'cells',matched:true,branchIds:['invented']}]})).toThrow(/branch/i);
 const legacy=effectiveLocalMethod(source,{branch_resolution:[{axisId:'cells',matched:false,branchIds:[]}]});expect(legacy.requiresReview).toBe(true);expect(legacy.protocol.steps).toEqual(steps);expect(legacy.diagnostics.join(' ')).toMatch(/Legacy branch selection needs review/);
});

it('uses declared native roles instead of silently introducing an unrelated extraction alias',()=>{
 const source={roles:{materialRoles:[{roleId:'binding-buffer',description:'Source buffer'}]},steps:[{stepId:'bind',kind:'other',intent:{materialNeeds:[{need:'binding-buffer'}]}}]};
 const roles=sourceRoles(source,[{role:'doc-buffer',label:'Source buffer',stepIds:['bind']}]);expect(roles).toEqual([{role:'binding-buffer',label:'Source buffer',stepIds:['bind']}]);
});
