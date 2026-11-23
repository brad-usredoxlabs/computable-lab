import {useAgentTask} from '../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../agent/TaskSurfaceContext'
import {HarnessChatPane} from '../agent/HarnessChatPane'
import {AppShell} from '../shared/shell'
import {WorkspaceTabStrip} from '../shared/shell/WorkspaceTabStrip'
import {ProtocolTaskAcceptance} from './ProtocolTaskAcceptance'
import {useParams} from 'react-router-dom'
import {useEffect,useState} from 'react'
import {apiClient} from '../shared/api/client'
import {LocalMethodSummary} from '../shared/protocol/LocalMethodSummary'
import type {ProtocolMethodView,ProtocolBranchDraft} from '../types/protocolWorkbench'
import './ProtocolWorkbenchPage.css'
export function ProtocolHandoffPage(){
 const task=useAgentTask(),{runId}=useParams(),current=task?.view?.state.tasks.find(t=>t.taskId===task.view?.state.activeTaskId),action=current?.actions.find(a=>a.actionId===current.currentActionId),source=current?.actions.find(a=>a.actionId===action?.input.sourceActionId),plan=source?.resolvedResult
 const ready=action?.adapterId==='protocol-handoff'&&action.input.runId===runId
 const methodId=String(plan?.localProtocolId??plan?.procedureId??'')
 const revisionId=((plan?.localProtocolRevisionRef??plan?.procedureRevisionRef) as {id?:string}|undefined)?.id
 const [localMethod,setLocalMethod]=useState<ProtocolMethodView['localMethod']>()
 const [snapshot,setSnapshot]=useState<ProtocolBranchDraft|null>(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;setSnapshot(null);setLocalMethod(undefined);setError('');if(revisionId&&methodId)apiClient.getProtocolMethod(methodId,revisionId).then(view=>{if(active){setSnapshot(view.protocol.payload);setLocalMethod(view.localMethod)}}).catch(reason=>{if(active)setError((reason as Error).message)});return()=>{active=false}},[revisionId,methodId])

 return <AppShell brand="Protocol handoff" layout="workspace" topbarTabs={<WorkspaceTabStrip />} rightPaneHasChat rightPane={<HarnessChatPane />} leftPane={<main className="protocol-workbench" data-journey-board="protocol-handoff" tabIndex={-1}>
  {ready?<><TaskSurfaceContext summary="Review attachment of the saved method to its original run. Execution requires a separate native review." fields={{runId,savedSource:plan}} />
   <h1>{plan?.localProtocolId?'Attach the saved local method':'Attach the saved procedure'}</h1><p>The source family and selected branch are saved. Attach the reviewed revision to return to your run.</p>
   <p><strong>{String(plan?.localProtocolTitle??plan?.procedureTitle??'Reviewed source procedure')}</strong> · {String(plan?.localProtocolStepCount??plan?.procedureStepCount??'')} reviewed steps</p>
   <details><summary>{plan?.localProtocolId?'Inspect the reviewed local steps':'Inspect the reviewed source steps'}</summary><p>Saved revision: {revisionId}</p>{error?<p role="alert">{error}</p>:snapshot?<ol>{snapshot.steps.map(step=><li key={step.stepId}><strong>{String(step.label??step.stepId)}</strong>{typeof step.description==='string'&&<p>{step.description}</p>}</li>)}</ol>:<p role="status">Loading the saved revision…</p>}</details>
   {localMethod&&<LocalMethodSummary method={localMethod} />}
   <ProtocolTaskAcceptance handoff blocked={false} />
   <button type="button" onClick={()=>task?.defer()}>Return to conversation for now</button>
  </>:<p role="status">Restoring protocol handoff…</p>}
 </main>} />
}
