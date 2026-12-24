import { JobOutput } from './JobOutput'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell/AppShell'
import { request } from '../shared/api/client'
import './workspace.css'

type Job = {
  id: string
  source: string
  title: string
  kind: string
  progress: number
  stage: string
  state: string
  updated: number
  attempts: number
  parent?: string
  input: { model?: string; version?: string; selected?: string[] }
}
type Data = {
  observed: { id: string; kind: string; stage: string; state: string; updated: number; output?: string }[]
  latestNotice: number | null
  unread: number
  jobs: Job[]
  documents: { recordId: string; title?: string }[]
  owned: { recordId: string; kind: string; title?: string; source?: string; date?: string }[]
  intake: { id: string; name: string; recordId: string; state: string; issue?: string; policy: string }[]
  notices: { id: number; job: string; message: string; title?: string; seen: number; created: number }[]
}
type Detail = { revision: string; findings: { category: string; text: string; page: number }[] }
const fields = ['protocol', 'formulation', 'material', 'instrument']
const active = (j: Job) => ['running', 'queued', 'paused'].includes(j.state)
const sourcePath = (id: string) => '/ingestion/vendor-pdf?document=' + encodeURIComponent(id)
const send = (path: string, body: unknown) =>
  request<{ id?: string }>('/workspace/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
function Findings({ id }: { id: string }) {
  const [detail, setDetail] = useState<Detail>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    void request<Detail>('/workspace/jobs/' + id)
      .then((v) => {
        if (live) setDetail(v)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [id])
  if (failed) return <p role="alert">Findings unavailable. Check access and scan the current source again.</p>
  if (!detail) return <p>Loading findings…</p>
  return (
    <div className="ws-evidence">
      <strong>Provisional · {detail.findings.length} source passages</strong>
      <small>Revision {detail.revision.slice(0, 12)} · Review the source before use.</small>
      {detail.findings.map((f, i) => (
        <div key={i}>
          <small>
            {f.category} · page {f.page}
          </small>
          {f.text}
        </div>
      ))}
    </div>
  )
}
export default function WorkspacePage() {
  const [params, set] = useSearchParams()
  const view = params.get('view') || 'Overview'
  const selected = params.get('job')
  const [data, setData] = useState<Data>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, search] = useState('')
  const [selectedFields, selectFields] = useState(fields)
  const [source, selectSource] = useState(params.get('source') || '')
  const jobs = data?.jobs ?? []
  const native = data?.observed ?? []
  const processing = (data?.intake ?? []).filter((i) => ['waiting', 'reading'].includes(i.state))
  const jobCount =
    jobs.filter(active).length + native.filter((j) => j.state === 'running').length + processing.length
  const generation = useRef(0)
  const load = useCallback(async () => {
    const n = ++generation.current
    try {
      const next = await request<Data>('/workspace')
      if (n === generation.current) {
        setData(next)
        setError('')
      }
    } catch {
      if (n === generation.current) {
        setData(undefined)
        setError('Unable to load your workspace. Check your connection and sign-in.')
      }
    }
  }, [])
  useEffect(() => {
    void load()
    const timer = setInterval(
      () => {
        if (!document.hidden) void load()
      },
      jobCount ? 5000 : 30000,
    )
    return () => {
      clearInterval(timer)
      generation.current++
    }
  }, [load, !!jobCount])
  async function act(path: string, body: unknown) {
    setBusy(true)
    try {
      const response = await send(path, body)
      if (response.id) set({ view: 'Jobs', job: response.id })
      await load()
      window.dispatchEvent(new Event('workspace-change'))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update job.')
    } finally {
      setBusy(false)
    }
  }
  const match = (s: string) => s.toLowerCase().includes(query.toLowerCase())
  function showJob(job: string) {
    set({ view: 'Jobs', job })
  }
  const current = jobs.find((j) => j.id === selected)
  const other = native.filter((n) => (view === 'Overview' ? n.state === 'running' : match(n.kind + ' ' + n.state)))
  const tasks =
    view === 'Overview' ? jobs.filter(active) : jobs.filter((j) => match(j.title + ' ' + j.state + ' ' + j.kind))
  function row(j: Job) {
    const commands =
      j.state === 'paused'
        ? ['resume', 'cancel']
        : active(j)
          ? ['pause', 'cancel']
          : ['failed', 'cancelled'].includes(j.state)
            ? ['retry']
            : []
    const expanded = selected === j.id
    return (
      <article key={j.id} className={'ws-row ' + (expanded ? 'ws-selected' : '')}>
        <div className="ws-line">
          <div className="ws-flex">
            <small>
              {j.kind === 'protocol' ? 'Protocol extraction' : 'Document discovery'} ·{' '}
              {new Date(j.updated).toLocaleString()}
            </small>
            <strong>{j.title}</strong>
            <span>{j.stage}</span>
          </div>
          <span className={'ws-status ws-' + j.state}>{j.state}</span>
        </div>
        {active(j) && <progress max="100" value={j.progress} aria-label="Job progress" />}
        <div className="ws-actions">
          {commands.map((command) => (
            <button key={command} disabled={busy} onClick={() => void act('jobs/' + j.id, { command })}>
              {command}
            </button>
          ))}
          <button onClick={() => (expanded ? set({ view: 'Jobs' }) : showJob(j.id))}>
            {expanded ? 'Close details' : j.state === 'completed' ? 'Review findings' : 'Details'}
          </button>
          <Link to={sourcePath(j.source)}>Open source ↗</Link>
        </div>
        {expanded && (
          <>
            <small>
              Job {j.id} · {j.attempts} attempts · {j.input.model || j.input.selected?.join(', ')}{' '}
              {j.input.version}
            </small>
            {j.parent && <button onClick={() => showJob(j.parent!)}>View discovery job</button>}
            {jobs
              .filter((child) => child.parent === j.id)
              .map((child) => (
                <button key={child.id} onClick={() => showJob(child.id)}>
                  Protocol extraction · {child.state}
                </button>
              ))}
            {j.kind === 'protocol' && j.attempts > 0 && <JobOutput id={j.id} state={j.state} key={j.id} />}
            {j.state === 'completed' && <Findings id={j.id} />}
          </>
        )}
      </article>
    )
  }
  const notices = data?.notices ?? []
  return (
    <AppShell
      brand="My workspace"
      layout="workspace"
      leftPane={
        <main className="ws-page">
          <div className="ws-content">
            <div className="ws-line">
              <h1>My workspace</h1>
              <button onClick={() => void load()}>Refresh</button>
            </div>
            <div className="ws-metrics">
              {[
                ['Jobs', jobCount, 'Active jobs'],
                ['Notifications', data?.unread ?? 0, 'Unread'],
                ['Intake', data?.intake.length ?? 0, 'Intake jobs'],
                ['Records', data?.owned.length ?? 0, 'My records'],
              ].map(([tab, n, label]) => (
                <button
                  key={tab}
                  onClick={() => {
                    search('')
                    set({ view: String(tab) })
                  }}
                >
                  <strong>{n}</strong>
                  {label}
                </button>
              ))}
            </div>
            <nav>
              {['Overview', 'Jobs', 'Notifications', 'Intake', 'Records', 'Mine'].map((tab) => (
                <button
                  key={tab}
                  aria-current={view === tab ? 'page' : undefined}
                  onClick={() => {
                    search('')
                    set({ view: tab })
                  }}
                >
                  {tab}
                </button>
              ))}
            </nav>
            {error && <p role="alert">{error}</p>}
            {!data && !error && <p>Loading your workspace…</p>}
            {data && (
              <>
                {['Jobs', 'Intake', 'Records'].includes(view) && (
                  <input
                    type="search"
                    placeholder={'Filter ' + view.toLowerCase()}
                    aria-label="Filter results"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                )}
                {view === 'Mine' && (
                  <section>
                    <h2>Mine a saved document</h2>
                    <p>
                      Discovery searches for source passages. Protocol extraction runs when the model is idle.
                      Documents over 50 pages or 60,000 characters receive discovery only.
                    </p>
                    <select
                      aria-label="Saved document"
                      value={source}
                      onChange={(e) => selectSource(e.target.value)}
                    >
                      <option value="">Choose a document</option>
                      {data.documents.map((d) => (
                        <option key={d.recordId} value={d.recordId}>
                          {d.title || d.recordId}
                        </option>
                      ))}
                    </select>
                    <div className="ws-actions">
                      {fields.map((f) => (
                        <label key={f}>
                          <input
                            type="checkbox"
                            checked={selectedFields.includes(f)}
                            onChange={(e) =>
                              selectFields(
                                e.target.checked ? [...selectedFields, f] : selectedFields.filter((v) => v !== f),
                              )
                            }
                          />
                          {f}
                        </label>
                      ))}
                    </div>
                    <button
                      className="ws-primary"
                      disabled={!source || busy || !selectedFields.length}
                      onClick={() => void act('mine', { source, categories: selectedFields })}
                    >
                      Queue mining
                    </button>
                  </section>
                )}
                {['Overview', 'Jobs'].includes(view) && (
                  <section>
                    <div className="ws-line">
                      <h2>{view === 'Overview' ? 'Active jobs' : 'Job history'}</h2>
                      <button onClick={() => set({ view: 'Mine' })}>Mine a document</button>
                    </div>
                    {processing.map((i) => (
                      <button key={i.id} className="ws-notice" onClick={() => set({ view: 'Intake' })}>
                        Document intake · {i.name} · {i.state}
                      </button>
                    ))}
                    {other.map((n) => (
                      <article className="ws-row" key={n.id}>
                        <small>{new Date(n.updated).toLocaleString()}</small>
                        <strong>
                          {n.kind} · {n.state}
                        </strong>
                        {n.stage}{' '}
                        <JobOutput id={n.id} state={n.state} />
                        {n.output && <Link to={'/record/' + encodeURIComponent(n.output)}>Open extraction</Link>}
                      </article>
                    ))}
                    {current && row(current)}
                    {tasks.filter((j) => j.id !== selected).map(row)}
                    {!tasks.length && !current && !processing.length && !other.length && (
                      <p>{view === 'Overview' ? 'No active background jobs.' : 'No matching jobs.'}</p>
                    )}
                  </section>
                )}
                {['Overview', 'Notifications'].includes(view) && (
                  <section>
                    <div className="ws-line">
                      <h2>Notifications</h2>
                      {!!data.unread && (
                        <button disabled={busy} onClick={() => void act('read', { through: data.latestNotice })}>
                          Mark all read
                        </button>
                      )}
                    </div>
                    {!notices.length && <p>No notifications yet.</p>}
                    {notices.slice(0, view === 'Overview' ? 5 : 100).map((n) => (
                      <button
                        key={n.id}
                        className="ws-notice"
                        onClick={() => {
                          search('')
                          if (jobs.some((j) => j.id === n.job)) showJob(n.job)
                          else set({ view: native.some((j) => j.id === n.job) ? 'Jobs' : 'Intake' })
                        }}
                      >
                        <small>
                          {!n.seen ? '● New · ' : ''}
                          {new Date(n.created).toLocaleString()}
                        </small>
                        <strong>{n.title || 'Document intake'}</strong>
                        {n.message}
                      </button>
                    ))}
                  </section>
                )}
                {view === 'Intake' && (
                  <section>
                    <div className="ws-line">
                      <h2>Document intake</h2>
                      <Link to="/ingestion/vendor-pdf">Add documents</Link>
                    </div>
                    {!data.intake.length && <p>No intake jobs yet.</p>}
                    {data.intake
                      .filter((d) => match(d.name))
                      .map((d) => (
                        <article key={d.id} className="ws-row">
                          <strong>{d.name}</strong>
                          <small>
                            {d.state} · {d.policy} {d.issue}
                          </small>
                          <div className="ws-actions">
                            {d.state === 'saved' && <Link to={sourcePath(d.recordId)}>Open source</Link>}
                            {data.owned
                              .filter((r) => r.source === d.recordId)
                              .map((r) => (
                                <Link key={r.recordId} to={'/record/' + encodeURIComponent(r.recordId)}>
                                  {r.title || r.recordId}
                                </Link>
                              ))}
                            {jobs
                              .filter((j) => j.source === d.recordId)
                              .map((j) => (
                                <button key={j.id} onClick={() => showJob(j.id)}>
                                  {j.kind} · {j.state}
                                </button>
                              ))}
                          </div>
                        </article>
                      ))}
                  </section>
                )}
                {['Overview', 'Records'].includes(view) && (
                  <section>
                    <h2>{view === 'Overview' ? 'Recent records' : 'My scientific records'}</h2>
                    {!data.owned.length && <p>No records attributed to you yet.</p>}
                    {data.owned
                      .filter((r) => view === 'Overview' || match(r.kind + ' ' + r.title + ' ' + r.recordId))
                      .slice(0, view === 'Overview' ? 6 : undefined)
                      .map((r) => (
                        <Link
                          key={r.recordId}
                          className="ws-row"
                          to={
                            (r.kind === 'study' ? '/project/' : r.kind === 'run' ? '/runs/' : '/record/') +
                            encodeURIComponent(r.recordId)
                          }
                        >
                          <small>
                            {r.kind} · {r.date?.slice(0, 10)}
                          </small>
                          {r.title || r.recordId}
                        </Link>
                      ))}
                  </section>
                )}
              </>
            )}
          </div>
        </main>
      }
    />
  )
}
