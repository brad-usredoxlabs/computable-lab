import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { request } from '../shared/api/client'
import type { Item, Workspace } from '../../../server/src/governance/WorkspaceTypes'

export function useWorkspace(epoch = 0) {
  const [data, setData] = useState<Workspace>()
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    setData(undefined)
    setError('')
    request<Workspace>('/governance')
      .then((d) => {
        if (live) setData(d)
      })
      .catch((e) => {
        if (live) setError(String(e.message))
      })
    return () => {
      live = false
    }
  }, [epoch])
  return { data, error }
}

export function AccessDetails({ item, people }: { item: Item; people: Workspace['people'] }) {
  const names = new Map(people.map((p) => [p.id, p.name]))
  const display = (s: string) => s.replace(/USR-[A-Z0-9_-]+/g, (id) => names.get(id) ?? id)
  return (
    <section>
      <div className="gov-kicker">
        {item.kind} · {item.state || 'No lifecycle state'}
      </div>
      <h2>{item.name}</h2>
      <p>
        {item.id}
        {item.author && ' · Created by ' + display(item.author)}
      </p>
      <div className="gov-line">
        <b>Read</b>
        {item.read.reason}
      </div>
      <div className="gov-line">
        <b>Write</b>
        {item.locked ? 'Content locked by lifecycle' : item.write.reason}
      </div>
      {item.intendedUse && (
        <div className="gov-line">
          <b>Intended use</b>
          {item.intendedUse}
        </div>
      )}
      <details>
        <summary>Other record permissions</summary>
        <p>Record permissions alone do not authorize a lifecycle transition or certify training.</p>
        {(
          [
            ['Operate', item.operate],
            ['Quality review', item.review],
            ['Manage sharing', item.administer],
          ] as const
        ).map(([name, decision]) => (
          <div key={name} className="gov-line">
            <b>
              {name} · {decision.allowed ? 'Yes' : 'No'}
            </b>
            {decision.reason}
          </div>
        ))}
      </details>
      <h3>Who can see this?</h3>
      {item.audience.map((a, i) => (
        <div key={i} className="gov-line">
          {display(a)}
        </div>
      ))}
      <p>Group and project grants include their members. Lifecycle and qualification checks still apply.</p>
      <Link to={'/record/' + encodeURIComponent(item.id)}>Open record →</Link>
    </section>
  )
}

