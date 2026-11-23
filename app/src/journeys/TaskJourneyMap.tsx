import {useJourneyView} from './useJourneyView'
import {GenomicsContinuation} from './GenomicsContinuation'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {useSurfaceRegistry} from '../shared/surfaces/registry'
import {JourneyMap} from './JourneyMap'
import {taskJourneyMap} from './taskJourneyMap'
import {useJourneyPosition} from './useJourneyPosition'
import {useJourneyBoardNavigation} from './useJourneyBoardNavigation'
import type {AgentTaskView} from '../types/agentTask'

export function TaskJourneyMap(){
  const controller=useAgentTask()
  return controller?.view?.projection?<ConnectedMap view={controller.view}/>:null
}
function ConnectedMap({view}:{view:AgentTaskView}){
  const surfaces=useSurfaceRegistry(),position=useJourneyPosition(view.projection.taskId),open=useJourneyBoardNavigation()
  const task=view.state.tasks.find(t=>t.taskId===view.projection.taskId),genomic=task?.actions.some(a=>['dna-alignment','oligo-comparison','sequence-regions','primer-design','sequence-specificity'].includes(a.adapterId??'')),definition=view.projection.journeyDefinition??(genomic?'genomics':undefined),native=useJourneyView(definition??'controller',definition?{conversationId:view.state.conversationId,taskId:view.projection.taskId}:null,view.state.revision)
  if(definition){if(native.error)return <p role="alert">Journey evidence is unavailable. {native.error}<button onClick={native.refresh}>Refresh journey evidence</button></p>;if(!native.view)return <p role="status">Reading journey evidence…</p>;return <div className="journey-map-group"><JourneyMap key={native.view.id} model={native.view} {...position} onOpenStep={step=>open(step,view.projection.route)}/><GenomicsContinuation view={view}/></div>}
  const model=taskJourneyMap(view,surfaces??[])
  return model?<div className="journey-map-group"><JourneyMap key={model.id} model={model} {...position} onOpenStep={step=>open(step,view.projection.route)}/><GenomicsContinuation view={view}/></div>:null
}
