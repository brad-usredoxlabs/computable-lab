import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {AjvValidator} from '../validation/AjvValidator.js';
import type {AppConfig} from '../config/types.js';
export interface RetrievalScope {transport:'http'|'mcp'|'native';component?:string;componentVersion?:string}
const schema=parse(readFileSync(new URL('../../../schema/query/source-rollout.schema.yaml',import.meta.url),'utf8'));
export const sourceRolloutPolicy=parse(readFileSync(new URL('../../../config/agent/source-rollout.yaml',import.meta.url),'utf8')) as {version:1;featureVersion:string;defaultStage:string;sequence:string[];stages:Record<string,{transports:string[];components:Record<string,string[]>}>};
const validator=new AjvValidator();
const overrideSchema={$schema:schema.$schema,$defs:schema.$defs,$ref:'#/$defs/override'};
if(!validator.validateWithSchema(sourceRolloutPolicy,schema).valid)throw new Error('Invalid source rollout policy.');
export function validateSourceRolloutOverride(value:unknown){if(!validator.validateWithSchema(value,overrideSchema).valid)throw new Error('Invalid provenance retrieval configuration.');}
export function retrievalAdmission(ctx:{appConfig?:AppConfig|undefined},scope:RetrievalScope={transport:'http'}){
 const override=ctx.appConfig?.provenanceRetrieval??{};
 const valid=validator.validateWithSchema(override,overrideSchema).valid;
 const featureVersion=override.featureVersion??sourceRolloutPolicy.featureVersion,stage=override.stage??sourceRolloutPolicy.defaultStage,selected=sourceRolloutPolicy.stages[stage];
 const allowed=valid&&override.readerEnabled!==false&&featureVersion===sourceRolloutPolicy.featureVersion&&!!selected?.transports.includes(scope.transport)&&(scope.transport!=='native'||!!scope.component&&!!scope.componentVersion&&!!selected.components[scope.component]?.includes(scope.componentVersion));
 return {allowed,stage,featureVersion,indexEnabled:allowed&&override.indexEnabled!==false,historicalReaderEnabled:allowed&&override.historicalReaderEnabled!==false,captureAffected:false as const,diagnostic:allowed?'Authorized read admission.':'The source reader or selected feature version is unavailable. Captured history is retained.'};
}
