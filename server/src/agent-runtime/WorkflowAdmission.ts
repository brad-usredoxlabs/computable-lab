import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {object} from '../revisions/RecordRevisionService.js';
import type {AppContext} from '../server.js';
import type {RuntimeAction} from './types.js';
import type {WorkflowBinding} from "./WorkflowAdmissionTypes.js";
export type {WorkflowBinding} from "./WorkflowAdmissionTypes.js";
type RetainedAction = Pick<RuntimeAction,'workingValues'|'workflow'> & Partial<Pick<RuntimeAction,'status'|'review'>>;
interface Definition {acceptedHandoff?:{operation:string;resultKey:string;field:string};default:string;unversioned:string;retainedWorkingPath?:string;retainedWorkingVersion?:string;versions:Record<string,Pick<WorkflowBinding,'presentation'|'consent'>>}
export function workflowAdmissionPolicy(ctx:Pick<AppContext,'validator'>){
 const value=parse(readFileSync(new URL('../../../config/agent/workflow-admission.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/workflow/workflow-admission.schema.yaml').valid)throw new Error('Workflow admission definitions are invalid.');
 return value as {version:1;components:Record<string,Definition>};
}
// A completed native save with the same pinned selection is a clean entry to the
// next workflow. Outstanding reviews, jobs and historical results keep their owner.
function atAcceptedHandoff(action:RetainedAction, rule:NonNullable<Definition['acceptedHandoff']>){
 const values=action.workingValues;
 if(action.status!=='pending'||action.review||values.nativeReview||values.pendingCompile||values.saveError||object(values.execution).phase==='running')return false;
 const receipt=object(values.lastAccepted),saved=object(object(receipt.result)[rule.resultKey]);
 const selection=object(object(values.fields)[rule.field]),revision=object(saved.revisionRef).id;
 return receipt.operation===rule.operation&&typeof saved.id==='string'&&saved.id===selection.id&&typeof revision==='string'&&revision===object(selection.revisionRef).id;
}
/** Selects the presentation and consent contract. Native operations still authorize each request. */
export function resolveWorkflow(ctx:Pick<AppContext,'validator'>&Partial<Pick<AppContext,'appConfig'>>,component:string,action?:RetainedAction):WorkflowBinding|undefined{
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
 const entryVersion=overrides?.[component]??definition.default;
 let version:string|undefined=entryVersion;
 if(action){
  if(retained)version=definition.retainedWorkingVersion;
  else if(!definition.acceptedHandoff||!atAcceptedHandoff(action,definition.acceptedHandoff))version=definition.unversioned;
 }
 const selected=version&&definition.versions[version];if(!version||!selected)throw new Error('The selected workflow version is unavailable for '+component+'.');
 return {version:1,component,contractVersion:version,...selected};
}
