import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import type {ApprovalAuthority, CompilerPolicyActionSettingKey, OperationConsentSettings, PolicyDisposition, PolicySettingOrigin, ResolvedPolicyProfile} from './types.js';

export const CONSENT_SCHEMA = 'https://computable-lab.com/schema/computable-lab/workflow/operation-consent.schema.yaml';
export type Consequence = 'presentation'|'working-state'|'exploratory-compute'|'scientific-commitment'|'automatic-entity-creation'|'substitution'|'placeholder'|'remediation'|'regulated-release'|'physical-command'|'destructive-evidence'|'external-disclosure'|'system-deployment';
export type ConsentScope = 'none'|'scientific-commitment'|'pre-execution';
export type ConsentAction = 'none'|'scientific-save'|'protected-action';
export interface InteractionConsentPolicy {version:1; mode:'legacy-review'|'consequence-based'}
export interface WorkflowDesign {intent:string;surfaces:Array<{id:string;intent:string;evidence:string[];primaryAction:string;reason:string}>}
export interface ConsentOperation {id:string;effects:string[];consequences?:Consequence[];interactionPolicy?:InteractionConsentPolicy}
type Setting = Exclude<keyof OperationConsentSettings,'analyticalPreRun'>|CompilerPolicyActionSettingKey;
interface ConsequenceRule {scope:ConsentScope;action:ConsentAction;requiresRequest:boolean;setting?:Setting;analyticalPreRun?:boolean}
export interface OperationConsentPolicy {
 version:1;
 provisionalRecords?: {
  enabled:boolean;
  writesPaused?:boolean;
  material:{
   scope:'design'; fields:['name','domain']; maxPerDesign:number; retentionHours:number;
   consumers:('design'|'simulation')[]; promotionAdapter:'local-record-creation';
  };
 };
 defaults:OperationConsentSettings;
 consequences:Record<Consequence,ConsequenceRule>;
 effectRequirements:Record<string,Consequence[]>;
 standalone:Record<string,{interactionPolicy:InteractionConsentPolicy;operations:ConsentOperation[]}>;
}
export class OperationConsentError extends Error {
 constructor(message:string,public code='OPERATION_CONSENT_UNCLASSIFIED',public status=503){super(message)}
}
export function loadOperationConsentPolicy(ctx:Pick<AppContext,'validator'>):OperationConsentPolicy {
 const policy:unknown=parse(readFileSync(new URL('../../../config/agent/operation-consent.yaml',import.meta.url),'utf8'));
 const checked=ctx.validator.validate(policy,CONSENT_SCHEMA);
 if(!checked.valid)throw new OperationConsentError('Operation consent policy is invalid: '+checked.errors.map(e=>e.path+' '+e.message).join('; '));
 return policy as OperationConsentPolicy;
}

/** Admission diagnostics are for authors, never a fallback approval card. */
export function operationConsentReasons(policy:OperationConsentPolicy,contract:{interactionPolicy?:InteractionConsentPolicy;workflow?:WorkflowDesign;operations?:ConsentOperation[]}|undefined,legacyAllowed:boolean,legacyOperations:string[]=[]):string[]{
 if(!contract?.interactionPolicy)return legacyAllowed?[]:['New components must declare consequence-based interaction policy and workflow design.'];
 const reasons:string[]=[];
 if(contract.interactionPolicy.mode==='legacy-review'&&!legacyAllowed)reasons.push('New components cannot enroll in legacy review consent.');
 if(!contract.workflow)reasons.push('Biologist workflow design is not declared.');
 const ids=new Set<string>();
 for(const operation of contract.operations??[]){
  if(operation.interactionPolicy?.mode==='legacy-review'&&!legacyAllowed&&!legacyOperations.includes(operation.id))reasons.push('New component operations cannot enroll in legacy review consent: '+operation.id);
  if(ids.has(operation.id))reasons.push('Duplicate operation identity: '+operation.id);
  ids.add(operation.id);
  reasons.push(...operationClassificationReasons(policy,operation));
 }
 return reasons;
}
function operationClassificationReasons(policy:OperationConsentPolicy,operation:ConsentOperation):string[]{
 const reasons:string[]=[];
  if(!operation.consequences?.length)return ['Operation scientific consequences are not classified: '+operation.id];
  for(const consequence of operation.consequences)if(!Object.hasOwn(policy.consequences,consequence))reasons.push('Operation consequence has no policy: '+consequence);
  for(const effect of operation.effects){
   const required=policy.effectRequirements[effect];
   if(!required)reasons.push('Machine effect has no consequence policy: '+effect);
   else if(!required.some(c=>operation.consequences!.includes(c)))reasons.push('Operation consequence does not cover '+effect+': '+operation.id);
  }
 return reasons;
}

