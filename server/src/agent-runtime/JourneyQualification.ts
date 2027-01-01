import {qualifyScientistExperience} from './ScientistExperience.js';
import {readFileSync} from 'node:fs';
import {workflowAdmissionPolicy} from './WorkflowAdmission.js';
import {readFile,realpath,stat} from 'node:fs/promises';
import {resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse} from 'yaml';
import {createHash} from 'node:crypto';
import type {AppContext} from '../server.js';
import {contentHash} from '../revisions/RecordRevisionService.js';
import {loadInteractionAdapters,interactionInstallation,type InteractionRegistry} from './InteractionAdapters.js';
import {nativeProposalContract} from './NativeProposal.js';
import {portableSchema} from '../schema/portableSchema.js';
import {qualificationTestPaths} from './ComponentQualification.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
type Context=Pick<AppContext,'validator'|'schemaDir'>;
export interface JourneyCampaign {producer:string;transition?:string;server:string[];app:string[];browser:string;cases:string[];modelPrompt?:string;scientificLimits:string;experience?:'scientist-first-v1';fixtures?:string[]}
/** Non-TypeScript engines, registries and styles can change observed journey behavior too. */
export async function journeyFixturePath(path:string){
 const allowed=/^(?:(?:app\/(?:src|e2e\/fixtures)|server\/src|scripts\/(?:gc|qualification))\/[A-Za-z0-9_./-]+\.(?:mts|ts|tsx|css)|server\/python-executor-service\/src\/[A-Za-z0-9_./-]+\.py|schema\/[A-Za-z0-9_./-]+\.ya?ml)$/;
 if(!allowed.test(path)||path.split('/').includes('..'))throw new Error('Invalid journey fixture path.');
 const actual=await realpath(resolve(root,path)),inside=relative(root,actual);
 if(inside.startsWith('..')||isAbsolute(inside)||!(await stat(actual)).isFile())throw new Error('Fixture escapes the repository or is not a file.');
 return actual;
}
export async function journeyCampaigns(ctx:Context){
 const value=parse(await readFile(resolve(root,'config/agent/journey-qualification.yaml'),'utf8')) as {version:1;journeys:Record<string,JourneyCampaign>};
 if(!ctx.validator.validate(value,'https://computable-lab.com/schema/computable-lab/workflow/journey-qualification.schema.yaml').valid)throw new Error('Journey qualification declarations are invalid.');
 return value.journeys;
}

/** Transitive declarations AND bundled schemas participate. A consumer change
 * invalidates its producer's qualification, including a nested port schema. */
