import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { request } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'

import './paper.css'

type Draft = { id: string; route: string; title: string; findings: number; paper?: string; paperVersion?: string }

function draftLink(draft: Draft) {
  if (!draft.paper || !draft.paperVersion) return draft.route
  const owner = new URL(draft.route, window.location.origin)
  if (owner.pathname !== '/literature/paper-intake') return draft.route
  owner.searchParams.set('view', 'claims')
  owner.searchParams.set('paper', draft.paper)
  owner.searchParams.set('paperVersion', draft.paperVersion)
  return '/library' + owner.search + owner.hash
}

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
        <Link to="/library">Choose another paper</Link>
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !drafts ? (
        <p role="status">Loading paper drafts…</p>
      ) : drafts.length ? (
        <ul>
          {drafts.map((draft) => (
            <li key={draft.id}>
              <Link to={draftLink(draft)}>{draft.title}</Link>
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
