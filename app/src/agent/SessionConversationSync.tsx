import {useLayoutEffect,useRef} from 'react'
import {useLocation} from 'react-router-dom'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {tabPath} from '../shared/shell/WorkspaceTabStrip'
import {useSessionReady} from '../shared/session/SessionSyncProvider'
import {setThreadTabId} from '../shared/api/threadTabIds'
import type {UseAiChatOptions,UseAiChatReturn} from '../shared/hooks/useAiChat'
import type {ConversationBinding} from '../shared/session/conversationBinding'

/** Carry the selected conversation with its workspace; use the existing chat
 * switch so hydration, provenance and in-flight guards retain one owner. */
export function SessionConversationSync({chat,options,enabled,retained=false}:{chat:UseAiChatReturn;options:UseAiChatOptions;enabled:boolean;retained?:boolean}) {
 const tabs=useOptionalOpenTabs(),ready=useSessionReady(),location=useLocation()
 const seen=useRef<{tabId:string;binding:ConversationBinding}|null>(null)
 const waiting=useRef<string|null>(null)
 const entry=tabs?.state.tabs.find(t=>t.tab.id===tabs.state.activeTabId)
 useLayoutEffect(()=>{
  if(!ready||!enabled&&!retained||!tabs||!entry||!options.endpoint||options.scopeStatus==='provisional')return
  const path=tabPath(entry.tab)?.split('?')[0]
  if(!retained&&(!path||(location.pathname!==path&&!location.pathname.startsWith(path+'/'))))return
  const saved=entry.conversation
  // A departing publisher must not overwrite the new tab's reserved thread.
  if((retained || entry.initialThreadId) && (!saved || saved.endpoint!==options.endpoint || (saved.scope??'')!==(options.scope??'')))return
  if(seen.current?.tabId!==entry.tab.id)waiting.current=null
  if(saved&&(seen.current?.tabId!==entry.tab.id||seen.current.binding!==saved)&&saved.endpoint===options.endpoint&&(saved.scope??'')===(options.scope??'')) {
   if(saved.threadId!==chat.threadId&&chat.isStreaming)return
   seen.current={tabId:entry.tab.id,binding:saved}
   if(saved.threadId!==chat.threadId&&chat.switchThread) {
    waiting.current=saved.threadId
    setThreadTabId(saved.scope,saved.threadId)
    chat.switchThread(saved.threadId, 'workspace')
    return
   }
  }
  if(waiting.current&&chat.threadId!==waiting.current)return
  waiting.current=null
  if(!chat.threadId)return
  const binding:ConversationBinding={endpoint:options.endpoint,...(options.scope!==undefined?{scope:options.scope}:{}),threadId:chat.threadId}
  if(saved?.endpoint===binding.endpoint&&saved.scope===binding.scope&&saved.threadId===binding.threadId)return
  seen.current={tabId:entry.tab.id,binding}
  tabs.setConversation(entry.tab.id,binding)
 },[tabs,entry,ready,enabled,retained,location.pathname,options.endpoint,options.scope,options.scopeStatus,chat.threadId,chat.switchThread,chat.isStreaming])
 return null
}