export function componentContractFingerprint(ctx:Context,id:string,registry:InteractionRegistry){
 const seen=new Set<string>();
 const visit=(key:string):unknown=>{
  if(seen.has(key))return {component:key};seen.add(key);
  const spec=registry.adapters[key];if(!spec)throw new Error('Missing continuation component: '+key);
  const refs=[spec.startInputSchema,...Object.values(spec.outputs).map(o=>o.schema),...Object.values(spec.discovery?.inputs??{}).map(i=>i.schema)];
  return {component:key,spec,schemas:portableSchema(ctx,[...new Set(refs)]),proposal:nativeProposalContract(ctx,key,spec)?.fingerprint??null,
   continuations:spec.discovery?.continuation?.destinations.map(d=>visit(d.component))??[]};
 };
 return contentHash({version:3,workflow:workflowAdmissionPolicy(ctx).components[id]??null,experience:contentHash(readFileSync(new URL('../../../config/agent/scientist-experience.yaml',import.meta.url),'utf8')),contract:visit(id),transition:portableSchema(ctx,['https://computable-lab.com/schema/computable-lab/workflow/component-continuation.schema.yaml','https://computable-lab.com/schema/computable-lab/workflow/component-transition.schema.yaml'])});
}
export async function journeyQualificationPlan(ctx:Context,id:string,registry=undefined as InteractionRegistry|undefined){
 registry??=await loadInteractionAdapters(ctx);
 const campaign=(await journeyCampaigns(ctx))[id];if(!campaign)throw new Error('Journey qualification is not declared: '+id);
 const producer=registry.adapters[campaign.producer],destination=producer?.discovery?.continuation?.destinations.find(d=>d.id===campaign.transition);
 if(campaign.transition&&!destination)throw new Error('The journey has no declared producer transition.');
 if(!campaign.transition&&!producer?.discovery?.continuation?.terminalReason)throw new Error('A terminal journey needs an explicit native boundary.');
 const components=[campaign.producer,...(destination?[destination.component]:[])],installation=await interactionInstallation(ctx,registry);
 for(const component of components){
  const installed=installation.components.find(c=>c.id===component);
  if(!installed||installed.reasons.length)throw new Error('Journey component admission failed: '+component+' '+installed?.reasons.join(' '));
  if(!installed.spec.discovery?.qualification?.journeys?.includes(id))throw new Error('Both components must enroll in their journey qualification: '+component);
 }
 const tests={server:await qualificationTestPaths('server',campaign.server),app:await qualificationTestPaths('app',campaign.app)};
 if(!/^e2e\/[A-Za-z0-9_/-]+\.spec\.ts$/.test(campaign.browser)||campaign.browser.split('/').includes('..'))throw new Error('Invalid journey browser path.');
 const browser=await realpath(resolve(root,'app',campaign.browser)),inside=relative(resolve(root,'app/e2e'),browser);
 if(inside.startsWith('..')||isAbsolute(inside)||!(await stat(browser)).isFile())throw new Error('Journey browser campaign must exist inside app/e2e.');
 const shared=parse(await readFile(resolve(root,'config/agent/component-qualification.yaml'),'utf8')) as {server:string[];app:string[]};
 const paths=['config/agent/component-qualification.yaml',...tests.server.map(p=>'server/'+p),...tests.app.map(p=>'app/'+p),'app/'+campaign.browser,
  'server/src/agent-runtime/AgentTaskRuntime.ts','server/src/agent-runtime/ChatTaskService.ts','server/src/agent-runtime/WorkspaceTaskEntry.ts','server/src/agent-runtime/DnaAlignmentTaskService.ts','server/src/drafts/FormDraftService.ts','server/src/drafts/adapters.ts','server/src/agent-runtime/TaskProjection.ts','server/src/agent-runtime/ComponentContinuation.ts','server/src/agent-runtime/InteractionController.ts','server/src/agent-runtime/NativeProposal.ts','server/src/agent-runtime/JourneyQualification.ts','server/src/ai/nativeDialogue.ts','server/src/ai/AgentOrchestrator.ts','app/src/shared/api/agentTaskClient.ts','app/src/agent/AgentTaskProvider.tsx','app/src/agent/ComponentNavigation.tsx','app/src/agent/ComponentInspectionPage.tsx','app/src/collections/useCreationField.ts','app/src/journeys/useTaskDecision.ts','server/src/agent-runtime/ComponentQualification.ts','server/src/scripts/qualifyJourney.ts','server/src/scripts/qualifyComponent.ts','scripts/scaffold-journey-component.mjs','scripts/collect-journey-evidence.mjs','scripts/test-journey-components.mjs'];
 paths.push('config/agent/workflow-admission.yaml','config/agent/scientist-experience.yaml','schema/workflow/workflow-admission.schema.yaml','schema/workflow/scientist-experience.schema.yaml','server/src/agent-runtime/WorkflowAdmission.ts','server/src/agent-runtime/ScientistExperience.ts','server/src/agent-runtime/DnaOperationConsent.ts','app/src/shared/workflow/useWorkflowAdmission.ts','config/agent/operation-consent.yaml','config/agent/component-admission.yaml',
  'schema/workflow/operation-consent.schema.yaml','schema/workflow/agent-interaction-adapters.schema.yaml','schema/core/policy-bundle.schema.yaml',
  'schema/core/policy-bundles/sandbox.policy-bundle.yaml','schema/core/policy-bundles/notebook.policy-bundle.yaml','schema/core/policy-bundles/tracked.policy-bundle.yaml','schema/core/policy-bundles/regulated.policy-bundle.yaml',
  'server/src/policy/OperationConsent.ts','server/src/policy/PolicyProfileService.ts','server/src/policy/PolicyBundleService.ts','server/src/policy/types.ts',
  'server/src/agent-runtime/OperationConsent.ts','server/src/agent-runtime/InteractionAdapters.ts');
 for(const workspace of ['server','app'] as const)for(const path of await qualificationTestPaths(workspace,shared[workspace]))paths.push(workspace+'/'+path);
 for(const component of components)for(const workspace of ['server','app'] as const)for(const path of await qualificationTestPaths(workspace,registry.adapters[component]!.discovery!.qualification![workspace]))paths.push(workspace+'/'+path);
 for(const path of campaign.fixtures??[]){await journeyFixturePath(path);paths.push(path)}
 const fixtures=Object.fromEntries(await Promise.all(paths.map(async p=>[p,createHash('sha256').update(await readFile(resolve(root,p))).digest('hex')])));
 const contracts=Object.fromEntries(components.map(component=>[component,componentContractFingerprint(ctx,component,registry!)]));
 return {version:1 as const,journey:id,components,contracts,campaign,tests,fixtures,contractHash:contentHash({campaign,contracts,fixtures}),scope:'whole-journey' as const};
}
export type JourneyPlan=Awaited<ReturnType<typeof journeyQualificationPlan>>;

