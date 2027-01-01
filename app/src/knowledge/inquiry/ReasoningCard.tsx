import { useEffect, useState } from 'react'
import { apiClient, request } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { RecordEnvelope } from '../../types/kernel'
import { bearings, labels, type Entry, type Proposal, type Statement } from './history'
import './inquiry.css'

export function ReasoningCard({proposal}: {proposal: Proposal & {studyId: string}}) {
  const {studyId, sha, draft, model} = proposal
  const [record,setRecord] = useState<RecordEnvelope>()
  const [editing,setEditing] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState('')
  const [value,setValue] = useState<Statement>(draft)
  const [limitations,setLimitations] = useState(draft.limitations?.join('\n') ?? '')
  const rejectedKey = 'cl:declined:' + draft.id
  useEffect(() => {
    let active = true
    if (sessionStorage.getItem(rejectedKey)) { setStatus('Suggestion rejected.'); return }
    apiClient.getRecord(studyId).then(current => {
      if (!active) return
      const entries = (current.payload.inquiry ?? []) as Entry[]
      if (entries.some(e => e.id === draft.id)) setStatus('Saved in Project reasoning.')
      else if (current.recordId !== studyId || (current.meta?.contentSha ?? current.meta?.commitSha) !== sha)
        setStatus('Project changed. Request a fresh draft before saving.')
      else setRecord(current)
    }).catch(err => { if (active) setError(describeApiError(err)) })
    return () => { active = false }
  }, [studyId,sha,draft.id,rejectedKey])
  const entries = (record?.payload.inquiry ?? []) as Entry[]
  async function decide(accept: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!accept) {
        await request('/records/' + encodeURIComponent(studyId) + '/inquiry', {
          method:'POST', body:JSON.stringify({action:'reject',expectedSha:sha,proposalId:draft.id}),
        })
        sessionStorage.setItem(rejectedKey, '1')
        setStatus('Suggestion rejected.')
        return
      }
      if (!record) return
      const entry = {...value, text:value.text.trim(), ...(draft.limitations ? {
        limitations:limitations.split('\n').map(s => s.trim()).filter(Boolean),
      } : {})}
      const result = await apiClient.updateRecord(studyId,{...record.payload,inquiry:[...entries,entry]},{
        expectedSha:sha, inquiryProposalId:draft.id, message:'Record project reasoning · ' + labels[draft.type],
      })
      if (!(result.record?.payload.inquiry as Entry[] | undefined)?.some(e => e.id === entry.id))
        throw Error('Save could not be confirmed. Reopen the project before retrying.')
      setStatus('Saved in Project reasoning.')
      window.dispatchEvent(new CustomEvent('cl:reasoning-accepted',{detail:{updated:result.record,draft:entry}}))
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
    } catch(err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  if (status) return <p role="status" className="chat-log-msg">{status}</p>
  return <section className="inq inq-chat-review" aria-label="Review project reasoning">
    <h3>Proposed {draft.revises ? 'hypothesis revision' : labels[draft.type].toLowerCase()}</h3>
    {entries.filter(e => e.id === draft.questionId || draft.basis?.includes(e.id)).map(e =>
      <p key={e.id}><small>Recorded · {labels[e.type]}</small>{e.text}</p>)}
    <fieldset disabled={busy || !record}>
      {value.assessment && <label>Assessment
        {editing ? <select value={value.assessment.bearing} onChange={e => setValue({...value,
          assessment:{hypothesisId:value.assessment!.hypothesisId,bearing:e.target.value as typeof bearings[number]}})}>
          {bearings.map(b => <option key={b}>{b}</option>)}</select> : <strong> · {value.assessment.bearing}</strong>}
      </label>}
      {editing ? <label>Statement<textarea rows={4} value={value.text} onChange={e=>setValue({...value,text:e.target.value})}/></label>
        : <p>{value.text}</p>}
      {draft.rationale && (editing ? <label>Rationale<textarea value={value.rationale} onChange={e=>setValue({...value,rationale:e.target.value})}/></label>
        : <p><small>Rationale</small>{value.rationale}</p>)}
      {draft.limitations && (editing ? <>
        <label>Limitations, one per line<textarea rows={3} value={limitations} onChange={e=>setLimitations(e.target.value)}/></label>
        <label>Remaining uncertainty<textarea value={value.uncertainty} onChange={e=>setValue({...value,uncertainty:e.target.value})}/></label>
      </> : <><h4>Limitations</h4><ul>{draft.limitations.map((s,i)=><li key={i}>{s}</li>)}</ul>
        <h4>Remaining uncertainty</h4><p>{draft.uncertainty}</p></>)}
      <small>AI suggestion · {model} · Visible to project readers after acceptance</small>
      <div className="inq-row">
        <button type="button" className="inq-primary" disabled={!value.text.trim()} onClick={()=>void decide(true)}>Accept and save</button>
        {!editing && <button type="button" onClick={()=>setEditing(true)}>Edit</button>}
        <button type="button" onClick={()=>void decide(false)}>Reject</button>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>
}
