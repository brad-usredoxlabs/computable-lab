import { useState } from 'react'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import { request } from '../../shared/api/client'
import { setSessionToken } from '../../shared/api/base'

export function ReviewLogin({ onVerified }: { onVerified: () => void }) {
  const identity = useOptionalCurrentUser()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="review-login" onSubmit={async event => {
    event.preventDefault()
    if (busy || !identity?.currentUserId) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const session = await request<{ userId: string; token: string }>('/auth/login', {
        method: 'POST', body: JSON.stringify({ username: String(data.get('username')).trim(), password: data.get('password') })
      })
      if (session.userId !== identity.currentUserId || !session.token) {
        setError('Sign in as the current user to keep this draft in the same account.')
        return
      }
      setSessionToken(session.token)
      onVerified()
    } catch {
      setError('Sign-in failed. Check your credentials and try again.')
    } finally {
      form.reset()
      setBusy(false)
    }
  }}>
    <strong>Sign in to save your draft</strong>
    <p>This lab requires a verified login. Your changes are still here.</p>
    <label>Username <input required name="username" autoComplete="username" defaultValue={identity?.currentUser?.username ?? ''} /></label>
    <label>Password <input required type="password" name="password" autoComplete="current-password" /></label>
    <button disabled={busy || !identity?.currentUserId}>{busy ? 'Signing in…' : 'Sign in and save'}</button>
    {!identity?.currentUserId && <p>Choose your lab account in the user menu before signing in.</p>}
    {error && <p role="alert">{error}</p>}
  </form>
}
