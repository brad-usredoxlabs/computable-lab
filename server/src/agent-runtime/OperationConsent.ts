import type {AppContext} from '../server.js';
import {DEFAULT_CONFIG} from '../config/types.js';
import {PolicyProfileService} from '../policy/PolicyProfileService.js';
import {CONSENT_SCHEMA, evaluateOperationConsent, loadOperationConsentPolicy, OperationConsentError} from '../policy/OperationConsent.js';
import type {ActivePolicyScope, PolicyProfile} from '../policy/types.js';
import {interactionAdapter} from './InteractionAdapters.js';

/** The native owner supplies authenticated actor, source-derived scope and
 * authorized profiles. None of these are taken from model/browser payloads.
 * Phase 1 exposes the decision; admission/execution owners migrate in Phase 2. */
export async function resolveOperationConsent(ctx:AppContext,raw:unknown,request:{actor:string;scope:ActivePolicyScope;profiles?:PolicyProfile[];trigger:'user-request'|'restore'}) {
 const checked=ctx.validator.validate(raw,CONSENT_SCHEMA+'#/$defs/request');
 if(!checked.valid)throw new OperationConsentError('Invalid operation consent selector.','INVALID_OPERATION_SELECTOR',400);
 const {component,operation:id}=raw as {component:string;operation:string},policy=loadOperationConsentPolicy(ctx);
 const standalone=Object.hasOwn(policy.standalone,component)?policy.standalone[component]:undefined;
 const contract=standalone??(await interactionAdapter(ctx,component)).discovery;
 const operation=contract?.operations?.find(op=>op.id===id);
 if(!operation||!contract?.interactionPolicy)throw new OperationConsentError('This operation has no classified consent contract.');
 const bundleId=ctx.appConfig?.lab?.policyBundleId??DEFAULT_CONFIG.lab?.policyBundleId??'POL-SANDBOX';
 const bundle=ctx.policyBundleService.getBundle(bundleId);
 if(!bundle)throw new OperationConsentError('The active policy bundle is unavailable.');
 if(!ctx.validator.validate(bundle.settings,'https://computable-lab.com/schema/computable-lab/policy-bundle.schema.yaml#/properties/settings').valid)throw new OperationConsentError('The active consent settings are invalid.');
 for(const profile of request.profiles??[])if(!ctx.validator.validate(profile.settings,'https://computable-lab.com/schema/computable-lab/policy-bundle.schema.yaml#/properties/settings').valid)throw new OperationConsentError('Scoped consent settings are invalid.');
 const profile=new PolicyProfileService().resolveActiveProfile([{id:bundle.id,scope:'organization',scopeId:request.scope.organizationId,priority:Number.MIN_SAFE_INTEGER,settings:bundle.settings},...request.profiles??[]],request.scope);
 return evaluateOperationConsent({policy,component,operation,interactionPolicy:('interactionPolicy' in operation?operation.interactionPolicy:undefined)??contract.interactionPolicy,profile,actor:request.actor,trigger:request.trigger});
}