export function Access({ data }: { data: Workspace }) {
  const [params, set] = useSearchParams()
  const [search, filter] = useState('')
  const [kind, choose] = useState(params.get('kind') ?? '')
  const [filterMode, mode] = useState(params.get('filter') ?? '')
  const [limit, more] = useState(30)
  const id = params.get('id')
  const items = data.items.filter(
    (i) =>
      (!kind || kind === i.kind) &&
      [i.name, i.id, i.author].join(' ').toLowerCase().includes(search.toLowerCase()),
  )
  const item = id ? data.items.find((i) => i.id === id) : items[0]
  return (
    <>
      <p>
        {data.user.name} · {data.verified ? 'Signed in' : 'Local identity'} ·{' '}
        {data.roles.join(', ') || 'No assigned lifecycle roles'}
      </p>
      <details>
        <summary>My training and competency records</summary>
        {!data.person ? <p>No personnel profile linked to this account.</p> : <Training data={data} personal />}
      </details>
      <div className="gov-split">
        <section>
          <div className="gov-row">
            <input
              type="search"
              aria-label="Search records"
              placeholder="Search records or creator"
              value={search}
              onChange={(e) => {
                filter(e.target.value)
                set({})
              }}
            />
            <select
              aria-label="Record kind"
              value={kind}
              onChange={(e) => {
                choose(e.target.value)
                set({})
              }}
            >
              <option value="">All kinds</option>
              {[...new Set(data.items.map((i) => i.kind))].sort().map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select
              aria-label="View"
              value={filterMode}
              onChange={(e) => {
                mode(e.target.value)
                set({})
              }}
            >
              <option value="">All readable</option>
              <option value="mine">Created by me</option>
              <option value="open">No access policy</option>
              <option value="review">In review</option>
            </select>
          </div>
          <p>{items.length} readable records in the governance catalog</p>
          {items.slice(0, limit).map((i) => (
            <button
              className="gov-item"
              aria-pressed={item?.id === i.id}
              key={i.id}
              onClick={() => set({ id: i.id })}
            >
              <b>{i.name}</b>
              <small>
                {i.kind} · {i.locked ? 'Locked' : i.write.allowed ? 'Write access' : 'Read only'} · {i.read.reason}
              </small>
            </button>
          ))}
          {items.length > limit && <button onClick={() => more(limit + 30)}>Show more</button>}
        </section>
        {item ? (
          <AccessDetails item={item} people={data.people} />
        ) : (
          <p>{id ? 'Record unavailable in this catalog.' : 'No records match.'}</p>
        )}
      </div>
    </>
  )
}

export function Overview({ data }: { data: Workspace }) {
  const studies = data.items.filter((i) => i.kind === 'study')
  const docs = data.items.filter((i) => i.kind === 'controlled-document')
  const review = docs.filter((i) => i.state === 'in_review')
  const counts = [
    [studies.length, 'Projects', '/governance/projects'],
    [docs.length, 'Documents', '/my-access?kind=controlled-document'],
    [review.length, 'In review', '/my-access?filter=review'],
  ] as const
  return (
    <>
      <p>{data.user.name} · Counts include only records you can read.</p>
      <div className="gov-cards">
        {counts.map(([n, l, to]) => (
          <Link key={l} to={to}>
            <strong>{n}</strong>
            {l}
          </Link>
        ))}
      </div>
      <div className="gov-split">
        <section>
          <div className="gov-kicker">Active lab baseline</div>
          <h2>{data.bundles.find((b) => b.id === data.bundle)?.label ?? 'Unknown bundle'}</h2>
          <p>Local rules may add requirements for a project or intended use.</p>
          <Link to="/governance/controls">Compare controls →</Link>
          <h3>Documents awaiting review</h3>
          {!review.length && <p>No visible documents in review.</p>}
          {review.map((i) => (
            <Link className="gov-line" key={i.id} to={'/record/' + encodeURIComponent(i.id)}>
              {i.name} →
            </Link>
          ))}
        </section>
        <section>
          <h2>Access review</h2>
          <p>Records without an access policy are open under the legacy access model.</p>
          <strong>
            {data.items.filter((i) => i.read.reason.startsWith('No access policy')).length} without a policy
          </strong>
          <div className="gov-line">
            <Link to="/my-access?filter=open">Inspect open records →</Link>
          </div>
          <Link to="/governance/policies">Open policy studio →</Link>
        </section>
      </div>
    </>
  )
}

export function Training({ data, personal = false }: { data: Workspace; personal?: boolean }) {
  const [dueOnly, toggle] = useState(false)
  const now = Date.now()
  const rows = data.items
    .filter(
      (i) =>
        ['training-record', 'competency-authorization', 'calibration-record'].includes(i.kind) &&
        (!personal || i.person === data.person) &&
        (!dueOnly || Date.parse(i.due) <= now + 30 * 86400000),
    )
    .sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
  return (
    <section>
      <p>
        Recorded dates and outcomes only. A newer qualification can supersede an older one. Run readiness is
        checked separately.
      </p>
      <label>
        <input type="checkbox" checked={dueOnly} onChange={(e) => toggle(e.target.checked)} /> Expired or due
        within 30 days
      </label>
      {!rows.length && <p>No matching records visible.</p>}
      {rows.map((i) => (
        <div className="gov-line" key={i.id}>
          <div>
            <Link to={'/my-access?id=' + encodeURIComponent(i.id)}>{i.name}</Link>
            <small>
              {[i.kind, i.person, i.outcome, i.state !== i.outcome ? i.state : ''].filter(Boolean).join(' · ')}
            </small>
          </div>
          <span>
            {i.due ? (Date.parse(i.due) < now ? 'Past date · ' : 'Due · ') + i.due.slice(0, 10) : 'No due date'}
          </span>
        </div>
      ))}
    </section>
  )
}
