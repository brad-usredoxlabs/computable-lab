import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object} from '../revisions/RecordRevisionService.js';
const schema='https://computable-lab.com/schema/computable-lab/';
export function nativeCreationPolicy(ctx:Pick<AppContext,'validator'>,id:string){
 const policy=parse(readFileSync(new URL('../../../config/agent/native-creation.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(policy,schema+'workflow/native-creation-task.schema.yaml#/$defs/policy').valid)throw new Error('The native creation policy is unavailable.');
 const owners=object(policy.owners);if(!Object.hasOwn(owners,id))throw new Error('The native creation owner is unavailable.');return object(owners[id]);
}
