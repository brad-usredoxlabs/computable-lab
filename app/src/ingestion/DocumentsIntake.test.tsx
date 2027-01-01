// Exercise the standalone Documents view with its application-owned transfer queue.
// Only the network boundary and the destination reader are simulated.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const listKindMock = vi.fn()
const searchMock = vi.fn()
const ingestMock = vi.fn()
const uploadMock = vi.fn()
const libraryMock = vi.fn()
vi.mock('./DocumentReader', () => ({
  DocumentReader: ({ id }: { id: string }) => <div data-testid="reader">{id}</div>,
}))
const planMock = vi.fn()
const projectMock = vi.fn()
const threadMock = vi.fn()
vi.mock('../shared/api/aiThreadClient', async importOriginal => ({
  ...await importOriginal<typeof import('../shared/api/aiThreadClient')>(),
  getThread: (...args: unknown[]) => threadMock(...args),
}))
vi.mock('../shared/api/client', () => ({
  request: (path: string, ...args: unknown[]) => {
    if (path === '/documents/library') return libraryMock()
    if (path.startsWith('/documents/search-results/')) return ingestMock(path,...args)
    if (path === '/documents/uploads') return uploadMock(...args)
    return planMock(path, ...args)
  },
  apiClient: {
    getRecord: (...args: unknown[]) => projectMock(...args),
    uploadGraphLemurVendorPdf: (...args: unknown[]) => uploadMock(...args),
    listRecordsByKind: (...args: unknown[]) => listKindMock(...args),
    searchGraphLemurVendorPdfs: (...args: unknown[]) => searchMock(...args),
    ingestGraphLemurVendorPdf: (...args: unknown[]) => ingestMock(...args),
  },
}))

import { ThemeProvider } from '../shared/shell'
import { OpenTabsProvider } from '../shared/shell/OpenTabsContext'
import { VendorPdfWorkflowTab } from './VendorPdfWorkflowTab'

beforeEach(() => {
  listKindMock.mockReset()
  searchMock.mockReset()
  ingestMock.mockReset()
  uploadMock.mockReset().mockResolvedValue({})
  libraryMock.mockReset().mockResolvedValue({ records: [], jobs: [] })
  planMock.mockReset()
  projectMock.mockReset()
  threadMock.mockReset()
  listKindMock.mockResolvedValue({ records: [] })
})

afterEach(() => cleanup())

