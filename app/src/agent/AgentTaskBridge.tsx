import {useEffect,useRef} from 'react'
import {useLocation} from 'react-router-dom'
import {useAgentTask} from './AgentTaskProvider'
import type {SurfaceChat} from './useOwnedSurfaceChat'
import type {UseAiChatOptions} from '../shared/hooks/useAiChat'
import {setThreadTabId} from '../shared/api/aiThreadClient'

/** Project a server-owned continuation only after its conversation and native
 * editor have attached. The reviewed graph remains a proposal until Accept. */
export function AgentTaskBridge({session,options,ready,retained=false}:{session:SurfaceChat;options:UseAiChatOptions;ready:boolean;retained?:boolean}){
  const task=useAgentTask(),location=useLocation(),delivering=useRef(''),delivered=useRef('')
  const state=task?.view?.state,binding=state?.binding
  const connected=useRef('')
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
    if(!state||!session.chat.previewEvents.length)return
    const finished=[...state.tasks].reverse().find(item=>{
      const deliveries=[item.chatTurn?.delivery,...(item.turns??[]).map(turn=>turn.delivery),...item.actions.map(action=>action.continuation)]
      return ['completed','cancelled'].includes(item.status)&&deliveries.some(delivery=>delivery&&session.chat.previewEvents.every(event=>delivery.result.events?.some(original=>original.eventId===event.eventId)))
    })
    if(!finished)return
    if(finished?.status==='completed')session.chat.clearStagedPreviewForExternalCommit()
    else if(finished?.status==='cancelled')session.chat.rejectPreview()
  },[state,session.chat])
  useEffect(()=>{
    if(!binding||session.chat.isStreaming||options.endpoint!==binding.endpoint||options.scope!==binding.scope)return
    if(session.chat.threadId!==binding.threadId&&session.chat.switchThread){setThreadTabId(binding.scope,binding.threadId);session.chat.switchThread(binding.threadId)}
  },[binding,session.chat.threadId,session.chat.isStreaming,session.chat.switchThread,options.endpoint,options.scope])
  useEffect(()=>{
    if(!task?.view||!state||task.loading||task.error||!ready||session.chat.isThreadLoading||session.chat.isStreaming||!session.chat.receiveTaskContinuation||!binding)return
    const projected=task.view.projection.delivery
    // A finished native handoff still delivers its saved acknowledgement to a
    // device that kept the original chat mounted. Finished event proposals stay
    // excluded, so a cold read cannot resurrect an already-applied preview.
    const active=state.tasks.find(item=>item.taskId===state.activeTaskId)??(!state.activeTaskId&&projected?.payload.nativeSelection?state.tasks.find(item=>item.taskId===task.view!.projection.taskId&&item.status==='completed'):undefined)
    const action=active?.actions.at(-1),delivery=projected?.payload??action?.continuation??(!active?.actions.length?active?.chatTurn?.delivery:undefined),mode=projected?.mode??'preview'
    if(!active||!delivery||active.currentActionId&&mode!=='dialogue'||session.chat.threadId!==binding.threadId||options.endpoint!==binding.endpoint||options.scope!==binding.scope)return
    const origin=new URL(task.view.projection.originRoute,window.location.origin)
    if(mode!=='dialogue'&&location.pathname!==origin.pathname)return
    const key=[state.conversationId,active.taskId,delivery.deliveryId,binding.threadId].join(':')
    if(delivering.current===key||delivered.current===key)return
    delivering.current=key
    const owner={conversationId:state.conversationId,taskId:active.taskId}
    const restore=async()=>{
      const native=active.context?.nativeReview as {draftId?:string;deliveryId?:string}|undefined
      if((delivery.result.workstateProposal||delivery.result.protocolMethodProposal||delivery.result.runExecutionProposal)&&native?.draftId&&native.deliveryId===delivery.deliveryId){await session.flow.restoreNativeDraft(native.draftId);return}
      if(mode==='dialogue'&&task.view?.projection.proposal&&location.pathname===origin.pathname)await session.chat.receiveTaskContinuation!(task.view.projection.proposal,owner)
      await session.chat.receiveTaskContinuation!(delivery,owner,mode)
    }
    restore().then(()=>{delivered.current=key}).catch(cause=>task.reportError((cause as Error).message)).finally(()=>{delivering.current=''})
  },[task,state,binding,ready,session.chat,options.endpoint,options.scope,location.pathname])
  return null
}
