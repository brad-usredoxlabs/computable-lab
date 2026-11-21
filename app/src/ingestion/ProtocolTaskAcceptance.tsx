import {useEffect,useState} from 'react'
import {useAgentTask} from '../agent/AgentTaskProvider'
import type {apiClient} from '../shared/api/client'
import type {ProtocolSaveReview} from '../types/protocolWorkbench'
import type {LocalMethodReview} from '../types/protocolWorkbench'
type Compiled=Awaited<ReturnType<typeof apiClient.compileWorkstateDraft>>
/** Owned reviews never use the run's latest-review scan or decide a route. */
export function ProtocolTaskAcceptance({workbenchToken,blocked,handoff=false,localMethod}:{workbenchToken?:string;blocked:boolean;handoff?:boolean;localMethod?:LocalMethodReview}){
 const task=useAgentTask(),[compiled,setCompiled]=useState<Compiled|null>(null),[reviewed,setReviewed]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('')
 const transport=task?.draftTransport,reviewKey=task?.interaction?.review?.reviewHash
 useEffect(()=>{let active=true;setLoading(true);setCompiled(null);setError('');transport?.restore().then(value=>{if(active)setCompiled(value?.compiled??null)}).catch(reason=>{if(active)setError((reason as Error).message)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[transport,workbenchToken,reviewKey])
 const perform=async(operation:'compile'|'save'|'reject')=>{if(!task||busy)return;setBusy(true);setError('');try{
  if(operation==='compile')setCompiled(await task.draftTransport.compile({adapter:handoff?'workstate':'protocol-workbench',intent:handoff?{}:{workbenchToken,reviewedSourceContext:true,...(localMethod?{localMethod}:{})}}))
  else if(operation==='save'&&compiled){await task.saveReview(compiled);window.dispatchEvent(new Event('cl:records-changed'))}
  else if(operation==='reject'){await task.draftTransport.reject();setCompiled(null);setReviewed(false)}
 }catch(reason){setError((reason as Error).message)}finally{setBusy(false)}}
 const current=task?.view?.state.tasks.find(t=>t.taskId===task.view?.state.activeTaskId),turn=current?.turns?.at(-1)??current?.chatTurn
 const plan=compiled?.result as ProtocolSaveReview['result']|undefined,disabled=blocked||busy||task?.loading||turn?.phase==='compiling'||task?.interaction?.status==='saving'
 const destination=(compiled?.result?.sessionDocument as {tabs?:Array<{title?:string}>}|undefined)?.tabs?.[0]?.title
 return <section className="protocol-drafting__save" data-testid="protocol-task-save" aria-label={handoff?'Attach reviewed protocol':'Save reviewed source protocol'}>
  <h3>{handoff?'Attach the reviewed revision':localMethod?'Save the local method':'Save the source procedure'}</h3>
  {error&&<p role="alert">{error}</p>}
  {loading&&<p role="status">Restoring native review…</p>}
  {blocked&&<p>Finish validating the working draft before saving.</p>}
  {!loading&&!compiled&&<>
   {!handoff&&<label><input type="checkbox" checked={reviewed} disabled={disabled} onChange={event=>setReviewed(event.target.checked)} /> I reviewed the source context and remaining conditions for this procedure.</label>}
   <p>{handoff?'Review appending this saved revision to the original run. Existing methods and events stay in place.':localMethod?'Review the unchanged source and your lab-local edits. Save creates a separate local method revision.':'Review the reusable source family and selected source-only branch. Lab changes require a local method.'}</p>
   <button type="button" disabled={disabled||(!handoff&&!reviewed)} onClick={()=>perform('compile')}>{handoff?'Review attachment':'Review save'}</button>
  </>}
  {compiled&&<>
   {compiled.diagnostics.map((diagnostic,i)=><p key={i} role={diagnostic.severity==='error'?'alert':'status'}>{diagnostic.message}</p>)}
   {plan?.localProtocolId&&<p>Local method: <strong>{plan.localProtocolTitle}</strong>, {plan.localProtocolStepCount} effective steps. Source steps and the local revision are saved separately.</p>}
   {handoff?<p>Attach the saved procedure to {destination??'the original run'}. Existing methods and events stay in place.</p>:plan?.familyId&&<p>{String(plan.familyStepCount)} family steps in <strong>{String(plan.familyTitle)}</strong>; {String(plan.procedureStepCount)} selected source steps in <strong>{String(plan.procedureTitle)}</strong>. Both retain immutable source revisions.</p>}
   <button type="button" disabled={disabled||!compiled.canAccept} onClick={()=>perform('save')}>{task?.interaction?.status==='saving'?'Finishing the same review…':handoff?'Attach and return':'Accept and save'}</button>{' '}
   <button type="button" disabled={disabled} onClick={()=>perform('reject')}>Reject review</button>
  </>}
  {error&&<button type="button" disabled={busy} onClick={()=>task?.refresh()}>Reload task status</button>}
 </section>
}