/** Evidence comes from a separately executed browser campaign. A manifest,
 * component pass, or model statement is never a scientific receipt. */
export function checkJourneyEvidence(plan:JourneyPlan,evidence:any){
 const reasons:string[]=[];
 if(evidence?.version!==1||evidence?.journey!==plan.journey||evidence?.contractHash!==plan.contractHash)reasons.push('Browser evidence is missing or belongs to another contract/fixture fingerprint.');
 for(const id of plan.campaign.cases){const item=evidence?.cases?.find((c:any)=>c.id===id);if(item?.status!=='passed'||!item?.proofFile||!item?.proofHash)reasons.push('Missing passing browser evidence: '+id)}
 if(plan.campaign.modelPrompt){
  const attempts=evidence?.modelAttempts;
  if(!Array.isArray(attempts)||!attempts.some(a=>a.prompt===plan.campaign.modelPrompt&&a.configuredModel&&a.status==='passed'&&a.transitionId===plan.campaign.transition&&a.nativeReadBack===true))reasons.push('Missing successful configured-model transition read-back. Retain failed attempts as well.');
 }
 return {status:reasons.length?'missing-or-failed':'passed',reasons,scientific:{status:'not-certified',limits:plan.campaign.scientificLimits}};
}
export async function verifyJourneyEvidenceFiles(evidence:any,directory:string,experience?:{ctx:Context;required:boolean}){
 for(const item of evidence?.cases??[]){
  if(typeof item.proofFile!=='string'||isAbsolute(item.proofFile)||item.proofFile.split('/').includes('..'))throw new Error('Evidence proof must be a relative file.');
  const base=await realpath(directory),path=await realpath(resolve(base,item.proofFile)),inside=relative(base,path);
  if(inside.startsWith('..')||isAbsolute(inside))throw new Error('Evidence proof escapes the receipt directory.');
  const bytes=await readFile(path);
  if(createHash('sha256').update(bytes).digest('hex')!==item.proofHash)throw new Error('Evidence proof hash changed: '+item.proofFile);
  const proof=JSON.parse(bytes.toString('utf8'));if(proof.status!=='passed'||!Array.isArray(proof.checks)||!proof.checks.length||!proof.browserVersion)throw new Error('Evidence proof lacks passing execution, native checks or browser version.');
  if(proof.contractHash!==evidence.contractHash||proof.journey!==evidence.journey||!proof.caseIds?.includes(item.id))throw new Error('Browser proof does not cover this contract, journey and case.');
  if(experience?.required){const reports=proof.reports??[proof];if(!Array.isArray(reports)||!reports.length)throw new Error('Missing observed scientist experience.');for(const report of reports)qualifyScientistExperience(experience.ctx,report.experienceEvidence);}
 }
}
