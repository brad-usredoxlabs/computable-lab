import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {recordHarness} from '../contracts/recordHarness.js';
import {CONSENT_SCHEMA,evaluateOperationConsent,loadOperationConsentPolicy,operationConsentReasons,type Consequence,type OperationConsentPolicy} from './OperationConsent.js';
import {PolicyProfileService} from './PolicyProfileService.js';
import type {PolicyProfile} from './types.js';
import {resolveOperationConsent} from '../agent-runtime/OperationConsent.js';
import {interactionInstallation,loadInteractionAdapters} from '../agent-runtime/InteractionAdapters.js';

let h:Awaited<ReturnType<typeof recordHarness>>,policy:OperationConsentPolicy;
const scope={organizationId:'org',labId:'lab',projectId:'project',runId:'run'};
beforeAll(async()=>{h=await recordHarness();policy=loadOperationConsentPolicy(h.ctx)});
afterAll(async()=>{await h?.close()});
function evaluate(consequences:Consequence[],options:{bundle?:string;effects?:string[];profiles?:PolicyProfile[];trigger?:'user-request'|'restore';component?:string;operation?:string}={}){
 const bundle=h.ctx.policyBundleService.getBundle(options.bundle??'POL-REGULATED')!;
 const profile=new PolicyProfileService().resolveActiveProfile([{id:bundle.id,scope:'organization',scopeId:'org',priority:Number.MIN_SAFE_INTEGER,settings:bundle.settings},...options.profiles??[]],scope);
 return evaluateOperationConsent({policy,actor:'USR-CONTRACT',component:options.component??'analysis-fixture',operation:{id:options.operation??'analyze',effects:options.effects??['read'],consequences},profile,interactionPolicy:{version:1,mode:'consequence-based'},trigger:options.trigger??'user-request'});
}

