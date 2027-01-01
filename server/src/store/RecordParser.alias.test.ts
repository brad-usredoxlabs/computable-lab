import {expect,it} from 'vitest';
import {parseRecord,serializeRecord} from './RecordParser.js';
it('round trips a large native review without exceeding the safe YAML alias budget',()=>{
 const leaf={properties:{value:{type:'number'}}},schema={properties:Object.fromEntries(Array.from({length:20},(_,i)=>['field'+i,leaf]))},payload={kind:'form-draft',id:'DRAFT-LARGE',writes:Array.from({length:12},()=>({schema,payload:{schema}}))};
 const text=serializeRecord({recordId:'DRAFT-LARGE',schemaId:'https://example.test/review.schema.yaml',payload});
 const parsed=parseRecord(text);expect(parsed.success).toBe(true);expect(parsed.envelope?.payload).toMatchObject(payload);
});
