import {expect,it} from 'vitest'
import {oligoJourneyMap} from './oligoJourneyMap'
import type {AgentTaskView} from '../types/agentTask'
const fixture=():AgentTaskView=>({state:{conversationId:'conversation',revision:3,activeTaskId:'task',binding:{endpoint:'sequences',threadId:'thread'},tasks:[{taskId:'task',status:'waiting',prompt:'Compare supplied oligos',context:{},currentActionId:'parent',actions:[{actionId:'parent',adapterId:'oligo-comparison',status:'pending',input:{},workingValues:{fields:{selection:[{recordId:'OLIGO-one',role:'probe'}]}}}]}]},projection:{taskId:'task',route:'/comparison',originRoute:'/original',binding:{endpoint:'sequences',threadId:'thread'}}})
it('shows expected scientific milestones before any engine work',()=>{
 const model=oligoJourneyMap(fixture())!
 expect(model.lanes[0]!.steps.map(step=>step.label)).toEqual(['Original request','Choose oligos','Run comparison','Comparison results'])
 expect(model.currentStepId).toBe('oligo:parent:choose');expect(model.lanes[0]!.steps[2]!.status).toBe('expected')
})
it('anchors a retained child below selection and distinguishes a queued run from completion',()=>{
 const view=fixture(),task=view.state.tasks[0]!,parent=task.actions[0]!
 parent.status='suspended';task.actions.push({actionId:'child',adapterId:'oligo-intake',status:'pending',parent:{actionId:'parent',slotId:'oligo',bindingId:'probe'},input:{query:'Supplied probe'},workingValues:{}});task.currentActionId='child'
 const model=oligoJourneyMap(view)!;expect(model.lanes[1]!.parentStepId).toBe('oligo:parent:choose');expect(model.currentStepId).toBe('action:child')
 parent.status='pending';task.currentActionId='parent';parent.workingValues.execution={phase:'queued',runId:'ANR-one'}
 const queued=oligoJourneyMap(view)!;expect(queued.currentStepId).toBe('oligo:parent:run');expect(queued.lanes[0]!.steps[3]!.status).toBe('expected')
})
it('keeps prior saved decisions alongside a new revision and exposes failed execution attention',()=>{
 const view=fixture(),task=view.state.tasks[0]!,parent=task.actions[0]!
 parent.status='consumed';parent.boundResult={type:'OligoComparisonReference',references:{comparisonRun:{recordId:'ANR-original',recordKind:'analysis-run',revision:'old'}}}
 task.actions.push({actionId:'revision',adapterId:'oligo-comparison',status:'pending',input:{revisesActionId:'parent'},workingValues:{execution:{phase:'failed',runId:'ANR-revision',error:'Named engine failure'}}});task.currentActionId='revision'
 const model=oligoJourneyMap(view)!;expect(model.lanes[0]!.steps[3]!.sources?.[0]?.recordId).toBe('ANR-original');expect(model.lanes[0]!.steps.find(step=>step.id==='oligo:revision:run')?.attention).toBe('Named engine failure')
})

it('opens a completed milestone as saved inspection without moving the current decision',()=>{
 const view=fixture(),task=view.state.tasks[0]!,parent=task.actions[0]!
 parent.status='consumed';parent.boundResult={type:'OligoComparisonReference',references:{}}
 parent.continuation={deliveryId:'saved',prompt:'Compare',result:{success:true,events:[],notes:[]},nativeSelection:{studyId:'STU',alignmentRunId:'ANR-base',comparisonRunId:'ANR-result',comparisonArtifactId:'ART',url:'/sequences/oligo-comparison/ANR-base?agentConversation=conversation&agentInspect=parent&comparison=ANR-result'}}
 task.currentActionId='revision';task.actions.push({actionId:'revision',adapterId:'oligo-comparison',status:'pending',input:{},workingValues:{}})
 const before=JSON.stringify(view),model=oligoJourneyMap(view)!,step=model.lanes[0]!.steps.find(step=>step.id==='oligo:parent:result')!
 expect(step.canOpen).toBe(true);expect(step.href).toContain('agentInspect=parent');expect(step.href).toContain('journeyStep=oligo%3Aparent%3Aresult');expect(model.currentStepId).toBe('oligo:revision:choose');expect(JSON.stringify(view)).toBe(before)
})
