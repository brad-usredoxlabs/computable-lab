import {useState} from 'react'
import type {TaskComposition} from '../types/agentTask'

/** A compact review of invocation order inside the anchored conversation.
 * Native forms, saves and Apply retain the scientific acceptance boundaries. */
export function CompositionCard({plan,busy,onStart,onReject,onRevise}:{plan:TaskComposition;busy:boolean;onStart:()=>void;onReject:()=>void;onRevise:(instruction:string)=>void}){
 const [instruction,setInstruction]=useState('')
 if(['rejected','cancelled'].includes(plan.status))return null
 const finished=plan.steps.filter(step=>step.status==='completed').length
 const plannerFailed=plan.compilation.diagnostics.some(d=>d.code==='COMPOSITION_PLANNER_UNAVAILABLE')
 return <details className="chat-log-msg" data-testid="composition-review" open={plan.status==='proposed'||plan.status==='blocked'}>
  <summary>{plan.status==='completed'?'Detours complete — review the original instruction':plannerFailed?'Journey planning needs attention':`Journey · ${finished}/${plan.steps.length} resolved`}</summary>
  <div style={{maxHeight:'14rem',overflowY:'auto'}}>
   <ol>{plan.steps.map(step=><li key={step.id} aria-current={step.id===plan.currentStep?'step':undefined}>{step.status==='completed'?'✓ ':''}{step.query} — {step.title}</li>)}</ol>
   {plan.compilation.diagnostics.filter(d=>d.severity==='error'&&!(plannerFailed&&d.code==='COMPOSITION_INVALID')).map((d,i)=><p role="alert" key={i}>{d.message}</p>)}
   {plan.status==='blocked'&&plannerFailed&&plan.instruction&&<button type="button" disabled={busy} onClick={()=>onRevise(plan.instruction!)}>Retry planning</button>}
   {plan.status!=='completed'&&<p>Each item opens its native review. Scientific changes still use the native Save or Apply.</p>}
   {plan.status==='proposed'&&<button type="button" disabled={busy} onClick={onStart}>Continue journey</button>}
   {['proposed','blocked'].includes(plan.status)&&<button type="button" disabled={busy} onClick={onReject}>Discard journey</button>}
   {['proposed','blocked','running'].includes(plan.status)&&<form onSubmit={event=>{event.preventDefault();if(instruction.trim())onRevise(instruction.trim())}}>
    <label>Revise journey<input aria-label="Revise journey" value={instruction} onChange={e=>setInstruction(e.target.value)} style={{color:'var(--text-primary, #111)',background:'var(--bg-primary, #fff)',width:'100%'}}/></label>
    <button type="submit" disabled={busy||!instruction.trim()}>Revise journey</button>
   </form>}
  </div>
 </details>
}
