import {expect,it} from 'vitest'
import {regionJourneyMap} from './regionJourneyMap'
const fixture=()=>({state:{activeTaskId:'task',tasks:[{taskId:'task',status:'waiting',prompt:'Find source-mapped regions',currentActionId:'regions',actions:[{actionId:'regions',adapterId:'sequence-regions',status:'pending',input:{},workingValues:{fields:{question:'My question',metric:'target_outgroup_separation_v1',coverage:.8,membership:{one:{role:'target'},two:{role:'outgroup'}},regions:[{start:2,end:8}]},searches:[{id:'REV-SEARCH'}]}}]}]},projection:{taskId:'task'}} as any)
it('keeps a pending native save distinct from completed scientific evidence and indents retained searches',()=>{
 const view=fixture(),before=JSON.stringify(view),m=regionJourneyMap(view)!;expect(m.currentStepId).toBe('regions:regions:regions');expect(m.lanes[0]!.steps.at(-1)!.status).toBe('expected');expect(m.lanes[1]!.parentStepId).toBe('regions:regions:question');expect(JSON.stringify(view)).toBe(before)
 view.state.tasks[0].actions[0].status='saving';expect(regionJourneyMap(view)!.lanes[0]!.steps.at(-1)!.status).toBe('current')
})
it('opens the exact saved action for inspection while preserving the current revised decision',()=>{
 const view=fixture(),t=view.state.tasks[0],a=t.actions[0];a.status='consumed';a.boundResult={type:'ConservationRegionsReference',references:{}};a.continuation={nativeSelection:{url:'/sequences/regions/ANR?agentInspect=regions&regions=CSET'}}
 t.currentActionId='next';t.actions.push({actionId:'next',adapterId:'sequence-regions',status:'pending',input:{},workingValues:{fields:{}}})
 const m=regionJourneyMap(view)!;expect(m.currentStepId).toBe('regions:next:question');expect(m.lanes[0]!.steps.find(s=>s.id==='regions:regions:saved')!.href).toContain('agentInspect=regions')
})
