import {readFileSync} from 'node:fs';
import {parse} from 'yaml';
import type {AppContext} from '../server.js';
import {object,contentHash,RecordRevisionService} from '../revisions/RecordRevisionService.js';
import {resolveOperationConsent} from '../agent-runtime/OperationConsent.js';
import {AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js';
import type {AccessAction} from '../security/AccessControlService.js';
export const COMMITMENT_SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/scientific-commitment.schema.yaml';
export function scientificCommitmentPolicy(ctx:Pick<AppContext,'validator'>){
 const raw=parse(readFileSync(new URL('../../../config/analysis/scientific-commitment.yaml',import.meta.url),'utf8'));
 if(!ctx.validator.validate(raw,COMMITMENT_SCHEMA).valid)throw new AgentRuntimeError('Scientific commitment policy is invalid.',503);
 return raw as {authorities:Record<string,{scopePaths:string[];action:AccessAction}>;defaults:{partialResults:'allow'|'confirm'|'deny';signature:null}};
}
export async function scientificSavePolicy(ctx:AppContext,actor:string,runId:string,selector:{component:string;operation:string},partial=false){
 const run=await ctx.store.get(runId);if(!run||!await ctx.authorizationService.canAccess(actor,'read',run))throw new AgentRuntimeError('The scientific scope is unavailable.',403);
 const payload:Record<string,any>={...object(run.payload),recordId:run.recordId},policy=scientificCommitmentPolicy(ctx),decision=await resolveOperationConsent(ctx,selector,{actor,trigger:'user-request',scope:{organizationId:String(payload.organizationId??ctx.appConfig?.lab?.policyBundleId??'POL-SANDBOX'),runId,...(payload.projectId?{projectId:payload.projectId}:{}),...(payload.labId?{labId:payload.labId}:{})}});
 const rank={allow:0,confirm:1,deny:2},partialRules=decision.commitmentRules.filter(r=>partial&&r.partialResults),partialDisposition=partialRules.reduce<'allow'|'confirm'|'deny'>((a,r)=>rank[r.partialResults!]>rank[a]?r.partialResults!:a,partial?policy.defaults.partialResults:'allow');
 const signatures=[...new Map(decision.commitmentRules.filter(r=>r.signature).map(r=>[contentHash(r.signature),{...r.signature!,ruleId:r.id,reason:r.reason}])).values()];
 const additionalReview=decision.additionalReview||partialDisposition==='confirm'||signatures.length>0,authority=additionalReview?decision.configuredAuthority:decision.authority;
 const {authorized,resource}=await scientificAuthority(ctx,actor,payload,authority),blocked=decision.disposition==='blocked'||partialDisposition==='deny';
 return {...decision,authority,additionalReview,partialDisposition,signatureRequirements:signatures,authorized,canSave:!blocked&&authorized,...(resource?{authorityRecordId:resource.recordId}:{}),diagnostic:blocked?[...decision.reasons.filter(r=>r.disposition==='deny').map(r=>r.reason),...partialRules.filter(r=>r.partialResults==='deny').map(r=>r.reason)].join(' ')||'This partial analysis is blocked by policy.':!authorized?'Saving this scientific decision requires '+authority+' authority on its scope.':''};
}
/** Authority meanings are shared with standard adoption; application code does
 * not translate a configured authority into an arbitrary local role. */
export async function scientificAuthority(ctx:AppContext,actor:string,payload:Record<string,any>,authority:string){
 const rule=scientificCommitmentPolicy(ctx).authorities[authority],authorityId=rule?.scopePaths.map(key=>key.split('.').reduce<any>((v,k)=>v?.[k],payload)).find(v=>typeof v==='string'&&v),resource=typeof authorityId==='string'?await ctx.store.get(authorityId):undefined;
 return {resource,authorized:authority==='none'||!!(resource&&rule&&await ctx.authorizationService.canAccess(actor,rule.action,resource))};
}
export async function verifyDecisionSignatures(ctx:AppContext,actor:string,subject:{recordId:string;payload:unknown},requirements:Array<{action:string;statement:string}>,refs:string[]){
 const expectedHash=contentHash(subject.payload),found=new Set<string>();
 for(const id of refs){
  const record=await ctx.store.get(id);if(!record||!await ctx.authorizationService.canAccess(actor,'read',record)||!ctx.validator.validate(record.payload,'https://computable-lab.com/schema/computable-lab/signature.schema.yaml').valid)throw new AgentRuntimeError('A required signature is unavailable.',403);
  const p=object(record.payload),signed=object(p.subject),meaning=object(p.meaning),requirement=requirements.find(r=>r.action===p.action&&r.statement===meaning.statement);
  if(!requirement||p.signedBy!==actor||signed.recordId!==subject.recordId||meaning.code!==p.action||object(p.authentication).method!=='password_reauthentication'||signed.contentHash!==expectedHash||!object(signed.revisionRef).id)throw new AgentRuntimeError('The signature does not authorize this exact scientific decision and meaning.',409);
  const snapshot=await new RecordRevisionService(ctx.store).read(signed.revisionRef as {id:string},subject.recordId);
  if(snapshot.payload.contentHash!==expectedHash)throw new AgentRuntimeError('The signed decision changed. Sign its current exact version.',409);
  found.add(contentHash(requirement));
 }
 if(requirements.some(r=>!found.has(contentHash(r))))throw new AgentRuntimeError('Sign the exact scientific decision with the required meaning before saving.',403);
}
