import {useEffect,useState} from 'react'
import {v5 as uuidv5} from 'uuid'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {apiClient} from '../shared/api/client'
import {primeContentLockedStates} from '../shared/records/contentLockedStatesCache'
import {applyOps,type ProtocolEditOp} from '../event-editor/right-pane/protocol/protocolEditOps'
import {ChangesPanel,protocolEditDiffFrom} from '../event-editor/right-pane/ai/ChangesPanel'
import type {ProtocolEditDiff} from '../event-editor/right-pane/ai/sidebarState'
import type {ProtocolAuthoringView,ProtocolBranchDraft} from '../types/protocolWorkbench'

/** Restores the actual stored chat proposal. Validation is read-only; only
 * native Apply persists the working branch. No canonical record PUT occurs. */
export function ProtocolTaskEditReview({runId,view,blocked,onApplied}:{runId:string;view:ProtocolAuthoringView;blocked:boolean;onApplied:(view:ProtocolAuthoringView)=>void}){
 const controller=useAgentTask(),task=controller?.view?.state.tasks.find(t=>t.taskId===controller.view?.state.activeTaskId),action=task?.actions.find(a=>a.actionId===task.currentActionId)
 const turn=task?.turns?.filter(t=>t.actionId===action?.actionId&&t.delivery?.result.protocolEdit).at(-1),delivery=turn?.delivery,proposal=delivery?.result.protocolEdit
 const disposition=action?.workingValues.proposalDisposition as {deliveryId?:string;status?:string}|undefined
 const dismissed=disposition?.deliveryId===delivery?.deliveryId
 const [preview,setPreview]=useState<{draft:ProtocolBranchDraft;diff:ProtocolEditDiff}|null>(null),[error,setError]=useState(''),[applying,setApplying]=useState(false)
 const native=controller?.native,update=controller?.update,id=delivery?.deliveryId,proposalKey=JSON.stringify(proposal)
 useEffect(()=>{
  setPreview(null);setError('')
  if(!native||!proposal||!id||dismissed||blocked||!view.preview)return
  let active=true
  void(async()=>{
   const checkpointId=view.checkpoint?.recordId
   if(!checkpointId||proposal.protocolId&&proposal.protocolId!==checkpointId)throw new Error('This proposal belongs to another protocol draft.')
   if(!turn?.sources?.some(source=>source.recordId===checkpointId&&source.revision===view.token))throw new Error('The draft changed since this proposal. Ask the AI to revise the current draft.')
   const draft=view.preview!.draft
   if(typeof draft.lifecycleId==='string')await primeContentLockedStates(draft.lifecycleId)
   let index=0
   const edited=applyOps(draft,proposal.ops as ProtocolEditOp[],{mint:()=>`step-${uuidv5(id+':'+index++,uuidv5.URL).replace(/-/g,'').slice(0,24)}`}) as ProtocolBranchDraft
   const validated=await native(scope=>apiClient.updateProtocolAuthoring(runId,{operation:'preview-edit',sourceId:view.source.id,sourceToken:view.sourceToken,expectedToken:view.token,draft:edited,task:scope}))
   const diff=protocolEditDiffFrom(proposal,{recordId:checkpointId,...(draft.title?{title:draft.title}:{})},{steps:draft.steps.map(step=>({stepId:step.stepId,label:step.label??'',...(typeof step.kind==='string'?{kind:step.kind}:{})})),labwareRoles:[],instrumentRoles:[]})
   if(!diff||!validated.preview)throw new Error('The proposal contains no reviewable changes.')
   if(active)setPreview({draft:validated.preview.draft,diff})
  })().catch(reason=>{if(active)setError((reason as Error).message)})
  return()=>{active=false}
 },[native,id,proposalKey,view.token,dismissed,blocked,runId])
 if(!proposal||dismissed)return null
 async function apply(){
  if(!native||!update||!preview||blocked||applying)return
  setApplying(true);setError('')
  try{
   const next=await native(scope=>apiClient.updateProtocolAuthoring(runId,{operation:'edit',sourceId:view.source.id,sourceToken:view.sourceToken,expectedToken:view.token,draft:preview.draft,task:{...scope,...(id?{proposalDeliveryId:id}:{})}}))
   await update({pendingDraft:null,proposalDisposition:{deliveryId:id,status:'applied'}})
   onApplied(next)
  }catch(reason){setError((reason as Error).message)}finally{setApplying(false)}
 }
 return <section aria-label="AI draft revision" data-testid="protocol-task-edit-review">
  <h3>Review the AI’s draft changes</h3>
  {error&&<p role="alert">{error}</p>}
  {blocked?<p>Finish the pending draft edit before reviewing this proposal.</p>:preview?<ChangesPanel changes={[]} warnings={[]} protocolDiff={preview.diff} applying={applying} {...(error?{applyError:error}:{})} onApply={()=>void apply()} onDiscard={()=>{void update?.({proposalDisposition:{deliveryId:id,status:'rejected'}}).catch(()=>{})}} />:!error&&<p role="status">Validating proposed draft changes…</p>}
 </section>
}
