import {useEffect} from 'react'
import {useEventEditor} from '../EventEditorContext'
import {useProtocolSelection} from './ProtocolSelectionContext'
import {projectProtocolReplay} from './protocolReplay'
/** Read-only inspection owns a distinct channel. AI Apply/Discard never read it. */
export function ProtocolPreviewBridge(){
 const selected=useProtocolSelection(),{state,actions}=useEventEditor(),packet=selected?.inspection,stepId=selected?.focusStepId,boundary=selected?.boundary??'after'
 useEffect(()=>{
  if(!packet||!stepId||(state.runId&&state.runId!==packet.runId))return
  const view=projectProtocolReplay({scopeKey:packet.scopeKey,steps:packet.steps,stepId,boundary,baseline:state.events,labwares:state.labwares,...(packet.attributedPlanEventIds?{attributedPlanEventIds:packet.attributedPlanEventIds}:{}),...(state.eventGraphId?{baselineGraphId:state.eventGraphId}:{})})
  actions.setInspection(view)
  return()=>actions.clearInspection(packet.scopeKey)
 },[packet,stepId,boundary,state.events,state.labwares,state.eventGraphId,state.runId,actions.setInspection,actions.clearInspection])
 return null
}
