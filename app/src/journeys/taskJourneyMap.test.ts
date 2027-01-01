import {expect,it} from 'vitest'
import {taskJourneyMap} from './taskJourneyMap'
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
const journeyView=(plan:NonNullable<ReturnType<typeof taskJourneyMap>> extends never ? never : import('../types/agentTask').TaskPromptJourney,actions:TaskAction[]=[]):AgentTaskView=>{
 const base=view(actions)
 base.state.tasks[0]!.promptJourney=plan
 return base
}
const plan=(rest:Partial<import('../types/agentTask').TaskPromptJourney>={}):import('../types/agentTask').TaskPromptJourney=>({
 id:'PJ-TEST',revision:1,status:'waiting',origin:{kind:'chatObjective',requestId:'chat-req-1',routeId:'sequence-library/align-collection/review-regions',edges:[{id:'align-collection',from:'sequence-library',to:'dna-alignment',title:'Align the saved sequence collection',bindings:{collectionRef:'collectionRevision'}},{id:'review-regions',from:'dna-alignment',to:'sequence-regions',title:'Review conserved and separated regions on the saved alignment',bindings:{alignmentHandoff:'alignmentHandoff'}}],binding:{endpoint:'sequences',threadId:'pj-thread'},messageId:'m1'},
 prompt:'I want to download some sequences and then perform a sequence alignment and review conserved regions.',
 steps:[
  {id:'step-1',component:'sequence-library',title:'Sequence Library',purpose:'Retrieve or import sequences',status:'completed',bindings:{},receipt:{recordId:'DRAFT-COL',revision:'rev-1',recordKind:'record-revision',output:'collectionRevision',draftId:'DRAFT-COL'}},
  {id:'step-2',component:'dna-alignment',title:'Multiple Sequence Alignment',purpose:'Align the reviewed collection',status:'ready',bindings:{collectionRef:{step:'step-1',output:'collectionRevision'}}},
  {id:'step-3',component:'sequence-regions',title:'Region Analysis',purpose:'Review conserved regions',status:'waiting',bindings:{alignmentHandoff:{step:'step-2',output:'alignmentHandoff'}},needs:{output:'alignmentHandoff',label:'your reviewed alignment handoff'}},
 ],currentStep:'step-2',...rest})
it('exposes the durable prompt journey with receipt-verified positions and scientist-facing needs',()=>{
 const map=taskJourneyMap(journeyView(plan()),[])!
 const lane=map.lanes.find(item=>item.id==='prompt-journey')!
 expect(lane.steps.map(step=>step.status)).toEqual(['completed','current','waiting'])
 expect(lane.steps[2]!.description).toBe('Waiting for your reviewed alignment handoff.')
 expect(lane.steps[0]!.sources).toEqual([{label:'collectionRevision',recordId:'DRAFT-COL',revision:'rev-1'}])
 expect(map.currentStepId).toBe('journey:step-2')
})
it('maps a blocked dependency to attention and a partial plan to its labelled lane',()=>{
 const blocked=plan({steps:[{id:'step-1',component:'sequence-library',title:'Sequence Library',purpose:'',status:'blocked'}],currentStep:undefined})
 expect(taskJourneyMap(journeyView(blocked),[])!.lanes.find(item=>item.id==='prompt-journey')!.steps[0]!.status).toBe('attention')
 const partial=plan({status:'partial',steps:[{id:'step-1',component:'sequence-library',title:'Sequence Library',purpose:'',status:'current'}],currentStep:'step-1',partial:{requestedStep:'sequence-library → qpcr-analysis',reachable:['sequence-library → dna-alignment'],reason:'No declared handoff.'}})
 const map=taskJourneyMap(journeyView(partial),[])!
 expect(map.lanes.find(item=>item.id==='prompt-journey')!.label).toBe('Requested journey (partial)')
 expect(map.currentStepId).toBe('journey:step-1')
})
it('labels a describe plan as a proposal and never marks it underway',()=>{
 const proposed=plan({status:'planned',currentStep:undefined,steps:[
  {id:'step-1',component:'sequence-library',title:'Sequence Library',purpose:'Retrieve or import sequences',status:'expected'},
  {id:'step-2',component:'dna-alignment',title:'Multiple Sequence Alignment',purpose:'Align the reviewed collection',status:'expected'},
  {id:'step-3',component:'sequence-regions',title:'Region Analysis',purpose:'Review conserved regions',status:'expected'},
 ]})
 const map=taskJourneyMap(journeyView(proposed,[]),[])!
 const lane=map.lanes.find(item=>item.id==='prompt-journey')!
 expect(lane.label).toBe('Proposed journey (not started)')
 expect(lane.steps.map(step=>step.status)).toEqual(['expected','expected','expected'])
 // A proposal is never the current position; only a started plan positions a step.
 expect(map.currentStepId).not.toMatch(/^journey:/)
})
it('restores the same journey positions from the durable view after a reload',()=>{
 const first=journeyView(plan()),reloaded=structuredClone(first)
 expect(taskJourneyMap(reloaded,[])).toEqual(taskJourneyMap(first,[]))
})
