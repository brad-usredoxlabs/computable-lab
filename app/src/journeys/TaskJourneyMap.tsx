import {compositionGuidance} from '../agent/compositionGuidance'
import {useJourneyView} from './useJourneyView'
import {GenomicsContinuation} from './GenomicsContinuation'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {useSurfaceRegistry} from '../shared/surfaces/registry'
import {JourneyMap} from './JourneyMap'
import {taskJourneyMap} from './taskJourneyMap'
import {useJourneyPosition} from './useJourneyPosition'
import {useJourneyBoardNavigation} from './useJourneyBoardNavigation'
import type {AgentTaskView} from '../types/agentTask'
import {useSearchParams} from 'react-router-dom'

/** `compactSingleStep` marks callers (Paper Intake) that may project a single
 * current milestone. The shared compact JourneyMap already renders that case as
 * one dot with its visible label, so the wrapper never collapses the navigator
 * behind a caret/details — the prop is honoured by construction, and recorded on
 * the group element so integration tests can see the request was applied. */
export function TaskJourneyMap({compactSingleStep=false}:{compactSingleStep?:boolean}){
  const controller=useAgentTask()
  const view=controller?.view
  if(!view?.projection)return null
  const task=view.state.tasks.find(t=>t.taskId===view.projection.taskId)
  const pending=task?.actions.filter(a=>a.intakeDeferred&&a.status==='suspended')??[]
  return <>
    <ConnectedMap view={view} compactSingleStep={compactSingleStep}/>
    {!!pending.length&&<div role="status" style={{padding:'6px 12px',background:'var(--cl-accent-soft)'}}>
      Review later · {pending.map(a=>String((a.workingValues.vendorCandidate as {title?:string})?.title??a.input?.query??'Product')).join(', ')}.
      The journey will return here before finishing.
    </div>}
  </>
}
function ConnectedMap({view,compactSingleStep}:{view:AgentTaskView;compactSingleStep:boolean}){
  const surfaces=useSurfaceRegistry(),position=useJourneyPosition(view.projection.taskId),open=useJourneyBoardNavigation(),[params]=useSearchParams()
  const task=view.state.tasks.find(t=>t.taskId===view.projection.taskId),genomic=task?.actions.some(a=>['sequence-library','dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity'].includes(a.adapterId??'')),definition=view.projection.journeyDefinition??(genomic?'genomics':undefined),native=useJourneyView(definition??'controller',definition?{conversationId:view.state.conversationId,taskId:view.projection.taskId}:null,view.state.revision,task?.currentActionId)
  const guidance=compositionGuidance(task?.composition,task?.context?.surface==='analysis')
  if(definition){if(native.error)return <p role="alert">Journey evidence is unavailable. {native.error}<button onClick={native.refresh}>Refresh journey evidence</button></p>;if(!native.view)return <p role="status">Reading journey evidence…</p>;const model={...native.view,lanes:native.view.lanes.map(lane=>({...lane,steps:lane.steps.map(step=>{
    const action=task?.actions.find(a=>'action:'+a.actionId===step.id)
    if(action?.adapterId!=='labware-creation')return step
    const phase=action.input.phase
    if(phase!=='definition'&&phase!=='product')return step
    return {...step,label:phase==='product'?'Vendor product':'Labware definition'}
  })}))}
  const inspected=params.get('agentInspect'),historical=inspected?native.view.lanes.flatMap(l=>l.steps).find(step=>step.id.endsWith(':'+inspected))?.id:null,steps=native.view.lanes.flatMap(l=>l.steps);return <div className="journey-map-group" data-compact-single-step={compactSingleStep&&steps.length===1&&steps[0]?.status==='current'?'single-current':undefined}><JourneyMap guidance={guidance} key={native.view.id} model={model} {...position} viewedStepId={position.viewedStepId??historical} onView={id=>position.onView(id??native.view?.currentStepId??null)} onOpenStep={step=>{if(!native.refreshing)open(step,view.projection.route)}}/><GenomicsContinuation view={view}/></div>}
  const model=taskJourneyMap(view,surfaces??[]),modelSteps=model?.lanes.flatMap(l=>l.steps)??[]
  return model?<div className="journey-map-group" data-compact-single-step={compactSingleStep&&modelSteps.length===1&&modelSteps[0]?.status==='current'?'single-current':undefined}><JourneyMap guidance={guidance} key={model.id} model={model} {...position} onOpenStep={step=>open(step,view.projection.route)}/><GenomicsContinuation view={view}/></div>:null
}
