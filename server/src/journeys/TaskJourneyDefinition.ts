import type {RuntimeTask} from '../agent-runtime/types.js';
import {definitions,mainStepOrder} from './PresentationRegistry.js';

/** A task can suggest a view. Only native evidence establishes progress. */
export function taskJourneyDefinition(task:RuntimeTask):string|undefined {
 const actions=task.actions.map(action=>action.adapterId);
 const components=[...actions,...(task.composition?.steps.map(step=>step.component)??[])];
 if(!components.length)return undefined;
 const matches=definitions().filter(view=>{
  if(view.taskView==='primary-action'){
   const adapters=new Set(mainStepOrder(view).map(id=>view.steps[id]!.adapter));
   return actions.some(id=>id && adapters.has(id));
  }
  if(view.taskView!=='all-components')return false;
  const adapters=new Set(Object.values(view.steps).map(step=>step.adapter));
  return components.every(id=>id && adapters.has(id));
 });
 // A mixed task has no preferred view when multiple declarations match.
 return matches.length===1?matches[0]!.id:undefined;
}
