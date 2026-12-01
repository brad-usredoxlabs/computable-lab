import {journeyQualificationPlan} from '../../server/src/agent-runtime/JourneyQualification.js';
import type {AppContext} from '../../server/src/server.js';
import type {Page} from 'playwright';
import type {ExperienceObservation} from '../../server/src/agent-runtime/ScientistExperience.js';
/** Observes rendered controls, including transient dialogs during async saves.
 * Host-side observations survive reload; the probe never supplies domain results. */
export async function experienceProbe(page:Page){
 const observations:ExperienceObservation[]=[];
 await page.exposeFunction('__observeScientistExperience',(event:ExperienceObservation)=>{observations.push(event)});
 await page.addInitScript({content:`(() => {
  const seen=new WeakSet();let evidence=false;
  const visible=node=>!!node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
  const inspect=()=>{
   if(!evidence&&[...document.querySelectorAll('path[data-testid^="gc-overlay-trace-"]')].some(p=>visible(p)&&!!p.getAttribute('d'))){evidence=true;window.__observeScientistExperience({kind:'evidence-visible',atMs:Date.now()});}
   for(const node of document.querySelectorAll('[data-consent-scope],button')){
    const scope=node.getAttribute('data-consent-scope');
    if(!scope&&!/^(accept|approve|confirm)$/i.test(node.textContent?.trim()??''))continue;
    if(!visible(node)||seen.has(node)||!scope&&node.closest('[data-consent-scope]'))continue;
    seen.add(node);window.__observeScientistExperience({kind:'confirmation',atMs:Date.now(),scope:scope??'none',consequence:scope==='scientific-commitment'?'scientific-commitment':'presentation'});
   }
  };
  new MutationObserver(inspect).observe(document,{subtree:true,childList:true,attributes:true});
 })();`});
 return {observations,record(event:ExperienceObservation){observations.push(event)}};
}

/** Bind actual observations to the complete installed campaign before/after execution. */
export async function experienceCampaign(ctx:AppContext,journey:string){
 const plan=await journeyQualificationPlan(ctx,journey);
 return {plan,async finish(report:Record<string,any>,caseIds:string[]){
  if((await journeyQualificationPlan(ctx,journey)).contractHash!==plan.contractHash)throw new Error('Campaign sources changed during execution. Rerun on stable sources.');
  Object.assign(report,{journey:plan.journey,contractHash:plan.contractHash,caseIds});
 }};
}