describe('consequence-based consent through the real YAML/schema and scoped policy service',()=>{
 it('validates the shipped policy and bundles through Ajv',()=>{
  expect(h.ctx.validator.validate(policy,CONSENT_SCHEMA).valid).toBe(true);
  for(const bundle of h.ctx.policyBundleService.listBundles())expect(h.ctx.validator.validate(bundle,'https://computable-lab.com/schema/computable-lab/policy-bundle.schema.yaml').valid).toBe(true);
 });
 it('refuses policy configuration that adds layout approval or a blanket analytical gate',()=>{
  const presentation=structuredClone(policy) as any;
  presentation.consequences.presentation.setting='scientificCommitment';
  expect(h.ctx.validator.validate(presentation,CONSENT_SCHEMA).valid).toBe(false);
  const analysis=structuredClone(policy) as any;
  analysis.consequences['exploratory-compute'].setting='physicalCommand';
  expect(h.ctx.validator.validate(analysis,CONSENT_SCHEMA).valid).toBe(false);
 });
 it.each(['POL-SANDBOX','POL-NOTEBOOK','POL-TRACKED','POL-REGULATED'])('%s permits presentation, retained working data and requested exploratory computation without review',bundle=>{
  for(const consequences of [['presentation'],['working-state'],['working-state','exploratory-compute']] as Consequence[][]){
   const result=evaluate(consequences,{bundle,effects:consequences.includes('exploratory-compute')?['domain_mutation','compute_submission']:['read']});
   expect(result).toMatchObject({disposition:'allowed',decisionScope:'none',action:'none',additionalReview:false,automaticPathEligible:true});
  }
  // Technical artifacts/session persistence must not inherit automatic-entity-creation gates.
  expect(evaluate(['working-state'],{bundle,effects:['domain_mutation']})).toMatchObject({disposition:'allowed'});
 });
 it('requires a user request for computation while allowing passive viewing/restoration',()=>{
  expect(evaluate(['exploratory-compute'],{effects:['compute_submission'],trigger:'restore'})).toMatchObject({disposition:'blocked',automaticPathEligible:false,reasons:[expect.objectContaining({reason:expect.stringContaining('restoring a view')})]});
  expect(evaluate(['presentation'],{trigger:'restore'}).disposition).toBe('allowed');
 });
 it('distinguishes a deliberate scientific Save from additional regulated review',()=>{
  expect(evaluate(['scientific-commitment'],{bundle:'POL-SANDBOX',effects:['domain_mutation']})).toMatchObject({disposition:'allowed',action:'scientific-save',decisionScope:'scientific-commitment',additionalReview:false,automaticPathEligible:false});
  expect(evaluate(['scientific-commitment'])).toMatchObject({disposition:'needs-confirmation',decisionScope:'scientific-commitment',action:'scientific-save',authority:'qa-reviewer',additionalReview:true,automaticPathEligible:false});
 });
 it('applies a named strict rule only to its declared component/operation and returns the actual reason and origin',()=>{
  const profiles:PolicyProfile[]=[{id:'run-strict-analysis',scope:'run',scopeId:'run',settings:{operationConsent:{analyticalPreRun:[{id:'validated-method-review',component:'analysis-fixture',operation:'analyze',disposition:'confirm',reason:'The validated analytical procedure requires review before this computation.'}]}}}];
  const result=evaluate(['exploratory-compute'],{profiles});
  expect(result).toMatchObject({disposition:'needs-confirmation',decisionScope:'pre-execution',automaticPathEligible:false});
  expect(result.reasons).toContainEqual(expect.objectContaining({ruleId:'validated-method-review',reason:expect.stringContaining('validated analytical procedure'),origin:expect.objectContaining({profileId:'run-strict-analysis',scope:'run'})}));
  expect(evaluate(['exploratory-compute'],{profiles,operation:'other-analysis'}).disposition).toBe('allowed');
  expect(evaluate(['exploratory-compute'],{profiles,component:'other-component'}).disposition).toBe('allowed');
  expect(evaluate(['presentation'],{profiles}).disposition).toBe('allowed');
  expect(evaluate(['scientific-commitment'],{profiles}).disposition).toBe('needs-confirmation');
 });
 it('inherits individual consent settings without losing broader strict rules, and ignores unrelated scopes',()=>{
  const profiles:PolicyProfile[]=[
   {id:'lab-review',scope:'lab',scopeId:'lab',settings:{operationConsent:{scientificCommitment:'confirm',analyticalPreRun:[{id:'lab-check',component:'analysis-fixture',operation:'analyze',disposition:'confirm',reason:'Lab-specific analytical review.'}]}}},
   {id:'run-setting',scope:'run',scopeId:'run',settings:{operationConsent:{externalDisclosure:'deny'}}},
   {id:'other-run',scope:'run',scopeId:'other',settings:{operationConsent:{scientificCommitment:'allow',analyticalPreRun:[]}}},
  ];
  expect(evaluate(['exploratory-compute'],{profiles}).reasons).toContainEqual(expect.objectContaining({ruleId:'lab-check',origin:expect.objectContaining({profileId:'lab-review'})}));
  expect(evaluate(['scientific-commitment'],{profiles}).reasons[0]?.origin.profileId).toBe('lab-review');
  expect(evaluate(['external-disclosure'],{profiles}).disposition).toBe('blocked');
 });
 it('accumulates strict analytical rules with denial taking precedence over review',()=>{
  const profiles:PolicyProfile[]=[{id:'strict-run',scope:'run',scopeId:'run',settings:{operationConsent:{analyticalPreRun:[
   {id:'review',component:'analysis-fixture',operation:'analyze',disposition:'confirm',reason:'Review the input.'},
   {id:'hold',component:'analysis-fixture',operation:'analyze',disposition:'deny',reason:'The validated procedure is on hold.'},
  ]}}}];
  const decision=evaluate(['exploratory-compute'],{profiles});
  expect(decision).toMatchObject({disposition:'blocked',decisionScope:'pre-execution',automaticPathEligible:false});
  expect(decision.reasons.filter(r=>r.ruleId).map(r=>r.ruleId)).toEqual(['review','hold']);
 });
 it.each([
  ['physical-command','physical_execution'],['destructive-evidence','destructive_write'],['external-disclosure','external_disclosure'],['regulated-release','domain_mutation'],
 ] as const)('retains the protected %s boundary even alongside an allowed presentation', (consequence,effect)=>{
  expect(evaluate(['presentation',consequence],{bundle:'POL-SANDBOX',effects:[effect]})).toMatchObject({disposition:'needs-confirmation',additionalReview:true,automaticPathEligible:false});
 });
 it('preserves both scientific-save and physical-action requirements regardless of declaration order',()=>{
  for(const consequences of [['scientific-commitment','physical-command'],['physical-command','scientific-commitment']] as Consequence[][]){
   const decision=evaluate(consequences,{effects:['domain_mutation','physical_execution']});
   expect(decision).toMatchObject({disposition:'needs-confirmation',decisionScope:'pre-execution',action:'protected-action',automaticPathEligible:false});
   expect(decision.requiredActions).toEqual(expect.arrayContaining(['scientific-save','protected-action']));
   expect(decision.decisionScopes).toEqual(expect.arrayContaining(['scientific-commitment','pre-execution']));
  }
 });
 it('retains automatic entity creation/substitution controls and combines all effects with deny winning',()=>{
  expect(evaluate(['automatic-entity-creation'],{effects:['automatic_entity_creation']})).toMatchObject({disposition:'blocked',action:'scientific-save'});
  expect(evaluate(['substitution']).disposition).toBe('needs-confirmation');
  const profiles:PolicyProfile[]=[{id:'no-physical-commands',scope:'project',scopeId:'project',settings:{operationConsent:{physicalCommand:'deny'}}}];
  expect(evaluate(['working-state','exploratory-compute','physical-command'],{profiles,effects:['compute_submission','physical_execution']})).toMatchObject({disposition:'blocked',decisionScope:'pre-execution',automaticPathEligible:false});
  expect(evaluate(['system-deployment'],{bundle:'POL-SANDBOX',effects:['deployment']}).disposition).toBe('blocked');
 });
 it.each(['physical_execution','destructive_write','external_disclosure','automatic_entity_creation','deployment','compute_submission','domain_mutation','unknown_effect'])('refuses presentation-only classification of %s as an author error',effect=>{
  expect(()=>evaluate(['presentation'],{effects:[effect]})).toThrow(/consequence|policy/);
 });
 it('rejects unclassified operations rather than asking the biologist to approve them',()=>{
  expect(()=>evaluate([])).toThrow(/not classified/);
  expect(operationConsentReasons(policy,{operations:[]},false)).toContain('New components must declare consequence-based interaction policy and workflow design.');
 });
 it('rejects malformed/wildcard strict rules instead of inventing a broad high-regulation gate',()=>{
  const settings={analyticalPreRun:[{id:'bad',component:'*',operation:'*',disposition:'confirm',reason:'Unscoped.'}]};
  expect(h.ctx.validator.validate(settings,CONSENT_SCHEMA+'#/$defs/settings').valid).toBe(false);
  expect(h.ctx.validator.validate({scientificCommitment:'sometimes'},CONSENT_SCHEMA+'#/$defs/settings').valid).toBe(false);
 });
 it('does not mutate reusable policy profile settings during resolution',()=>{
  const profiles:PolicyProfile[]=[{id:'run-rule',scope:'run',scopeId:'run',settings:{operationConsent:{analyticalPreRun:[]}}}];
  const resolved=new PolicyProfileService().resolveActiveProfile(profiles,scope);
  resolved.settings.operationConsent!.analyticalPreRun!.push({id:'local',component:'fixture',operation:'run',disposition:'deny',reason:'Local edit.'});
  expect(profiles[0]!.settings.operationConsent!.analyticalPreRun).toEqual([]);
  const bundle=h.ctx.policyBundleService.resolveSettings('POL-REGULATED');bundle.operationConsent!.analyticalPreRun!.push({id:'local',component:'fixture',operation:'run',disposition:'deny',reason:'Local edit.'});
  expect(h.ctx.policyBundleService.resolveSettings('POL-REGULATED').operationConsent!.analyticalPreRun).toEqual([]);
 });
});

