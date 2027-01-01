import {expect,it} from 'vitest';
import {planCountedSourceTransfer} from './CountedSourceTransfer.js';
const source={density:{value:483,unit:'cells/uL',basis:'count_per_volume' as const},densityOrigin:'assumed',growthMode:'adherent'};
it('plans an exact dose from the original count and declared density while retaining targets and assumption provenance',()=>{
 const plan=planCountedSourceTransfer({action:'add_material',targetWells:['A2:H5'],composition:[{material:'Cell line',role:'cells',count:10000}]},source);
 expect(plan.volumeUl).toBeCloseTo(10000/483,12);
 expect(plan.targetWells).toEqual(['A2:H5']);
 expect(plan.params).toMatchObject({count:10000,counter_density:source.density,counter_density_origin:'assumed',cell_growth_mode:'adherent'});
});
it('handles an explicitly declared equivalent density unit and refuses conflicts or absent counts',()=>{
 expect(planCountedSourceTransfer({params:{count:10000}}, {...source,density:{...source.density,value:483000,unit:'cells/mL'}}).volumeUl).toBeCloseTo(10000/483,12);
 expect(()=>planCountedSourceTransfer({params:{count:10000},volumeUl:20},source)).toThrow('conflicts');
 expect(()=>planCountedSourceTransfer({params:{count:10000},composition:[{role:'cells',count:20000}]},source)).toThrow('consistent');
 expect(()=>planCountedSourceTransfer({},source)).toThrow('consistent');
});
