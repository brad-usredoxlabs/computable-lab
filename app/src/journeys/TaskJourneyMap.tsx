import {genomicsJourneyMap} from './genomicsJourneyMap'
import {GenomicsContinuation} from './GenomicsContinuation'
import {specificityJourneyMap} from './specificityJourneyMap'
import {primerJourneyMap} from './primerJourneyMap'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {useSurfaceRegistry} from '../shared/surfaces/registry'
import {JourneyMap} from './JourneyMap'
import {taskJourneyMap} from './taskJourneyMap'
import {oligoJourneyMap} from './oligoJourneyMap'
import {regionJourneyMap} from './regionJourneyMap'
import {useJourneyPosition} from './useJourneyPosition'
import type {AgentTaskView} from '../types/agentTask'
import {useNavigate} from 'react-router-dom'

export function TaskJourneyMap(){
  const controller=useAgentTask()
  return controller?.view?.projection?<ConnectedMap view={controller.view}/>:null
}
function ConnectedMap({view}:{view:AgentTaskView}){
  const surfaces=useSurfaceRegistry(),position=useJourneyPosition(view.projection.taskId),navigate=useNavigate()
  const model=genomicsJourneyMap(view)??specificityJourneyMap(view)??primerJourneyMap(view)??regionJourneyMap(view)??oligoJourneyMap(view)??taskJourneyMap(view,surfaces??[])
  return model?<div className="journey-map-group"><JourneyMap key={model.id} model={model} {...position} onOpenStep={step=>navigate(step.href??view.projection.route)}/><GenomicsContinuation view={view}/></div>:null
}
