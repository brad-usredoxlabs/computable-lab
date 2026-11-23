import {expect,it} from 'vitest'
import {genomicsJourneyMap} from './genomicsJourneyMap'
import type {AgentTaskView} from '../types/agentTask'
it('keeps all native milestones, revision history and the separate current decision in one map',()=>{
 const actions=[{actionId:'regions',adapterId:'sequence-regions',status:'consumed',input:{},boundResult:{references:{set:{recordId:'CSET',revision:'old'}}},continuation:{nativeSelection:{url:'/sequences/regions/run?regions=CSET&agentInspect=regions'}},workingValues:{}},{actionId:'assay',adapterId:'primer-design',status:'suspended',input:{},workingValues:{}},{actionId:'revision',adapterId:'sequence-regions',status:'pending',input:{revisesActionId:'regions'},workingValues:{}}]
 const view={state:{conversationId:'CNV',activeTaskId:'TASK',tasks:[{taskId:'TASK',prompt:'The original scientific question',status:'waiting',actions,currentActionId:'revision'}]},projection:{taskId:'TASK',route:'/sequences/regions/run?agentAction=revision'}} as unknown as AgentTaskView
 const model=genomicsJourneyMap(view)!,steps=model.lanes[0]!.steps
 expect(steps.map(s=>s.label)).toEqual(['Original question','Alignment regions','Primer/probe assay','Alignment regions · revision','Specificity findings']);expect(steps[1]!.href).toContain('agentInspect=regions');expect(steps[2]!.status).toBe('waiting');expect(model.currentStepId).toBe('genomics:revision');expect(steps[3]!.href).toBe(view.projection.route);actions[2]!.status='cancelled';expect(genomicsJourneyMap(view)!.lanes[0]!.steps[3]!.status).toBe('cancelled')
})
