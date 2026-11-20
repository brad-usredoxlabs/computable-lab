import {useProtocolSelection} from './ProtocolSelectionContext'
import {useEventEditor} from '../EventEditorContext'
import './ProtocolReplayControls.css'
export function ProtocolReplayControls(){
 const selected=useProtocolSelection(),{state}=useEventEditor(),packet=selected?.inspection
 if(!selected||!packet||selected.stepsPending)return null
 const index=selected.steps.findIndex(step=>step.stepId===selected.focusStepId),step=packet.steps[index]
 const choose=(id:string)=>selected.setFocusedStep(selected.steps.find(step=>step.stepId===id)??null)
 return <section className="protocol-replay" aria-label="Protocol inspection" data-testid="protocol-replay-controls">
  {selected.inspectionNotice&&<p role="status">{selected.inspectionNotice}</p>}
  {index<0?<button type="button" onClick={()=>choose(selected.steps[0]?.stepId??'')}>Inspect protocol steps</button>:<>
   <div className="protocol-replay__row"><button type="button" aria-label="Previous protocol step" disabled={index===0} onClick={()=>choose(selected.steps[index-1]!.stepId)}>←</button>
   <select aria-label="Inspect protocol step" value={selected.focusStepId??''} onChange={event=>choose(event.target.value)}>{selected.steps.map(step=><option key={step.stepId} value={step.stepId}>{step.ordinal}. {step.label}</option>)}</select>
   <button type="button" aria-label="Next protocol step" disabled={index===selected.steps.length-1} onClick={()=>choose(selected.steps[index+1]!.stepId)}>→</button>
   <button type="button" aria-pressed={selected.boundary==='before'} onClick={()=>selected.setBoundary('before')}>Before</button><button type="button" aria-pressed={selected.boundary==='after'} onClick={()=>selected.setBoundary('after')}>After</button>
   <button type="button" onClick={()=>selected.setFocusedStep(null)}>Close inspection</button></div>
   <p role="status">Planned inspection · {step?.status.replace(/-/g,' ')}{state.preview?' · AI proposal remains pending':''}</p>
   {state.inspection?.diagnostics.map((message,i)=><p role="status" key={i}>{message}</p>)}
  </>}
 </section>
}
