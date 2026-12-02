import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {AjvValidator} from '../validation/AjvValidator.js';
it('rejects query policies that drop private request defaults, revision inheritance or bounded reads',()=>{
 const policy=parse(readFileSync(new URL('../../../config/agent/graph-retrieval.yaml',import.meta.url),'utf8'));
 const schema=parse(readFileSync(new URL('../../../schema/query/graph-retrieval-policy.schema.yaml',import.meta.url),'utf8'));
 const validate=new AjvValidator().compile(schema);expect(validate(policy)).toBe(true);
 for(const mutate of [(p:any)=>{p.privateKinds=[];},(p:any)=>{p.sourceInheritance={};},(p:any)=>{p.query.maxDepth=4;},(p:any)=>{p.query.timeoutMs=0;}]){const invalid=structuredClone(policy);mutate(invalid);expect(validate(invalid)).toBe(false);}
});
