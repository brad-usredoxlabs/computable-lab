import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties,type MouseEvent,type FocusEvent} from 'react'
import {createPortal} from 'react-dom'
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
const TIP_GAP=10,TIP_EDGE=8
/** Hover/focus tooltip portaled out of the compact card's overflow:auto box
 * (same fixed-position + viewport-flip pattern as event-editor's
 * WellTooltip) so it is never clipped; themed via the nearest `.cl-app`. */
function MilestoneTooltip({step,anchor,host}:{step:JourneyStep;anchor:DOMRect;host:Element}){
  const ref=useRef<HTMLDivElement>(null)
  const [pos,setPos]=useState<{left:number;top:number}|null>(null)
  useLayoutEffect(()=>{
    const el=ref.current;if(!el)return
    const {width:w,height:h}=el.getBoundingClientRect()
    const vw=window.innerWidth,vh=window.innerHeight
    let left=anchor.left+anchor.width/2-w/2
    if(left+w>vw-TIP_EDGE)left=anchor.right+TIP_GAP
    if(left+w>vw-TIP_EDGE)left=anchor.left-TIP_GAP-w
    left=Math.min(Math.max(left,TIP_EDGE),Math.max(TIP_EDGE,vw-TIP_EDGE-w))
    let top=anchor.bottom+TIP_GAP
    if(top+h>vh-TIP_EDGE)top=anchor.top-TIP_GAP-h
    top=Math.min(Math.max(top,TIP_EDGE),Math.max(TIP_EDGE,vh-TIP_EDGE-h))
    setPos({left,top})
  },[step.id,anchor.left,anchor.top,anchor.width,anchor.height,anchor.bottom,anchor.right])
  return createPortal(<div ref={ref} role="tooltip" className="journey-map__tooltip" style={pos?{left:pos.left,top:pos.top,visibility:'visible'}:{left:-9999,top:-9999,visibility:'hidden'}}>
    <strong>{step.label} · {statusLabels[step.status]}</strong>
    {step.description?<span>{step.description}</span>:null}
    {step.detail?<span>{step.detail}</span>:null}
  </div>,host)
}

/** Inspection is independent of the controller's current action. This component
 * has no save/execute transport; domain owners supply any native navigation.
 * The default footprint is a compact strip: title + one current-position cue,
 * the milestone rail as the visual centerpiece, and secondary detail disclosed
 * on demand (Details control or milestone click), never expanded by default. */
