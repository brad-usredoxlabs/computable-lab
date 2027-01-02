import { it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { GoogleMailSection } from './GoogleMailSection'
vi.mock('../../shared/api/base', () => ({ API_BASE: '/api', getSessionToken: () => 'session' }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('lets the designated receiver accept a specific version without mailbox management controls', async () => {
  const calls: unknown[] = []
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const action = JSON.parse(String(init.body))
    calls.push(action)
    return {
      ok: true,
      json: async () => ({
        connected: true,
        version: 'v1',
        user: 'USR-a',
        manager: false,
        mine: [{ from: 'vendor@example.test', project: 'STU-one' }],
      }),
    }
  })
  render(<GoogleMailSection />)
  fireEvent.click(screen.getByText(/Google Mail/))
  fireEvent.click(await screen.findByText('Accept custody'))
  expect(screen.queryByText('Disconnect')).toBeNull()
  await waitFor(() => expect(calls).toContainEqual({ action: 'accept', data: 'v1' }))
})

it('shows one disconnect button to the manager before custody and requires confirmation', async () => {
  const calls: string[] = []
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
  vi.stubGlobal('confirm', confirm)
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).action)
    return Response.json({
      connected: !calls.includes('disconnect'), manager: true, mine: [], mailbox: 'gather@example.org',
      user: 'USR-A', actor: 'USR-A', approved: [], accepted: false,
    })
  })
  render(<GoogleMailSection />)
  fireEvent.click(screen.getByText(/Google Mail/))
  const button = await screen.findByRole('button', { name: 'Disconnect' })
  fireEvent.click(button)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('gather@example.org'))
  expect(calls).toEqual(['settings'])
  fireEvent.click(button)
  await waitFor(() => expect(screen.queryByText('Disconnect')).toBeNull())
  expect(calls).toEqual(['settings', 'disconnect', 'settings'])
})
