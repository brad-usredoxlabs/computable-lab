import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DocumentScan } from './DocumentScan'
import { request } from '../shared/api/client'
vi.mock('../shared/api/client', () => ({ request: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
const job = {
  id: 'scan',
  source: 'doc',
  revision: 'rev',
  state: 'completed',
  input: { manual: true, selected: ['protocol', 'instrument', 'formulation'] },
}
function mount() {
  render(
    <MemoryRouter>
      <DocumentScan source="doc" revision="rev" />
    </MemoryRouter>,
  )
}
async function clickScan() {
  const button = screen.getByRole('button', { name: 'Scan document' })
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  fireEvent.click(button)
}
it('queues one scan and confirms notification without navigating away', async () => {
  vi.mocked(request)
    .mockResolvedValueOnce({ jobs: [] })
    .mockResolvedValueOnce({ id: 'scan' })
    .mockResolvedValue({ jobs: [{ ...job, state: 'queued' }] })
  mount()
  await clickScan()
  expect((await screen.findByRole('status')).textContent).toContain(
    'You’ll get a notification when the job is done.',
  )
  expect(screen.getByText('View job').getAttribute('href')).toBe('/workspace?view=Jobs&job=scan')
  expect(request).toHaveBeenCalledWith(
    '/workspace/mine',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ source: 'doc', categories: ['protocol', 'formulation', 'instrument'] }),
    }),
  )
})
it('offers completed results instead of promising a new notification', async () => {
  vi.mocked(request).mockResolvedValue({ jobs: [job] })
  mount()
  expect(await screen.findByText('View results')).toBeTruthy()
  expect(screen.queryByText('Scan document')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})
it('allows retry without promising a notification after a failed submission', async () => {
  vi.mocked(request)
    .mockResolvedValueOnce({ jobs: [{ ...job, revision: 'old' }] })
    .mockRejectedValueOnce(Error('offline'))
  mount()
  await clickScan()
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByText('Scan document').hasAttribute('disabled')).toBe(false)
})
