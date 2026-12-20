import { useState, type FormEvent } from 'react'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import { labels, type HistoryView } from './history'

export type Scope = { studyId: string; sha: string; through: string }
type Links = Awaited<ReturnType<typeof apiClient.inquiryLinks>>
type Answer = Awaited<ReturnType<typeof apiClient.askInquiry>>

export function ProjectLinks({ scope, choose }: { scope: Scope; choose?: (id: string) => void }) {
  const [data, setData] = useState<Links>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() {
    if (data) { setData(undefined); return }
    setBusy(true)
    setError('')
    try { setData(await apiClient.inquiryLinks(scope.studyId, scope.sha)) }
    catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  const records = new Map(data?.records.map(r => [r.id, r]))
  return <div className="inq-block">
    <button type="button" disabled={busy} aria-expanded={!!data} onClick={load}>
      {busy ? 'Looking up records…' : data ? 'Hide linked records' : 'Browse linked records'}</button>
    {error && <div role="alert">{error}</div>}
    {data && <>
      <small>Current project links across all questions. Verify the revision before citing a record.</small>
      {data.warnings.map(w => <p key={w}>{w}</p>)}
      {!data.links.length && <p>No linked records found with your access.</p>}
      <ul className="inq-list">{data.records.filter(r => r.kind !== 'relationship').map(r =>
        <li key={r.id}>
          <small>{r.kind} · {r.id} · {r.sha?.slice(0, 10) || 'Unversioned'}</small>
          {r.retracted ? <strong>Retracted</strong> : r.title}
          {data.sharedOrigins.includes(r.id) && <strong> · Shared origin</strong>}
          {data.links.filter(l => l.to === r.id).map(l =>
            <small key={JSON.stringify(l)}>{['supports', 'refutes', 'assesses'].includes(l.verb)
              ? 'This evidence ' + l.verb + ' ' + l.from
              : l.from + ' · ' + l.verb.replace(/_/g, ' ')}
              {l.via.map(id => ' · ' + id + ' · ' + records.get(id)?.title).join('')}</small>)}
          {choose && r.sha && r.sha !== 'seed' && !r.retracted && <button type="button" onClick={() => choose(r.id)}>Use {r.id}</button>}
        </li>)}</ul>
    </>}
  </div>
}

const changePrompt = 'Why did we change our minds?'

export function AskInquiry({ scope, view, select }: { scope: Scope; view: HistoryView; select: (id: string) => void }) {
  const [prompt, setPrompt] = useState(changePrompt)
  const [answer, setAnswer] = useState<Answer>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function ask(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setAnswer(undefined)
    try { setAnswer(await apiClient.askInquiry(scope.studyId, scope.sha, view.question!.id, scope.through, prompt,
      prompt.trim() === changePrompt ? 'changes' : 'all')) }
    catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  return <details>
    <summary>Ask AI about this history</summary>
    <small>Each question sends the visible history and verified source labels to the configured AI. It selects passages for you to inspect. Nothing is saved.</small>
    <form onSubmit={ask}>
      <label>Ask about the selected period<input disabled={busy} value={prompt} required maxLength={1000}
        onChange={e => { setPrompt(e.target.value); setAnswer(undefined) }} /></label>
      <button disabled={busy || !prompt.trim()}>{busy ? 'Reading…' : 'Find passages'}</button>
    </form>
    {error && <div role="alert">{error}</div>}
    {answer && <div role="status">
      {!answer.citations.length && <p>No supported answer found in this history.</p>}
      {view.visible.filter(e => answer.citations.includes(e.id) || answer.cautions.includes(e.id)).map(e =>
        <div className="inq-block" key={e.id}>
          <small>{labels[e.type]} · {e.recordedBy}{answer.cautions.includes(e.id) && ' · Check judgment or source'}</small>
          <button className="inq-link" type="button" onClick={() => select(e.id)}>{e.text}</button>
          {e.rationale && <p>{e.rationale}</p>}
        </div>)}
    </div>}
  </details>
}
