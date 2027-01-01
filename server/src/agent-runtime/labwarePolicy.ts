import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
export interface LabwarePhase {schema:string;recordSchema:string;recordKind:string;idPrefix:string;output:string;next:string|null;reference?:{field:string;output:string;type:string}}
export interface LabwarePolicy {version:1;journey:string;returnType:string;surface:string;reviewAdapter:string;initialPhase:string;phases:Record<string,LabwarePhase>}
export function labwarePolicy(ctx:Pick<AppContext,'validator'>):LabwarePolicy {
 const raw=parse(readFileSync(new URL('../../../config/agent/labware-creation.yaml',import.meta.url),'utf8'));
 const checked=ctx.validator.validate(raw,'https://computable-lab.com/schema/computable-lab/labware-creation-intent.schema.yaml#/$defs/policy');
 if(!checked.valid)throw new Error('The native labware creation policy is invalid.');
 return raw as LabwarePolicy;
}
