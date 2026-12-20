/**
 * Identity bootstrap adoption (M3 independent review, finding F1).
 *
 * GET /api/me falls back to an active local user when the browser carries no
 * session token and no stored `cl.currentUserId`, so the shell reports an
 * authenticated session. The client, however, sent no `x-user-id` header at
 * all — every record read/writes 401'd against a UI that claimed reads were
 * available. The provider must adopt the server-resolved identity as the
 * client's active user when (and only when) no identity is in use yet, so the
 * identity the UI reports is the identity requests actually carry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({ listUsers: vi.fn(), getMe: vi.fn() }))
vi.mock('../api/client', () => ({ apiClient: api }))

import { CurrentUserProvider } from './CurrentUserProvider'
import { getCurrentUserId, setCurrentUserId, setSessionToken } from '../api/base'

function Probe() {
  return <span data-testid="probe">{getCurrentUserId() ?? 'none'}</span>
}
const me = (userId: string | null) => ({
  userId,
  ...(userId ? { username: userId.toLowerCase(), displayName: userId, isSystem: false } : {}),
})

beforeEach(() => {
  vi.clearAllMocks()
  setCurrentUserId(null)
  setSessionToken(null)
  api.listUsers.mockResolvedValue([{ recordId: 'USR-SEED', payload: { kind: 'user', displayName: 'Seed' } }])
})
afterEach(cleanup)

describe('CurrentUserProvider — bootstrap adopts the server-resolved identity', () => {
  it('adopts the /me-resolved user when no session and no stored id exist', async () => {
    api.getMe.mockResolvedValue(me('USR-SEED'))
    render(<CurrentUserProvider><Probe /></CurrentUserProvider>)
    await waitFor(() => expect(getCurrentUserId()).toBe('USR-SEED'))
    expect(localStorage.getItem('cl.currentUserId')).toBe('USR-SEED')
  })

  it('never adopts over an existing session token', async () => {
    setSessionToken('tok-existing')
    api.getMe.mockResolvedValue(me('USR-SEED'))
    render(<CurrentUserProvider><Probe /></CurrentUserProvider>)
    await waitFor(() => expect(api.getMe).toHaveBeenCalled())
    expect(getCurrentUserId(), 'the session already carries the identity').toBe(null)
    expect(localStorage.getItem('cl.currentUserId')).toBe(null)
  })

  it('never overwrites a stored local user', async () => {
    setCurrentUserId('USR-KEEP')
    api.getMe.mockResolvedValue(me('USR-SEED'))
    render(<CurrentUserProvider><Probe /></CurrentUserProvider>)
    await waitFor(() => expect(api.getMe).toHaveBeenCalled())
    expect(getCurrentUserId()).toBe('USR-KEEP')
    expect(localStorage.getItem('cl.currentUserId')).toBe('USR-KEEP')
  })

  it('yields to an identity established while the /me request is in flight', async () => {
    // Regression guard for the identity-adoption race (independent review):
    // the adoption guard must be evaluated at resolve time, so a user switch
    // (or a second bootstrap) landing between the /me request and its response
    // always wins over adoption.
    let resolveMe: (v: ReturnType<typeof me>) => void = () => {}
    api.getMe.mockReturnValue(new Promise((resolve) => { resolveMe = resolve }))
    api.listUsers.mockResolvedValue([])
    render(<CurrentUserProvider><Probe /></CurrentUserProvider>)
    await waitFor(() => expect(api.getMe).toHaveBeenCalled())
    setCurrentUserId('USR-CONCURRENT')
    await act(async () => {
      resolveMe(me('USR-SEED'))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(getCurrentUserId(), 'the in-flight identity switch wins over adoption').toBe('USR-CONCURRENT')
    expect(localStorage.getItem('cl.currentUserId')).toBe('USR-CONCURRENT')
  })

  it('does not adopt when /me reports no user', async () => {
    api.getMe.mockResolvedValue(me(null))
    render(<CurrentUserProvider><Probe /></CurrentUserProvider>)
    await waitFor(() => expect(api.getMe).toHaveBeenCalled())
    expect(getCurrentUserId()).toBe(null)
  })
})
