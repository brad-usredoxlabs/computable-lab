import type {ComponentCatalogue} from '../agent-runtime/ComponentCatalogue.js';

/** Deterministic grounding also reaches forced agent_intent turns, which
 * intentionally cannot call discovery mid-turn. No record scans or execution. */
export async function componentCatalogueGrounding(discover:()=>Promise<ComponentCatalogue>,componentId?:string):Promise<string>{
 try{
  const catalogue=await discover();
  const components=catalogue.components.filter(c=>!componentId||c.id===componentId);
  return JSON.stringify({...catalogue,components:components.map(c=>c.availability.installed?c:{id:c.id,owner:c.owner,availability:c.availability,purpose:c.contract?.purpose}),...(componentId?{diagnostics:components.flatMap(c=>c.availability.reasons)}:{})});
 }catch{return 'Component discovery is unavailable. Do not claim a component is installed or invent a journey. Existing native review and authorization boundaries still apply.';}
}
