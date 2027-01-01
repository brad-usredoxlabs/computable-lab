import {useEffect,useState} from 'react'
import {request} from '../shared/api/client'
import type {JourneyView} from '../../../server/src/journeys/types'
export function useJourneyView(definition:string,context:Record<string,string|undefined>|null,revision:string|number='',actionId?:string){
 const [refreshIndex,setRefreshIndex]=useState(0)
 const query=context?new URLSearchParams(Object.entries(context).filter((row):row is [string,string]=>Boolean(row[1]))).toString():null
 const [state,setState]=useState<{key:string;scope?:string;view?:JourneyView;error?:string}>({key:''}),scope=JSON.stringify([definition,query,actionId]),key=scope+':'+revision+':'+refreshIndex
 useEffect(()=>{
  if(query===null)return
  const refresh=()=>setRefreshIndex(value=>value+1)
  const visible=()=>{if(document.visibilityState==='visible')refresh()}
  window.addEventListener('focus',refresh);window.addEventListener('cl:records-changed',refresh);document.addEventListener('visibilitychange',visible)
  return()=>{window.removeEventListener('focus',refresh);window.removeEventListener('cl:records-changed',refresh);document.removeEventListener('visibilitychange',visible)}
 },[query])
 useEffect(()=>{if(query===null)return;let active=true;const abort=new AbortController();const timer=setTimeout(()=>{void Promise.resolve().then(()=>request<JourneyView>('/journey/views/'+encodeURIComponent(definition)+'?'+query,{signal:abort.signal})).then(view=>{if(active)setState({key,scope,view})}).catch(error=>{if(active)setState({key,scope,error:(error as Error).message})})},200);return()=>{active=false;clearTimeout(timer);abort.abort()}},[key,scope,definition,query])
 return {...(query!==null&&state.scope===scope&&(state.key===key||actionId)?state:{key}),...(state.key!==key?{refreshing:true}:{}),refresh:()=>setRefreshIndex(value=>value+1)}
}
