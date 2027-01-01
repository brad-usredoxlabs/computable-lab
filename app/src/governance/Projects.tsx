import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../shared/api/client'
import type { Item, Workspace } from '../../../server/src/governance/WorkspaceTypes'

type Connections = Awaited<ReturnType<typeof apiClient.inquiryLinks>>
function Evidence({ project }: { project: Item }) {
  const [evidence, set] = useState<Connections>()
  const [error, fail] = useState('')
  useEffect(() => {
    let live = true
    apiClient
      .inquiryLinks(project.id, project.sha)
      .then((result) => {
        if (live) set(result)
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
    }
  }, [project.id, project.sha])
  if (error) return <p role="alert">{error}</p>
  if (!evidence) return <p>Checking evidence links…</p>
  const claims = evidence.records.filter((r) => r.kind === 'claim')
  return (
    <>
      {evidence.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {!claims.length && <p>No readable linked claims found.</p>}
      {claims.map((claim) => {
        const links = evidence.links.filter((l) => l.to === claim.id || l.from === claim.id)
        const mixed =
          links.some((l) => l.verb === 'supports') &&
          links.some((l) => ['contradicts', 'refutes'].includes(l.verb))
        return (
          <details key={claim.id} open={mixed}>
            <summary>
              {claim.retracted ? 'Retracted · ' : ''}
              {claim.title} {mixed && <b> · Mixed evidence</b>}
            </summary>
            {links.map((link, i) => {
              const other = evidence.records.find((r) => r.id === (claim.id === link.to ? link.from : link.to))
              return (
                other && (
                  <div className="gov-line" key={i}>
                    <Link to={'/record/' + encodeURIComponent(other.id)}>{other.title}</Link>
                    <small>
                      {link.from} → {link.verb} → {link.to}
                    </small>
                  </div>
                )
              )
            })}
          </details>
        )
      })}
      {!!evidence.sharedOrigins.length && (
        <p>Check shared origins before counting independent evidence. {evidence.sharedOrigins.join(', ')}</p>
      )}
    </>
  )
}

export function Projects({ data }: { data: Workspace }) {
  const studies = data.items.filter((i) => i.kind === 'study')
  const [selected, choose] = useState('')
  const [author, filter] = useState('')
  const project = studies.find((i) => i.id === selected) ?? studies[0]
  if (!project) return <p>No projects visible to your account.</p>
  const rows = data.items.filter((i) => i.kind !== 'study' && i.projects.includes(project.id))
  const authors = [...new Set(rows.map((i) => i.author).filter(Boolean))]
  const names = new Map(data.people.map((u) => [u.id, u.name]))
  const shown = rows.filter((i) => !author || author === i.author)
  return (
    <>
      <div className="gov-row">
        <label>
          Project
          <select
            value={project.id}
            onChange={(e) => {
              choose(e.target.value)
              filter('')
            }}
          >
            {studies.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Recorded creator
          <select value={author} onChange={(e) => filter(e.target.value)}>
            <option value="">All creators</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {names.get(a) ?? a}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p>
        Counts cover visible records with explicit project links. Evidence shows the project’s readable connections
        across creators.
      </p>
      <div className="gov-cards">
        {['experiment', 'run', 'analysis-run'].map((k) => (
          <div key={k}>
            <strong>{shown.filter((i) => i.kind === k).length}</strong>
            {k.replace('-', ' ')}s
          </div>
        ))}
      </div>
      <div className="gov-split">
        <section>
          <h2>Work by investigator</h2>
          {shown.map((i) => (
            <Link key={i.id} className="gov-item" to={'/my-access?id=' + encodeURIComponent(i.id)}>
              {i.name}
              <small>
                {[names.get(i.author) || i.author || 'Unattributed', i.state || i.kind, i.intendedUse]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </Link>
          ))}
          {!shown.length && <p>No linked records in this selection.</p>}
        </section>
        <section>
          <h2>Claims & evidence</h2>
          <Evidence key={project.id} project={project} />
        </section>
      </div>
    </>
  )
}
