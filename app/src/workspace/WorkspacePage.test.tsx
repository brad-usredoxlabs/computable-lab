import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import WorkspacePage from './WorkspacePage'
import { request } from '../shared/api/client'
vi.mock('../shared/api/client', () => ({ request: vi.fn() }))
vi.mock('../shared/shell/AppShell', () => ({
  AppShell: ({ leftPane }: { leftPane: React.ReactNode }) => leftPane,
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('queues selected categories, controls the job and acknowledges only the loaded notifications', async () => {
  const data = {
    jobs: [{ id: 'job', state: 'running', title: 'Document', source: 'doc', input: {}, progress: 1 }],
    intake: [],
    documents: [{ recordId: 'doc', title: 'Document' }],
    owned: [],
    notices: [],
    unread: 1,
    latestNotice: 8,
  }
  vi.mocked(request).mockImplementation(async (path) =>
    path === '/workspace' ? data : { id: path.endsWith('/mine') ? 'job' : undefined },
  )
  render(
    <MemoryRouter initialEntries={['/workspace?view=Mine&source=doc']}>
      <WorkspacePage />
    </MemoryRouter>,
  )
  fireEvent.click(await screen.findByLabelText('instrument'))
  fireEvent.click(screen.getByText('Queue mining'))
  const posted = (path: string, body: unknown) =>
    expect(request).toHaveBeenCalledWith(
      '/workspace/' + path,
      expect.objectContaining({ method: 'POST', body: JSON.stringify(body) }),
    )
  posted('mine', { source: 'doc', categories: ['protocol', 'formulation', 'material'] })
  fireEvent.click(await screen.findByText('pause'))
  posted('jobs/job', { command: 'pause' })
  fireEvent.click(screen.getByText('Notifications'))
  const read = await screen.findByText('Mark all read')
  await waitFor(() => expect(read.hasAttribute('disabled')).toBe(false))
  fireEvent.click(read)
  posted('read', { through: 8 })
})
