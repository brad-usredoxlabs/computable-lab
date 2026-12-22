import {useState} from 'react'
import type {AgentPlan, PlanCommand} from '../types/agentTask'

const labels = {
  pending:'Pending', running:'In progress', waiting:'Waiting for answers',
  blocked:'Unsupported capability', failed:'Failed', review:'Review result', completed:'Reviewed',
}

export function AgentPlanCard({plan, busy, update, run}: {
  plan:AgentPlan
  busy:boolean
  update:(command:PlanCommand,titles?:string[])=>Promise<void>
  run:(index:number)=>void
}) {
  const [draft,setDraft]=useState<string>()
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const index=plan.steps.findIndex(s=>s.status!=='completed')
  const step=plan.steps[index]
  const closed=['completed','cancelled'].includes(plan.status)
  const paused=plan.status==='paused'
  async function change(command:PlanCommand, next=false) {
    if(saving || busy) return
    setSaving(true)
    setError('')
    try {
      await update(command,command==='edit'?draft?.split('\n').map(s=>s.trim()).filter(Boolean):undefined)
      setDraft(undefined)
      if(next)run(index+1)
    } catch(e) {setError((e as Error).message)}
    finally {setSaving(false)}
  }
  const done=plan.steps.filter(s=>s.status==='completed').length
  return <details className="agent-plan chat-log-msg" open={!closed}>
    <summary>Agent plan · {done}/{plan.steps.length} reviewed{plan.status==='active'?'':' · '+plan.status}</summary>
    <progress value={done} max={plan.steps.length} aria-label="Phases reviewed"/>
    <ol>{plan.steps.map((item,i)=><li key={i} aria-current={!closed && i===index?'step':undefined}>
      {item.title} <small>{labels[item.status]}</small>
      {item.reason && <p role="status">{item.reason}</p>}
    </li>)}</ol>
    {step && !closed && <fieldset disabled={busy||saving}>
      {draft!==undefined ? <>
        <label>Remaining phases, one per line<textarea rows={5} value={draft} onChange={e=>setDraft(e.target.value)}/></label>
        <button disabled={!draft.trim()} onClick={()=>void change('edit')}>Save plan</button>
        <button onClick={()=>setDraft(undefined)}>Discard edits</button>
      </> : <>
        {paused ? <button onClick={()=>void change('resume')}>Resume plan</button> : <>
          {step.status==='running' && <button onClick={()=>void change('recover')}>Check interrupted phase</button>}
          {['pending','failed','blocked'].includes(step.status) &&
            <button onClick={()=>run(index)}>{step.status==='pending'?'Run':'Retry'} phase {index+1}</button>}
          {step.status==='review' && <>
            <p>Verify the result above. Confirming records your review only. Use the original controls to apply changes.</p>
            <button onClick={()=>void change('confirm')}>Confirm phase {index+1}</button>
            {index+1<plan.steps.length && <button onClick={()=>void change('confirm',true)}>Confirm and continue</button>}
          </>}
          <button onClick={()=>void change('pause')}>Pause plan</button>
        </>}
        <button disabled={step.status==='running'} onClick={()=>setDraft(plan.steps.slice(index).map(s=>s.title).join('\n'))}>Edit plan</button>
        <button onClick={()=>void change('cancel')}>Cancel plan</button>
      </>}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
  </details>
}
