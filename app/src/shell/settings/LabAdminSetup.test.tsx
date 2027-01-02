import { it, expect, vi, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LabAdminSetup } from './LabAdminSetup'

vi.mock('../../shared/api/base', () => ({ API_BASE: '/api', getSessionToken: () => 'session' }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('requires an explicit selection and submits just the selected identity', async () => {
  const api = vi.fn()
    .mockResolvedValueOnce(Response.json({ needed: true, candidates: [{ id: 'USR-A', name: 'Alice' }] }))
    .mockResolvedValueOnce(Response.json({ success: true }))
  vi.stubGlobal('fetch', api)
  render(<LabAdminSetup />)
  const button = await screen.findByRole('button')
  expect(button.hasAttribute('disabled')).toBe(true)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'USR-A' } })
  fireEvent.click(button)
  await screen.findByText(/Sign in as USR-A/)
  expect(api).toHaveBeenLastCalledWith('/api/auth/lab-setup', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ userId: 'USR-A' }),
  }))
})

it('gives non-operators guidance without promotion controls', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ needed: true }))
  render(<LabAdminSetup />)
  await waitFor(() => expect(screen.getByText(/Ask the server operator/)).toBeTruthy())
  expect(screen.queryByRole('button')).toBeNull()
})