export function JourneyMap({model,viewedStepId,onView,onOpenStep,guidance}:{guidance?:{label:string;message:string}|undefined;model:JourneyMapModel;viewedStepId?:string|null;onView?:(stepId:string|null)=>void;onOpenStep?:(step:JourneyStep)=>void}){
  const uid=useId(),[localView,setLocalView]=useState<string|null>(null),[expanded,setExpanded]=useState<Set<string>>(new Set())
  const [detailsOpen,setDetailsOpen]=useState(false)
  const [tipStepId,setTipStepId]=useState<string|null>(null)
  const [tipAnchor,setTipAnchor]=useState<DOMRect|null>(null)
  const [tipHost,setTipHost]=useState<Element|null>(null)
  const [focusHeadingOnOpen,setFocusHeadingOnOpen]=useState(false)
  const toggleRef=useRef<HTMLButtonElement>(null),headingRef=useRef<HTMLHeadingElement>(null),currentButtonRef=useRef<HTMLButtonElement>(null)
  const steps=model.lanes.flatMap(lane=>lane.steps),current=guidance ? undefined : steps.find(step=>step.id===model.currentStepId)
  const requested=viewedStepId===undefined?localView:viewedStepId
  const selected=steps.find(step=>step.id===requested)??current??(guidance ? steps.find(step=>step.status==='expected') : undefined)??[...steps].reverse().find(step=>step.status==='completed'&&step.canOpen)??steps.at(-1)
  const lane=model.lanes.find(item=>item.steps.some(step=>step.id===selected?.id))
  const previous=lane?.steps.slice(0,lane.steps.findIndex(step=>step.id===selected?.id))
    .reverse().find(step=>step.status!=='expected'&&step.status!=='cancelled')
    ??steps.find(step=>step.id===lane?.parentStepId)
  const inspecting=!!selected&&selected.id!==current?.id
  const select=(id:string|null)=>{if(onView)onView(id);else setLocalView(id)}
  const attention=steps.filter(step=>step.attention||step.status==='attention')
  // Externally restored positions (query params / reload) disclose the step detail.
  useEffect(()=>{if(requested!=null)setDetailsOpen(true)},[requested])
  useEffect(()=>{if(detailsOpen&&focusHeadingOnOpen){headingRef.current?.focus({preventScroll:true});setFocusHeadingOnOpen(false)}},[detailsOpen,focusHeadingOnOpen])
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
  const showTip=(event:MouseEvent<HTMLButtonElement>|FocusEvent<HTMLButtonElement>)=>{setTipStepId(event.currentTarget.getAttribute('data-step-id'));setTipAnchor(event.currentTarget.getBoundingClientRect());setTipHost(event.currentTarget.closest('.cl-app')??document.body)}
  const hideTip=()=>{setTipStepId(null);setTipAnchor(null)}
  const openDetails=()=>{setFocusHeadingOnOpen(true);setDetailsOpen(true)}
  const closeDetails=()=>{setDetailsOpen(false);setFocusHeadingOnOpen(false);toggleRef.current?.focus()}
  const position=current?`Current: ${current.label}`:model.status==='completed'||!model.status&&steps.every(step=>step.status==='completed')?'Journey complete':model.status==='cancelled'?'Journey cancelled':model.status==='active'&&steps.every(step=>step.status==='completed')?'Steps saved · original request pending':'Saved journey'
  return <section className="journey-map" aria-label="Journey Map" data-testid="journey-map" onKeyDown={event=>{if(event.key==='Escape'&&detailsOpen){event.stopPropagation();closeDetails()}}}>
    <header className="journey-map__header">
      {previous&&<button type="button" className="journey-map__back"
        aria-label={'Previous stop: '+previous.label} title={'Inspect '+previous.label}
        onClick={()=>{select(previous.id);openDetails()}}>← Back</button>}
      <h2 className="journey-map__title" title={model.title}>{model.title}</h2>
      <span className="journey-map__position">{guidance?.label??position}</span>
      <button ref={toggleRef} type="button" className="journey-map__details-toggle" aria-expanded={detailsOpen} aria-controls={`${uid}-detail`} onClick={()=>detailsOpen?closeDetails():openDetails()}>Details</button>
    </header>
    {guidance&&<p role="status" style={{margin:"0.35rem 0",fontSize:"0.875rem"}}>{guidance.message}</p>}
    <nav aria-label="Journey steps">
      {model.lanes.map(lane=>{
        const active=lane.steps.some(step=>step.id===current?.id||step.id===selected?.id||step.attention||step.status==='attention')
        const collapsible=!!lane.parentStepId&&lane.steps.every(step=>['completed','cancelled'].includes(step.status))&&!active
        const collapsed=collapsible&&!expanded.has(lane.id)
        const parent=steps.find(step=>step.id===lane.parentStepId)
        return <div key={lane.id} className={`journey-map__lane${lane.parentStepId?' journey-map__lane--branch':''}`} style={{'--journey-indent':`${anchor(lane)}%`,'--journey-steps':lane.steps.length} as CSSProperties} data-parent-step={lane.parentStepId}>
          {lane.parentStepId&&<div className="journey-map__branch-label"><span>{lane.label} · from {parent?.label??'earlier step'}</span>{collapsible&&<button type="button" aria-expanded={!collapsed} onClick={()=>setExpanded(previous=>{const next=new Set(previous);if(next.has(lane.id))next.delete(lane.id);else next.add(lane.id);return next})}>{collapsed?'Show completed steps':'Collapse steps'}</button>}</div>}
          {!collapsed&&<ol className="journey-map__steps" aria-label={lane.label}>{lane.steps.map(step=><li key={step.id} data-status={step.status}>
            <button ref={step.id===current?.id?currentButtonRef:undefined} type="button" data-step-id={step.id} aria-label={`${step.label} ${statusLabels[step.status]}`} aria-current={step.id===current?.id?'step':undefined} aria-pressed={(!guidance||detailsOpen)&&step.id===selected?.id}
              onMouseEnter={showTip} onMouseLeave={hideTip}
              onFocus={showTip} onBlur={hideTip}
              onClick={()=>{select(step.id);openDetails()}}>
              <span className="journey-map__dot" aria-hidden="true">{step.status==='completed'?'✓':step.status==='attention'?'!':''}</span>
              {/* Visible semantic label: the rail must read as a journey, not anonymous
               * dots. The button's aria-label keeps the full text; CSS truncates. */}
              <span className="journey-map__label">{step.label}</span>
            </button>
          </li>)}</ol>}
        </div>
      })}
    </nav>
    {selected&&<section id={`${uid}-detail`} hidden={!detailsOpen} className="journey-map__detail" aria-labelledby={uid} aria-live="polite">
      <div className="journey-map__detail-heading"><h3 id={uid} ref={headingRef} tabIndex={-1}>{inspecting?'Viewing: ':''}{selected.label}</h3>{inspecting&&current&&<button type="button" onClick={()=>{select(null);setDetailsOpen(false);currentButtonRef.current?.focus()}}>Return to current</button>}</div>
      {model.title.length>60&&<details><summary>Original request</summary><p>{model.title}</p></details>}
      <p>{selected.description}</p>{selected.completion==='saved'&&selected.freshness&&selected.freshness!=='current'&&<p>Saved evidence retained · {selected.freshness==='needs-review'?'Inputs need review':'Evidence verification unresolved'}</p>}{selected.detail&&<p>{selected.detail}</p>}
      {selected.attention&&<p className="journey-map__attention">{selected.attention}</p>}
      {selected.sources?.length? <details key={selected.id} open={inspecting}><summary>Saved records and revisions ({selected.sources.length})</summary><ul>{selected.sources.map((source,i)=><li key={source.label+':'+source.recordId+':'+source.revision+':'+i}><a href={'/record/'+encodeURIComponent(source.recordId)} target="_blank" rel="noreferrer">{source.label} · {source.recordId}</a>{source.revision&&<span> · revision <code>{source.revision}</code></span>}</li>)}</ul></details>:null}
      {selected.canOpen&&onOpenStep&&<button type="button" className="journey-map__open" onClick={()=>onOpenStep(selected)}>Open {selected.label}</button>}
    </section>}
    {attention.length>0&&<p className="journey-map__attention">Needs attention: {attention.map(step=>step.label).join(', ')}.</p>}
    {(()=>{const step=steps.find(item=>item.id===tipStepId);return step&&tipAnchor&&tipHost?<MilestoneTooltip step={step} anchor={tipAnchor} host={tipHost}/>:null})()}
  </section>
}