/**
 * CurrentUserProvider — local-first identity context.
 *
 * Loads the active user (resolved by the backend from the `x-user-id` header)
 * plus the list of selectable users. Selecting a user persists the choice and
 * does a full page reload: records are filtered server-side per user, so a
 * reload is the simplest correct way to drop every cached list/detail and
 * re-fetch as the new user.
 *
 * NOTE: this is a convenience switcher, NOT authentication — the server trusts
 * the header. Do not expose on an untrusted network.
 */

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { apiClient, type MeResponse, type UserSummary } from '../api/client'
import { getCurrentUserId, getSessionToken, setCurrentUserId } from '../api/base'

interface CurrentUserContextValue {
  loading: boolean
  users: UserSummary[]
  /** Backend-resolved active user id (USR-* or null when unknown). */
  currentUserId: string | null
  currentUser: UserSummary | null
  isSystem: boolean
  groups: MeResponse['groups']
  setCurrentUser: (id: string | null) => void
  reload: () => void
}

const CurrentUserContext = createContext<CurrentUserContextValue | null>(null)

export function CurrentUserProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [users, setUsers] = useState<UserSummary[]>([])
  const [me, setMe] = useState<MeResponse | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    Promise.all([
      apiClient.listUsers().catch(() => [] as UserSummary[]),
      apiClient.getMe().catch(() => null),
    ])
      .then(([u, m]) => {
        if (cancelled) return
        setUsers(u)
        setMe(m)
        // Bootstrap adoption (M3 independent review F1): with no session token
        // and no stored local user, /api/me falls back to an active local user
        // and the shell reports that identity, while requests carried no
        // x-user-id and record reads 401'd. Adopt the server-resolved identity
        // as the client's active user so the identity the UI reports is the
        // identity requests actually carry (reads and writes).
        // The guard is re-read at resolve time (not at request time) so an
        // identity established while /me was in flight — a user switch, or a
        // second bootstrap — always wins: adoption only fills the empty slot.
        if (m && m.userId != null && !getCurrentUserId() && !getSessionToken()) setCurrentUserId(m.userId)
        // Stale/invalid selected user recovery: when the backend can't resolve
        // the stored `x-user-id` to an active local user (e.g. the user record
        // was deleted/reset), `/me` returns `userId: null`. Clear the stored id
        // and reload so every record API falls back to the local admin instead
        // of 401ing ("A valid local user is required") on every request.
        if (m && m.userId == null && getCurrentUserId() != null) {
          setCurrentUserId(null)
          window.location.reload()
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const setCurrentUser = useCallback(async (id: string | null) => {
    setCurrentUserId(id)
    // Identity precedence: a live session token is STRONGER than x-user-id —
    // the server resolves the session user over the header. A local-first
    // user switch while logged in can therefore only take effect once the
    // old session is revoked; without this the selection silently no-ops and
    // every request keeps acting as the logged-in user. Revoking is also the
    // honest posture: you must not "become" another user while still holding
    // someone else's authenticated session. Re-login restores the strong path.
    try {
      await apiClient.logout()
    } catch {
      // best-effort revoke; the local token is cleared regardless
    }
    // Hard-navigate to the homescreen (not just reload): the current URL may
    // point at a project the new user can't access, and the open-tab session
    // is per-user (it re-reads under the new user's scoped key). A full load to
    // '/' drops all in-memory state and lands on the home/Welcome screen, where
    // the new user sees only their own studies (and their own tab session).
    window.location.assign('/')
  }, [])

  const value: CurrentUserContextValue = {
    loading,
    users,
    currentUserId: me?.userId ?? null,
    currentUser: me?.user ?? null,
    isSystem: me?.isSystem ?? true,
    groups: me?.groups ?? [],
    setCurrentUser,
    reload: () => window.location.reload(),
  }

  return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>
}

export function useCurrentUser(): CurrentUserContextValue {
  const ctx = useContext(CurrentUserContext)
  if (!ctx) throw new Error('useCurrentUser must be used within a CurrentUserProvider')
  return ctx
}

/**
 * Like {@link useCurrentUser} but returns null outside a provider instead of
 * throwing — for components (e.g. UserSwitcher) that may render in trees or
 * tests where the provider isn't mounted, so they can degrade gracefully.
 */
export function useOptionalCurrentUser(): CurrentUserContextValue | null {
  return useContext(CurrentUserContext)
}
