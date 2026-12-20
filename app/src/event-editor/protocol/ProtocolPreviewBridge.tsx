import {useEffect, useRef} from 'react'
import {useEventEditor} from '../EventEditorContext'
import {useProtocolSelection} from './ProtocolSelectionContext'
import {projectProtocolReplay} from './protocolReplay'
/** Read-only inspection owns a distinct channel. AI Apply/Discard never read it. */
export function ProtocolPreviewBridge(){
 const selected=useProtocolSelection(),{state,actions}=useEventEditor(),packet=selected?.inspection,stepId=selected?.focusStepId,boundary=selected?.boundary??'after'
 const lastStep = useRef<string | null>(null)
 useEffect(()=>{
  if(!stepId || !packet) lastStep.current = null
  if(!packet||!stepId||(state.runId&&state.runId!==packet.runId))return
  const view=projectProtocolReplay({scopeKey:packet.scopeKey,steps:packet.steps,stepId,boundary,baseline:state.events,labwares:state.labwares,...(packet.attributedPlanEventIds?{attributedPlanEventIds:packet.attributedPlanEventIds}:{}),...(state.eventGraphId?{baselineGraphId:state.eventGraphId}:{})})
  actions.setInspection(view)
  // Focus only the unique placement identified by verified correspondence.
  // Boundary changes and redraws must respect a manual return to the bench.
  const key = JSON.stringify([packet.scopeKey, stepId])
  if (!view.diagnostics.length && lastStep.current !== key) {
   const ids = packet.steps.find(step => step.stepId === stepId)?.graph?.labwareIds ?? []
   const matches = (state.placements ?? []).filter(p => ids.includes(p.labwareId))
   if (ids.length === 1 && matches.length === 1) {
    lastStep.current = key
    actions.setFocus(matches[0]!.placementId)
   }
  }
  return()=>actions.clearInspection(packet.scopeKey)
 },[packet,stepId,boundary,state.events,state.labwares,state.eventGraphId,state.runId,state.placements,actions.setFocus,actions.setInspection,actions.clearInspection])
 return null
}
