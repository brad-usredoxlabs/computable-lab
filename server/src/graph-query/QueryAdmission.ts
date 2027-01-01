import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import {AjvValidator} from '../validation/AjvValidator.js';
import type {AppConfig} from '../config/types.js';
import type {RetrievalScope} from '../retrieval/SourceRollout.js';
import {ComposableError} from './ComposableCatalog.js';
import type {ComposableCatalog,ComposableGraphQuery,QueryAdmissionInfo} from './composableTypes.js';
const schema=parse(readFileSync(new URL('../../../schema/query/query-rollout.schema.yaml',import.meta.url),'utf8'));
const policy=parse(readFileSync(new URL('../../../config/agent/query-rollout.yaml',import.meta.url),'utf8'),{merge:true}) as {featureVersion:string;defaultStage:string;stages:Record<string,{transports:string[];components:Record<string,string[]>;nodeKinds:string[];relations:string[];operators:string[]}>};
const validator=new AjvValidator(),overrideSchema={$schema:schema.$schema,$defs:schema.$defs,$ref:'#/$defs/override'};
if(!validator.validateWithSchema(policy,schema).valid)throw new Error('Invalid composable query rollout policy.');
export function validateQueryRolloutOverride(value:unknown){if(!validator.validateWithSchema(value,overrideSchema).valid)throw new Error('Invalid composable query admission configuration.');}
export function queryAdmission(config:AppConfig|undefined,scope:RetrievalScope={transport:'http'}):QueryAdmissionInfo{
 const override=config?.graphQueries??{},featureVersion=override.featureVersion??policy.featureVersion,stage=override.stage??policy.defaultStage,selected=policy.stages[stage];
 const allowed=validator.validateWithSchema(override,overrideSchema).valid&&override.readerEnabled!==false&&featureVersion===policy.featureVersion&&!!selected?.transports.includes(scope.transport)&&(scope.transport!=='native'||!!scope.component&&!!scope.componentVersion&&!!selected.components[scope.component]?.includes(scope.componentVersion));
 return {featureVersion,stage,allowed,captureAffected:false,nodeKinds:allowed?[...selected!.nodeKinds]:[],relations:allowed?[...selected!.relations]:[],operators:allowed?selected!.operators.filter(op=>!override.operators||override.operators.includes(op)):[]};
}
/** Vocabulary and operations come from installed data. This is admission, not
 * a second compiler or a grant of source access. Both gates must succeed. */
export function assertQueryAdmission(query:ComposableGraphQuery,admission:QueryAdmissionInfo,catalog:ComposableCatalog){
 const features=new Set<string>(),kinds=new Set<string>(),relations=new Set<string>(),values=new Set(catalog.operators.values);
 const walk=(value:unknown)=>{if(!value||typeof value!=='object')return;const v=value as Record<string,any>;
  if(typeof v.op==='string')features.add(v.op);if(values.has(v.kind))features.add(v.kind);
  if(Array.isArray(v.nodes))for(const n of v.nodes)kinds.add(n.kind);
  if(Array.isArray(v.edges)&&v.edges.length){features.add('join');for(const e of v.edges){relations.add(e.via);if(e.length&&(e.length.min!==1||e.length.max!==1))features.add('paths')}}
  if(Array.isArray(v.optional)&&v.optional.length)features.add('optional');if(Array.isArray(v.seeds)&&v.seeds.length)features.add('seeds');
  if(['exact','as-used','explicit','action-bound'].includes(v.mode))features.add('versions');
  for(const item of Object.values(value))walk(item);
 };walk(query);
 if(!admission.allowed||[...features].some(op=>!admission.operators.includes(op))||[...kinds].some(kind=>!admission.nodeKinds.includes(kind))||[...relations].some(relation=>!admission.relations.includes(relation)))throw new ComposableError('version-not-admitted','This query needs operators, relationships or sources outside the currently admitted query stage. Inspect capabilities or choose a narrower question.','none');
}
