import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {object} from '../revisions/RecordRevisionService.js';
import {specificityPolicy} from './SpecificityWorkspace.js';

/** Plain engine-semantics data for the bounded specificity checks, following
 * the GC and oligo-placement engine-contract precedent. Read-only: it never
 * invokes an engine and never substitutes for the frozen per-run parameters,
 * qualified endpoint identity or saved artifact of a specificity run.
 * Parameter meaning lives only in the versioned YAML; this loader enforces
 * its structure against the executed operation/parameter set derived from the
 * installed policy and the registered parameter schema — never from prose
 * hardcoded in TypeScript. */

const contractFile=()=>readFileSync(new URL('../../../config/sequence-analysis/specificity-engine-semantics.yaml',import.meta.url),'utf8');
const parameterSchemaFile=()=>readFileSync(new URL('../../../schema/bio/specificity-parameters.schema.yaml',import.meta.url),'utf8');

/** The executed set is derived from data: the registered specificity policy
 * names the engines actually executed, and the registered parameter schema
 * names the parameters each engine executes. */
export function executedSpecificityOperations():Record<string,string[]>{
 const policy=object(specificityPolicy()),schema=object(parse(parameterSchemaFile()));
 return Object.fromEntries(Object.entries(object(policy.methods)).map(([kind,method])=>{
  const engine=String(object(method).engine);
  const required=object(object(object(object(schema.properties)[kind]).properties).parameters).required as string[];
  return [engine,[...required].sort()];
 }));
}

/** Structural validation only. A missing parameter description, an unknown or
 * missing operation, or a parameter outside the executed set is a loud error:
 * the contract is evidence, and undescribed evidence is refused. */
export function validateSpecificityEngineSemantics(raw:unknown):Record<string,any>{
 const contract=object(raw);
 if(contract.version!==1)throw new Error('The specificity engine-semantics contract must declare version: 1.');
 const limits=contract.limits;
 if(!Array.isArray(limits)||!limits.length||limits.some(limit=>typeof limit!=='string'||!limit.trim()))throw new Error('The specificity engine-semantics contract must declare non-empty string limits.');
 const executed=executedSpecificityOperations(),operations=object(contract.operations);
 const declared=Object.keys(operations).sort(),expected=Object.keys(executed).sort();
 if(declared.join()!==expected.join())throw new Error('The specificity engine-semantics operations do not match the executed set: declared ['+declared.join(', ')+'] vs executed ['+expected.join(', ')+'].');
 for(const [engine,parameters] of Object.entries(executed)){
  const operation=object(object(operations)[engine]),declaredParameters=object(operation.parameters);
  const names=Object.keys(declaredParameters).sort();
  if(names.join()!==parameters.join())throw new Error('The '+engine+' specificity parameters do not match the executed set: declared ['+names.join(', ')+'] vs executed ['+parameters.join(', ')+'].');
  for(const [name,parameter] of Object.entries(declaredParameters)){
   const entry=object(parameter);
   if(typeof entry.meaning!=='string'||!entry.meaning.trim())throw new Error('The specificity engine-semantics contract is missing a parameter description: '+engine+'.'+name+'.');
   if(typeof entry.unit!=='string'||!entry.unit.trim())throw new Error('The specificity engine-semantics contract is missing a parameter unit: '+engine+'.'+name+'.');
  }
 }
 return contract;
}

/** The validated contract for chatContext, read tools and the review surface. */
export function specificityEngineContract():Record<string,any>{return validateSpecificityEngineSemantics(parse(contractFile()))}
/** Evidence limits shown to the model and the review surface come from the
 * declared limits, never from prose policy hardcoded in TypeScript. */
export function specificityEngineLimits():string[]{return [...(specificityEngineContract().limits as string[])]}
