import type {ComponentCatalogue} from '../agent-runtime/ComponentCatalogue.js';
import type {ComponentLifecycle} from '../agent-runtime/ComponentContinuation.js';

/** Deterministic grounding also reaches forced agent_intent turns, which
 * intentionally cannot call discovery mid-turn. No record scans or execution. */
export async function componentCatalogueGrounding(discover:()=>Promise<ComponentCatalogue>,componentId?:string,lifecycle?:ComponentLifecycle):Promise<string>{
 try{
  const catalogue=await discover();
  const current=catalogue.components.find(c=>c.id===componentId),destinations=current?.contract?.continuation?.destinations??[];
  const components=catalogue.components.filter(c=>!componentId||c.id===componentId||destinations.some(d=>d.component===c.id));
  return JSON.stringify({...catalogue,components:components.map(c=>{
   if(componentId&&c.id!==componentId)return {id:c.id,owner:c.owner,availability:c.availability,conformance:c.conformance,version:c.contract?.version,title:c.contract?.title,purpose:c.contract?.purpose,limitations:c.contract?.limitations,entry:c.contract?.continuation?.entry,transitions:destinations.filter(d=>d.component===c.id).map(d=>{const status=lifecycle?.destinations.find(item=>item.id===d.id);const {sources:_proof,...readiness}=status??{status:'not-evaluated',executionAuthorized:false,transitionSupported:false,sources:[]};return {...d,readiness}}),details:'Use inspect_component_continuation section destination with the declared transition id for this component’s full contract.'};
   return c.availability.installed?c:{id:c.id,owner:c.owner,availability:c.availability,purpose:c.contract?.purpose};
  }),...(componentId?{diagnostics:components.flatMap(c=>c.availability.reasons)}:{})});
 }catch{return 'Component discovery is unavailable. Do not claim a component is installed or invent a journey. Existing native review and authorization boundaries still apply.';}
}
