import {expect,it} from 'vitest'
import {taskJourneyMap} from './taskJourneyMap'
import {gcJourneyMap} from './gcJourneyMap'
import type {AgentTaskView,TaskAction} from '../types/agentTask'
const action=(id:string,rest:Partial<TaskAction>={}):TaskAction=>({actionId:id,surfaceId:id==='parent'?'formulation-create':'material-acquisition',status:'pending',input:{query:id},workingValues:{},...rest})
const surfaces=[{id:'formulation-create',label:'Choose stock'},{id:'material-acquisition',label:'Identify ingredient'}]
const view=(actions:TaskAction[],currentActionId='solvent'):AgentTaskView=>({state:{conversationId:'CNV',revision:7,activeTaskId:'TASK',binding:{endpoint:'event-editor',threadId:'thread'},tasks:[{taskId:'TASK',prompt:'Add a compound in solvent',status:'waiting',context:{},currentActionId,actions}]},projection:{route:'/ingestion/materials?agentAction=solvent',originRoute:'/runs/RUN',taskId:'TASK',binding:{endpoint:'event-editor',threadId:'thread'}}})
it('projects retained parent and typed child completions without mutating controller state',()=>{
 const original=view([action('parent',{status:'suspended'}),action('compound',{status:'consumed',parent:{actionId:'parent',slotId:'ingredient',bindingId:'compound'},boundResult:{type:'MaterialReference',references:{material:{recordId:'MAT-C',recordKind:'material',revision:'saved-rev'}}}}),action('solvent',{parent:{actionId:'parent',slotId:'ingredient',bindingId:'solvent'}})])
 const before=structuredClone(original),map=taskJourneyMap(original,surfaces)!
 expect(map.currentStepId).toBe('action:solvent');expect(map.lanes[0]!.steps[1]).toMatchObject({label:'Choose stock',status:'waiting'})
 expect(map.lanes[1]).toMatchObject({parentStepId:'action:parent',steps:[{id:'action:compound',status:'completed',sources:[{recordId:'MAT-C',revision:'saved-rev'}]},{id:'action:solvent',status:'current'}]})
 expect(original).toEqual(before)
})
it('does not treat a selected record or a review as a saved completion',()=>{
 const map=taskJourneyMap(view([action('solvent',{workingValues:{selection:{recordId:'MAT-X'}},review:{draftId:'D',revision:1,reviewHash:'hash'}})]),surfaces)!
 expect(map.lanes[0]!.steps[1]).toMatchObject({status:'current',sources:[]})
})
it('retains completed navigation when no active task remains',()=>{
 const saved=view([action('parent',{status:'consumed',boundResult:{type:'StockReference',references:{material:{recordId:'MAT-S',recordKind:'material',revision:'rev-S'}}}})])
 saved.state.activeTaskId=null;saved.state.tasks[0]!.status='completed';delete saved.state.tasks[0]!.currentActionId
 const map=taskJourneyMap(saved,surfaces)!
 expect(map.currentStepId).toBeUndefined();expect(map.lanes[0]!.steps.at(-1)).toMatchObject({label:'Saved result',status:'completed'})
})
it('marks execution failure as attention and keeps the existing attempt identity',()=>{
 const map=taskJourneyMap(view([action('solvent',{workingValues:{execution:{phase:'failed',analysisRunId:'ANR-existing',error:'Saved attempt failed'}}})]),surfaces)!
 expect(map.currentStepId).toBe('action:solvent');expect(map.lanes[0]!.steps[1]).toMatchObject({status:'attention',attention:'Saved attempt failed'})
})
it('preserves cancelled history without offering an invented next current step',()=>{
 const saved=view([action('parent',{status:'cancelled'})]);saved.state.activeTaskId=null;saved.state.tasks[0]!.status='cancelled';delete saved.state.tasks[0]!.currentActionId
 const map=taskJourneyMap(saved,surfaces)!
 expect(map.status).toBe('cancelled');expect(map.currentStepId).toBeUndefined();expect(map.lanes[0]!.steps.at(-1)!.status).toBe('cancelled')
})
it('GC milestones use measured saved facts and mark comparison attention for revised names',()=>{
 const map=gcJourneyMap({id:'gc:MSR',attached:true,runId:'ANR',runStatus:'succeeded',detected:34,named:33,pendingNames:1,methodId:'GCM'})
 expect(map.currentStepId).toBe('compare');expect(map.lanes[0]!.steps[1]!.detail).toContain('34 detected peaks')
 expect(map.lanes[0]!.steps[3]!.attention).toContain('last saved names')
 expect(gcJourneyMap({id:'gc:MSR',attached:true,runStatus:'failed'}).lanes[0]!.steps[1]!.status).toBe('attention')
})
