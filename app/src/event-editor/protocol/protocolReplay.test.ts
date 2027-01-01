import {expect,it} from 'vitest'
import {projectProtocolReplay} from './protocolReplay'
import {computeLabwareStates,getWellState} from '../../graph/lib/eventGraph'
import {createLabware} from '../../types/labware'
import type {PlateEvent} from '../../types/events'
import type {ProtocolInspectionStep} from '../../types/protocolInspection'
const labwares={plate:createLabware('plate_96','plate'),target:createLabware('plate_96','target')},scopeKey='scope-first'
const base:PlateEvent[]=[{eventId:'seed',event_type:'add_material',details:{labwareId:'plate',wells:['A1','H12'],volume:{value:100,unit:'uL'},material_ref:{kind:'record',type:'material',id:'MAT-BUFFER',label:'Buffer'},concentration:{value:10,unit:'mM'}}}]
const events:PlateEvent[]=[{eventId:'add',event_type:'add_material',details:{labwareId:'plate',wells:['A1'],volume:{value:100,unit:'uL'}}},{eventId:'transfer',event_type:'transfer',details:{source_labwareId:'plate',dest_labwareId:'target',source_wells:['A1'],dest_wells:['B1'],volume:{value:50,unit:'uL'}}},{eventId:'remove',event_type:'aspirate',details:{labwareId:'plate',wells:['A1'],volume:{value:25,unit:'uL'}}},{eventId:'wash',event_type:'wash',details:{labwareId:'target',wells:['B1'],cycles:1,remove_after:true,volume:{value:100,unit:'uL'}}}]
const steps:ProtocolInspectionStep[]=events.map((event,i)=>({stepId:'step-'+i,status:'reviewed',diagnostics:[],graph:{id:'graph-'+i,scopeKey,stepId:'step-'+i,sourceId:'EVG-'+i,revisionRef:{kind:'record',type:'record-revision',id:'REV-A'},sourceEventIds:[event.eventId],labwareIds:i===1?['plate','target']:[i===3?'target':'plate'],events:[event as unknown as Record<string,unknown>],labwares:[]}}))
const project=(index:number,boundary:'before'|'after'='after',rows=steps)=>projectProtocolReplay({scopeKey,steps:rows,stepId:'step-'+index,boundary,baseline:base,labwares,baselineGraphId:'EVG-BASE'})
it('replays preceding additions and transfers before the current aspiration, without changing the plan',()=>{
 const original=JSON.stringify({base,events}),view=project(2);expect(view.diagnostics).toEqual([]);
 const before=computeLabwareStates(view.beforeEvents,new Map(Object.entries(labwares))),after=computeLabwareStates(view.afterEvents,new Map(Object.entries(labwares)));
 expect(getWellState(before,'plate','A1').volume_uL).toBe(150);expect(getWellState(after,'plate','A1').volume_uL).toBe(125);expect(getWellState(after,'target','B1').volume_uL).toBe(50);expect(getWellState(after,'plate','H12').volume_uL).toBe(100);expect(view.currentEvents.map(event=>event.eventId)).toEqual(['remove']);expect(JSON.stringify({base,events})).toBe(original);
 const wash=project(3);expect(getWellState(computeLabwareStates(wash.afterEvents,new Map(Object.entries(labwares))),'target','B1').volume_uL).toBe(0);expect(project(0,'before').displayEvents).toEqual(base);
})
it('blocks cumulative replay beyond an unresolved step and rejects another scope cache',()=>{
 expect(project(2,'after',[{stepId:'step-0',status:'needs-realization',diagnostics:['Needs a graph']},...steps.slice(1)]).diagnostics.join(' ')).toMatch(/step-0/);
 const wrong=structuredClone(steps);wrong[0]!.graph!.scopeKey='other-attachment';expect(project(1,'after',wrong).diagnostics.join(' ')).toMatch(/scope|attachment/i)
})
it('does not apply canonical method events twice and blocks ambiguous event collisions',()=>{
 const rows=structuredClone(steps);rows[0]!.graph!.sourceId='EVG-BASE';rows[0]!.graph!.sourceEventIds=['seed'];rows[0]!.graph!.events=[{...base[0]!,eventId:'scoped-seed'} as unknown as Record<string,unknown>];
 expect(project(0,'after',rows).afterEvents).toHaveLength(1);
 const ambiguous=structuredClone(steps);ambiguous[0]!.graph!.sourceEventIds=['seed'];expect(project(0,'after',ambiguous).diagnostics.join(' ')).toMatch(/attribution|already|ambiguous/i)
 expect(projectProtocolReplay({scopeKey,steps,stepId:'step-0',boundary:'after',baseline:[{...events[0]!,eventId:'flattened',stepId:'step-0'}],labwares}).diagnostics.join(' ')).toContain('reviewed graph correspondence')
})

