import {afterEach,expect,it} from 'vitest';
import {recordHarness,BASE} from '../contracts/recordHarness.js';
import {portableSchema} from './portableSchema.js';
const fixtures:Array<Awaited<ReturnType<typeof recordHarness>>>=[];
afterEach(async()=>{await Promise.all(fixtures.splice(0).map(f=>f.close()))});
it('preserves registered refs, recursion, siblings and literal data when relocating a tool schema',async()=>{
 const f=await recordHarness();fixtures.push(f);const id=BASE+'fixture-portable.schema.yaml';
 f.ctx.validator.addSchema({$id:id,type:'object',additionalProperties:false,required:['value'],properties:{value:{$ref:'#/$defs/value',type:'integer',minimum:2},next:{$ref:'#'},literal:{const:{$ref:'this-is-literal-data'}}},$defs:{value:{type:'integer'}}},id);
 try{
  const packed=portableSchema(f.ctx,[id]),tool={...packed,type:'object',required:['proposal'],properties:{proposal:{anyOf:packed.anyOf}}};delete tool.anyOf;
  expect(f.ctx.validator.validateWithSchema({proposal:{value:3,next:{value:4},literal:{$ref:'this-is-literal-data'}}},tool).valid).toBe(true);
  expect(f.ctx.validator.validateWithSchema({proposal:{value:1}},tool).valid).toBe(false);
  expect(f.ctx.validator.validateWithSchema({proposal:{value:3,next:{value:'wrong'}}},tool).valid).toBe(false);
  expect(JSON.stringify(packed)).toContain('this-is-literal-data');expect(JSON.stringify(packed)).not.toContain('"$id"');
  expect(()=>portableSchema(f.ctx,[BASE+'not-installed.schema.yaml'])).toThrow(/not registered/);
 }finally{f.ctx.validator.removeSchema(id)}
});

it('keeps cross-document aliases in their original scope before following relative refs',async()=>{
 const f=await recordHarness();fixtures.push(f);const source=BASE+'portable-source.schema.yaml',target=BASE+'portable-target.schema.yaml';
 f.ctx.validator.addSchema({$id:target,$defs:{pin:{type:'object',required:['id'],properties:{id:{const:'pinned'}}},reference:{allOf:[{$ref:'#/$defs/pin'}]}}},target);
 f.ctx.validator.addSchema({$id:source,type:'object',required:['input'],properties:{input:{$ref:'#/$defs/alias'}},$defs:{alias:{$ref:target+'#/$defs/reference'}}},source);
 try{
  const packed=portableSchema(f.ctx,[source]);
  expect(f.ctx.validator.validateWithSchema({input:{id:'pinned'}},packed).valid).toBe(true);
  expect(f.ctx.validator.validateWithSchema({input:{id:'wrong'}},packed).valid).toBe(false);
 }finally{f.ctx.validator.removeSchema(source);f.ctx.validator.removeSchema(target)}
});
