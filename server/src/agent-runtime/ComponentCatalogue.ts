import {readFile} from 'node:fs/promises';
import {nativeFiles} from '../../component-files.mjs';
import {fileURLToPath} from 'node:url';
import {definitions,validateJourneyInstallation} from '../journeys/PresentationRegistry.js';
import {nativeHandlerType} from './InteractionHandlers.js';
import type {AppContext} from '../server.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import {componentDeclarationsDir,sharedPolicyFile,interactionInstallation,loadInteractionAdapters} from './InteractionAdapters.js';
import {hash} from './ComponentProjection.js';

const SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/component-discovery.schema.yaml';
type Context=Pick<AppContext,'validator'|'schemaDir'>;
/** A projection of existing registrations; discovery has no actor, task, record
 * lookup, native constructor, acceptance or execution capability. */
async function buildInstalled(ctx:Context,registryPath?:string|URL,contractsOnly=false){
 const registry=await loadInteractionAdapters(ctx,registryPath),installation=await interactionInstallation(ctx,registry);
 const journeyDefinitions=contractsOnly?[]:definitions();
 const journeyInstallation=contractsOnly?[]:await validateJourneyInstallation(ctx,journeyDefinitions);
 const components=installation.components.map(({id,spec,reasons,contractInstalled,surfaceInstalled,capability,surface,review,profile})=>({
  id,owner:spec.owner,
  conformance:{profile,qualification:'not-evaluated' as const},
  journeys:journeyDefinitions.filter(d=>Object.values(d.steps).some(s=>s.adapter===id)).map(d=>journeyInstallation.find(j=>j.id===d.id)!),
  availability:{...(contractsOnly?{contractInstalled,surfaceInstalled,reviewSurface:spec.sharedEditor?.surface??spec.surface}:{}),scope:'installation' as const,declared:true,implemented:spec.implemented,installed:reasons.length===0,context:'not-evaluated' as const,executionAuthorized:false as const,reasons},
  contract:spec.discovery??null,
  ...(spec.implemented?{
   capability:{id:spec.capability,status:capability?.status??null},
   surface:{id:spec.surface,taskAdapter:surface?.taskAdapter??null},
   nativeReview:{id:spec.nativeReviewAdapter,domain:review.domain,operations:review.operations,humanReviewedCreate:review.humanReviewedCreate===true,allowUpdates:review.allowUpdates===true},
   nativeInputSchema:nativeHandlerType(spec.restoration)?.compositionInputSchema??null,
   restoration:spec.restoration,startInputSchema:spec.startInputSchema,resultType:spec.resultType,
   outputs:spec.outputs,relations:spec.relations??[],dependencies:spec.dependencies??{},
  }:{}),
 }));
 const result={version:1 as const,...registry.discovery,components,diagnostics:[...installation.diagnostics,...installation.components.filter(c=>c.spec.implemented).flatMap(c=>c.reasons.map(r=>`${c.id}: ${r}`))]};
 if(!ctx.validator.validate(result,SCHEMA+'#/$defs/response').valid)throw new AgentRuntimeError('Component discovery response is invalid.',503);
 return result;
}
export type ComponentCatalogue=Awaited<ReturnType<typeof buildInstalled>>;
/** Static declarations are immutable for one declaration revision, so the
 * installed projection is memoised per context and per declaration file. Any edit
 * changes the content hash and misses the entry — that miss is the invalidation
 * rule. Nothing here caches records, actor access or live readiness. */
interface Entry {revision:string;pending?:Promise<ComponentCatalogue>;value?:ComponentCatalogue}
const cache=new WeakMap<Context,Map<string,Entry>>;
/** Resolved lazily: this module sits in an import cycle with the declaration
 * reader, so the authored paths are read at call time rather than at module
 * initialization. */
function declarationPath(registryPath?:string|URL){
 return registryPath===undefined?componentDeclarationsDir:fileURLToPath(new URL(registryPath,import.meta.url));
}
/** The declaration content hash. Equal revisions mean the cached static
 * projection is still the current declaration. The default covers the whole
 * authored set — the shared policy plus every component declaration in sorted
 * file order — so editing any one component busts the cache. An explicit path
 * names one combined document, which is what a temporary registry supplies. */
export async function declarationRevision(registryPath?:string|URL){
 const path=declarationPath(registryPath);
 if(registryPath!==undefined)return hash(await readFile(path,'utf8'));
 const parts=await Promise.all([readFile(sharedPolicyFile,'utf8'),...[...nativeFiles(path).values()].map(file=>readFile(file,'utf8'))]);
 return hash(parts.join('\n---\n'));
}
/** The unfiltered, schema-validated installation projection for the current
 * declaration revision. Callers filter it; the compiler keeps this authoritative
 * form for validation. */
async function staticCatalogue(ctx:Context,registryPath?:string|URL,contractsOnly=false):Promise<ComponentCatalogue>{
 let revision:string;
 try{revision=await declarationRevision(registryPath);}
 catch{throw new AgentRuntimeError('The interaction adapter declaration is unavailable.',503);}
 const path=JSON.stringify([declarationPath(registryPath),contractsOnly]);
 let bucket=cache.get(ctx);
 if(!bucket)cache.set(ctx,bucket=new Map());
 const existing=bucket.get(path);
 // A changed declaration produces a new revision, which misses the entry and
 // rebuilds it; an unchanged revision reuses the validated projection.
 if(existing?.revision===revision){
  if(existing.value)return existing.value;
  if(existing.pending)return existing.pending;
 }
 const entry:Entry={revision};
 const pending=buildInstalled(ctx,registryPath,contractsOnly).then(
  value=>{entry.value=value;return value;},
  error=>{if(bucket!.get(path)===entry)bucket!.delete(path);throw error;},
 );
 entry.pending=pending;bucket.set(path,entry);
 return pending;
}
export async function discoverComponents(ctx:Context,raw:unknown={},options:{registryPath?:string|URL}={}){
 if(!ctx.validator.validate(raw,SCHEMA).valid)throw new AgentRuntimeError('Invalid component discovery query.',400);
 const query=raw as {view?:'contracts';query?:string;componentId?:string;availability?:'all'|'installed'};
 const all=await staticCatalogue(ctx,options.registryPath,query.view==='contracts');
 const needle=query.query?.trim().toLowerCase();
 // An unfiltered read is the cached authoritative projection itself, so a caller
 // can prove it was served from the current declaration revision.
 if(query.componentId===undefined&&query.availability===undefined&&needle===undefined)return all;
 const result={...all,components:all.components.filter(c=>(!query.componentId||c.id===query.componentId)&&(query.availability!=='installed'||c.availability.installed)&&(!needle||JSON.stringify([c.id,c.contract]).toLowerCase().includes(needle)))};
 if(!ctx.validator.validate(result,SCHEMA+'#/$defs/response').valid)throw new AgentRuntimeError('Component discovery response is invalid.',503);
 return result;
}
