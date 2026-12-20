import type {ComponentCatalogue} from '../agent-runtime/ComponentCatalogue.js';
import {projectFields} from '../agent-runtime/ComponentProjection.js';
import type {ComponentLifecycle} from '../agent-runtime/ComponentContinuation.js';
import {groundingFields} from './surfaceDiscovery.js';

/** Active native context, or installation-wide grounding for the legacy rollout.
 * Only the declared grounding fields reach the model: the discussed component
 * keeps its declared contract fields, every neighbour keeps a compact index
 * entry, and deeper inspection uses bounded section reads. */
export async function componentCatalogueGrounding(discover:()=>Promise<ComponentCatalogue>,componentId?:string,lifecycle?:ComponentLifecycle):Promise<string>{
 try{
  const catalogue=await discover();
  const current=catalogue.components.find(c=>c.id===componentId),destinations=current?.contract?.continuation?.destinations??[];
  const components=catalogue.components.filter(c=>!componentId||c.id===componentId||destinations.some(d=>d.component===c.id));
  const fields=groundingFields();
  return JSON.stringify({version:catalogue.version,title:catalogue.title,components:components.map(c=>{
   if(componentId&&c.id!==componentId)return {id:c.id,owner:c.owner,availability:c.availability,conformance:c.conformance,version:c.contract?.version,title:c.contract?.title,purpose:c.contract?.purpose,limitations:c.contract?.limitations,entry:c.contract?.continuation?.entry,transitions:destinations.filter(d=>d.component===c.id).map(d=>{const status=lifecycle?.destinations.find(item=>item.id===d.id);const {sources:_proof,...readiness}=status??{status:'not-evaluated',executionAuthorized:false,transitionSupported:false,sources:[]};return {...d,readiness}}),details:'Use inspect_component_continuation section destination with the declared transition id for this component’s full contract.'};
   const declared=Object.fromEntries(fields.map(path=>[path,projectFields(c,path)]));
   return c.availability.installed?{...declared,details:'Use component_catalogue to read any other declared section. Discovery reports declarations only; readiness and authorization come from the controller.'}:{...declared,owner:c.owner};
  }),...(componentId?{diagnostics:components.flatMap(c=>c.availability.reasons)}:{})});
 }catch{return 'Component discovery is unavailable. Do not claim a component is installed or invent a journey. Existing native review and authorization boundaries still apply.';}
}