import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { JobOutput } from './JobOutput'
import { request } from '../shared/api/client'
vi.mock('../shared/api/client', () => ({ request: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})
it('loads diagnostics only when opened, follows output and copies the complete trace', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  vi.mocked(request)
    .mockResolvedValueOnce({ text: 'First', active: true, frames: [] })
    .mockResolvedValueOnce({ text: ' Last', active: false, frames: [] })
  render(<JobOutput id="job-a" state="running" />)
  expect(request).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Model diagnostics'))
  await screen.findByText('First')
  await screen.findByText('First Last', {}, { timeout: 3500 })
  expect(request).toHaveBeenLastCalledWith(
    '/workspace/jobs/job-a/diagnostics?offset=5&frames=0',
    expect.objectContaining({ cache: 'no-store' }),
  )
  await act(async () => screen.getByText('Copy output').click())
  expect(writeText).toHaveBeenCalledWith('First Last')
  fireEvent.click(screen.getByText('Model diagnostics'))
  await waitFor(() => expect(screen.queryByText('First Last')).toBeNull())
})
