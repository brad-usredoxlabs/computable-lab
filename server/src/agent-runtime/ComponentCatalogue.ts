import {definitions,validateJourneyInstallation} from '../journeys/PresentationRegistry.js';
import {nativeHandlerType} from './InteractionHandlers.js';
import type {AppContext} from '../server.js';
import {AgentRuntimeError} from './AgentTaskRuntime.js';
import {interactionInstallation,loadInteractionAdapters} from './InteractionAdapters.js';

const SCHEMA='https://computable-lab.com/schema/computable-lab/workflow/component-discovery.schema.yaml';
/** A projection of existing registrations; discovery has no actor, task, record
 * lookup, native constructor, acceptance or execution capability. */
export async function discoverComponents(ctx:Pick<AppContext,'validator'|'schemaDir'>,raw:unknown={},options:{registryPath?:string|URL}={}){
 if(!ctx.validator.validate(raw,SCHEMA).valid)throw new AgentRuntimeError('Invalid component discovery query.',400);
 const query=raw as {query?:string;componentId?:string;availability?:'all'|'installed'};
 const registry=await loadInteractionAdapters(ctx,options.registryPath);
 const installation=await interactionInstallation(ctx,registry);
 const journeyDefinitions=definitions(),journeyInstallation=await validateJourneyInstallation(ctx,journeyDefinitions);
 const components=installation.components.map(({id,spec,reasons,capability,surface,review,profile})=>({
  id,owner:spec.owner,
  conformance:{profile,qualification:'not-evaluated' as const},
  journeys:journeyDefinitions.filter(d=>Object.values(d.steps).some(s=>s.adapter===id)).map(d=>journeyInstallation.find(j=>j.id===d.id)!),
  availability:{scope:'installation' as const,declared:true,implemented:spec.implemented,installed:reasons.length===0,context:'not-evaluated' as const,executionAuthorized:false as const,reasons},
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
 const needle=query.query?.trim().toLowerCase();
 const result={version:1 as const,...registry.discovery,components:components.filter(c=>(!query.componentId||c.id===query.componentId)&&(query.availability!=='installed'||c.availability.installed)&&(!needle||JSON.stringify([c.id,c.contract]).toLowerCase().includes(needle))),diagnostics:[...installation.diagnostics,...installation.components.filter(c=>c.spec.implemented).flatMap(c=>c.reasons.map(r=>`${c.id}: ${r}`))]};
 if(!ctx.validator.validate(result,SCHEMA+'#/$defs/response').valid)throw new AgentRuntimeError('Component discovery response is invalid.',503);
 return result;
}
export type ComponentCatalogue=Awaited<ReturnType<typeof discoverComponents>>;

