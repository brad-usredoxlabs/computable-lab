import {useEffect,useState} from 'react'
import {useParams,useSearchParams} from 'react-router-dom'
import {AppShell} from '../shared/shell'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {ComponentContext} from '../types/agentTask'
import {useAgentTask} from './AgentTaskProvider'
import {HarnessChatPane} from './HarnessChatPane'
import {useSurfaceChat} from './useSurfaceChat'
import {ChatFocusProvider} from './ChatFocusContext'
import type {AiContext} from '../types/aiContext'
import {referenceLabel} from './ComponentNavigation'
import './ComponentNavigation.css'

/** Metadata inspection never mounts a producer's editable native owner. */
export function ComponentInspectionPage(){
 const {conversationId,taskId,actionId}=useParams(),[query]=useSearchParams(),controller=useAgentTask()
 const consumerActionId=query.get('forActionId')??undefined
 const [context,setContext]=useState<ComponentContext|null>(null),[error,setError]=useState('')
 const view=controller?.view,task=view?.state.tasks.find(t=>t.taskId===taskId)
 useSurfaceChat({endpoint:view?.state.binding.endpoint??'sequences',scope:view?.state.binding.scope,aiContext:{surface:(task?.context.surface??'sequences') as AiContext['surface'],summary:'Saved input inspection; continue the original task',surfaceContext:(task?.context.editorContext??{}) as Record<string,unknown>}})
 useEffect(()=>{
  let active=true;setContext(null);setError('')
  if(conversationId&&taskId&&actionId)void agentTaskApi.continuation(conversationId,{taskId,actionId,...(consumerActionId?{consumerActionId}:{})}).then(value=>{if(active)setContext(value)}).catch(cause=>{if(active)setError((cause as Error).message)})
  return()=>{active=false}
 },[conversationId,taskId,actionId,consumerActionId])
 return <ChatFocusProvider focus={{surface:'sequences',label:'Saved inputs'}}><AppShell brand="Saved inputs" layout="workspace" rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<main className="component-inspection">
  <h1>Saved inputs{context?' · '+context.source.title:''}</h1>
  <p>This view shows saved references and their current availability. Your current editing form remains retained in the conversation.</p>
  {error&&<p role="alert">{error}</p>}{!context&&!error&&<p role="status">Reading saved inputs…</p>}
  {context&&Object.entries(context.lifecycle.acceptedOutputs).map(([id,output])=><article key={id}><h2>{context.outputLabels[id]??id}</h2><p><code>{referenceLabel(output.value)}</code></p><p>{output.status==='ready'?'Saved reference verified':output.diagnostic??output.status}</p></article>)}
  <div className="component-navigation__actions"><button disabled={controller?.loading} onClick={()=>void controller?.returnToCurrent().catch(()=>{})}>Return to current work</button>{context?.resumeAvailable&&<button disabled={controller?.loading} onClick={()=>void controller?.resumeComponent(context.source).catch(()=>{})}>Resume {context.source.title} edits</button>}</div>
 </main>}/></ChatFocusProvider>
}
