import {expect,it} from 'vitest';
import {computeFormulation} from './formulationMath.js';
it('treats liquid target percentages as final contributions exactly once',()=>{
 const result=computeFormulation({totalOutputQuantity:{value:10,unit:'mL'},ingredients:[90,10].map((value,index)=>({ref:{kind:'record',id:`component-${index}`},roleType:'other',measureMode:'target_concentration',sourceState:'liquid',targetContribution:{value,unit:'% v/v',basis:'volume_fraction'}}))});
 expect(result.ingredients.map(row=>row.resolvedAmount)).toEqual([{value:9,unit:'mL'},{value:1,unit:'mL'}]);
 expect(result.outputComposition.map(row=>row.concentration?.value)).toEqual([90,10]);
});
it.each([[undefined,1],[{value:500,unit:'uL'},5]] as const)('dilutes a known source concentration once and honors a supplied amount: %j', (requiredAmount,expected)=>{
 const result=computeFormulation({totalOutputQuantity:{value:1,unit:'mL'},ingredients:[{
  ref:{kind:'record',id:'stock'},roleType:'solute',measureMode:'target_concentration',sourceState:'stock_solution',
  stockConcentration:{value:10,unit:'mM',basis:'molar'},targetContribution:{value:1,unit:'mM',basis:'molar'},
  ...(requiredAmount?{requiredAmount}:{}),
 }]});
 expect(result.outputComposition[0]?.concentration).toEqual({value:expected,unit:'mM',basis:'molar'});
});
