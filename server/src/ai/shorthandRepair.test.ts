import {expect,it} from 'vitest';
import {ShorthandRepair} from './shorthandRepair.js';
import {ScientistIntentValidationError} from '../compiler/scientistIntent/parseScientistIntent.js';

const error = (path:string) => new ScientistIntentValidationError('invalid',[{path,message:'Wrong type'}]);
const draft = JSON.stringify({actions:[{action:'example',label:'fixed',composition:'invalid'}]});
it('describes the entire array contract on the first rejection',()=>{
  const repair=new ShorthandRepair();
  const result=repair.reject(error('/actions/0/composition'),draft,'model',true);
  expect(result.guidance).toMatch(/minimum 2.*object.*material.*role/);
  expect(result.retry).toBe(true);
  expect(()=>repair.check(draft.replace('fixed','different'))).toThrow('changed');
  expect(()=>repair.check(draft.replace('invalid','corrected'))).not.toThrow();
  expect(repair.reject(error('/actions/0/composition'),draft,'model',true,'other').retry).toBe(false);
});
it('respects turn limits and only escalates once with explicit configuration',()=>{
  expect(new ShorthandRepair().reject(error('/x'),draft,'m',false).retry).toBe(false);
  for (const alt of [undefined,'m','different']) {
    const repair=new ShorthandRepair();
    const tries=[1,2,3,4].map(i=>repair.reject(error('/'+i),draft,'m',true,alt));
    expect(tries.map(t=>t.retry)).toEqual([true,true,false,false]);
    expect(tries[1]?.alternate).toBe(alt==='different'?alt:undefined);
  }
});

it('protects a known intent identity while correcting an action',()=>{
  const repair=new ShorthandRepair();
  const original=JSON.stringify({intentId:'original',actions:[]});
  repair.reject(error('/actions/0/action'),original,'model',true);
  expect(()=>repair.check(original.replace('original','different'))).toThrow('changed');
});

it('shares two repairs across error classes and allows changed drafts with identical errors',()=>{
 const first=new ShorthandRepair();
 const second=new ShorthandRepair(first.budget);
 expect(first.reject(error('/x'),draft,'m',true).retry).toBe(true);
 expect(second.reject(error('/x'),draft+' ','m',true).retry).toBe(true);
 expect(first.budget.reserve('different',['new failure'])).toBe(false);
 expect(new ShorthandRepair().budget.reserve(draft,['same'])).toBe(true);
});
it('compares diagnostic sets independently of order and duplicates',()=>{
 const {budget}=new ShorthandRepair();
 expect(budget.reserve(draft,['b','a'])).toBe(true);
 expect(budget.reserve(draft,['a','b','a'])).toBe(false);
 expect(budget.remaining).toBe(1);
});
