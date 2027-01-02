import { useEffect, useState, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell, NavLinks } from '../shared/shell'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { useSurfaceChat } from '../agent/useSurfaceChat'
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider'
import { getCurrentUserId, getSessionToken } from '../shared/api/base'
import { request } from '../shared/api/client'
import { enqueue, randomId, useTransfers, retry } from '../ingestion/documentTransfers'
import { receiveCapture } from './browserCapture'
import './gather.css'

type Source = {
  acquisition?: 'browser-print'
  browserSource?: string
  attachmentRole?: 'pdf' | 'supplement' | undefined
  kind: string
  value: string
  title: string
  file?: File
  providers?: string[]
}
type Item = {
  providers?: string
  value?: string
  kind?: string
  suggestion?: { documentType: string; reason: string; model: string }
  id: string
  state: string
  name: string
  route?: string
  history?: {
    at: number
    via: string
    doi?: string
    outcome: string
    requests: { host: string; request: string; response: string }[]
  }[]
  issue?: string
  workId?: string
  reused?: number
  recordId?: string
}
type Batch = {
  mail?: {sender:string,matched:string,received:number}
  parentBatch?: string
  project?: string
  id: string
  created: number
  summary?: string
  purpose: string
  items: Item[]
}
type Hit = {
  title: string
  doi?: string
  pmid?: string
  url?: string
  local?: { id: string; version: string }
  providers: string[]
}
type Report = { name: string; state: string }
const identity = () => JSON.stringify([getCurrentUserId(), getSessionToken()])
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })
export function parseSources(input: string) {
  const goal: string[] = [],
    sources: Source[] = []
  for (const line of input
    .trim()
    .split(/\n/)
    .map((v) => v.trim())
    .filter(Boolean)) {
    if (/^>\S*/.test(line) && !goal.length && !sources.length) {
      const file = new File([input.trim()], 'sequence.fasta', { type: 'text/plain' })
      return { purpose: '', sources: [{ kind: 'file', value: file.name, title: file.name, file }] }
    }
    if (/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test(line))
      sources.push({
        kind: 'doi',
        value: line.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, ''),
        title: line,
      })
    else if (/^(?:pmid:\s*)?\d{1,10}$/i.test(line))
      sources.push({ kind: 'pmid', value: line.replace(/^pmid:\s*/i, ''), title: line })
    else if (/^https?:\/\/\S+$/i.test(line)) sources.push({ kind: 'url', value: line, title: line })
    else goal.push(line)
  }
  return { sources, purpose: goal.join('\n') }
}
export function Composer() {
  const [params, set] = useSearchParams(),
    batch = params.get('batch'),
    doc = params.get('doc'),
    project = params.get('project') || params.get('studyId') || undefined
  const [input, write] = useState(params.get('q') || params.get('purpose') || ''),
    [files, add] = useState<Source[]>([]),
    [hits, results] = useState<Source[]>([])
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [reference, saveOnly] = useState(false)
  const [recent, receive] = useState<Batch[]>([]),
    [generation, refresh] = useState(0)
  const [reports, report] = useState<Report[]>([])
  const [local, localHits] = useState<Hit[]>([])
  const [searched, setSearched] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const transfers = useTransfers(),
    { purpose, sources } = parseSources(input),
    items = [...files, ...sources]
  const owner = identity()
  const [origin, setOrigin] = useState<{ batch: Batch; item: Item }>()
  useEffect(
    () =>
      receiveCapture(async ({ items, trip }) => {
        let parent: Item | undefined
        if (trip) {
          try {
            const { batches } = await request<{ batches: Batch[] }>(
              '/gather?batch=' + encodeURIComponent(trip.batch),
            )
            const prior = batches[0]
            parent = prior?.items.find((i) => i.id === trip.item && i.recordId)
            if (prior && parent) setOrigin({ batch: prior, item: parent })
            else fail('The original batch is unavailable. You can still gather these as separate sources.')
          } catch {
            fail('Could not load the original batch. You can still gather these as separate sources.')
          }
        }
        add((old) => [
          ...old,
          ...items.map(({ source, file, doi, link, supplement, acquisition }): Source => {
            const value = file?.name || doi || link || source
            return {
              title: value,
              kind: file ? 'file' : doi ? 'doi' : 'url',
              value,
              browserSource: source,
              ...(file && acquisition === 'browser-print'
                ? {
                    acquisition,
                    ...(parent?.state === 'abstract-only' && parent.recordId?.startsWith('PSR-')
                      ? { attachmentRole: 'pdf' as const }
                      : {}),
                  }
                : {}),
              ...(file ? { file } : {}),
              ...(file && supplement && parent?.recordId?.startsWith('PSR-')
                ? { attachmentRole: 'supplement' }
                : {}),
            }
          }),
        ])
      }),
    [],
  )
  const [loadingError, loadError] = useState('')
  useEffect(() => {
    let live = true,
      timer: number
    async function load() {
      try {
        const data = await request<{ batches: Batch[] }>(
          '/gather' +
            (batch ? '?batch=' + encodeURIComponent(batch) : doc ? '?doc=' + encodeURIComponent(doc) : ''),
        )
        if (!live) return
        if (!batch && doc) {
          const match = data.batches[0]
          const next = new URLSearchParams(params)
          if (match) next.set('batch', match.id)
          else {
            write(params.get('source') || '')
            next.delete('doc')
          }
          next.delete('source')
          set(next, { replace: true })
        }
        receive(data.batches)
        loadError('')
        if (data.batches.some((b) => !b.summary)) timer = window.setTimeout(load, 2500)
        else if (batch) window.dispatchEvent(new Event('workspace-change'))
      } catch {
        if (live) loadError('Activity unavailable. Refresh to try again.')
      }
    }
    void load()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [batch, doc, generation, transfers.length])
  const append = (list: FileList | null) => {
    if (list && !busy) {
      const incoming = Array.from(list, (file) => ({
        file,
        title: file.name,
        kind: 'file',
        value: file.name,
      }))
      add((old) => [...old, ...incoming])
    }
  }
  async function run(action: () => Promise<void>) {
    lock(true)
    fail('')
    try {
      await action()
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Unable to complete the request.')
    } finally {
      lock(false)
    }
  }
  async function search() {
    const term = purpose.replace(/\s+/g, ' ')
    if (!term || /https?:\/\/|^>/im.test(purpose)) throw Error('Use public search words only.')
    results([])
    report([])
    localHits([])
    setSearched(term)
    const data = await request<{ rows: Hit[]; hint: { providers: Report[] } }>(
      '/cll/query',
      post({ query: 'SEARCH sources FOR ' + JSON.stringify(term) + ' LIMIT 20;' }),
    )
    if (identity() !== owner) return
    report(data.hint.providers)
    localHits(data.rows.filter((r) => r.local))
    const found: Source[] = []
    for (const r of data.rows) {
      const value = r.doi || r.pmid || r.url
      if (r.local || !value) continue
      found.push({
        title: r.title,
        kind: r.doi ? 'doi' : r.pmid ? 'pmid' : 'url',
        value,
        providers: r.providers,
      })
    }
    results(found)
    if (!data.rows.length) fail('No results. Try different terms.')
  }
  const attempt = useRef<{
    key: string
    payload: {
      id: string
      project: string | undefined
      purpose: string
      reference: boolean
      items: { kind: string; value: string; id: string }[]
    }
  }>()
  async function submit() {
    if (!items.length) return
    const binary = items.filter((i) => i.file)
    if (binary.some((i) => !i.file!.size || i.file!.size > 128 * 1024 * 1024))
      throw Error('Choose nonempty files up to 128 MiB each.')
    const key = JSON.stringify([
      purpose,
      reference,
      project,
      origin?.item.id,
      items.map((i) => [
        i.kind,
        i.value,
        i.file?.size,
        i.file?.lastModified,
        i.attachmentRole,
        i.browserSource,
        i.acquisition,
      ]),
    ])
    if (attempt.current?.key !== key)
      attempt.current = {
        key,
        payload: {
          id: randomId(),
          project,
          purpose,
          reference,
          ...(origin ? { parentItem: origin.item.id } : {}),
          items: items.map(({ kind, value, providers, browserSource, attachmentRole, acquisition }) => ({
            kind,
            value,
            providers,
            browserSource,
            attachmentRole,
            acquisition,
            id: randomId(),
          })),
        },
      }
    const payload = attempt.current.payload
    await request('/gather', post(payload))
    if (identity() !== owner) return
    enqueue(
      binary.map((i) => i.file!),
      reference ? 'reference' : 'automatic',
      payload.items.filter((i) => i.kind === 'file').map((i: { id: string }) => i.id),
    )
    setOrigin(undefined)
    attempt.current = undefined
    write('')
    add([])
    results([])
    setSearched('')
    const next = new URLSearchParams(params)
    next.set('batch', payload.id)
    next.delete('doc')
    next.delete('source')
    next.delete('q')
    set(next)
    refresh((x) => x + 1)
  }
  const receipt = recent.find((b) => b.id === batch)
  // Chromium can open PDFs without an opener. Let the scientist reconnect
  // that capture to a recent paper without inferring identity from a title.
  const papers = new Map<string, { batch: Batch; item: Item }>()
  if (!origin && files.some((f) => f.browserSource && f.file)) {
    for (const b of recent)
      for (const item of b.items) {
        if (
          item.recordId?.startsWith('PSR-') &&
          ['abstract-only', 'saved'].includes(item.state) &&
          !papers.has(item.recordId)
        )
          papers.set(item.recordId, { batch: b, item })
      }
  }
  return (
    <main
      className="gather"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        append(e.dataTransfer.files)
      }}
    >
      <h1>Gather</h1>
      {!!papers.size && (
        <select
          aria-label="Related paper"
          disabled={busy}
          value=""
          onChange={(e) => setOrigin(papers.get(e.target.value))}
        >
          <option value="">Link to a recent paper…</option>
          {[...papers].map(([id, { item }]) => (
            <option key={id} value={id}>
              {item.name}
            </option>
          ))}
        </select>
      )}
      {origin && (
        <p>
          Related to <Link to={'?batch=' + origin.batch.id}>{origin.item.name}</Link>
          {origin.batch.purpose && <small> · {origin.batch.purpose}</small>}
          <button
            disabled={busy}
            onClick={() => {
              setOrigin(undefined)
              add(files.map((f) => ({ ...f, attachmentRole: undefined })))
            }}
          >
            Keep separate
          </button>
        </p>
      )}
      <div className="g-input">
        <textarea
          aria-label="Gather sources"
          value={input}
          disabled={busy}
          onChange={(e) => {
            write(e.target.value)
            setSearched('')
            results([])
            fail('')
          }}
          placeholder="Type search terms, drop files, or paste links and DOIs one per line…"
        />
        {files.map((f, i) => (
          <div key={i}>
            <button
              disabled={busy}
              onClick={() => add(files.filter((_, j) => i !== j))}
              aria-label={'Remove ' + f.title}
            >
              {f.title} ×
            </button>
            {f.acquisition === 'browser-print' && <small>Printed copy · </small>}
            {f.browserSource && <small> {new URL(f.browserSource).hostname} </small>}
            {f.browserSource && f.file && origin?.item.recordId?.startsWith('PSR-') && (
              <select
                disabled={busy}
                aria-label={'Save ' + f.title + ' as'}
                value={f.attachmentRole || ''}
                onChange={(e) =>
                  add(
                    files.map((x, j) =>
                      j === i
                        ? { ...x, attachmentRole: (e.target.value || undefined) as Source['attachmentRole'] }
                        : x,
                    ),
                  )
                }
              >
                <option value="">Separate source</option>
                {origin.item.state === 'abstract-only' && /\.pdf$/i.test(f.value) && (
                  <option disabled={files.some((x, j) => i !== j && x.attachmentRole === 'pdf')} value="pdf">
                    Full text for this paper
                  </option>
                )}
                <option value="supplement">Supplement to this paper</option>
              </select>
            )}
          </div>
        ))}
        <div className="g-tools">
          <input
            hidden
            ref={picker}
            type="file"
            multiple
            onChange={(e) => {
              append(e.target.files)
              e.target.value = ''
            }}
          />
          <button disabled={busy} onClick={() => picker.current?.click()}>
            ＋ Files
          </button>
          <button
            className={items.length ? undefined : 'g-primary'}
            disabled={busy || !purpose}
            aria-describedby="g-search-info"
            onClick={() => void run(search)}
          >
            Search
          </button>
          {!!items.length && (
            <label>
              <input type="checkbox" checked={reference} onChange={(e) => saveOnly(e.target.checked)} /> Just
              save
            </label>
          )}
          {!!items.length && (
            <button className="g-primary g-send" disabled={busy} onClick={() => void run(submit)}>
              Gather {items.length}
            </button>
          )}
        </div>
      </div>
      <small id="g-search-info">
        Search checks your Library and sends public terms to external providers.{' '}
        <Link to="/settings#search-keys">Manage API keys</Link>
      </small>
      {busy && <p role="status">Working…</p>}
      {searched && (
        <section>
          <a
            href={'https://scholar.google.com/scholar?' + new URLSearchParams({ q: searched })}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open in Google Scholar ↗
          </a>{' '}
          {!items.length && !busy && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const data = await request<{ queries: string[] }>(
                    '/vendors/graph-lemur/pdfs/plan',
                    post({ goal: purpose.slice(0, 500), purpose: 'general', reasoning: [], prompts: [] }),
                  )
                  if (!data.queries?.[0]) throw Error('Could not suggest terms. Edit the search directly.')
                  results([])
                  setSearched('')
                  write(data.queries[0])
                })
              }
            >
              Suggest terms with AI
            </button>
          )}
          {reports.length > 0 && (
            <details>
              <summary>
                Search providers
                {reports.some((r) => r.state === 'unavailable' || r.state === 'rate_limited')
                  ? ' · Some unavailable'
                  : ''}
              </summary>
              {reports.map((r) => (
                <div key={r.name}>
                  {r.name} ·{' '}
                  {r.state === 'unconfigured'
                    ? 'API key needed'
                    : r.state === 'ok'
                      ? 'Searched'
                      : r.state === 'rate_limited'
                        ? 'Rate limited'
                        : 'Unavailable'}
                </div>
              ))}
            </details>
          )}
          {local.length > 0 && (
            <div>
              <h2>Already in Library</h2>
              {local.map((l) => (
                <Link
                  className="g-hit"
                  key={l.local!.id}
                  to={
                    '/library?doc=' +
                    encodeURIComponent(l.local!.id) +
                    '&version=' +
                    encodeURIComponent(l.local!.version)
                  }
                >
                  {l.title} <small>{l.providers.join(' · ')}</small>
                </Link>
              ))}
            </div>
          )}
          {hits.map((h) => (
            <label className="g-hit" key={h.kind + h.value + h.title}>
              <input
                type="checkbox"
                disabled={busy}
                checked={files.some((f) => f.kind === h.kind && f.value === h.value)}
                onChange={(e) =>
                  add(
                    e.target.checked
                      ? [...files, h]
                      : files.filter((f) => f.kind !== h.kind || f.value !== h.value),
                  )
                }
              />
              <span>
                {h.title}
                <small style={{ display: 'block' }}>
                  {h.providers?.join(' · ')} · {h.kind === 'url' ? new URL(h.value).hostname : h.value}
                </small>
              </span>
            </label>
          ))}
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {receipt && (
        <section>
          {receipt.parentBatch && (
            <Link to={'?batch=' + receipt.parentBatch}>← Return to original batch</Link>
          )}
          <h2>{receipt.summary || 'Gathering sources'}</h2>
          <p role="status">
            {receipt.items.some((i) => i.state === 'pending')
              ? 'Keep this tab open until all files finish transferring.'
              : !receipt.summary
                ? 'Sources received. You can leave now. The bell will let you know when they’re ready.'
                : receipt.purpose}
          </p>
          {receipt.mail && <p>Received from <strong>{receipt.mail.sender}</strong> via Google Mail · {new Date(receipt.mail.received).toLocaleString()} · Reference only</p>}
          {receipt.items
            .slice()
            .sort(
              (a, b) =>
                Number(b.recordId === doc) - Number(a.recordId === doc) ||
                Number(a.state === 'saved') - Number(b.state === 'saved'),
            )
            .map((i) => {
              const transfer = transfers.find((t) => t.id === i.id)
              return (
                <div className="g-item" key={i.id}>
                  <span>
                    {i.route ? <Link to={i.route}>{i.name}</Link> : i.name}
                    <small>{transfer?.issue || i.issue}</small>
                    {!!i.history?.length && (
                      <details>
                        <summary>Acquisition history</summary>
                        {i.history.map((attempt, index) => (
                          <div key={index}>
                            <small>
                              {new Date(attempt.at).toLocaleString()} · {attempt.via} {attempt.doi} ·{' '}
                              {attempt.outcome}
                            </small>
                            {attempt.requests.map((r, n) => (
                              <small key={n}>
                                {r.host} · {r.request} · {r.response}
                              </small>
                            ))}
                          </div>
                        ))}
                      </details>
                    )}
                    {i.recordId && i.value && i.kind && ['doi', 'pmid', 'url', 'result'].includes(i.kind) && (
                      <small>
                        <a
                          data-gather-item={i.id}
                          data-gather-batch={receipt.id}
                          href={
                            i.kind === 'doi'
                              ? 'https://doi.org/' + i.value
                              : i.kind === 'pmid'
                                ? 'https://pubmed.ncbi.nlm.nih.gov/' + i.value + '/'
                                : i.value
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          {i.recordId.startsWith('PSR-') ? 'Open original article ↗' : 'Open source ↗'}
                        </a>
                      </small>
                    )}
                    {i.providers && <small>Found via {i.providers}</small>}
                    {i.suggestion && (
                      <small title={i.suggestion.model}>
                        AI suggestion · {i.suggestion.documentType.replaceAll('_', ' ')} —{' '}
                        {i.suggestion.reason}
                      </small>
                    )}
                  </span>
                  <small>
                    {transfer?.state ||
                      (i.reused && i.state === 'saved'
                        ? 'Already saved'
                        : i.state === 'abstract-only'
                          ? 'Abstract only'
                          : i.state)}
                  </small>
                  {!transfer &&
                    i.kind &&
                    i.kind !== 'file' &&
                    !i.workId &&
                    ['review', 'failed', 'abstract-only'].includes(i.state) && (
                      <label>
                        Attach a copy
                        <input
                          type="file"
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            if (f) {
                              enqueue([f], 'automatic', [i.id])
                              refresh((x) => x + 1)
                            }
                          }}
                        />
                      </label>
                    )}
                  {!transfer &&
                    i.recordId?.startsWith('PSR-') &&
                    ['review', 'abstract-only'].includes(i.state) && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          const pdfUrl = window
                            .prompt('Paste a fresh direct PDF link. Temporary links can expire in minutes.')
                            ?.trim()
                          if (!pdfUrl) return
                          void run(async () => {
                            await request('/documents/uploads', {
                              ...post({ pdfUrl }),
                              headers: {
                                'Content-Type': 'application/json',
                                'x-upload-id': i.id,
                                'x-file-name': 'paper.pdf',
                              },
                            })
                            refresh((x) => x + 1)
                          })
                        }}
                      >
                        Paste PDF link
                      </button>
                    )}
                  {transfer?.retry ? (
                    <button onClick={() => retry(i.id)}>Retry transfer</button>
                  ) : i.state === 'pending' && !transfer ? (
                    <label>
                      Resume upload
                      <input
                        type="file"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f?.name === i.name) enqueue([f], 'automatic', [i.id])
                          else fail('Choose ' + i.name)
                        }}
                      />
                    </label>
                  ) : null}
                  {(['failed', 'cancelled', 'paused'].includes(i.state) ||
                    (['review', 'abstract-only'].includes(i.state) && i.recordId?.startsWith('PSR-'))) && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await request(
                            i.workId
                              ? '/workspace/jobs/' + i.workId
                              : '/documents/uploads/' + i.id + '/retry',
                            post({ command: i.state === 'paused' ? 'resume' : 'retry' }),
                          )
                          refresh((x) => x + 1)
                        })
                      }
                    >
                      {i.state === 'paused' ? 'Resume' : i.state === 'abstract-only' ? 'Retry PDF' : 'Retry'}
                    </button>
                  )}
                </div>
              )
            })}
          <Link to="/gather">All batches</Link>
        </section>
      )}
      {batch && !receipt && (
        <p>
          <Link to="/gather">All batches</Link>
        </p>
      )}
      {!batch && (
        <section>
          <h2>Recent activity</h2>
          {recent.slice(0, 8).map((b) => (
            <Link className="g-item" key={b.id} to={'?batch=' + b.id}>
              {b.purpose || b.items[0]?.name}
              <small>
                {b.summary || 'In progress'} · {new Date(b.created).toLocaleDateString()}
              </small>
            </Link>
          ))}
        </section>
      )}
      {loadingError && <p>{loadingError}</p>}
      <footer>
        <Link to="/library">Library</Link> · <Link to="/sequences/library">Sequence search</Link> ·{' '}
        <Link to="/workspace?view=Jobs">All jobs</Link>
      </footer>
    </main>
  )
}
export default function GatherPage() {
  useOptionalCurrentUser()
  useSurfaceChat(
    {
      endpoint: 'literature',
      aiContext: { surface: 'literature', summary: 'Gather sources for the Library', surfaceContext: {} },
    },
    0,
  )
  return (
    <AppShell
      brand="Gather"
      layout="workspace"
      topbarRight={<NavLinks />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={<Composer key={identity()} />}
    />
  )
}
