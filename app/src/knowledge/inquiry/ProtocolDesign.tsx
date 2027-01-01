import { useEffect, useState } from 'react'
import { apiClient } from '../../shared/api/client'
import { describeApiError } from '../../shared/api/errors'
import type { DesignBasis, DesignCatalog, DesignDraft, DesignScope } from './design'

export type OpenDesign = (id: string, title: string) => void

export function ProtocolDesign({ scope, open }: { scope: DesignScope; open?: OpenDesign }) {
  const [query, setQuery] = useState('')
  const [catalog, setCatalog] = useState<DesignCatalog>()
  const [draft, setDraft] = useState<DesignDraft>()
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const sources = catalog?.sources ?? []
  const parents = sources.filter(s => s.kind === 'protocol')
  function start(next: DesignDraft) {
    setId('LPR-' + Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(16).padStart(8, '0')).join(''))
    setDraft(next)
    setSaved('')
    setError('')
  }
  async function search(suggest: boolean) {
    setBusy(true)
    setError('')
    try {
      const result = await apiClient.reviewDesign(scope, query, suggest)
      setCatalog(result)
      if (result.draft) start(result.draft)
    } catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  async function save() {
    if (!draft || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await apiClient.saveDesign(scope, id, draft, catalog?.suggestionId)
      if (result.record?.recordId !== id) throw Error('Check the experiment before retrying. Creation could not be confirmed.')
      const title = draft.title.trim()
      setSaved(title)
      setDraft(undefined)
      setCatalog(undefined)
      window.dispatchEvent(new CustomEvent('cl:records-changed'))
      open?.(id, title)
    } catch (err) { setError(describeApiError(err)) }
    finally { setBusy(false) }
  }
  const ready = draft && draft.title.trim() && draft.overview.trim() && draft.choices.every(c => c.id && c.reason.trim())
  return <section className="inq" aria-label="Experimental design" onKeyDown={e => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
  }}>
    {saved && <p role="status">Local draft saved · {saved}</p>}
    {!catalog && <button type="button" disabled={busy} onClick={() => void search(false)}>
      {busy ? 'Checking sources…' : 'Design a local protocol'}</button>}
    {catalog && <fieldset disabled={busy}>
      <h3>Experimental design</h3>
      {!draft && <>
        {catalog.designs.map(d => <div key={d.id}>{open
          ? <button type="button" className="inq-link" onClick={() => open(d.id, d.title)}>{d.title} · {d.status}</button>
          : <p>{d.title} · {d.status}</p>}</div>)}
        {catalog.canDraft ? <>
          <label>Find knowledge sources<input value={query} onChange={e => setQuery(e.target.value)} /></label>
          <button type="button" onClick={() => void search(false)}>Search</button>
          <details><summary>{sources.length} sources for review{catalog.partial ? ' · Refine search to see more' : ''}</summary>
            {sources.map(s => <p key={s.id}><strong>{s.title}</strong> · {s.kind}<br />{s.excerpt}</p>)}
          </details>
          {!parents.length ? <p>No eligible parent protocol found. Check the search or review a project template first.</p> : <>
            <small>The configured AI receives the recorded purpose and source summaries. Review the parent and each citation before saving.</small>
            <div className="inq-row">
              <button type="button" className="inq-primary" onClick={() => void search(true)}>Suggest design</button>
              <button type="button" onClick={() => start({ title: '', overview: '', choices: [{ id: '', sha: '', reason: '' }] })}>Compose manually</button>
            </div>
          </>}
        </> : <p>New designs require a draft experiment.</p>}
        <button type="button" onClick={() => { setCatalog(undefined); setError('') }}>Close</button>
      </>}
      {draft && <>
        <small>{catalog.model ? 'AI suggestion · ' + catalog.model : 'Manual draft'} · Only the parent supplies the method.</small>
        <label>Local protocol title<input value={draft.title} maxLength={240} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>Design rationale<textarea rows={4} maxLength={2000} value={draft.overview} onChange={e => setDraft({ ...draft, overview: e.target.value })} /></label>
        {draft.choices.map((choice, i) => {
          const source = sources.find(s => s.id === choice.id)
          const change = (patch: Partial<typeof choice>) => setDraft({ ...draft,
            choices: draft.choices.map((c, j) => j === i ? { ...c, ...patch } : c) })
          return <div className="inq-block" key={i}>
            <label>{i ? 'Supporting source ' + i : 'Parent protocol'}<select value={choice.id} onChange={e => {
              const next = sources.find(s => s.id === e.target.value)
              change({ id: next?.id ?? '', sha: next?.sha ?? '', reason: '' })
            }}>
              <option value="">Select a source</option>
              {(i ? sources : parents).map(s => <option key={s.id} value={s.id}
                disabled={draft.choices.some((c,j) => j !== i && c.id === s.id)}>{s.title} · {s.id}</option>)}
            </select></label>
            {source && <><small>{source.field} · revision {source.sha.slice(0, 12)}</small><p>{source.excerpt}</p></>}
            <label>Why use this source?<textarea rows={2} maxLength={1000} value={choice.reason}
              onChange={e => change({ reason: e.target.value })} /></label>
            {!!i && <button type="button" onClick={() => setDraft({ ...draft, choices: draft.choices.filter((_,j) => j !== i) })}>Remove citation</button>}
          </div>
        })}
        {draft.choices.length < Math.min(sources.length, 8) && <button type="button" onClick={() =>
          setDraft({ ...draft, choices: [...draft.choices, { id: '', sha: '', reason: '' }] })}>Add citation</button>}
        <small>Saving shares this wording and source IDs with draft readers. It creates no run or event graph.</small>
        <div className="inq-row">
          <button type="button" className="inq-primary" disabled={!ready} onClick={() => void save()}>Save local draft</button>
          <button type="button" onClick={() => { setDraft(undefined); setError(''); setCatalog({ ...catalog, suggestionId: undefined, model: undefined }) }}>Discard design</button>
        </div>
      </>}
    </fieldset>}
    {error && <p role="alert">{error}</p>}
  </section>
}

export function Citation({ source }: { source: DesignBasis['sources'][number] }) {
  const [summary, setSummary] = useState('Checking source…')
  useEffect(() => {
    let live = true
    void Promise.all([apiClient.getRecord(source.id), apiClient.getRecord(source.revisionId)]).then(([head, revision]) => {
      if (!live) return
      const snapshot = revision.payload.snapshot as Record<string, unknown>
      if (revision.payload.sourceRecordId !== source.id || !snapshot) throw Error()
      const state = String(head.payload.status ?? head.payload.state)
      const changed = (head.meta?.contentSha ?? head.meta?.commitSha) !== source.sha
      const status = ['retracted', 'superseded', 'archived', 'deprecated'].includes(state) || head.payload.retraction
        ? 'Source withdrawn' : changed ? 'Source changed since review' : 'Revision verified'
      setSummary(status + ' · ' + String(snapshot[source.field] ?? '').slice(0, 600))
    }).catch(() => { if (live) setSummary('Source unavailable with current access.') })
    return () => { live = false }
  }, [source])
  return <li><strong>{source.id}</strong> · {source.field}<p>{source.reason}</p><small>{summary}</small></li>
}