function renderEntry() {
  return render(
    <MemoryRouter initialEntries={['/ingestion/vendor-pdf']}>
      <Routes>
        <Route
          path="/ingestion/vendor-pdf"
          element={
            <ThemeProvider>
              <OpenTabsProvider>
                <VendorPdfWorkflowTab />
              </OpenTabsProvider>
            </ThemeProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

/** Drop synthetic files onto the Documents-page upload zone. */
function dropFiles(zone: HTMLElement, files: unknown[]) {
  fireEvent.drop(zone, { dataTransfer: { files } })
}

describe('Documents entry: manual file intake (/ingestion/vendor-pdf)', () => {
  const file = (name: string) => new File(['manual'], name, { type: 'text/plain' })
  function holdFirstUpload() {
    let finish!: () => void
    uploadMock.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    return finish
  }

  it('queues both dropped files and sends only one binary request at a time', async () => {
    renderEntry()
    const finish = holdFirstUpload()
    const files = [file('printer guide.txt'), file('camera.txt')]
    dropFiles(screen.getByTestId('vendor-pdf-upload'), files)
    expect(screen.getByText('Uploading')).toBeTruthy()
    expect(screen.getByText('Queued')).toBeTruthy()
    expect(uploadMock).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect(screen.queryByText('Uploading')).toBeNull())
    expect(uploadMock).toHaveBeenCalledTimes(2)
    files.forEach((body, i) => {
      const request = uploadMock.mock.calls[i]![0]
      expect(request.body).toBe(body)
      expect(request.method).toBe('POST')
      expect(request.headers['x-file-name']).toBe(encodeURIComponent(body.name))
    })
  })

  it('keeps a failed transfer retryable without repeating the successful one', async () => {
    renderEntry()
    uploadMock.mockRejectedValueOnce(new Error('Transfer interrupted'))
    const first = file('printer.txt')
    dropFiles(screen.getByTestId('vendor-pdf-upload'), [first, file('camera.txt')])
    await screen.findByText('Transfer interrupted')
    await waitFor(() => expect(screen.queryByText('camera.txt')).toBeNull())
    fireEvent.click(screen.getByText('Retry'))
    await waitFor(() => expect(screen.queryByText('Transfer interrupted')).toBeNull())
    expect(uploadMock).toHaveBeenCalledTimes(3)
    expect(uploadMock.mock.calls[2]![0].body).toBe(first)
    expect(uploadMock.mock.calls[2]![0].headers).toEqual(uploadMock.mock.calls[0]![0].headers)
  })

  it('shows the extraction issue only on the affected library row', async () => {
    libraryMock.mockResolvedValue({ jobs: [], records: [
      { recordId: 'A', title: 'Printer', state: 'unavailable', issue: 'No text was extracted' },
      { recordId: 'B', title: 'Camera', state: 'ready' },
    ] })
    renderEntry()
    expect((await screen.findByTestId('recent-vendor-pdf-A')).textContent).toContain('No text was extracted')
    expect(screen.getByTestId('recent-vendor-pdf-B').textContent).not.toContain('No text was extracted')
  })

  it('submits identical bytes with distinct upload IDs', async () => {
    renderEntry()
    const files = [file('first.txt'), file('copy.txt')]
    dropFiles(screen.getByTestId('vendor-pdf-upload'), files)
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2))
    const ids = uploadMock.mock.calls.map(([request]) => request.headers['x-upload-id'])
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(2)
  })

  it('opens the saved record from the reloaded library', async () => {
    libraryMock.mockResolvedValue({ jobs: [], records: [{ recordId: 'VPDF-A', title: 'Printer', state: 'ready' }] })
    renderEntry()
    fireEvent.click(await screen.findByTestId('recent-extract-VPDF-A'))
    expect((await screen.findByTestId('reader')).textContent).toBe('VPDF-A')
  })

  it('continues the queue after leaving Documents', async () => {
    const view = renderEntry()
    const finish = holdFirstUpload()
    const second = file('second.txt')
    dropFiles(screen.getByTestId('vendor-pdf-upload'), [file('first.txt'), second])
    expect(uploadMock).toHaveBeenCalledTimes(1)
    view.unmount()
    finish()
    await waitFor(() => expect(uploadMock).toHaveBeenCalledTimes(2))
    expect(uploadMock.mock.calls[1]![0].body).toBe(second)
  })

  it('scenario 7 — contextual mode performs no search before Draft, and omits blanked queries', async () => {
    renderEntry()
    fireEvent.click(screen.getByText('Contextual AI search'))
    // Mode switch alone must not touch the web search endpoint.
    await waitFor(() =>
      expect(listKindMock).toHaveBeenCalledWith('study', 200),
    )
    expect(searchMock).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Research goal'), {
      target: { value: 'Cytocolumn CF-2100 pressure limits' },
    })
    planMock.mockResolvedValue({ queries: ['cf-2100 pressure', '  '] })
    fireEvent.click(screen.getByText('Draft searches locally'))
    await screen.findByDisplayValue('cf-2100 pressure')
    // Drafting is local-only: still zero web search calls pre-review.
    expect(searchMock).not.toHaveBeenCalled()

    // Blank the near-empty query; the Search button reflects only real terms.
    fireEvent.change(screen.getByLabelText('Public query 2'), {
      target: { value: '' },
    })
    searchMock.mockResolvedValue({ items: [] })
    fireEvent.click(screen.getByText('Search Exa (1)'))
    await waitFor(() => expect(searchMock).toHaveBeenCalledTimes(1))
    // Exact submitted body — the blanked query never appears.
    expect(searchMock.mock.calls.map(([body]) => body)).toEqual([
      { q: 'cf-2100 pressure', reviewed: true, limit: 8 },
    ])
  })

  it('counterexample — an AI suggestion never causes a write (suggestion-never-writes)', async () => {
    renderEntry()
    fireEvent.click(screen.getByText('Contextual AI search'))
    fireEvent.change(screen.getByLabelText('Research goal'), {
      target: { value: 'Cytocolumn CF-2100 pressure limits' },
    })
    planMock
      .mockResolvedValueOnce({ queries: ['cf-2100 pressure'] })
      .mockResolvedValueOnce({ matches: [{ index: 0, why: 'Covers the CF-2100 pressure spec' }] })
    fireEvent.click(screen.getByText('Draft searches locally'))
    await screen.findByDisplayValue('cf-2100 pressure')
    searchMock.mockResolvedValue({
      items: [{ title: 'Cytocolumn CF-2100 manual', url: 'https://example.org/cf2100.pdf' }],
    })
    fireEvent.click(screen.getByText('Search Exa (1)'))
    // The suggestion renders through publish into the results list…
    expect(await screen.findByText(/Covers the CF-2100 pressure spec/)).toBeTruthy()
    // …and the suggestion-never-writes protection: no apiClient mutation
    // endpoint (ingest / upload) has been called by rendering or ranking it.
    // MUTATION CHECK (reviewer): wiring `publish` to a write must make this
    // assertion fail.
    expect(ingestMock).not.toHaveBeenCalled()
    expect(uploadMock).not.toHaveBeenCalled()
    expect(searchMock).toHaveBeenCalledTimes(1) // read-only search only
  })

  it('characterization A — partial web failure keeps usable results, warns exactly, and provenance still saves', async () => {
    renderEntry()
    fireEvent.click(screen.getByText('Contextual AI search'))
    fireEvent.change(screen.getByLabelText('Research goal'), {
      target: { value: 'Cytocolumn CF-2100 pressure limits' },
    })
    planMock
      .mockResolvedValueOnce({ queries: ['cf-2100 pressure', 'cf-2100 flow rate'] })
      .mockResolvedValueOnce({ matches: [{ index: 0, why: 'Covers the CF-2100 pressure spec' }] })
    fireEvent.click(screen.getByText('Draft searches locally'))
    await screen.findByDisplayValue('cf-2100 pressure')
    // Query 1 fails in the fake adapter; query 2 resolves with a real hit.
    searchMock
      .mockRejectedValueOnce(new Error('Exa search failed: HTTP 500'))
      .mockResolvedValueOnce({
        items: [{ libraryKey:'saved-query-key', title: 'Cytocolumn CF-2100 manual', url: 'https://example.org/cf2100.pdf' }],
      })
    fireEvent.click(screen.getByText('Search Exa (2)'))
    // Usable results from the successful query are still published and rendered.
    expect(await screen.findByText('Cytocolumn CF-2100 manual')).toBeTruthy()
    // Exact partial-failure warning in the status line.
    expect(screen.getByText(/1 of 2 searches failed\./)).toBeTruthy()
    // The server holds the reviewed query behind this opaque result key.
    fireEvent.click(screen.getByLabelText('Reference only'))
    ingestMock.mockResolvedValue({ recordedArtifact: { recordId: 'VPDF-PF' } })
    fireEvent.click(screen.getByText('Save document'))
    await waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(1))
    expect(ingestMock).toHaveBeenCalledWith('/documents/search-results/saved-query-key', {method:'POST',headers:{'x-mining-policy':'reference'}})
  })

  it('characterization B — ranking unavailable publishes the raw hits with the fallback status', async () => {
    renderEntry()
    fireEvent.click(screen.getByText('Contextual AI search'))
    fireEvent.change(screen.getByLabelText('Research goal'), {
      target: { value: 'Cytocolumn CF-2100 pressure limits' },
    })
    planMock
      .mockResolvedValueOnce({ queries: ['cf-2100 pressure'] })
      .mockRejectedValueOnce(new Error('ranking service unreachable'))
    fireEvent.click(screen.getByText('Draft searches locally'))
    await screen.findByDisplayValue('cf-2100 pressure')
    searchMock.mockResolvedValue({
      items: [{ title: 'Cytocolumn CF-2100 manual', url: 'https://example.org/cf2100.pdf' }],
    })
    fireEvent.click(screen.getByText('Search Exa (1)'))
    // Fallback publishes the raw search hits — they render without a suggestion.
    expect(await screen.findByText('Cytocolumn CF-2100 manual')).toBeTruthy()
    expect(screen.queryByText(/AI suggestion/)).toBeNull()
    // Exact fallback status.
    expect(screen.getByText(/AI ranking unavailable\. Showing search results\./)).toBeTruthy()
    // The fallback never writes either: still zero mutation calls.
    expect(ingestMock).not.toHaveBeenCalled()
    expect(uploadMock).not.toHaveBeenCalled()
  })
})