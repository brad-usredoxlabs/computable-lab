import type {AppContext} from '../server.js';
import type {InferenceClient} from '../ai/types.js';
import {object} from '../revisions/RecordRevisionService.js';
import {COMPOSITION_SCHEMA,type CompositionProposer} from './compositionTypes.js';

/** One proposal request, with no native tool handlers. Validation and all
 * invocation remain with the compiler/controller after the response. */
export function createCompositionProposer(ctx:Pick<AppContext,'validator'>,client:InferenceClient,model:string):CompositionProposer{
 return async input=>{
  const schema=object(ctx.validator.getSchema(COMPOSITION_SCHEMA)?.schema),definitions=object(schema.$defs);
  const parameters={type:schema.type,additionalProperties:schema.additionalProperties,required:schema.required,properties:schema.properties,$defs:{id:definitions.id}};
  const guidance=object(object(input.components).composition).plannerGuidance;
  const proposalInput={...input,candidates:input.candidates.map(({origin: _origin,...candidate})=>candidate)};
  const result=await client.complete({model,temperature:0,max_tokens:2048,messages:[{role:'system',content:String(guidance??'Use only the supplied registered component contracts and request identities. Propose steps; never claim execution.')},{role:'user',content:JSON.stringify(proposalInput)}],tools:[{type:'function',function:{name:'propose_journey',description:'Propose a bounded composition for compiler validation. Does not invoke or save anything.',parameters}}],tool_choice:{type:'function',function:{name:'propose_journey'}}});
  const calls=result.choices[0]?.message.tool_calls;
  if(calls?.length!==1||calls[0]?.function.name!=='propose_journey')throw new Error('The model did not return one typed journey proposal.');
  const proposal:unknown=JSON.parse(calls[0].function.arguments);
  if(!ctx.validator.validate(proposal,COMPOSITION_SCHEMA).valid)throw new Error('The typed journey proposal is invalid.');
  return proposal;
 };
}
