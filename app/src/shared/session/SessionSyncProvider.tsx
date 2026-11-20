import {createContext,useContext,useRef,type ReactNode} from 'react'
import {useLocation,useNavigate} from 'react-router-dom'
import {useSessionSync} from './useSessionSync'
import {SESSION_URL_STATE} from './sessionNavigation'
import {useOptionalAiPanel} from '../context/AiPanelContext'

const SessionReadyContext=createContext(true)
export const useSessionReady=()=>useContext(SessionReadyContext)

/** Restore a workspace before mounting cached pages that register their tabs. */
export function SessionSyncProvider({children}:{children:ReactNode}) {
 const location=useLocation(),navigate=useNavigate()
 const panel=useOptionalAiPanel()
 const entry=useRef({
  pinned:new URLSearchParams(location.search).has('ws')&&!location.state?.[SESSION_URL_STATE],
  resume:location.pathname==='/'||location.pathname==='/splash'||Boolean(location.state?.[SESSION_URL_STATE]),
 }).current
 const readyRef=useRef(entry.pinned)
 const search=new URLSearchParams(location.search)
 search.delete('ws');search.delete('wsa')
 const route=location.pathname+(search.size?'?'+search.toString():'')+location.hash
 const ready=useSessionSync({skipBootPull:entry.pinned,route,canAdopt:panel?.chat?.isStreaming!==true,onAdopt:path=>{
  if(!path||!path.startsWith('/')||path.startsWith('//'))return
  if(!readyRef.current&&!entry.resume)return
  if(path!==route)navigate(path,{replace:true,state:{[SESSION_URL_STATE]:true}})
 }})
 readyRef.current=ready
 return <SessionReadyContext.Provider value={ready}>{!ready&&entry.resume&&!entry.pinned?<p role="status">Restoring workspace…</p>:children}</SessionReadyContext.Provider>
}
