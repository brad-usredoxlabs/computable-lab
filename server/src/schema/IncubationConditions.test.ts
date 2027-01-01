import {beforeAll,expect,it} from 'vitest';
import {fileURLToPath} from 'node:url';
import {createSchemaRegistry} from './SchemaRegistry.js';
import {loadAllSchemas} from './SchemaLoader.js';
import {createValidator} from '../validation/AjvValidator.js';
const validator=createValidator(),base='https://computable-lab.com/schema/computable-lab/';
beforeAll(async()=>{
 const loaded=await loadAllSchemas({basePath:fileURLToPath(new URL('../../../schema',import.meta.url)),recursive:true});
 expect(loaded.errors).toEqual([]);const registry=createSchemaRegistry();registry.addSchemas(loaded.entries);
 for(const id of registry.getTopologicalOrder())validator.addSchema(registry.getById(id)!.schema,id);
});
it('validates declared incubation conditions on the actual saved event graph and preserves legacy numeric temperature',()=>{
 for(const temperature of [37,{value:37,unit:'C'}]){
  const graph={id:'EVG-test',events:[{eventId:'incubate',event_type:'incubate',details:{duration:'24 h',temperature,co2Percent:5,labwareId:'plate'}}],labwares:[]};
  const result=validator.validate(graph,base+'event-graph.schema.yaml');expect(result.errors).toEqual([]);expect(result.valid).toBe(true);
 }
});
it('rejects invalid atmospheric setpoints at the persistence schema while allowing explicitly stated zero CO2',()=>{
 for(const co2Percent of [-1,101,'5']){
  const graph={id:'EVG-test',events:[{eventId:'incubate',event_type:'incubate',details:{duration:'24 h',co2Percent}}],labwares:[]};
  expect(validator.validate(graph,base+'event-graph.schema.yaml').valid).toBe(false);
 }
 expect(validator.validate({co2Percent:0},base+'incubation-conditions.schema.yaml').valid).toBe(true);
});
