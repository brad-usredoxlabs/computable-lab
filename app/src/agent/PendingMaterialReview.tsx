import {useEffect, useState} from 'react'
import type {AiClarificationRequest} from '../types/ai'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import {useAgentTask} from './AgentTaskProvider'
import {journeyDoorLabel} from './journeyDoorHref'
import {JourneyDoorLink} from './JourneyDoorLink'

export function PendingMaterialReview({request}: {request:AiClarificationRequest}) {
  const state=useAgentTask()?.view?.state
  const checkpoint=request.pendingCheckpoint
  const id=state && checkpoint && state.binding.scope===checkpoint.scope &&
    state.binding.threadId===checkpoint.threadId && state.binding.endpoint===checkpoint.endpoint
    ? state.conversationId : undefined
  const key=JSON.stringify([id,state?.revision,checkpoint?.checkpointId,request.id])
  const [review,setReview]=useState<{key:string;route:string;title:string}>()
  useEffect(()=>{
    if (!id) return
    let live=true
    void agentTaskApi.pendingReview(id,request.id).then(match=>{
      if (live && match?.route) setReview({...match,key})
    }).catch(()=>{/* The declared journey remains available. */})
    return ()=>{live=false}
  },[id,key,request.id])
  if (review?.key!==key) return null
  return <JourneyDoorLink className="chat-clarification-card__journey-door" href={review.route}>
    <strong>Resume earlier material review</strong><br/>{review.title}<br/>
    <small>Vendor candidate · Unsaved · Opens the original draft</small>
  </JourneyDoorLink>
}

export function journeyLabel(request:AiClarificationRequest, door:{surface:string;id:string}) {
  if(request.protocolFormulationName){
    if(door.surface==='formulation-create')return 'Review local formulation · '+request.protocolFormulationName
    if(door.surface==='material-acquisition')return 'Search vendor products'
  }
  return request.kind==='material' && door.surface==='material-acquisition'
    ? 'Open material journey' : journeyDoorLabel(door.id)
}

export function journeyPrompt(request:AiClarificationRequest) {
  if(request.protocolFormulationName)return request.prompt
  return request.kind==='material' && request.absence && request.journey?.doors.length
    ? 'No saved match for '+request.absence.mention+'. Search or review a product in the material journey.'
    : request.prompt
}
