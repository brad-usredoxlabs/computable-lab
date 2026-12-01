import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {RuntimeAction} from './types.js';
import type {WorkflowBinding} from "./WorkflowAdmissionTypes.js";
export type {WorkflowBinding} from "./WorkflowAdmissionTypes.js";
interface Definition {default:string;unversioned:string;retainedWorkingPath?:string;retainedWorkingVersion?:string;versions:Record<string,Pick<WorkflowBinding,'presentation'|'consent'>>}
export function workflowAdmissionPolicy(ctx:Pick<AppContext,'validator'>){
 const value=parse(readFileSync(new URL('../../../config/agent/workflow-admission.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/workflow/workflow-admission.schema.yaml').valid)throw new Error('Workflow admission definitions are invalid.');
 return value as {version:1;components:Record<string,Definition>};
}
/** This selects a retained implementation contract, never execution authority.
 * A default is consulted only when creating an interaction, not during recovery. */
export function resolveWorkflow(ctx:Pick<AppContext,'validator'>&Partial<Pick<AppContext,'appConfig'>>,component:string,action?:Pick<RuntimeAction,'workflow'|'workingValues'>):WorkflowBinding|undefined{
 const overrides=ctx.appConfig?.analysis?.workflowVersions;
 if(overrides&&!ctx.validator.validate(overrides,'https://computable-lab.com/schema/computable-lab/workflow/workflow-admission.schema.yaml#/$defs/overrides').valid)throw new Error('Workflow overrides are invalid.');
 const definition=workflowAdmissionPolicy(ctx).components[component];if(!definition){if(action?.workflow)throw new Error('The retained workflow implementation is unavailable.');return;}
 if(action?.workflow){
  if(!ctx.validator.validate(action.workflow,'https://computable-lab.com/schema/computable-lab/workflow/workflow-admission.schema.yaml#/$defs/binding').valid)throw new Error('The retained workflow binding is invalid.');
  const binding=action.workflow,registered=definition.versions[binding.contractVersion];
  if(binding.component!==component||!registered||registered.presentation!==binding.presentation||registered.consent!==binding.consent)throw new Error('The retained workflow version is unavailable. Restore its compatible implementation before continuing.');
  return binding;
 }
 const retained=definition.retainedWorkingPath?.split('.').reduce<any>((value,key)=>value?.[key],action);
 const version=action?(retained?definition.retainedWorkingVersion:definition.unversioned):ctx.appConfig?.analysis?.workflowVersions?.[component]??definition.default;
 const selected=version&&definition.versions[version];if(!selected)throw new Error('The selected workflow version is unavailable for '+component+'.');
 return {version:1,component,contractVersion:version,...selected};
}
