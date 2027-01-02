import { useEffect, useState } from 'react'
import { API_BASE, getSessionToken } from '../../shared/api/base'

type Setup = { needed: boolean; candidates?: { id: string; name: string }[] }

export function LabAdminSetup() {
  const session = getSessionToken()
  const [state, setState] = useState<Setup>()
  const [userId, select] = useState('')
  const [busy, lock] = useState(false)
  const [error, report] = useState('')
  const [assigned, done] = useState('')
  const url = API_BASE + '/auth/lab-setup'
  useEffect(() => {
    if (!session) return
    const controller = new AbortController()
    fetch(url, { headers: { 'x-cl-session': session }, signal: controller.signal })
      .then(async r => {
        if (r.ok) setState(await r.json())
        else if (r.status !== 401) report('Could not check lab administrator setup. Reload Settings to retry.')
      })
      .catch(() => {
        if (!controller.signal.aborted) report('Could not check lab administrator setup. Reload Settings to retry.')
      })
    return () => controller.abort()
  }, [session, url])

  async function assign() {
    if (!session || !userId || busy) return
    lock(true)
    report('')
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cl-session': session },
        body: JSON.stringify({ userId }),
      })
      if (!response.ok || !(await response.json()).success) throw Error()
      done(userId)
    } catch {
      report('Could not assign the administrator. Reload Settings to check current access.')
    } finally {
      lock(false)
    }
  }

  if (assigned) return <p role="status">Lab administrator assigned. Sign in as {assigned} to finish setup.</p>
  if (!state?.needed) return error ? <p role="alert">{error}</p> : null
  return (
    <section aria-label="Lab administrator setup">
      <h2>Choose the first lab administrator</h2>
      {!state.candidates ? (
        <p>Ask the server operator to sign in as local-admin and open Settings to assign a lab administrator.</p>
      ) : !state.candidates.length ? (
        <p>Create a personal user account and set its password, then return here as local-admin.</p>
      ) : (
        <>
          <p>This account will manage lab-wide permissions and connectors. CL records the grant in Git.</p>
          <label>
            Lab administrator{' '}
            <select value={userId} onChange={e => select(e.target.value)} disabled={busy}>
              <option value="">Choose an account</option>
              {state.candidates.map(c => <option key={c.id} value={c.id}>{c.name} ({c.id})</option>)}
            </select>
          </label>{' '}
          <button type="button" onClick={assign} disabled={!userId || busy}>Assign lab administrator</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
