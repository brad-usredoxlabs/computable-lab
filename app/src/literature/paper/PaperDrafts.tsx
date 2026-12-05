import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { request } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'

import './paper.css'

type Draft = { id: string; route: string; title: string; findings: number }

export default function PaperDrafts() {
  const identity = useOptionalCurrentUser()
  return <DraftList key={identity?.currentUserId ?? getCurrentUserId()} />
}

function DraftList() {
  const [drafts, setDrafts] = useState<Draft[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void request<{ drafts: Draft[] }>('/agent/paper-drafts').then(
      (result) => {
        if (active) setDrafts(result.drafts)
      },
      (e) => {
        if (active) setError(e.message)
      },
    )
    return () => {
      active = false
    }
  }, [])
  return (
    <section className="paper-reader paper-workspace paper-drafts" aria-label="Open paper drafts">
      <header className="paper-header">
        <h2>Open paper drafts</h2>
        <Link to="/literature/paper-intake">Open Paper Intake</Link>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !drafts ? (
        <p role="status">Loading paper drafts…</p>
      ) : drafts.length ? (
        <ul>
          {drafts.map((draft) => (
            <li key={draft.id}>
              <Link to={draft.route}>{draft.title}</Link>
              <span>{draft.findings} {draft.findings === 1 ? 'finding' : 'findings'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>You have no open paper drafts.</p>
      )}
    </section>
  )
}
