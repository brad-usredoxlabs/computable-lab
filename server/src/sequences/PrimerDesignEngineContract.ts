import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {object} from '../revisions/RecordRevisionService.js';
import {primerPolicy} from './primerDesign.js';

/** Plain engine-semantics data for the native Primer3 region design adapter,
 * following the specificity and GC engine-contract precedent. Read-only: it
 * never invokes an engine and never substitutes for the frozen per-run
 * parameters, qualified endpoint identity or saved artifact of a design run.
 * Parameter meaning lives only in the versioned YAML; this loader enforces its
 * structure against the executed operation/parameter set derived from the
 * installed Primer3 policy and the registered parameter schema — never from
 * prose hardcoded in TypeScript. */

const contractFile=()=>readFileSync(new URL('../../../config/sequence-analysis/primer3-engine-semantics.yaml',import.meta.url),'utf8');
const parameterSchemaFile=()=>readFileSync(new URL('../../../schema/bio/primer-design-parameters.schema.yaml',import.meta.url),'utf8');

/** The executed set is derived from data: the installed Primer3 policy names
 * the constraint parameters actually passed to the engine, and the registered
 * parameter schema names the reviewable settings around them. The policy and
 * the schema must agree, or the contract cannot be trusted. */
export function executedPrimer3Parameters():string[]{
 const policy=object(primerPolicy()),schema=object(parse(parameterSchemaFile()));
 const constraints=object(object(schema.properties).constraints);
 const declared=Object.keys(object(policy.fields)).sort();
 const required=[...(constraints.required as string[]??[])].sort();
 if(declared.join()!==required.join())throw new Error('The Primer3 policy constraint fields do not match the registered parameter schema: policy ['+declared.join(', ')+'] vs schema ['+required.join(', ')+'].');
 const settings=Object.keys(object(schema.properties)).filter(name=>name!=='constraints').sort();
 return [...settings,...declared].sort();
}

/** Structural validation only. A missing parameter description, an unknown or
 * missing parameter, or an operation outside the installed policy is a loud
 * error: the contract is evidence, and undescribed evidence is refused. */
export function validatePrimer3EngineSemantics(raw:unknown):Record<string,any>{
 const contract=object(raw);
 if(contract.version!==1)throw new Error('The Primer3 engine-semantics contract must declare version: 1.');
 const limits=contract.limits;
 if(!Array.isArray(limits)||!limits.length||limits.some(limit=>typeof limit!=='string'||!limit.trim()))throw new Error('The Primer3 engine-semantics contract must declare non-empty string limits.');
 const policy=object(primerPolicy()),operations=object(contract.operations);
 // The operation identity is derived from the installed algorithm, so the
 // contract cannot drift from the adapter that executes it.
 const operationId=String(policy.algorithm).replace(/-v\d+$/,'');
 const declared=Object.keys(operations);
 if(declared.length!==1||declared[0]!==operationId)throw new Error('The Primer3 engine-semantics operations do not match the executed set: declared ['+declared.join(', ')+'] vs executed ['+operationId+'].');
 const operation=object(operations[operationId]);
 if(operation.engine!==policy.engine)throw new Error('The Primer3 engine-semantics operation must declare the installed engine: '+policy.engine+'.');
 if(operation.algorithm!==policy.algorithm)throw new Error('The Primer3 engine-semantics operation must declare the installed algorithm: '+policy.algorithm+'.');
 const declaredParameters=object(operation.parameters),names=Object.keys(declaredParameters).sort(),expected=executedPrimer3Parameters();
 if(names.join()!==expected.join())throw new Error('The Primer3 parameters do not match the executed set: declared ['+names.length+'] vs executed ['+expected.length+']; missing ['+expected.filter(name=>!names.includes(name)).join(', ')+'], unknown ['+names.filter(name=>!expected.includes(name)).join(', ')+'].');
 for(const [name,parameter] of Object.entries(declaredParameters)){
  const entry=object(parameter);
  if(typeof entry.meaning!=='string'||!entry.meaning.trim())throw new Error('The Primer3 engine-semantics contract is missing a parameter description: '+name+'.');
  if(typeof entry.unit!=='string'||!entry.unit.trim())throw new Error('The Primer3 engine-semantics contract is missing a parameter unit: '+name+'.');
 }
 return contract;
}

/** The validated contract for chatContext, read tools and the review surface. */
export function primer3EngineContract():Record<string,any>{return validatePrimer3EngineSemantics(parse(contractFile()))}
/** Evidence limits shown to the model and the review surface come from the
 * declared limits, never from prose policy hardcoded in TypeScript. */
export function primer3EngineLimits():string[]{return [...(primer3EngineContract().limits as string[])]}