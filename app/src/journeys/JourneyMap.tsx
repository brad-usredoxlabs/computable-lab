import {useId,useState,type CSSProperties} from 'react'
import './JourneyMap.css'

export type JourneyStepStatus = 'completed'|'current'|'waiting'|'attention'|'expected'|'cancelled'
export interface JourneySource {recordId:string;label:string;revision?:string}
export interface JourneyStep {
  id:string;label:string;description:string;status:JourneyStepStatus
  detail?:string;sources?:JourneySource[];attention?:string;canOpen?:boolean
  completion?:'absent'|'draft'|'saved';execution?:string;freshness?:'current'|'needs-review'|'unresolved';pendingChanges?:number|null
  href?:string
  board?:string
}
export interface JourneyLane {id:string;label:string;parentStepId?:string;steps:JourneyStep[]}
export interface JourneyMapModel {id:string;title:string;lanes:JourneyLane[];currentStepId?:string;status?:'active'|'completed'|'cancelled'}
const statusLabels:Record<JourneyStepStatus,string>={completed:'Done',current:'You are here',waiting:'Waiting',attention:'Needs attention',expected:'Expected',cancelled:'Cancelled'}

/** Inspection is independent of the controller's current action. This component
 * has no save/execute transport; domain owners supply any native navigation. */
export function JourneyMap({model,viewedStepId,onView,onOpenStep}:{model:JourneyMapModel;viewedStepId?:string|null;onView?:(stepId:string|null)=>void;onOpenStep?:(step:JourneyStep)=>void}){
  const uid=useId(),[localView,setLocalView]=useState<string|null>(null),[expanded,setExpanded]=useState<Set<string>>(new Set())
  const steps=model.lanes.flatMap(lane=>lane.steps),current=steps.find(step=>step.id===model.currentStepId)
  const requested=viewedStepId===undefined?localView:viewedStepId
  const selected=steps.find(step=>step.id===requested)??current??[...steps].reverse().find(step=>step.status==='completed'&&step.canOpen)??steps.at(-1)
  const inspecting=!!selected&&selected.id!==current?.id
  const select=(id:string|null)=>{if(onView)onView(id);else setLocalView(id)}
  const attention=steps.filter(step=>step.attention||step.status==='attention')
  if(!steps.length)return null
  function anchor(lane:JourneyLane):number{
    if(!lane.parentStepId)return 0
    const parent=model.lanes.find(item=>item.steps.some(step=>step.id===lane.parentStepId))
    const index=parent?.steps.findIndex(step=>step.id===lane.parentStepId)??0
    if(!parent)return 0
    const base=parent.parentStepId?anchor(parent)/100:0
    const point=base+(1-base)*(index+.5)/Math.max(1,parent.steps.length)
    const firstCenter=1/(2*Math.max(1,lane.steps.length))
    return Math.max(0,Math.min(60,100*(point-firstCenter)/(1-firstCenter)))
  }
  return <section className="journey-map" aria-label="Journey Map" data-testid="journey-map">
    <header className="journey-map__header"><div><h2>Journey Map</h2><p>{model.title}</p></div><span>{current?`Current: ${current.label}`:model.status==='completed'||!model.status&&steps.every(step=>step.status==='completed')?'Journey complete':model.status==='cancelled'?'Journey cancelled':model.status==='active'&&steps.every(step=>step.status==='completed')?'Steps saved · original request pending':'Saved journey'}</span></header>
    <nav aria-label="Journey steps">
      {model.lanes.map(lane=>{
        const active=lane.steps.some(step=>step.id===current?.id||step.id===selected?.id||step.attention||step.status==='attention')
        const collapsible=!!lane.parentStepId&&lane.steps.every(step=>['completed','cancelled'].includes(step.status))&&!active
        const collapsed=collapsible&&!expanded.has(lane.id)
        const parent=steps.find(step=>step.id===lane.parentStepId)
        return <div key={lane.id} className={`journey-map__lane${lane.parentStepId?' journey-map__lane--branch':''}`} style={{'--journey-indent':`${anchor(lane)}%`,'--journey-steps':lane.steps.length} as CSSProperties} data-parent-step={lane.parentStepId}>
          {lane.parentStepId&&<div className="journey-map__branch-label"><span>{lane.label} · from {parent?.label??'earlier step'}</span>{collapsible&&<button type="button" aria-expanded={!collapsed} onClick={()=>setExpanded(previous=>{const next=new Set(previous);if(next.has(lane.id))next.delete(lane.id);else next.add(lane.id);return next})}>{collapsed?'Show completed steps':'Collapse steps'}</button>}</div>}
          {!collapsed&&<ol className="journey-map__steps" aria-label={lane.label}>{lane.steps.map(step=><li key={step.id} data-status={step.status}>
            <button type="button" aria-label={`${step.label} ${statusLabels[step.status]}`} title={`${step.description}${step.detail?' '+step.detail:''}`} aria-current={step.id===current?.id?'step':undefined} aria-pressed={step.id===selected?.id} onClick={()=>select(step.id)}>
              <span className="journey-map__dot" aria-hidden="true">{step.status==='completed'?'✓':step.status==='attention'?'!':''}</span>
              <span className="journey-map__label">{step.label}</span><span className="journey-map__state">{statusLabels[step.status]}</span>
            </button>
          </li>)}</ol>}
        </div>
      })}
    </nav>
    {selected&&<section className="journey-map__detail" aria-labelledby={uid} aria-live="polite">
      <div className="journey-map__detail-heading"><h3 id={uid}>{inspecting?'Viewing: ':''}{selected.label}</h3>{inspecting&&current&&<button type="button" onClick={()=>select(null)}>Return to current</button>}</div>
      <p>{selected.description}</p>{selected.completion==='saved'&&selected.freshness&&selected.freshness!=='current'&&<p>Saved evidence retained · {selected.freshness==='needs-review'?'Inputs need review':'Evidence verification unresolved'}</p>}{selected.detail&&<p>{selected.detail}</p>}
      {selected.attention&&<p className="journey-map__attention">{selected.attention}</p>}
      {selected.sources?.length? <details><summary>Saved records and revisions ({selected.sources.length})</summary><ul>{selected.sources.map(source=><li key={source.recordId+':'+source.revision}><a href={'/record/'+encodeURIComponent(source.recordId)} target="_blank" rel="noreferrer">{source.label} · {source.recordId}</a>{source.revision&&<span> · revision <code>{source.revision}</code></span>}</li>)}</ul></details>:null}
      {selected.canOpen&&onOpenStep&&<button type="button" onClick={()=>onOpenStep(selected)}>Open {selected.label}</button>}
    </section>}
    {attention.length>0&&<p className="journey-map__attention">Needs attention: {attention.map(step=>step.label).join(', ')}.</p>}
  </section>
}
