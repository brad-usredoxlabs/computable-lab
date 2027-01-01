import {useEffect,useState} from 'react'
import {useLocation} from 'react-router-dom'
import {useAgentTask} from './AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {ComponentContext} from '../types/agentTask'
import './ComponentNavigation.css'

/** Shared controls use the same frozen, server-verified entry as AI dialogue. */
export function ComponentNavigation(){
 const controller=useAgentTask()!,location=useLocation(),view=controller.view
 const task=view?.state.tasks.find(t=>t.taskId===(view.state.activeTaskId??view.projection.taskId))
 const action=task?.actions.find(a=>a.actionId===task.currentActionId)??task?.actions.filter(a=>a.status==='consumed').at(-1)
 const [context,setContext]=useState<ComponentContext|null>(null),[source,setSource]=useState<ComponentContext|null>(null)
 const inspecting=new URLSearchParams(location.search).has('agentInspect')&&Boolean(task?.currentActionId)
 useEffect(()=>{
  setContext(null);setSource(null)
  if(!view||!task||!action?.adapterId||inspecting)return
  let active=true
  const read=async()=>{
   const next=await agentTaskApi.continuation(view.state.conversationId,{taskId:task.taskId,actionId:action.actionId})
   if(active)setContext(next)
   if(action.componentTransition){const parent=await agentTaskApi.continuation(view.state.conversationId,{taskId:task.taskId,actionId:action.componentTransition.sourceActionId,consumerActionId:action.actionId});if(active)setSource(parent)}
  }
  void read().catch(cause=>{if(active)controller.reportError((cause as Error).message)})
  return()=>{active=false}
 },[view?.state.conversationId,view?.state.revision,task?.taskId,action?.actionId,inspecting])
 const act=(work:()=>Promise<void>)=>{void work().catch(()=>{})},disabled=controller.loading||controller.chatPending
 if(inspecting)return <nav aria-label="Current work" className="component-navigation"><button disabled={disabled} onClick={()=>act(controller.returnToCurrent)}>Return to current work</button></nav>
 if(!context)return null
 const destinations=context.lifecycle.destinations
 if(!destinations.length&&!source)return null
 return <nav aria-label="Component continuation" className="component-navigation">
  {controller.chatPending&&<p role="status">Preparing AI response… Waiting for it to finish before continuing.</p>}
  {source&&<div className="component-navigation__actions"><button disabled={disabled} onClick={()=>act(()=>controller.inspectComponent(source.source))}>View saved inputs</button>{source.resumeAvailable&&<button disabled={disabled} onClick={()=>act(()=>controller.resumeComponent(source.source))}>Return to {source.source.title} edits</button>}</div>}
  {destinations.length>0&&<><p>Continue using saved inputs. Working edits and pending reviews are retained.</p>
   <ul className="component-navigation__versions">{Object.entries(context.lifecycle.acceptedOutputs).filter(([,output])=>output.status==='ready').map(([id,output])=><li key={id}>{context.outputLabels[id]??id}: <code>{referenceLabel(output.value)}</code></li>)}</ul>
   <div className="component-navigation__actions">{destinations.map(destination=><div key={destination.id}><button disabled={disabled||destination.status!=='ready'||!destination.transitionSupported} onClick={()=>act(()=>controller.continueComponent(context,destination.id))}>{destination.title}</button>{destination.status!=='ready'&&<small>{destination.diagnostic??destination.status}</small>}</div>)}</div>
  </>}
 </nav>
}
export function referenceLabel(value:unknown):string{
 if(!value||typeof value!=='object')return String(value??'Unavailable')
 const ref=value as {id?:string;revisionRef?:{id?:string}}
 return ref.id?[ref.id,ref.revisionRef?.id].filter(Boolean).join(' · '):JSON.stringify(value)
}
