import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {useLocation,useNavigate} from 'react-router-dom'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {AgentTaskView,TaskAction,TaskInteraction,TaskReview} from '../types/agentTask'
import type {JourneyCheckpointRef} from '../types/ai'

interface TaskController {
  view:AgentTaskView|null;loading:boolean;error:string
  interaction:(TaskInteraction&Pick<TaskAction,'workingValues'|'review'|'status'>)|undefined
  launch:(href:string)=>Promise<void>
  refresh:()=>Promise<AgentTaskView|null>
  update:(patch:Record<string,unknown>,review?:TaskReview)=>Promise<void>
  select:(recordId:string)=>Promise<void>
  saveReview:(review:TaskReview)=>Promise<void>
  reportError:(message:string)=>void
  beginEdit:()=>void
  defer:()=>void
}
const Context=createContext<TaskController|null>(null)
export const useAgentTask=()=>useContext(Context)
const taskOf=(view:AgentTaskView)=>view.state.tasks.find(task=>task.taskId===view.state.activeTaskId)
/** The conversation controller alone projects task transitions. Surfaces send
 * observations and review edits; their save callbacks never choose a route. */
export function AgentTaskProvider({children}:{children:ReactNode}){
  const location=useLocation(),navigate=useNavigate(),route=useRef(location);route.current=location
  const [view,setView]=useState<AgentTaskView|null>(null),current=useRef(view)
  const [loading,setLoading]=useState(false),[error,setError]=useState('')
  const writes=useRef<Promise<unknown>>(Promise.resolve()),pendingWrites=useRef(0)
  const editBase=useRef<{revision:number;generation:number}|null>(null),editGeneration=useRef(0)
  const id=new URLSearchParams(location.search).get('agentConversation')
  const adopt=useCallback((next:AgentTaskView,project=false)=>{
    if(current.current?.state.conversationId!==next.state.conversationId||current.current.state.revision!==next.state.revision){current.current=next;setView(next)}
    if(project){const target=new URL(next.projection.route,window.location.origin);if(route.current.pathname!==target.pathname||new URLSearchParams(route.current.search).get('agentConversation')!==next.state.conversationId)navigate(next.projection.route)}
  },[navigate])
  const launch=useCallback(async(href:string)=>{
    setLoading(true);setError('')
    try{
      const params=new URL(href,window.location.origin).searchParams
      const checkpoint=JSON.parse(params.get('pendingCheckpoint')??'null') as JourneyCheckpointRef|null
      if(!checkpoint)throw new Error('Reopen this question in the conversation to recover its original request. A material cannot be returned without its task.')
      adopt(await agentTaskApi.start({checkpoint,requestId:params.get('clarificationRequest')??'',doorId:params.get('door')??''}),true)
    }catch(cause){setError((cause as Error).message);throw cause}finally{setLoading(false)}
  },[adopt])
  useEffect(()=>{
    const params=new URLSearchParams(location.search)
    if(params.has('taskAdapter')&&!id){void launch(location.pathname+location.search).catch(()=>{});return}
    if(!id){current.current=null;setView(null);return}
    let active=true;setLoading(true);setError('')
    agentTaskApi.get(id).then(next=>{if(active)adopt(next,!next.state.activeTaskId||Boolean(taskOf(next)?.actions.at(-1)?.continuation))}).catch(cause=>{if(active)setError((cause as Error).message)}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
    // A route change in one task retains the same state and binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[id,launch])
  const refresh=useCallback(async()=>{
    const conversation=new URLSearchParams(route.current.search).get('agentConversation')
    if(!conversation||pendingWrites.current||editBase.current)return current.current
    const next=await agentTaskApi.get(conversation)
    if(new URLSearchParams(route.current.search).get('agentConversation')!==conversation)return current.current
    const task=taskOf(next);adopt(next,!next.state.activeTaskId||Boolean(task&&!task.currentActionId&&task.actions.at(-1)?.continuation))
    return next
  },[adopt])
  useEffect(()=>{
    if(!id)return
    const check=()=>{if(document.visibilityState!=='hidden')void refresh().catch(cause=>setError((cause as Error).message))}
    const timer=window.setInterval(check,2000)
    window.addEventListener('focus',check);window.addEventListener('pageshow',check)
    return()=>{window.clearInterval(timer);window.removeEventListener('focus',check);window.removeEventListener('pageshow',check)}
  },[id,refresh])
  const advanced=useRef('')
  useEffect(()=>{
    if(!view||loading||error)return
    const task=taskOf(view),action=task?.actions.find(action=>action.actionId===task.currentActionId)
    if(!task||!action||!(action.status==='saving'||action.status==='result-ready'||action.review))return
    const key=view.state.conversationId+':'+view.state.revision
    if(advanced.current===key)return;advanced.current=key
    let active=true
    agentTaskApi.advance(view.state.conversationId,task.taskId).then(next=>{if(active)adopt(next,Boolean(taskOf(next)?.actions.at(-1)?.continuation))}).catch(cause=>{if(active)setError((cause as Error).message)})
    return()=>{active=false}
  },[view,loading,error,adopt])
  const update=useCallback(async(patch:Record<string,unknown>,review?:TaskReview)=>{
    pendingWrites.current++
    const generation=editGeneration.current
    const operation=writes.current.catch(()=>{}).then(async()=>{
      const state=current.current,task=state&&taskOf(state),action=task?.actions.find(action=>action.actionId===task.currentActionId)
      if(!state||!task||!action)throw new Error('The material interaction is no longer active.')
      const reference=review?{draftId:review.draftId,revision:review.revision,reviewHash:review.reviewHash}:undefined
      const workingValues={...action.workingValues,...patch,...(reference?{nativeReview:reference,saveError:null}:{})}
      const next=await agentTaskApi.update(state.state.conversationId,{taskId:task.taskId,actionId:action.actionId,expectedRevision:editBase.current?.revision??state.state.revision,workingValues,...(reference?{review:reference}:{})})
      adopt(next)
      if(editGeneration.current===generation)editBase.current=null
      else if(editBase.current)editBase.current.revision=next.state.revision
    })
    writes.current=operation
    try{await operation;setError('')}catch(cause){setError((cause as Error).message);throw cause}finally{pendingWrites.current--}
  },[adopt])
  const perform=useCallback(async(kind:'select'|'save',value:string|TaskReview)=>{
    await writes.current
    setError('')
    try{
      // Extraction binds its review on the server before returning the document.
      const state=kind==='save'?await refresh():current.current
      const task=state&&taskOf(state),action=task?.actions.find(action=>action.actionId===task.currentActionId)
      if(state&&task&&kind==='save'&&!action&&task.actions.at(-1)?.continuation){adopt(state,true);return}
      if(!state||!task||!action)throw new Error('The original material task is unavailable.')
      const common={taskId:task.taskId,actionId:action.actionId,expectedRevision:state.state.revision}
      adopt(kind==='select'?await agentTaskApi.select(state.state.conversationId,{...common,recordId:value as string}):await agentTaskApi.save(state.state.conversationId,{...common,review:value as TaskReview}),true)
    }catch(cause){await refresh().catch(()=>{});setError((cause as Error).message);throw cause}
  },[adopt,refresh])
  const task=view&&taskOf(view),action=task?.actions.find(action=>action.actionId===task.currentActionId)
  const interaction=view&&task&&action?{conversationId:view.state.conversationId,taskId:task.taskId,actionId:action.actionId,workingValues:action.workingValues,status:action.status,...(action.review?{review:action.review}:{})}:undefined
  const value=useMemo<TaskController>(()=>({view,loading,error,interaction,launch,refresh,update,reportError:setError,beginEdit:()=>{editGeneration.current++;if(!editBase.current&&current.current)editBase.current={revision:current.current.state.revision,generation:editGeneration.current}},select:id=>perform('select',id),saveReview:review=>perform('save',review),defer:()=>{if(view){const url=new URL(view.projection.originRoute,window.location.origin);url.searchParams.set('agentConversation',view.state.conversationId);url.searchParams.set('agentTask',view.projection.taskId);navigate(url.pathname+url.search)}}}),[view,loading,error,interaction,launch,refresh,update,perform,navigate])
  return <Context.Provider value={value}>{children}{error&&<div role="alert" style={{position:'fixed',bottom:'5rem',right:'1rem',maxWidth:'min(28rem,90vw)',padding:12,zIndex:10000,background:'var(--bg-secondary, #fff)',color:'var(--text-primary, #111)',border:'1px solid currentColor',borderRadius:8}}>{error} <button onClick={()=>window.location.reload()}>Reload task</button></div>}</Context.Provider>
}