describe('server-owned registered operation decision',()=>{
 const request={actor:'USR-CONTRACT',scope,trigger:'user-request' as const};
 it('classifies actual GC and workstate operations while explicitly retaining legacy admission',async()=>{
  const settings=h.ctx.appConfig;
  h.ctx.appConfig={...settings,lab:{...settings?.lab,policyBundleId:'POL-REGULATED'}} as typeof h.ctx.appConfig;
  const create=vi.spyOn(h.ctx.store,'create'),update=vi.spyOn(h.ctx.store,'update'),remove=vi.spyOn(h.ctx.store,'delete');
  try{
   expect(await resolveOperationConsent(h.ctx,{component:'workstate',operation:'compose-workstate'},request)).toMatchObject({disposition:'allowed',action:'none',contractMode:'consequence-based',automaticPathEligible:true});
   expect(await resolveOperationConsent(h.ctx,{component:'gc-analysis',operation:'execute-integration'},request)).toMatchObject({disposition:'allowed',additionalReview:false,contractMode:'legacy-review',automaticPathEligible:false});
   for(const operation of ['integrate-gc','save-gc-sample-collection','save-gc-comparison','finish-gc-comparison'])expect(await resolveOperationConsent(h.ctx,{component:'gc-analysis',operation},request)).toMatchObject({disposition:'needs-confirmation',action:'scientific-save',automaticPathEligible:false});
   expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();expect(remove).not.toHaveBeenCalled();
  }finally{h.ctx.appConfig=settings;vi.restoreAllMocks()}
 });
 it('re-evaluates the active bundle and scoped settings on every call',async()=>{
  const original=h.ctx.appConfig;
  try{
   h.ctx.appConfig={...original,lab:{...original?.lab,policyBundleId:'POL-SANDBOX'}} as typeof h.ctx.appConfig;
   const raw={component:'gc-review',operation:'finish-gc-review'};
   expect((await resolveOperationConsent(h.ctx,raw,request)).additionalReview).toBe(false);
   h.ctx.appConfig!.lab!.policyBundleId='POL-REGULATED';
   expect((await resolveOperationConsent(h.ctx,raw,request)).additionalReview).toBe(true);
   await expect(resolveOperationConsent(h.ctx,raw,{...request,profiles:[{id:'bad',scope:'run',scopeId:'run',settings:{operationConsent:{scientificCommitment:'bogus' as any}}}]})).rejects.toThrow(/invalid/);
   h.ctx.appConfig!.lab!.policyBundleId='POL-UNAVAILABLE';
   await expect(resolveOperationConsent(h.ctx,raw,request)).rejects.toThrow(/bundle is unavailable/);
  }finally{h.ctx.appConfig=original}
 });
 it('rejects browser/model classification, actor, policy and consent overrides in the selector',async()=>{
  for(const extra of [{consequences:['presentation']},{actor:'USR-OTHER'},{policyBundleId:'POL-SANDBOX'},{additionalReview:false}])await expect(resolveOperationConsent(h.ctx,{component:'gc-review',operation:'finish-gc-review',...extra},request)).rejects.toMatchObject({code:'INVALID_OPERATION_SELECTOR',status:400});
  await expect(resolveOperationConsent(h.ctx,{component:'gc-review',operation:'finish-gc-review'},{...request,actor:''})).rejects.toMatchObject({status:403});
 });
 it('admits private standard trials under regulated policy and keeps final adoption and strict pre-run rules separate',async()=>{
  const original=h.ctx.appConfig,bundle=h.ctx.policyBundleService.getBundle('POL-REGULATED')!,settings=structuredClone(bundle.settings);
  try{
   h.ctx.appConfig={...original,lab:{...original?.lab,policyBundleId:'POL-REGULATED'}} as typeof h.ctx.appConfig;
   for(const operation of ['update-working-analysis','analyze-working-samples','identify-working-standard'])expect(await resolveOperationConsent(h.ctx,{component:'gc-review',operation},request)).toMatchObject({automaticPathEligible:true,additionalReview:false});
   expect(await resolveOperationConsent(h.ctx,{component:'gc-review',operation:'save-working-standard'},request)).toMatchObject({automaticPathEligible:false,additionalReview:true,authority:'qa-reviewer',action:'scientific-save'});
   bundle.settings.operationConsent!.analyticalPreRun=[{id:'strict-standard-trial',component:'gc-review',operation:'analyze-working-samples',disposition:'confirm',reason:'Validated procedure requires a pre-run review.'}];
   expect(await resolveOperationConsent(h.ctx,{component:'gc-review',operation:'analyze-working-samples'},request)).toMatchObject({automaticPathEligible:false,additionalReview:true});
   expect(await resolveOperationConsent(h.ctx,{component:'gc-review',operation:'identify-working-standard'},request)).toMatchObject({automaticPathEligible:true,additionalReview:false});
  }finally{h.ctx.appConfig=original;bundle.settings=settings}
 });
 it('enforces classifications at component installation and requires new components to declare workflow intent',async()=>{
  const registry=await loadInteractionAdapters(h.ctx);
  registry.adapters['gc-review']!.discovery!.operations!.find(op=>op.id==='attach-gc-package')!.consequences=['presentation'];
  const inspected=await interactionInstallation(h.ctx,registry);
  expect(inspected.components.find(c=>c.id==='gc-review')?.reasons).toContain('Operation consequence does not cover domain_mutation: attach-gc-package');
  expect(inspected.components.find(c=>c.id==='gc-analysis')?.reasons).toEqual([]);
  const declaration=structuredClone(registry.adapters['gc-analysis']!.discovery!);delete declaration.workflow;
  expect(h.ctx.validator.validate(declaration,'https://computable-lab.com/schema/computable-lab/workflow/agent-interaction-adapters.schema.yaml#/$defs/component').valid).toBe(false);
  expect(operationConsentReasons(policy,registry.adapters['gc-analysis']!.discovery,false)).toContain('New component operations cannot enroll in legacy review consent: integrate-gc');
 });
});
