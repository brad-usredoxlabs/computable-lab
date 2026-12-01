import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
export interface ExperienceObservation {kind:'evidence-visible'|'confirmation'|'committed'|'exported';atMs:number;consequence?:string;scope?:'scientific-commitment'|'pre-execution'|'none';ruleId?:string;reason?:string;valuesHash?:string}
export interface ScientistExperience {version:1;component:string;contractVersion:string;observations:ExperienceObservation[]}
/** Verifies observations made by real campaigns; this function neither supplies
 * observations nor certifies a domain's scientific numerical truth. */
export function qualifyScientistExperience(ctx:Pick<AppContext,'validator'>,raw:unknown){
 const schema='https://computable-lab.com/schema/computable-lab/workflow/scientist-experience.schema.yaml',policy=parse(readFileSync(new URL('../../../config/agent/scientist-experience.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(policy,schema+'#/$defs/policy').valid)throw new Error('Scientist experience qualification policy is invalid.');
 if(!ctx.validator.validate(raw,schema).valid)throw new Error('Actual scientist experience observations are required.');
 const evidence=raw as ScientistExperience,events=evidence.observations,first=events.findIndex(e=>e.kind==='evidence-visible');
 if(first<0||events.some((e,i)=>i>0&&e.atMs<events[i-1]!.atMs))throw new Error('Ordered observations of actual visible evidence are required.');
 let routine=0;
 for(const [i,event]of events.entries())if(event.kind==='confirmation'){
  const protectedAction=event.scope===policy.protectedConfirmationScope&&!!event.ruleId&&!!event.reason;
  if(!protectedAction&&i<first)routine++;
  if(!protectedAction&&(!policy.commitConsequences.includes(event.consequence)||event.scope!=='scientific-commitment'))throw new Error('Software mechanics cannot be human confirmation tasks.');
 }
 if(routine>policy.maximumRoutineConfirmationsBeforeEvidence)throw new Error('A routine confirmation blocked access to the evidence.');
 const reviews=events.filter(e=>e.kind==='confirmation'&&e.valuesHash);
 const commits=events.filter(e=>e.kind==='committed'),exports=events.filter(e=>e.kind==='exported');
 if(reviews.some(r=>!commits.some(c=>c.atMs>=r.atMs&&c.valuesHash===r.valuesHash))||!commits.length||!exports.length||commits.some(e=>!e.valuesHash)||exports.some(e=>!e.valuesHash||!commits.some(c=>c.valuesHash===e.valuesHash&&c.atMs<=e.atMs)))throw new Error('Saved and exported values must match a frozen scientific decision.');
 return {profile:policy.profile,component:evidence.component,contractVersion:evidence.contractVersion,firstEvidenceAtMs:events[first]!.atMs,confirmations:events.filter(e=>e.kind==='confirmation').length,exactFinalValues:true as const,scientific:'not-certified' as const};
}
