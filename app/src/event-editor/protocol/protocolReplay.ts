import type {PlateEvent} from '../../types/events'
import type {Labware} from '../../types/labware'
import type {ProtocolInspectionStep} from '../../types/protocolInspection'
import {deepEqual} from '../../../../server/src/protocol/ProtocolEditCore'
/** True when `graph`'s fields are covered by `plan` (recursive subset equality;
 * `plan` may carry extra provenance fields). Arrays match positionally and by
 * length. `skipEventId` normalizes the identity field the correspondence
 * already proves. */
function coversEvent(graph:Record<string,unknown>,plan:Record<string,unknown>,options:{skipEventId?:boolean}={}):boolean{
 const covers=(g:unknown,p:unknown):boolean=>{
  if(Array.isArray(g)||Array.isArray(p))return Array.isArray(g)&&Array.isArray(p)&&g.length===p.length&&g.every((item,index)=>covers(item,(p as unknown[])[index]));
  if(g!==null&&typeof g==='object'&&p!==null&&typeof p==='object'){
   const graphMap=g as Record<string,unknown>,planMap=p as Record<string,unknown>;
   return Object.entries(graphMap).every(([key,value])=>Object.hasOwn(planMap,key)&&covers(value,planMap[key]));
  }
  return g===p;
 };
 return covers(options.skipEventId?{...graph,eventId:undefined}:graph,options.skipEventId?{...plan,eventId:undefined}:plan);
}
export interface ProtocolReplayProjection {
 scopeKey:string;stepId:string;boundary:'before'|'after';beforeEvents:PlateEvent[];afterEvents:PlateEvent[];displayEvents:PlateEvent[];currentEvents:PlateEvent[];labwares:Record<string,Labware>;diagnostics:string[]
}
/** Pure read projection. Only explicit graph correspondence removes events
 * from the baseline; ambiguous overlap is blocked instead of doubled. */
export function projectProtocolReplay(input:{scopeKey:string;steps:ProtocolInspectionStep[];stepId:string;boundary:'before'|'after';baseline:PlateEvent[];labwares:Record<string,Labware>;baselineGraphId?:string;attributedPlanEventIds?:string[]}):ProtocolReplayProjection{
 const result:ProtocolReplayProjection={scopeKey:input.scopeKey,stepId:input.stepId,boundary:input.boundary,beforeEvents:[],afterEvents:[],displayEvents:[],currentEvents:[],labwares:input.labwares,diagnostics:[]};
 const index=input.steps.findIndex(step=>step.stepId===input.stepId);if(index<0){result.diagnostics.push('The selected step does not belong to this method.');return result}
 const excluded=new Set<string>();
 for(const step of input.steps){const graph=step.graph;if(!graph)continue;
  if(graph.planEventIds){
   graph.planEventIds.forEach((id,i)=>{const existing=input.baseline.find(event=>event.eventId===id),expected=graph.events[i];if(graph.planGraphId===input.baselineGraphId&&existing&&expected&&deepEqual(existing,expected))excluded.add(id);else result.diagnostics.push('The loaded run plan does not match its reviewed method correspondence: '+id)});
   continue;
  }
  graph.sourceEventIds.forEach((sourceId,i)=>{const existing=input.baseline.find(event=>event.eventId===sourceId);if(!existing)return;
   // The overlap IS the same event when the pinned graph event is COVERED by
   // the baseline event: a hand realization pins the deck-persisted identity
   // into the step graph, and compilation drops deck-only provenance (e.g.
   // details.material_source_requirement), so byte equality is too strict
   // (runs 14–15 blocked the whole replay on it). A value MISMATCH on the same
   // identity stays ambiguous.
   const event=graph.events[i];if(event&&coversEvent(event,existing as unknown as Record<string,unknown>,{skipEventId:true}))excluded.add(sourceId);
   else result.diagnostics.push('Ambiguous event attribution: '+sourceId+' is already present in the run plan.');
  })
 }
 // A legacy flattened plan may retain only step IDs. Those IDs do not prove
 // attachment or revision correspondence, especially when two methods share
 // names. Refuse to replay that plan twice or remove events by position.
 for(const event of input.baseline){
  if(event.stepId&&input.steps.some(step=>step.stepId===event.stepId)&&!excluded.has(event.eventId)&&!input.attributedPlanEventIds?.includes(event.eventId)){
   result.diagnostics.push('The run plan contains step events without reviewed graph correspondence: '+event.stepId+'. Review their method attribution before inspection.')
  }
 }
 if(result.diagnostics.length)return result;
 const hasPlan=input.steps.some(step=>step.graph?.planEventIds),start=hasPlan?input.baseline.findIndex(event=>excluded.has(event.eventId)):-1;
 const baseline=(hasPlan&&start>=0?input.baseline.slice(0,start):input.baseline).filter(event=>!excluded.has(event.eventId)),preceding:PlateEvent[]=[];
 for(let i=0;i<=index;i++){
  const step=input.steps[i]!;if(step.status==='documentation-only')continue;
  if(step.status!=='reviewed'||!step.graph){result.diagnostics.push(step.stepId+': '+(step.diagnostics.join('; ')||'Needs a reviewed realization.'));return result}
  if(step.graph.scopeKey!==input.scopeKey){result.diagnostics.push('The cached graph belongs to another attachment or revision.');return result}
  if(step.graph.labwareIds.some(id=>!input.labwares[id])){result.diagnostics.push('Bind the realized labware to this run before inspection: '+step.graph.labwareIds.filter(id=>!input.labwares[id]).join(', '));return result}
  const events=step.graph.events as unknown as PlateEvent[];
  if(i===index)result.currentEvents=events;else preceding.push(...events);
 }
 result.beforeEvents=[...baseline,...preceding];result.afterEvents=[...result.beforeEvents,...result.currentEvents];result.displayEvents=input.boundary==='before'?result.beforeEvents:result.afterEvents;return result;
}
