import {workflowAdmissionPolicy} from "./WorkflowAdmission.js";
import {readFile,realpath,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,relative,isAbsolute} from 'node:path';
import {parse} from 'yaml';
import {contentHash} from '../revisions/RecordRevisionService.js';
import type {AppContext} from '../server.js';
import {loadInteractionAdapters,interactionInstallation,type InteractionRegistry} from './InteractionAdapters.js';
import {NATIVE_AI_PROFILE} from './NativeProposal.js';
import {componentContractFingerprint,journeyCampaigns} from './JourneyQualification.js';
const repo=fileURLToPath(new URL('../../../',import.meta.url));

/** Local qualification runs trusted tests inside the selected workspace only.
 * Names are literal files, never shell commands, glob filters or CLI switches. */
export async function qualificationTestPaths(workspace:'server'|'app',paths:string[]):Promise<string[]>{
 const base=await realpath(resolve(repo,workspace)),seen=new Set<string>();
 if(!paths.length)throw new Error('A component must supply qualification tests for '+workspace+'.');
 for(const path of paths){
  if(!/^src\/[A-Za-z0-9_./-]+\.test\.(ts|tsx)$/.test(path)||path.split('/').includes('..'))throw new Error('Invalid component qualification test path: '+path);
  const actual=await realpath(resolve(base,path)),inside=relative(base,actual);
  if(inside.startsWith('..')||isAbsolute(inside)||!(await stat(actual)).isFile())throw new Error('Component tests must be files inside their workspace.');
  seen.add(path);
 }
 return [...seen];
}

export async function componentQualificationPlan(ctx:Pick<AppContext,'validator'|'schemaDir'>,id:string,registry?:InteractionRegistry){
 const installed=await interactionInstallation(ctx,registry??await loadInteractionAdapters(ctx)),component=installed.components.find(item=>item.id===id);
 if(!component)throw new Error('Component is not registered: '+id);
 if(component.spec.discovery?.conformanceProfile!==NATIVE_AI_PROFILE)throw new Error(id+' uses the '+component.profile+' profile; enroll it in '+NATIVE_AI_PROFILE+' before qualification.');
 if(component.reasons.length)throw new Error('Component admission failed: '+component.reasons.join(' '));
 const shared=parse(await readFile(new URL('../../../config/agent/component-qualification.yaml',import.meta.url),'utf8')) as {server:string[];app:string[]};
 if(!ctx.validator.validate(shared,'https://computable-lab.com/schema/computable-lab/workflow/component-qualification.schema.yaml').valid)throw new Error('Shared component qualification suites are invalid.');
 const own=component.spec.discovery.qualification!;
 if(workflowAdmissionPolicy(ctx).components[id]&&own.experience!=='scientist-first-v1')throw new Error('Migrated components require scientist experience qualification.');
 const server=await qualificationTestPaths('server',[...shared.server,...own.server]),app=await qualificationTestPaths('app',[...shared.app,...own.app]);
 if(!component.spec.discovery.continuation)throw new Error('Qualification requires completion facts, typed ports and destinations or an explicit terminal boundary.');
 const transitions=component.spec.discovery.continuation.destinations;
 if(transitions.length&&!own.journeys?.length)throw new Error('Declared destinations require whole-journey qualification enrollment.');
 const campaigns=await journeyCampaigns(ctx);
 for(const journey of own.journeys??[])if(!campaigns[journey])throw new Error('Missing journey qualification campaign: '+journey);
 for(const transition of transitions)if(!(own.journeys??[]).some(j=>campaigns[j]?.producer===id&&campaigns[j]?.transition===transition.id))throw new Error('Every declared destination requires transition qualification: '+transition.id);
 const suiteHashes=Object.fromEntries(await Promise.all([...server.map(p=>'server/'+p),...app.map(p=>'app/'+p)].map(async path=>[path,contentHash(await readFile(resolve(repo,path),'utf8'))])));
 return {version:2,component:id,profile:NATIVE_AI_PROFILE,contractHash:contentHash({contract:componentContractFingerprint(ctx,id,registry??await loadInteractionAdapters(ctx)),suiteHashes}),suiteHashes,tests:{server,app},scope:'automated-contract-and-component-suites',dimensions:{installation:'passed',component:'not-run',transition:'not-run',browser:'not-run',experience:'not-run',scientific:'not-certified'},journeys:own.journeys??[],limits:'Domain scientific claims and whole-journey browser qualification require their own retained evidence; passing this command alone does not certify them.'};
}
