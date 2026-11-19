import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ getRecord: vi.fn(), getProtocolSource: vi.fn(), acquireProtocolSource: vi.fn(), searchGraphLemurVendorPdfs: vi.fn(), vendorPdfBlobUrl: () => '/source.pdf' }))
const openTab = vi.hoisted(() => vi.fn())
vi.mock('../shared/api/client', () => ({ apiClient: api }))
vi.mock('../shared/shell', () => ({ AppShell: ({ leftPane, rightPane }: { leftPane: React.ReactNode; rightPane: React.ReactNode }) => <>{leftPane}{rightPane}</> }))
vi.mock('../agent/HarnessChatPane', () => ({ HarnessChatPane: () => <aside data-testid="source-ai-pane">Source assistance</aside> }))
vi.mock('../shared/shell/WorkspaceTabStrip', () => ({ WorkspaceTabStrip: () => null }))
vi.mock('../shared/shell/SurfaceChatBridge', () => ({ SurfaceChatBridge: () => null }))
vi.mock('../shared/shell/OpenTabsContext', () => ({ useOptionalOpenTabs: () => ({ openTab }) }))
import { ProtocolWorkbenchPage } from './ProtocolWorkbenchPage'

const saved = { status: 'ready', sourceId: 'VPDF-ONE', selection: { method: 'url', url: 'https://vendor.example/manual.pdf' } }
beforeEach(() => {
  vi.clearAllMocks()
  api.getProtocolSource.mockResolvedValue({ workbench: null })
  api.getRecord.mockImplementation(async (id: string) => ({ recordId: id, payload: id === 'RUN-ONE'
    ? { kind: 'planned-run', title: 'Original run' }
    : { kind: 'vendor-pdf', title: 'Lipid manual', source: { url: saved.selection.url }, file: { media_type: 'application/pdf' }, extractedText: [{ pageNumber: 1, text: 'Stored source text' }] } }))
  api.searchGraphLemurVendorPdfs.mockResolvedValue({ items: [{ title: 'Lipid manual', url: saved.selection.url, vendor: 'Vendor' }] })
  api.acquireProtocolSource.mockResolvedValue({ workbench: saved })
})
afterEach(cleanup)
function mount() {
  return render(<MemoryRouter initialEntries={['/runs/RUN-ONE/protocol?q=lipid']}><Routes><Route path="/runs/:runId/protocol" element={<ProtocolWorkbenchPage />} /></Routes></MemoryRouter>)
}
it('keeps the shared AI pane beside source acquisition', async () => {
  mount()
  await screen.findByText('Original run')
  expect(screen.getByTestId('source-ai-pane')).toBeTruthy()
})
it('activates the original run tab before returning so the source tab remains available', async () => {
  mount()
  await screen.findByText('Original run')
  fireEvent.click(screen.getByRole('link', { name: 'Return to run' }))
  expect(openTab).toHaveBeenLastCalledWith({ id: 'run:RUN-ONE', kind: 'run', runId: 'RUN-ONE', title: 'Original run' }, true)
})
it('keeps the run visible, selects one source and previews stored content', async () => {
  mount()
  await screen.findByText('Original run')
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  fireEvent.click(await screen.findByRole('button', { name: 'Use this source' }))
  await screen.findByText('Stored source text')
  expect(api.acquireProtocolSource).toHaveBeenCalledTimes(1)
  expect(api.acquireProtocolSource).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ method: 'url', url: saved.selection.url, query: 'lipid' }))
  expect(screen.getByRole('link', { name: 'Return to run' }).getAttribute('href')).toBe('/runs/RUN-ONE')
  expect(screen.getByRole('link', { name: 'Continue to extraction' }).getAttribute('href')).toContain('/runs/RUN-ONE/protocol?')
  expect(screen.getByRole('link', { name: 'Continue to extraction' }).getAttribute('href')).toContain('stage=draft')
})
it('restores the selected source on reload without search, download or extraction', async () => {
  api.getProtocolSource.mockResolvedValue({ workbench: saved })
  const first = mount()
  await screen.findByText('Stored source text')
  first.unmount()
  mount()
  await screen.findByText('Stored source text')
  expect(api.acquireProtocolSource).not.toHaveBeenCalled()
  expect(api.searchGraphLemurVendorPdfs).not.toHaveBeenCalled()
})
it('does not restart an interrupted acquisition on mount and exposes an explicit retry', async () => {
  api.getProtocolSource.mockResolvedValue({ workbench: { ...saved, sourceId: undefined, status: 'acquiring' } })
  mount()
  await screen.findByRole('button', { name: 'Resume acquisition' })
  expect(api.acquireProtocolSource).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Resume acquisition' }))
  await screen.findByText('Stored source text')
  expect(api.acquireProtocolSource).toHaveBeenCalledTimes(1)
})
it('stops source selection when the original run cannot be loaded', async () => {
  api.getRecord.mockRejectedValue(new Error('Run is unavailable'))
  mount()
  await screen.findByText('Run is unavailable')
  expect(screen.queryByTestId('vendor-pdf-search-submit')).toBeNull()
  expect(api.acquireProtocolSource).not.toHaveBeenCalled()
})
it('uploads a local document without inheriting another source URL', async () => {
  mount()
  await screen.findByText('Original run')
  fireEvent.change(screen.getByLabelText('Protocol source file'), { target: { files: [new File(['local source text'], 'manual.txt', { type: 'text/plain' })] } })
  await screen.findByText('Stored source text')
  expect(api.acquireProtocolSource).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ method: 'upload', fileName: 'manual.txt', contentBase64: btoa('local source text') }))
  expect(api.acquireProtocolSource.mock.calls[0][1]).not.toHaveProperty('url')
})
it('keeps the blocked source provenance when its browser-downloaded document is uploaded', async () => {
  api.getProtocolSource.mockResolvedValue({ workbench: { ...saved, status: 'needs-upload', sourceId: undefined } })
  mount()
  await screen.findByText('Original run')
  fireEvent.change(screen.getByLabelText('Protocol source file'), { target: { files: [new File(['source bytes'], 'manual.pdf', { type: 'application/pdf' })] } })
  await screen.findByText('Stored source text')
  expect(api.acquireProtocolSource).toHaveBeenCalledWith('RUN-ONE', expect.objectContaining({ method: 'upload', url: saved.selection.url, fileName: 'manual.pdf' }))
})
