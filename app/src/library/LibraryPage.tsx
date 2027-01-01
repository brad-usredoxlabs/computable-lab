import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AppShell, NavLinks } from '../shared/shell'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { useSurfaceChat } from '../agent/useSurfaceChat'
import { useOptionalCurrentUser } from '../shared/identity/CurrentUserProvider'
import { getCurrentUserId, getSessionToken } from '../shared/api/base'
import { all, type Entry, type Collection } from './client'
import Reader from './Reader'
import './library.css'

const PaperReview = lazy(() => import('../literature/paper/PaperIntake'))
const PaperDrafts = lazy(() => import('../literature/paper/PaperDrafts'))

export function Shelf() {
  const [params, set] = useSearchParams()
  const search = params.get('q') ?? '',
    family = params.get('family') ?? '',
    group = params.get('collection') ?? '',
    type = params.get('type') ?? ''
  const [data, update] = useState<{ rows: Entry[]; groups: Collection[] }>()
  const [error, fail] = useState(''),
    [tick, reload] = useState(0)
  useEffect(() => {
    const ctl = new AbortController()
    fail('')
    Promise.all([all<Entry>('SHOW LIBRARY', ctl.signal), all<Collection>('SHOW COLLECTIONS', ctl.signal)])
      .then(([rows, groups]) => {
        if (!ctl.signal.aborted) update({ rows, groups })
      })
      .catch((e) => {
        if (!ctl.signal.aborted) fail(e.message)
      })
    return () => ctl.abort()
  }, [tick])
  function change(key: string, value: string) {
    const q = new URLSearchParams(params)
    if (value) q.set(key, value)
    else q.delete(key)
    if (key === 'family') q.delete('type')
    set(q, { replace: true })
  }
  const rows = data?.rows ?? []
  const visible = rows.filter(
    (r) =>
      (!family || family === r.family) &&
      (!type || type === r.documentType) &&
      (!group || r.collections.includes(group)) &&
      search
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((w) =>
          [r.title, r.identifier, r.author, r.documentType.replaceAll('_', ' '), ...r.tags]
            .join(' ')
            .toLowerCase()
            .includes(w),
        ),
  )
  return (
    <>
      <header>
        <h1>Library</h1>
        <Link to="/library?view=drafts">Paper drafts</Link>
        <button onClick={() => reload((x) => x + 1)}>Refresh</button>
        <Link to="/gather">Gather sources</Link>
      </header>
      <div className="lib-filters">
        <input
          type="search"
          placeholder="Search titles, authors, identifiers or tags"
          aria-label="Search documents"
          value={search}
          onChange={(e) => change('q', e.target.value)}
        />
        <select aria-label="Family" value={family} onChange={(e) => change('family', e.target.value)}>
          <option value="">All families</option>
          {[...new Set(rows.map((r) => r.family))].sort().map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select aria-label="Document type" value={type} onChange={(e) => change('type', e.target.value)}>
          <option value="">All types</option>
          {[...new Set(rows.filter((r) => !family || r.family === family).map((r) => r.documentType))]
            .sort()
            .map((x) => (
              <option key={x} value={x}>
                {x.replaceAll('_', ' ')}
              </option>
            ))}
        </select>
        <select aria-label="Collection" value={group} onChange={(e) => change('collection', e.target.value)}>
          <option value="">All collections</option>
          {data?.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.title}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p>Loading library…</p>
      ) : (
        <>
          <p role="status">
            {visible.length} {visible.length === 1 ? 'document' : 'documents'}{' '}
            {group && data.groups.find((g) => g.id === group)?.purpose}
          </p>
          {visible.map((r) => {
            const next = new URLSearchParams(params)
            next.set('doc', r.id)
            next.set('version', r.version)
            return (
              <Link className="lib-row" key={r.id} to={'?' + next}>
                <span>
                  <strong>{r.title}</strong>
                  <small>{[r.author, r.identifier, ...r.tags].filter(Boolean).join(' · ')}</small>
                </span>
                <span>
                  {r.documentType.replaceAll('_', ' ')}
                  <small>{r.status}</small>
                </span>
              </Link>
            )
          })}
          {!visible.length && (
            <p>
              {rows.length
                ? 'Try a different search or clear the filters.'
                : 'Gather sources or ask Pi to propose a library entry.'}
            </p>
          )}
        </>
      )}
    </>
  )
}

export default function LibraryPage() {
  const [params] = useSearchParams()
  useOptionalCurrentUser()
  useSurfaceChat(
    {
      endpoint: 'literature',
      aiContext: { surface: 'literature', summary: 'Document library', surfaceContext: {} },
    },
    0,
  )
  return (
    <AppShell
      brand="Library"
      layout="workspace"
      topbarRight={<NavLinks />}
      rightPaneHasChat
      rightPane={<HarnessChatPane />}
      leftPane={
        <main className="lib-page" key={getCurrentUserId() + '-' + getSessionToken()}>
          <Suspense fallback={<p role="status">Opening paper…</p>}>
            {params.get('view') === 'claims' ? (
              params.get('paper') && params.get('paperVersion')
                ? <PaperReview key={JSON.stringify([params.get('paper'), params.get('paperVersion')])} />
                : <p role="alert">Choose a <Link to="/library">paper and version</Link> to review.</p>
            ) : params.get('view') === 'drafts' ? <PaperDrafts />
              : params.has('doc') ? <Reader key={params.toString()} /> : <Shelf />}
          </Suspense>
        </main>
      }
    />
  )
}
