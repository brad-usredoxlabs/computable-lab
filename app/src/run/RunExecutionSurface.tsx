import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {useSearchParams} from 'react-router-dom'
import {v4 as uuidv4} from 'uuid'
import {apiClient} from '../shared/api/client'
import {useOptionalAiPanel} from '../shared/context/AiPanelContext'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {useEventEditor} from '../event-editor/EventEditorContext'
import {WorkstateProposalCard} from '../event-editor/right-pane/ai/WorkstateProposalCard'
import {getEventSummary,type PlateEvent} from '../types/events'
import type {RunExecutionView,RunExecutionSurfaceState} from '../types/runExecution'
import {computeLabwareStates,getWellState} from '../graph/lib/eventGraph'
import './RunExecutionSurface.css'
const obj=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{}
const format=(value:unknown)=>typeof value==='object'?JSON.stringify(value,null,2):String(value??'')
/** ISO instant → the value shape a datetime-local input accepts (browser-local wall time). */
const toLocalInput=(iso:string):string=>{const date=new Date(iso);if(Number.isNaN(date.getTime()))return '';const pad=(n:number)=>String(n).padStart(2,'0');return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`}
/** datetime-local wall time → ISO instant; '' when the value is not a valid date. */
const fromLocalInput=(local:string):string=>{if(!local)return '';const date=new Date(local);if(Number.isNaN(date.getTime()))return '';return date.toISOString()}
const LABELS:Record<string,string>={duration:'Duration',temperature:'Temperature',rpm:'Speed (rpm)',speed:'Speed',cycles:'Cycles',count:'Count',volume:'Volume',concentration:'Concentration'}
/** One labeled, unit-aware actuals field for a planned scientific value. Scalars
 *  render a single numeric input; {value,unit} objects render value + unit so the
 *  biologist never hand-writes JSON or a bare number without its unit. */
function ActualField({path,value,onChange}:{path:string;value:unknown;onChange:(next:unknown)=>void}){
 const label=LABELS[path]??path
 if(value!==null&&typeof value==='object'&&!Array.isArray(value)){
  const field=obj(value)
  return <><label>Actual {label}<input aria-label={`Actual ${label}`} type="number" step="any" value={field.value===''?'':String(field.value??'')} onChange={change=>onChange({...field,value:change.target.value===''?'':Number(change.target.value)})}/></label>
   <label>{label} unit<input aria-label={`${label} unit`} value={String(field.unit??'')} onChange={change=>onChange({...field,unit:change.target.value})}/></label></>
 }
 return <label>Actual {label}<input aria-label={`Actual ${label}`} type="number" step="any" value={value===''||value==null?'':String(value)} onChange={change=>onChange(change.target.value===''?'':Number(change.target.value))}/></label>
}
/** The conversation and native fields share exactly one review/Accept flow.
 * Selecting a mode, cursor or replay boundary never performs execution. */
export function RunExecutionSurface({runId,active,children}:{runId:string;active:boolean;children:ReactNode}){
 const ai=useOptionalAiPanel(),flow=ai?.proposalFlow,tabs=useOptionalOpenTabs(),{state:editor}=useEventEditor(),[params,setParams]=useSearchParams()
 const entry=tabs?.state.tabs.find(entry=>entry.tab.kind==='run'&&entry.tab.runId===runId),data:RunExecutionSurfaceState=entry?.tab.kind==='run'?entry.tab.runExecution??{working:{}}:{working:{}},working=data.working
 const [view,setView]=useState<RunExecutionView|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[backend,setBackend]=useState(''),[boundary,setBoundary]=useState<'before'|'after'>('after')
 const sequence=useRef(0),restored=useRef(''),adopted=useRef(''),latest=useRef({data,entry,params});latest.current={data,entry,params}
 const save=(next:RunExecutionSurfaceState)=>{if(tabs&&entry)tabs.setRunExecution(entry.tab.id,next)}
 const refresh=async()=>{const seq=++sequence.current;setBusy(true);try{const next=await apiClient.getRunExecution(runId);if(seq===sequence.current){setView(next);setError('')}}catch(cause){if(seq===sequence.current)setError((cause as Error).message)}finally{if(seq===sequence.current)setBusy(false)}}
 useEffect(()=>{if(active)void refresh();return()=>{sequence.current++}},[runId,active])
 useEffect(()=>{const saved=(event:Event)=>{const result=(event as CustomEvent).detail;if(result?.runId!==runId)return;void refresh();if(result.publicationIntent&&tabs&&latest.current.entry){tabs.setProtocolLibrary(latest.current.entry.tab.id,{open:true,working:result.publicationIntent,dirty:false});const next=new URLSearchParams(latest.current.params);next.delete('mode');setParams(next)}};window.addEventListener('cl:run-execution-saved',saved);return()=>window.removeEventListener('cl:run-execution-saved',saved)},[runId,tabs,setParams])
 useEffect(()=>{if(!active||!flow||!data.draftId||data.dirty||restored.current===data.draftId)return;restored.current=data.draftId;void flow.restoreNativeDraft(data.draftId).catch(cause=>setError((cause as Error).message))},[active,flow,data.draftId,data.dirty])
 useEffect(()=>{const card=flow?.card;if(!card||card.adapter!=='run-execution'||!card.draftId||card.phase==='compiling')return;const key=card.draftId+':'+card.revision;if(adopted.current===key)return;adopted.current=key;if(data.dirty&&data.draftId===card.draftId){flow?.invalidateWorkstate();return}void apiClient.getNativeDraft(card.draftId).then(native=>{if(native.input.intent.runId!==runId)return;const previous=latest.current.data;save({...previous,...(typeof native.input.intent.eventId==='string'?{eventId:native.input.intent.eventId}:{}),working:native.input.intent,draftId:card.draftId,dirty:false});if(!active&&card.phase!=='applied'){const next=new URLSearchParams(latest.current.params);next.set('mode','execute');setParams(next)}}).catch(cause=>setError((cause as Error).message))},[flow?.card?.draftId,flow?.card?.revision,flow?.card?.phase,runId])
 const attempt=view?.attempts.find(row=>row.attemptId===(data.attemptId??view.activeAttemptId)),plan=attempt?.plan??view?.plan,events=plan?.events??[],outcomes=Object.fromEntries((attempt?.outcomes??[]).map(row=>[row.planOutcome.eventId,row])),event=events.find(event=>event.eventId===data.eventId)??events.find(event=>!['completed','skipped'].includes(outcomes[event.eventId]?.planOutcome.state??''))??events[0]
 const stamp=useMemo(()=>new Date().toISOString(),[attempt?.attemptId,event?.eventId]),isOutcome=working.operation==='record-outcome'&&working.eventId===event?.eventId,details=obj(isOutcome?working.actualDetails??event?.details:event?.details),reason=String(working.reason??''),observedAt=String(isOutcome?working.observedAt??stamp:stamp),terminal=event&&['completed','skipped'].includes(outcomes[event.eventId]?.planOutcome.state??''),complete=!!events.length&&events.every(event=>['completed','skipped'].includes(outcomes[event.eventId]?.planOutcome.state??''))
 const invalidated=(patch:Record<string,unknown>)=>{flow?.invalidateWorkstate();save({...data,working:{...working,...patch},dirty:true})}
 const editOutcome=(patch:Record<string,unknown>)=>invalidated({operation:'record-outcome',runId,attemptId:attempt?.attemptId,eventId:event?.eventId,commandId:isOutcome?working.commandId??uuidv4():uuidv4(),actualDetails:details,observedAt,...patch})
 const review=async(operation:string,extra:Record<string,unknown>={})=>{if(!flow)return;setError('');if(operation==='start-execution'&&view?.plan&&JSON.stringify(editor.events)!==JSON.stringify(view.plan.events)){setError('Save or reload the working plan before starting its execution.');return}const actionTime=operation==='record-outcome'?observedAt:working.operation===operation&&working.observedAt?String(working.observedAt):new Date().toISOString();const intent={operation,runId,commandId:uuidv4(),observedAt:actionTime,reason,...(attempt?{attemptId:attempt.attemptId}:{}),...extra};save({...data,...(typeof extra.eventId==='string'?{eventId:extra.eventId}:{}),working:intent,dirty:false});await flow.proposeWorkstate('run-execution',intent)}
 if(!active)return <>{children}</>
 const card=flow?.card,isNative=card?.adapter==='run-execution',pending=isNative&&(card.phase==='review'||card.phase==='incomplete'),locked=busy||card?.phase==='compiling'||!!view?.pendingReviews?.length||attempt?.saveIncomplete||isNative&&card.phase==='incomplete'
 return <section className="run-execution-surface" aria-label="Run execution" data-testid="run-execution-surface">
  <header><h2>Run execution</h2><span>Run status: {view?.legacyStatus??'loading'}</span></header>
  {view&&<div className="execution-milestones">{Object.entries(view.milestones).map(([key,item])=><span key={key} data-testid={'milestone-'+key} data-verified={item.verified}>{item.label}: {item.verified?'verified':key==='analyzed'&&!view.analysis.available?'unavailable':'not yet'}</span>)}</div>}
  {view?.analysis.reason&&<details><summary>Analysis status</summary><p>{view.analysis.reason}</p></details>}
  {busy&&<p role="status">Loading saved execution…</p>}{error&&<p role="alert">{error}</p>}
  {view&&<>
   {!!view.pendingReviews?.length&&<p role="alert">An execution save is incomplete. <button type="button" onClick={()=>void flow?.restoreNativeDraft(view.pendingReviews[0]!.draftId)}>Restore execution save</button></p>}
   {view.attempts.length>0&&<label>Execution attempt<select aria-label="Execution attempt" value={attempt?.attemptId??''} onChange={event=>save({...data,attemptId:event.target.value,eventId:undefined})}>{view.attempts.map(attempt=><option key={attempt.attemptId} value={attempt.attemptId}>{attempt.attemptId} · {attempt.state} · backend {attempt.status}</option>)}</select></label>}
   {!attempt||!['running','paused'].includes(attempt.state)?<>
    <p>{events.length} saved operations. Starting pins this plan; opening this view performs no execution.</p>
    {view.backendAttempts.length>0&&<label>Execution source<select aria-label="Execution source" value={backend} onChange={event=>setBackend(event.target.value)}><option value="">Manual observation</option>{view.backendAttempts.map(backend=><option key={backend.attemptId} value={backend.attemptId} disabled={!backend.canLink}>{backend.attemptId} · {backend.status}{backend.canLink?'':' · exact plan pin needed'}</option>)}</select></label>}
    {!events.length&&<p>Save a concrete run plan before recording execution.</p>}
    <button type="button" disabled={locked||!events.length||!flow} onClick={()=>void review('start-execution',{...(attempt?{newAttempt:true}:{}),...(backend?{backendExecutionRunId:backend}:{})})}>{attempt?'Review another attempt':'Review execution start'}</button>
   </>:null}
   {attempt&&<>
    <p>Attempt: {attempt.state}. Backend status: {attempt.status}. Operator: {attempt.operator}.</p>
    {!!attempt.history?.length&&<details><summary>Attempt history</summary><ol>{attempt.history.map(row=><li key={row.reviewId}>{row.operation.replace(/-/g,' ')} · {row.observedAt??''} · {row.actor} · {row.status}{row.reason?' · '+row.reason:''}</li>)}</ol></details>}
    <details><summary>Pinned plan</summary><p>{attempt.planRef.id} @ {attempt.planRef.revisionRef.id}</p></details>
    {attempt.saveIncomplete&&<p role="alert">A native save is incomplete. Retry the existing review before recording another outcome.</p>}
    {!attempt.coherent&&!attempt.saveIncomplete&&<p role="alert">The actual graph does not match its accepted outcome evidence.</p>}
    <label>Operation<select aria-label="Execution operation" value={event?.eventId??''} onChange={change=>save({...data,eventId:change.target.value})}>{events.map((event,index)=><option key={event.eventId} value={event.eventId}>{index+1}. {getEventSummary(event)} · {outcomes[event.eventId]?.planOutcome.state??'pending'}</option>)}</select></label>
    {event&&<div className="execution-operation"><h3>{getEventSummary(event)}</h3><p data-testid="execution-outcome">{outcomes[event.eventId]?outcomes[event.eventId].planOutcome.state+' · '+outcomes[event.eventId].planOutcome.observedAt+' · '+outcomes[event.eventId].actor.actorId:'No actual outcome recorded'}</p>
     {outcomes[event.eventId]?.planOutcome.reason&&<p>Reason: {outcomes[event.eventId].planOutcome.reason}</p>}
     {attempt.state==='running'&&!terminal&&<>
      <label>Observed at<input aria-label="Observed at" type="datetime-local" step={60} value={toLocalInput(observedAt)} onChange={change=>{const iso=fromLocalInput(change.target.value);if(iso)editOutcome({observedAt:iso});else if(change.target.value==='')editOutcome({observedAt:stamp})}}/>
       <span data-testid="observed-timezone">Timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone} · stored as UTC</span></label>
      {/* Labeled, unit-aware actuals fields — the biologist records what was
       observed in the units the plan declares, never by hand-writing JSON or a
       bare ISO timestamp (criterion 5). The raw payload stays available behind
       an OPTIONAL technical detail for instrument exports. */}
      {Object.entries(obj(event?.details)).filter(([path])=>['duration','temperature','rpm','speed','cycles','count','volume','concentration'].includes(path)).map(([path,value])=>
       <ActualField key={path} path={path} value={value} onChange={next=>editOutcome({actualDetails:{...details,[path]:next}})}/>)}
      <details><summary>Technical detail (raw values — optional)</summary><textarea aria-label="Actual scientific values" value={isOutcome&&typeof working.actualDetails==='string'?working.actualDetails:format(details)} onChange={change=>{let value:unknown=change.target.value;try{value=JSON.parse(change.target.value)}catch{}editOutcome({actualDetails:value})}}/></details>
      <label>Deviation relevance<select aria-label="Deviation relevance" value={String(working.severity??'')} onChange={change=>editOutcome({severity:change.target.value})}><option value="">Choose when values differ</option><option value="minor">Minor · within declared tolerance</option><option value="significant">Significant · analyzable change</option><option value="major">Major · interpretation affected</option></select></label>
      <div className="execution-actions"><button type="button" disabled={locked||!flow} onClick={()=>void review('record-outcome',{eventId:event.eventId,state:'completed',actualDetails:isOutcome?working.actualDetails??details:details,...(working.severity?{severity:working.severity}:{})})}>Review completed outcome</button><button type="button" disabled={locked||!flow} onClick={()=>void review('record-outcome',{eventId:event.eventId,state:'skipped'})}>Review skip</button></div>
     </>}
     <ActualReplay event={event} outcomeTime={outcomes[event.eventId]?.planOutcome.observedAt} events={attempt.actual.events} plan={attempt.plan} boundary={boundary} setBoundary={setBoundary}/>
    </div>}
    {attempt.state==='running'&&<div className="execution-actions"><button type="button" disabled={locked} onClick={()=>void review('pause-execution')}>Review pause</button><button type="button" disabled={locked||!complete} onClick={()=>void review('complete-execution')}>Review execution completion</button></div>}
    {attempt.state==='paused'&&<button type="button" disabled={locked} onClick={()=>void review('resume-execution')}>Review resume</button>}
    {attempt.executionComplete&&plan?.methodInstances?.length?<details><summary>Review a reusable improvement</summary><label>Method<select aria-label="Improvement method" value={String(working.methodId??plan.methodInstances[0]?.method.id??'')} onChange={change=>invalidated({methodId:change.target.value})}>{plan.methodInstances.map(instance=><option key={instance.method.id} value={instance.method.id}>{instance.method.id}</option>)}</select></label><label>Improved method name<input aria-label="Improved method name" value={String(working.title??'')} onChange={change=>invalidated({title:change.target.value})}/></label><label><input type="checkbox" checked={working.omitSkipped===true} onChange={change=>invalidated({omitSkipped:change.target.checked})}/>Omit the skipped operations in the new recipe</label><button type="button" disabled={!flow||locked} onClick={()=>void review('prepare-improvement',{methodId:working.methodId??plan.methodInstances?.[0]?.method.id,title:working.title??'',omitSkipped:working.omitSkipped===true})}>Review method improvement</button></details>:null}
   </>}
   {(pending||data.dirty)&&working.operation!=='record-outcome'&&typeof working.observedAt==='string'&&<label>Observed execution time<input aria-label="Observed execution time" value={working.observedAt} onChange={change=>invalidated({observedAt:change.target.value})}/></label>}
   <label>Execution note / reason<textarea aria-label="Execution reason" value={reason} onChange={change=>invalidated({reason:change.target.value})}/></label>
  </>}
  {isNative&&card&&<WorkstateProposalCard {...card} onAccept={()=>void flow?.acceptWorkstate()} onReject={()=>flow?.rejectWorkstate()}/>}
  <footer>{pending?<><button type="button" onClick={()=>void flow?.acceptWorkstate()}>{card.phase==='incomplete'?'Retry execution save':'Accept execution review'}</button>{card.phase==='review'&&<button type="button" onClick={()=>flow?.rejectWorkstate()}>Reject</button>}</>:<span>Only accepted observations change the actual execution.</span>}</footer>
 </section>
}
function ActualReplay({event,outcomeTime,events,plan,boundary,setBoundary}:{event:PlateEvent;outcomeTime?:string;events:PlateEvent[];plan:NonNullable<RunExecutionView['plan']>;boundary:'before'|'after';setBoundary:(value:'before'|'after')=>void}){
 const index=events.findIndex(row=>(row as PlateEvent&{plannedEventId?:string}).plannedEventId===event.eventId),before=index<0?events.filter(row=>outcomeTime&&new Date(String((row as PlateEvent&{at?:string}).at)).getTime()<=new Date(outcomeTime).getTime()):events.slice(0,index),after=index<0?before:events.slice(0,index+1),states=computeLabwareStates(boundary==='before'?before:after,new Map(plan.labwares.map(labware=>[labware.labwareId,labware]))),d=obj(event.details),targets=[{id:d.labwareId??d.source_labwareId,wells:d.wells??d.source_wells},{id:d.dest_labwareId,wells:d.dest_wells}]
 return <details><summary>Recorded actual replay</summary><button type="button" aria-pressed={boundary==='before'} onClick={()=>setBoundary('before')}>Before actual</button><button type="button" aria-pressed={boundary==='after'} onClick={()=>setBoundary('after')}>After actual</button>{targets.flatMap(target=>typeof target.id==='string'&&Array.isArray(target.wells)?target.wells.map((well:string)=><p key={target.id+well} data-testid="actual-replay-well">{target.id} {well}: {getWellState(states,target.id,well).volume_uL} uL</p>):[])}<p>Read-only replay of recorded outcomes.</p></details>
}
