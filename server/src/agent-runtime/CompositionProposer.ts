import type {AppContext} from '../server.js';
import type {CompletionResponse,InferenceClient} from '../ai/types.js';
import {object} from '../revisions/RecordRevisionService.js';
import {COMPOSITION_SCHEMA,type CompositionProposer} from './compositionTypes.js';

/** Messages in this error are safe diagnostics; provider bodies can contain credentials. */
export class CompositionProposalError extends Error {}

/** One proposal request, with no native tool handlers. Validation and all
 * invocation remain with the compiler/controller after the response. */
export function createCompositionProposer(ctx:Pick<AppContext,'validator'>,client:InferenceClient,model:string):CompositionProposer{
 return async input=>{
  const schema=object(ctx.validator.getSchema(COMPOSITION_SCHEMA)?.schema),definitions=object(schema.$defs);
  const parameters={type:schema.type,additionalProperties:schema.additionalProperties,required:schema.required,properties:schema.properties,$defs:{id:definitions.id}};
  const configuration=object(object(input.components).composition),guidance=configuration.plannerGuidance;
  const maxOutputTokens=configuration.maxOutputTokens;
  const budgetSchema='https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml#/properties/discovery/properties/composition/properties/maxOutputTokens';
  if(!ctx.validator.validate(maxOutputTokens,budgetSchema).valid)throw new CompositionProposalError('The journey planner output budget is missing or invalid in its component configuration.');
  const proposalInput={...input,candidates:input.candidates.map(({origin: _origin,...candidate})=>candidate)};
  let result:CompletionResponse;
  try{result=await client.complete({model,temperature:0,max_tokens:maxOutputTokens as number,messages:[{role:'system',content:String(guidance??'Use only the supplied registered component contracts and request identities. Propose steps; never claim execution.')},{role:'user',content:JSON.stringify(proposalInput)}],tools:[{type:'function',function:{name:'propose_journey',description:'Propose a bounded composition for compiler validation. Does not invoke or save anything.',parameters}}],tool_choice:{type:'function',function:{name:'propose_journey'}}});}
  catch{throw new CompositionProposalError('The journey planner could not complete its inference request.');}
  if(result.choices[0]?.finish_reason==='length')throw new CompositionProposalError('The journey planner response was cut off before its proposal was complete.');
  const calls=result.choices[0]?.message.tool_calls;
  if(calls?.length!==1||calls[0]?.function.name!=='propose_journey')throw new CompositionProposalError('The model did not return one typed journey proposal.');
  let proposal:unknown;
  try{proposal=JSON.parse(calls[0].function.arguments);}
  catch{throw new CompositionProposalError('The journey planner returned malformed proposal JSON.');}
  if(!ctx.validator.validate(proposal,COMPOSITION_SCHEMA).valid)throw new CompositionProposalError('The typed journey proposal does not match the registered schema.');
  return proposal;
 };
}
