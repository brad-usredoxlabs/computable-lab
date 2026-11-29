import {useEffect,useState} from 'react'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {agentTaskApi} from '../../shared/api/agentTaskClient'
import type {ComponentContext,ComponentSource} from '../../types/agentTask'
import {GcSavedStandardDetails} from './GcSavedStandardDetails'

/** A scientific Save and opening analysis are distinct, explicitly labelled acts. */
export function GcStandardContinuation({source,history=false}:{source?:ComponentSource;history?:boolean}){
 const controller=useAgentTask(),view=controller?.view
 const task=view?.state.tasks.find(t=>t.taskId===(view.state.activeTaskId??view.projection.taskId))
 const action=task?.actions.find(a=>a.actionId===task.currentActionId)
 const taskId=source?.taskId??task?.taskId,actionId=source?.actionId??(action?.adapterId==='gc-review'?action.actionId:undefined)
 const [context,setContext]=useState<ComponentContext|null>(null),[error,setError]=useState('')
 useEffect(()=>{
  let active=true;setContext(null);setError('')
  if(view&&taskId&&actionId)void agentTaskApi.continuation(view.state.conversationId,{taskId,actionId}).then(value=>{if(active)setContext(value)}).catch(cause=>{if(active)setError((cause as Error).message)})
  return()=>{active=false}
 },[view?.state.conversationId,view?.state.revision,taskId,actionId])
 if(!controller||!actionId)return null
 const destination=context?.lifecycle.destinations.find(d=>d.id==='compare-multiple-samples'),ready=destination?.status==='ready'&&destination.transitionSupported,standard=context?.lifecycle.acceptedOutputs.annotatedStandard?.value as {id?:string;revisionRef?:{id?:string}}|undefined
 return <section aria-label="Continue to GC Analysis" data-testid="gc-standard-continuation" style={{overflowWrap:'anywhere'}}>
  <h3>{history?'Saved standard review':'Compare multiple samples'}</h3>
  {standard?<p>Uses saved standard <code>{standard.id}</code> · <code>{standard.revisionRef?.id}</code>. Current edits and pending reviews are retained.</p>:<p>{error?'Saved standard could not be checked.':!context?'Checking saved standard…':destination?.diagnostic??'Save and finish a standard review to publish its annotated reference. An older review without this artifact needs an explicit publication review.'}</p>}
  {error&&<p role="alert">{error}</p>}
  {controller.chatPending&&<p role="status">Preparing AI response… Waiting for it to finish before continuing.</p>}
  <button type="button" disabled={!ready||controller.loading||controller.chatPending} onClick={()=>{if(context)void controller.continueComponent(context,'compare-multiple-samples').catch(cause=>setError((cause as Error).message))}}>Compare multiple samples</button>
  {history&&<button type="button" disabled={controller.loading} onClick={()=>void controller.returnToCurrent().catch(cause=>setError((cause as Error).message))}>Return to current work</button>}
  {history&&context?.resumeAvailable&&<button type="button" disabled={controller.loading} onClick={()=>void controller.resumeComponent(context.source).catch(cause=>setError((cause as Error).message))}>Resume standard edits</button>}
  {history&&ready&&standard?.revisionRef?.id&&<GcSavedStandardDetails revisionId={standard.revisionRef.id}/>}
 </section>
}