it('excludes pinned step-graph events that content-match the run plan even when the graph source is not the plan graph (run-14 regression)',()=>{
 // Hand realizations pin the SAME event identities the deck editor persisted
 // into the run plan; the pinned step graph's sourceId is its own record, never
 // the plan graph. Content equality proves identity — the overlap is the same
 // event, not an ambiguous collision (run 14 blocked the whole replay on it).
 const pinned={...events[0]!,eventId:'PEV-1'} as unknown as Record<string,unknown>;
 const rows=structuredClone(steps.slice(0,1));
 Object.assign(rows[0]!.graph!,{sourceId:'EVG-STEP-1',sourceEventIds:['PEV-1'],events:[pinned]});
 // The deck-persisted baseline event carries provenance the compiled graph
 // event drops (details.material_source_requirement); the correspondence must
 // cover the graph event, not demand byte equality (run 15).
 const view=projectProtocolReplay({scopeKey,steps:rows,stepId:'step-0',boundary:'after',baseline:[{...events[0]!,eventId:'PEV-1',details:{...events[0]!.details,material_source_requirement:{kind:'record',type:'material',id:'MAT-PROV'}}} as unknown as PlateEvent],labwares,baselineGraphId:'EVG-BASE'});
 expect(view.diagnostics).toEqual([]);
 expect(view.afterEvents.map(event=>event.eventId)).toEqual(['PEV-1']);
 // A content MISMATCH on the same identity stays ambiguous.
 const mismatch=structuredClone(rows);mismatch[0]!.graph!.events=[{...events[1]!,eventId:'PEV-1'} as unknown as Record<string,unknown>];
 expect(projectProtocolReplay({scopeKey,steps:mismatch,stepId:'step-0',boundary:'after',baseline:[{...events[0]!,eventId:'PEV-1'} as PlateEvent],labwares,baselineGraphId:'EVG-BASE'}).diagnostics.join(' ')).toMatch(/attribution|already|ambiguous/i);
})
it('uses native correspondence without double application or importing later methods into before-state',()=>{
 const first={...events[0]!,eventId:'PEV-first',stepId:'step-0'},later={...events[0]!,eventId:'PEV-later',stepId:'step-0',details:{...events[0]!.details,volume:{value:20,unit:'uL'}}};
 const rows=structuredClone(steps.slice(0,1));Object.assign(rows[0]!.graph!,{planGraphId:'EVG-BASE',planEventIds:[first.eventId],events:[first]});
 const input={scopeKey,steps:rows,stepId:'step-0',boundary:'after' as const,baseline:[...base,first,later],labwares,baselineGraphId:'EVG-BASE',attributedPlanEventIds:[first.eventId,later.eventId]};
 const view=projectProtocolReplay(input);expect(view.diagnostics).toEqual([]);expect(view.beforeEvents).toEqual(base);expect(view.afterEvents).toEqual([...base,first]);
 expect(projectProtocolReplay({...input,baseline:[...base,{...first,details:{...first.details,volume:{value:99,unit:'uL'}}},later]}).diagnostics.join(' ')).toMatch(/correspondence/);
})
