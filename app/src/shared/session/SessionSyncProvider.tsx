import {createContext,useCallback,useContext,useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {useLocation,useNavigate} from 'react-router-dom'
import {useSessionSync} from './useSessionSync'
import {SESSION_URL_STATE} from './sessionNavigation'
import {useOptionalAiPanel} from '../context/AiPanelContext'

const SessionReadyContext=createContext(true)
export const useSessionReady=()=>useContext(SessionReadyContext)

// Explicit GC bookmarks are shared only after the controller confirms their
// run and action. A visited URL alone is insufficient to resume on another device.
const RouteVerificationContext=createContext<((entryKey:string,valid:boolean)=>void)|null>(null)
export function useVerifiedSessionRoute(valid:boolean){
 const report=useContext(RouteVerificationContext)
 const {key}=useLocation()
 useLayoutEffect(()=>{
  if(!report||!valid)return
  report(key,true)
  return ()=>report(key,false)
 },[report,key,valid])
}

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
 const needsVerification=/^\/runs\/[^/]+\/analysis\/?$/.test(location.pathname) && (search.has('agentAction')||search.has('agentInspect'))
 const [verified,setVerified]=useState<string|null>(null)
 const confirmRoute=useCallback((entryKey:string,valid:boolean)=>{
  if(entryKey!==location.key)return
  setVerified(prior=>valid?entryKey:prior===entryKey?null:prior)
 },[location.key])
 const ready=useSessionSync({skipBootPull:entry.pinned,route,canPush:!needsVerification||verified===location.key,canAdopt:panel?.chat?.isStreaming!==true,onAdopt:path=>{
  if(!path||!path.startsWith('/')||path.startsWith('//'))return
  if(!readyRef.current&&!entry.resume)return
  if(path!==route)navigate(path,{replace:true,state:{[SESSION_URL_STATE]:true}})
 }})
 readyRef.current=ready
 return <SessionReadyContext.Provider value={ready}><RouteVerificationContext.Provider value={needsVerification?confirmRoute:null}>{!ready&&entry.resume&&!entry.pinned?<p role="status">Restoring workspace…</p>:children}</RouteVerificationContext.Provider></SessionReadyContext.Provider>
}
