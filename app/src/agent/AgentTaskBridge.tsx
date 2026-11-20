import {useEffect,useRef} from 'react'
import {useLocation} from 'react-router-dom'
import {useAgentTask} from './AgentTaskProvider'
import type {SurfaceChat} from './useOwnedSurfaceChat'
import type {UseAiChatOptions} from '../shared/hooks/useAiChat'
import {setThreadTabId} from '../shared/api/aiThreadClient'

/** Project a server-owned continuation only after its conversation and native
 * editor have attached. The reviewed graph remains a proposal until Accept. */
export function AgentTaskBridge({session,options,ready}:{session:SurfaceChat;options:UseAiChatOptions;ready:boolean}){
  const task=useAgentTask(),location=useLocation(),delivering=useRef(''),delivered=useRef('')
  const state=task?.view?.state,binding=state?.binding
  useEffect(()=>{
    if(!state||state.activeTaskId||!session.chat.previewEvents.length)return
    const finished=state.tasks.at(-1),delivery=finished?.actions.at(-1)?.continuation
    if(!delivery||!session.chat.previewEvents.every(event=>delivery.result.events.some(original=>original.eventId===event.eventId)))return
    if(finished?.status==='completed')session.chat.clearStagedPreviewForExternalCommit()
    else if(finished?.status==='cancelled')session.chat.rejectPreview()
  },[state,session.chat])
  useEffect(()=>{
    if(!binding||session.chat.isStreaming||options.endpoint!==binding.endpoint||options.scope!==binding.scope)return
    if(session.chat.threadId!==binding.threadId&&session.chat.switchThread){setThreadTabId(binding.scope,binding.threadId);session.chat.switchThread(binding.threadId)}
  },[binding,session.chat.threadId,session.chat.isStreaming,session.chat.switchThread,options.endpoint,options.scope])
  useEffect(()=>{
    if(!task?.view||!state||task.loading||task.error||!ready||session.chat.isThreadLoading||session.chat.isStreaming||!session.chat.receiveTaskContinuation||!binding)return
    const active=state.tasks.find(item=>item.taskId===state.activeTaskId)
    const action=active?.actions.at(-1),delivery=action?.continuation
    if(!active||!action||!delivery||active.currentActionId||session.chat.threadId!==binding.threadId||options.endpoint!==binding.endpoint||options.scope!==binding.scope)return
    const origin=new URL(task.view.projection.originRoute,window.location.origin)
    if(location.pathname!==origin.pathname)return
    const key=[state.conversationId,active.taskId,delivery.deliveryId,binding.threadId].join(':')
    if(delivering.current===key||delivered.current===key)return
    delivering.current=key
    session.chat.receiveTaskContinuation(delivery,{conversationId:state.conversationId,taskId:active.taskId,actionId:action.actionId}).then(()=>{delivered.current=key}).catch(cause=>task.reportError((cause as Error).message)).finally(()=>{delivering.current=''})
  },[task,state,binding,ready,session.chat,options.endpoint,options.scope,location.pathname])
  return null
}
