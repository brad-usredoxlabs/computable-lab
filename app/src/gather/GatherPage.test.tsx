import { it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Composer, parseSources } from './GatherPage'
import { request } from '../shared/api/client'
import { enqueue } from '../ingestion/documentTransfers'
vi.mock('../agent/HarnessChatPane', () => ({}))
vi.mock('../agent/useSurfaceChat', () => ({}))
vi.mock('../shared/shell', () => ({}))
vi.mock('../ingestion/documentTransfers', () => ({
  enqueue: vi.fn(),
  randomId: () => crypto.randomUUID(),
  useTransfers: () => [],
}))
vi.mock('../shared/api/client', () => ({ request: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
it('separates the research purpose from URLs, DOI, PMID and pasted files', () => {
  expect(
    parseSources('Save this\nhttps://doi.org/10.1234/name\nPMID: 1234\nhttps://example.org').sources.map(
      (i) => i.kind,
    ),
  ).toEqual(['doi', 'pmid', 'url'])
  expect(parseSources('>example\nACGT').sources[0]?.file?.name).toBe('sequence.fasta')
})
it('sends a file and URL once and keeps the original file after clearing the picker', async () => {
  let body: any
  vi.mocked(request).mockImplementation(async (_path, init) => {
    if (init?.method === 'POST') {
      body = JSON.parse(String(init.body))
      return { id: body.id }
    }
    return { batches: [] }
  })
  const { container } = render(
    <MemoryRouter>
      <Composer />
    </MemoryRouter>,
  )
  const f = new File(['example'], 'example.txt')
  fireEvent.change(screen.getByLabelText('Gather sources'), {
    target: { value: 'My question\nhttps://example.org/file.pdf' },
  })
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [f] } })
  fireEvent.click(screen.getByRole('button', { name: 'Gather 2' }))
  await waitFor(() => expect(enqueue).toHaveBeenCalledOnce())
  expect(body.purpose).toBe('My question')
  expect(body.items.map((i: any) => i.kind)).toEqual(['file', 'url'])
  expect(enqueue).toHaveBeenCalledWith([f], 'automatic', [body.items[0].id])
})
it('searches directly from the composer and keeps the same Search button after selection', async () => {
  vi.mocked(request).mockImplementation(async (path) => {
    if (path === '/gather') return { batches: [] }
    return {
      rows: [{ title: 'Example paper', pmid: '123', providers: ['Crossref', 'OpenAlex'] }],
      hint: { providers: [{ name: 'Google Scholar', state: 'unconfigured' }] },
    }
  })
  render(
    <MemoryRouter>
      <Composer />
    </MemoryRouter>,
  )
  const box = screen.getByLabelText('Gather sources')
  const search = screen.getByRole('button', { name: 'Search' })
  fireEvent.change(box, { target: { value: 'example topic\nhttps://example.org' } })

  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(search)
  fireEvent.click(await screen.findByLabelText(/Example paper/))
  expect(screen.getByRole('link', { name: /Open in Google Scholar/ }).getAttribute('href')).toBe(
    'https://scholar.google.com/scholar?q=example+topic',
  )
  expect(JSON.parse(String(vi.mocked(request).mock.calls[1]?.[1]?.body)).query).toBe(
    'SEARCH sources FOR "example topic" LIMIT 20;',
  )
  expect(screen.getByRole('button', { name: 'Search' })).toBe(search)
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(screen.getByRole('button', { name: 'Gather 2' })).toBeTruthy()
  fireEvent.change(box, { target: { value: 'new topic' } })
  expect(screen.queryByRole('checkbox', { name: /Example paper/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Gather 1' })).toBeTruthy()
})

it('sends a temporary PDF link to the existing upload without creating a new Gather source', async () => {
  const prompt = vi.spyOn(window, 'prompt').mockReturnValue('https://cdn.example/main.pdf?token=temporary')
  const item = {
    id: '0123456789abcdef',
    name: 'Study',
    recordId: 'PSR-example',
    state: 'abstract-only',
    kind: 'url',
    value: 'https://example.org/article',
  }
  vi.mocked(request).mockImplementation(async () => ({
    batches: [{ id: 'batch', purpose: 'Example', created: 1, items: [item] }],
  }))
  try {
    render(
      <MemoryRouter initialEntries={['/gather?doc=PSR-example']}>
        <Composer />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByText('Paste PDF link'))
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/documents/uploads',
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-upload-id': item.id }),
          body: JSON.stringify({ pdfUrl: 'https://cdn.example/main.pdf?token=temporary' }),
        }),
      ),
    )
  } finally {
    prompt.mockRestore()
  }
})