export interface ConsentReason {consequence:Consequence;disposition:PolicyDisposition;scope:ConsentScope;action:ConsentAction;reason:string;origin:PolicySettingOrigin;ruleId?:string}

/** Policy-only evaluation over server-registered effects and authenticated request
 * scope. It never substitutes for ACL, compiler/lint, source or signature checks. */
export function evaluateOperationConsent(input:{policy:OperationConsentPolicy;component:string;operation:ConsentOperation;interactionPolicy:InteractionConsentPolicy;profile:ResolvedPolicyProfile;actor:string;trigger:'user-request'|'restore'} ) {
 const {policy,component,operation,interactionPolicy,profile,actor,trigger}=input;
 if(typeof actor!=='string'||!actor.trim())throw new OperationConsentError('Authenticated operation actor is missing.','OPERATION_ACTOR_REQUIRED',403);
 const invalid=operationClassificationReasons(policy,operation);
 if(invalid.length)throw new OperationConsentError(invalid.join(' '));
 const settings={...policy.defaults,...profile.settings.operationConsent};
 const originFor=(setting?:Setting|'analyticalPreRun'):PolicySettingOrigin=>{
  if(setting&&Object.hasOwn(profile.settings,setting))return profile.origins[setting as CompilerPolicyActionSettingKey];
  const source=[...profile.profiles].reverse().find(p=>setting&&p.settings.operationConsent?.[setting as keyof OperationConsentSettings]!==undefined);
  return source?{profileId:source.id,scope:source.scope,scopeId:source.scopeId,priority:source.priority??0}:profile.origins.operationConsent;
 };
 const reasons:ConsentReason[]=[];
 for(const consequence of operation.consequences!){
  const rule=policy.consequences[consequence],origin=originFor(rule.setting);
  const disposition=rule.requiresRequest&&trigger!=='user-request'?'deny':rule.setting?(Object.hasOwn(profile.settings,rule.setting)?profile.settings[rule.setting as CompilerPolicyActionSettingKey]:settings[rule.setting as keyof OperationConsentSettings]) as PolicyDisposition:'allow';
  reasons.push({consequence,disposition,scope:rule.scope,action:rule.action,origin,reason:rule.requiresRequest&&trigger!=='user-request'?'This operation requires a user request; restoring a view cannot start it.':rule.setting?`${rule.setting} is ${disposition} by ${origin.profileId}.`:'No additional human review for this consequence.'});
  if(rule.analyticalPreRun)for(const strict of settings.analyticalPreRun.filter(r=>r.component===component&&r.operation===operation.id))reasons.push({consequence,disposition:strict.disposition,scope:'pre-execution',action:'protected-action',origin:originFor('analyticalPreRun'),ruleId:strict.id,reason:strict.reason});
 }
 const rank={allow:0,confirm:1,deny:2} as const;
 const decisive=reasons.reduce((a,b)=>rank[b.disposition]>rank[a.disposition]?b:a);
 const requiredActions=[...new Set(reasons.map(r=>r.action).filter(a=>a!=='none'))];
 const decisionScopes=[...new Set(reasons.map(r=>r.scope).filter(s=>s!=='none'))];
 const action=reasons.some(r=>r.action==='protected-action')?'protected-action':reasons.some(r=>r.action==='scientific-save')?'scientific-save':'none';
 return {version:1 as const,configuredAuthority:profile.settings.approvalAuthority,commitmentRules:(settings.scientificCommitments??[]).filter(rule=>rule.component===component&&rule.operation===operation.id),actor,scope:profile.scope,component,operation:operation.id,contractMode:interactionPolicy.mode,
  disposition:({allow:'allowed',confirm:'needs-confirmation',deny:'blocked'} as const)[decisive.disposition],
  decisionScope:decisionScopes.includes('pre-execution')?'pre-execution':decisionScopes.includes('scientific-commitment')?'scientific-commitment':'none',
  decisionScopes,action,requiredActions,authority:decisive.disposition==='confirm'?profile.settings.approvalAuthority:'none' as ApprovalAuthority,
  additionalReview:decisive.disposition==='confirm',
  automaticPathEligible:interactionPolicy.mode==='consequence-based'&&decisive.disposition==='allow'&&action==='none',reasons};
}
