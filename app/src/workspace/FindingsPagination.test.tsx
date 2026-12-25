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

const finding = (text: string) => ({ category: 'budget', text, page: 1 })
const job = (id: string) => ({
  id,
  state: 'completed',
  kind: 'discovery',
  title: id === 'job-1' ? 'Quarterly expense review' : 'Office relocation notice',
  source: 'doc-' + id,
  input: {},
  progress: 1,
  attempts: 1,
  stage: 'Done',
  updated: 1,
})
const workspace = (...ids: string[]) => ({
  jobs: ids.map(job),
  observed: [],
  intake: [],
  documents: [],
  owned: [],
  notices: [],
  unread: 0,
  latestNotice: null,
})
const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={['/workspace?view=Jobs&job=' + path]}>
      <WorkspacePage />
    </MemoryRouter>,
  )

it('fetches the first page without params and later pages with server offsets only', async () => {
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return {
        revision: 'rev-a',
        total: 250,
        nextOffset: 100,
        findings: [finding('Q3 budget reconciliation memo')],
      }
    if (path === '/workspace/jobs/job-1?offset=100&limit=100')
      return { revision: 'rev-a', total: 250, nextOffset: null, findings: [finding('Vendor ledger summary')] }
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Q3 budget reconciliation memo')
  expect(request).toHaveBeenCalledWith('/workspace/jobs/job-1')
  expect(screen.getByText('Provisional · showing 1–1 of 250 source passages')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Next findings page'))
  expect(request).toHaveBeenCalledWith('/workspace/jobs/job-1?offset=100&limit=100')
  await screen.findByText('Vendor ledger summary')
  expect(screen.queryByText('Q3 budget reconciliation memo')).toBeNull()
  expect(screen.getByText('Provisional · showing 101–101 of 250 source passages')).toBeTruthy()
  // Legacy first request never gains query params.
  expect(request).toHaveBeenCalledTimes(3)
  // Next is disabled once the server says there is no next offset.
  expect((screen.getByLabelText('Next findings page') as HTMLButtonElement).disabled).toBe(true)
  // Previous returns to the earlier page.
  fireEvent.click(screen.getByLabelText('Previous findings page'))
  await screen.findByText('Q3 budget reconciliation memo')
  expect((screen.getByLabelText('Previous findings page') as HTMLButtonElement).disabled).toBe(true)
  expect(request).toHaveBeenCalledTimes(4)
})

it('renders legacy responses with a count only and no pager', async () => {
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return { revision: 'rev-old', findings: [finding('Office supplies invoice')] }
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Office supplies invoice')
  expect(screen.getByText('Provisional · 1 source passages')).toBeTruthy()
  expect(screen.queryByLabelText('Findings pages')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps the current page visible on a page failure and recovers via retry', async () => {
  let attempts = 0
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return {
        revision: 'rev-a',
        total: 250,
        nextOffset: 100,
        findings: [finding('Q3 budget reconciliation memo')],
      }
    if (path === '/workspace/jobs/job-1?offset=100&limit=100') {
      attempts++
      if (attempts === 1) throw new Error('network down')
      return { revision: 'rev-a', total: 250, nextOffset: null, findings: [finding('Vendor ledger summary')] }
    }
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Q3 budget reconciliation memo')
  fireEvent.click(screen.getByLabelText('Next findings page'))
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Could not load that page')
  expect(screen.getByText('Q3 budget reconciliation memo')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Retry findings page'))
  await screen.findByText('Vendor ledger summary')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(request).toHaveBeenCalledWith('/workspace/jobs/job-1?offset=100&limit=100')
})

it('does not render a page whose fetch resolves after the component unmounts', async () => {
  let release: (v: unknown) => void = () => {}
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return {
        revision: 'rev-a',
        total: 250,
        nextOffset: 100,
        findings: [finding('Q3 budget reconciliation memo')],
      }
    if (path === '/workspace/jobs/job-1?offset=100&limit=100')
      return new Promise((resolve) => (release = resolve))
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Q3 budget reconciliation memo')
  fireEvent.click(screen.getByLabelText('Next findings page'))
  // Collapse the job (unmounts Findings) while the page fetch is pending.
  fireEvent.click(screen.getByText('Close details'))
  release({ revision: 'rev-a', total: 250, nextOffset: null, findings: [finding('Stale page')] })
  await waitFor(() => expect(screen.queryByText('Q3 budget reconciliation memo')).toBeNull())
  expect(screen.queryByText('Stale page')).toBeNull()
})

it('shows a loading state while a page is in flight and disables navigation', async () => {
  let release: (v: unknown) => void = () => {}
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return {
        revision: 'rev-a',
        total: 250,
        nextOffset: 100,
        findings: [finding('Q3 budget reconciliation memo')],
      }
    if (path === '/workspace/jobs/job-1?offset=100&limit=100')
      return new Promise((resolve) => (release = resolve))
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Q3 budget reconciliation memo')
  fireEvent.click(screen.getByLabelText('Next findings page'))
  expect(await screen.findByText('Loading findings page…')).toBeTruthy()
  expect((screen.getByLabelText('Previous findings page') as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByLabelText('Next findings page') as HTMLButtonElement).disabled).toBe(true)
  release({ revision: 'rev-a', total: 250, nextOffset: null, findings: [finding('Vendor ledger summary')] })
  await screen.findByText('Vendor ledger summary')
  expect(screen.queryByText('Loading findings page…')).toBeNull()
})

it('discards in-flight responses when the job switches', async () => {
  const deferred: Record<string, (v: unknown) => void> = {}
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1', 'job-2')
    if (path === '/workspace/jobs/job-1')
      return {
        revision: 'rev-1',
        total: 250,
        nextOffset: 100,
        findings: [finding('Q3 budget reconciliation memo')],
      }
    if (path === '/workspace/jobs/job-1?offset=100&limit=100')
      return new Promise((resolve) => (deferred.job1 = resolve))
    if (path === '/workspace/jobs/job-2')
      return { revision: 'rev-2', findings: [finding('Facilities checklist excerpt')] }
    throw new Error('unexpected ' + path)
  })
  open('job-1')
  await screen.findByText('Q3 budget reconciliation memo')
  fireEvent.click(screen.getByLabelText('Next findings page'))
  // Switch to the other job while the page fetch is pending.
  fireEvent.click(screen.getByText('Review findings'))
  await screen.findByText('Facilities checklist excerpt')
  // Resolve the stale job-1 fetch late; it must not render anywhere.
  deferred.job1({
    revision: 'rev-1',
    total: 250,
    nextOffset: null,
    findings: [finding('Stale late passage')],
  })
  await new Promise((r) => setTimeout(r, 0))
  expect(screen.queryByText('Stale late passage')).toBeNull()
  expect(screen.getByText('Facilities checklist excerpt')).toBeTruthy()
})
it('visits the third page correctly after navigating back and forward', async () => {
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    const offset = Number(new URL(String(path), 'https://example.invalid').searchParams.get('offset'))
    return {
      revision: 'v1',
      total: 201,
      nextOffset: offset < 200 ? offset + 100 : null,
      findings: [finding('Excerpt ' + offset)],
    }
  })
  open('job-1')
  await screen.findByText('Excerpt 0')
  for (const [direction, n] of [
    ['Next', 100],
    ['Previous', 0],
    ['Next', 100],
    ['Next', 200],
  ]) {
    fireEvent.click(screen.getByLabelText(direction + ' findings page'))
    await screen.findByText('Excerpt ' + n)
  }
})
it('hides prior passages when access is revoked during navigation', async () => {
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/workspace') return workspace('job-1')
    if (path === '/workspace/jobs/job-1')
      return { revision: 'v1', total: 101, nextOffset: 100, findings: [finding('Private excerpt')] }
    throw Object.assign(new Error('Source unavailable'), { status: 409 })
  })
  open('job-1')
  await screen.findByText('Private excerpt')
  fireEvent.click(screen.getByLabelText('Next findings page'))
  await screen.findByRole('alert')
  expect(screen.queryByText('Private excerpt')).toBeNull()
})
