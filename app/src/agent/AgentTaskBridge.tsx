import { useSurfaceRegistry } from '../shared/surfaces/registry'
import { pendingRunReview } from './runReview'
import {useEffect,useRef} from 'react'
import {pendingProjectCanvas} from './projectEditorRequest'
import {useLocation,useNavigate} from 'react-router-dom'
import {useAgentTask} from './AgentTaskProvider'
import type {SurfaceChat} from './useOwnedSurfaceChat'
import type {UseAiChatOptions} from '../shared/hooks/useAiChat'
import {setThreadTabId} from '../shared/api/aiThreadClient'

/** Project a server-owned continuation only after its conversation and native
 * editor have attached. The reviewed graph remains a proposal until Accept. */
export function AgentTaskBridge({session,options,ready,retained=false}:{session:SurfaceChat;options:UseAiChatOptions;ready:boolean;retained?:boolean}){
  const navigate=useNavigate()
  const task=useAgentTask(),location=useLocation(),delivering=useRef(new Set<string>()),delivered=useRef(new Set<string>())
  const registry = useSurfaceRegistry()
  const state=task?.view?.state,binding=state?.binding
  const connected=useRef('')
  const selected=useRef(0)
  useEffect(()=>{
    delivered.current.clear()
    return ()=>{selected.current++}
  },[session.chat.threadId, options.endpoint, options.scope, state?.conversationId])
  const matchesThread = binding && binding.threadId===session.chat.threadId &&
    binding.endpoint===options.endpoint && binding.scope===options.scope
  useEffect(()=>{
    // A project conversation may restore its task even on a blank pane.
    // Native delivery below still waits for the actual editor.
    const planning = session.chat.projectConversation === true
    if (state) { connected.current=''; return }
    if(!task?.connect||(!ready&&!(planning&&retained))||options.scopeStatus==='provisional'||session.chat.isThreadLoading||session.chat.isStreaming||!session.chat.threadId||!options.endpoint)return
    const key=JSON.stringify([options.endpoint,options.scope,session.chat.threadId,planning && location.key])
    if(connected.current===key)return
    connected.current=key
    void task.connect({endpoint:options.endpoint,threadId:session.chat.threadId,...(options.scope?{scope:options.scope}:{})},planning).catch(cause=>task.reportError((cause as Error).message))
  },[task,state,ready,retained,options.scopeStatus,location.key,session.chat.projectConversation,session.chat.isThreadLoading,session.chat.isStreaming,session.chat.threadId,options.endpoint,options.scope])
  useEffect(()=>{
    if(!matchesThread||!state||!session.chat.previewEvents.length)return
    const finished=[...state.tasks].reverse().find(item=>{
      const deliveries=[item.chatTurn?.delivery,...(item.turns??[]).map(turn=>turn.delivery),...item.actions.map(action=>action.continuation)]
      return ['completed','cancelled'].includes(item.status)&&deliveries.some(delivery=>delivery&&session.chat.previewEvents.every(event=>delivery.result.events?.some(original=>original.eventId===event.eventId)))
    })
    if(!finished)return
    if(finished?.status==='completed')session.chat.clearStagedPreviewForExternalCommit()
    else if(finished?.status==='cancelled')session.chat.rejectPreview()
  },[matchesThread,state,session.chat])
  useEffect(()=>{
    if(!binding||task?.loading||task?.error||new URLSearchParams(location.search).get('agentConversation')!==state?.conversationId||session.chat.isStreaming||options.endpoint!==binding.endpoint||options.scope!==binding.scope)return
    if(session.chat.threadId!==binding.threadId&&session.chat.switchThread){setThreadTabId(binding.scope,binding.threadId);session.chat.switchThread(binding.threadId)}
  },[binding,location.search,state?.conversationId,task?.loading,task?.error,session.chat.threadId,session.chat.isStreaming,session.chat.switchThread,options.endpoint,options.scope])
  useEffect(()=>{
    if(!task?.view||!state||task.loading||task.error||!matchesThread||session.chat.isThreadLoading||session.chat.isStreaming||!session.chat.receiveTaskContinuation||!binding)return
    const projected=task.view.projection.delivery
    // A finished native handoff still delivers its saved acknowledgement to a
    // device that kept the original chat mounted. Finished event proposals stay
    // excluded, so a cold read cannot resurrect an already-applied preview.
    const active=state.tasks.find(item=>item.taskId===state.activeTaskId)??(!state.activeTaskId&&projected?.payload.nativeSelection?state.tasks.find(item=>item.taskId===task.view!.projection.taskId&&item.status==='completed'):undefined)
    const action=active?.actions.at(-1),delivery=projected?.payload??action?.continuation??(!active?.actions.length?active?.chatTurn?.delivery:undefined),mode=projected?.mode??'preview'
    if(!active||active.taskId!==task.view.projection.taskId||!delivery||active.currentActionId&&mode!=='dialogue')return
    const origin=new URL(task.view.projection.originRoute,window.location.origin)
    const canvas=pendingProjectCanvas(task.view,session.chat.threadId)
    if(canvas && location.pathname==='/ingestion' && location.pathname===origin.pathname &&
       !session.chat.previewEvents.length && !new URLSearchParams(location.search).has('agentInspect')){
      const params=new URLSearchParams({agentConversation:state.conversationId,agentTask:active.taskId})
      navigate(canvas.project+'?'+params)
      return
    }
    const destination = pendingRunReview(task.view, registry ?? [])
    const params = new URLSearchParams(location.search)
    const reviewing = destination && params.get('agentConversation') === state.conversationId &&
      params.get('agentTask') === active.taskId && !params.has('agentInspect')
    if (reviewing && location.pathname === origin.pathname && !options.onProposalDrafted) {
      const query = new URLSearchParams(destination.navigation.query)
      query.set('agentConversation', state.conversationId)
      query.set('agentTask', active.taskId)
      const {viewParam, views, eventReviewView} = destination.navigation
      if (viewParam && eventReviewView && views?.[eventReviewView]) query.set(viewParam, eventReviewView)
      navigate(destination.path + '?' + query, {replace:true})
      return
    }
    const atOrigin=Boolean(reviewing && location.pathname === destination.path && options.onPreviewAccept &&
      options.aiContext.surfaceContext[destination.field] === binding.scope) ||
      location.pathname===origin.pathname || Boolean(canvas && location.pathname===canvas.project &&
      options.aiContext.surface==='event-editor' && !options.aiContext.surfaceContext.eventGraphId &&
      !options.aiContext.surfaceContext.runId)
    const result=delivery.result
    const shared=session.chat.projectConversation && !active.currentActionId &&
      !result.events?.length && !result.labwareAdditions?.length && !result.recordCreations?.length &&
      !result.workstateProposal && !result.protocolMethodProposal && !result.runExecutionProposal &&
      !result.gcReviewProposal && !result.sequenceProposal && !delivery.nativeSelection &&
      !!(result.requirementsReview || result.clarificationRequests?.length)
    if(!ready && !(shared && retained))return
    if(mode!=='dialogue'&&!atOrigin&&!shared)return
    // A mounted page alone cannot receive a graph. Wait for a compatible
    // editor to publish its handler without consuming the pending review.
    const graph=mode==='dialogue'?task.view.projection.proposal?.result:result
    const needsEditor=graph && graph.assurance?.decision!=='CONFIRM' &&
      (graph.events?.length || graph.labwareAdditions?.length || graph.recordCreations?.length)
    if(needsEditor && (!ready || !options.onProposalDrafted || !atOrigin))return
    const generation=selected.current
    const key=JSON.stringify([generation,state.conversationId,active.taskId,delivery.deliveryId,binding.threadId])
    if(delivering.current.has(key)||delivered.current.has(key))return
    delivering.current.add(key)
    const owner={conversationId:state.conversationId,taskId:active.taskId}
    const restore=async()=>{
      const native=active.context?.nativeReview as {draftId?:string;deliveryId?:string}|undefined
      if((delivery.result.workstateProposal||delivery.result.protocolMethodProposal||delivery.result.runExecutionProposal)&&native?.draftId&&native.deliveryId===delivery.deliveryId){await session.flow.restoreNativeDraft(native.draftId);return}
      if(mode==='dialogue'&&task.view?.projection.proposal&&location.pathname===origin.pathname)await session.chat.receiveTaskContinuation!(task.view.projection.proposal,owner)
      if(generation===selected.current)await session.chat.receiveTaskContinuation!(delivery,owner,mode)
    }
    restore().then(()=>{if(generation===selected.current)delivered.current.add(key)})
      .catch(cause=>{if(generation===selected.current)task.reportError((cause as Error).message)})
      .finally(()=>{delivering.current.delete(key)})
  },[registry,task,state,binding,matchesThread,ready,retained,options.onProposalDrafted,session.chat,options.endpoint,options.scope,location.pathname,location.search,navigate,options.aiContext])
  return null
}
