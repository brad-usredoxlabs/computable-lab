import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ listRecordsByKind: vi.fn(), getRecord: vi.fn(), getProtocolSource: vi.fn(), acquireProtocolSource: vi.fn(), searchGraphLemurVendorPdfs: vi.fn(), vendorPdfBlobUrl: () => '/source.pdf' }))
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
  api.listRecordsByKind.mockResolvedValue({records:[]})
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
it('explains and offers recovery when the run is unavailable to the current user', async () => {
  api.getRecord.mockRejectedValue(new Error('NOT_FOUND: Run is unavailable'))
  mount()
  const section = await screen.findByTestId('workbench-run-unavailable')
  expect(section.textContent).toContain('Run is unavailable')
  expect(section.textContent).toContain('creator')
  expect(screen.getByRole('link', { name: /return to the run workspace/i })).toBeTruthy()
  expect(screen.queryByTestId('vendor-pdf-search-submit')).toBeNull()
})
it('keeps a generic load failure a bare alert without the access explanation', async () => {
  api.getRecord.mockRejectedValue(new Error('network down'))
  mount()
  expect(await screen.findByText('network down')).toBeTruthy()
  expect(screen.queryByTestId('workbench-run-unavailable')).toBeNull()
})

it('reuses a saved source through the native checkpoint without an external query', async () => {
  api.listRecordsByKind.mockResolvedValue({records:[{recordId:'VPDF-ONE',payload:{title:'Lipid manual'}}]})
  mount()
  await screen.findByText('Original run')
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  fireEvent.click(await screen.findByRole('button',{name:/Lipid manual · VPDF-ONE/}))
  await screen.findByText('Stored source text')
  expect(api.searchGraphLemurVendorPdfs).not.toHaveBeenCalled()
  expect(api.acquireProtocolSource).toHaveBeenCalledWith('RUN-ONE',{method:'existing',existingId:'VPDF-ONE'})
})

it('requires an explicit web choice when the saved-source check fails', async () => {
  api.listRecordsByKind.mockRejectedValueOnce(new Error('unavailable'))
  mount()
  await screen.findByText('Original run')
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  await screen.findByText('Could not check saved documents.')
  expect(api.searchGraphLemurVendorPdfs).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Search the web instead'))
  await screen.findByText('Lipid manual')
  expect(api.searchGraphLemurVendorPdfs).toHaveBeenCalledWith({q:'lipid',purpose:'protocol',limit:12})
})

it('opens exact PDF evidence with an explicit partial-coverage warning', async () => {
  api.getProtocolSource.mockResolvedValue({workbench:saved})
  api.getRecord.mockImplementation(async (id:string)=>({payload:id==='RUN-ONE'?{title:'Trip'}:{
    title:'Guide',file:{media_type:'application/pdf'},extractedText:[{pageNumber:3,text:'North pier ferry'}]
  }}))
  mount()
  const input = await screen.findByLabelText('Find in source text')
  fireEvent.change(input,{target:{value:'pier'}})
  expect(screen.getByText(/Partial text available/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:/Page 3 North pier/}))
  expect(screen.getByTitle('Saved source document').getAttribute('href')).toBe('/source.pdf#page=3')
  expect(api.acquireProtocolSource).not.toHaveBeenCalled()
})

it('keeps a newer edit after a cancelled search resolves', async () => {
  let finish!: (result:unknown)=>void
  api.searchGraphLemurVendorPdfs.mockReturnValueOnce(new Promise(resolve=>{finish=resolve}))
  mount()
  fireEvent.click(await screen.findByTestId('vendor-pdf-search-submit'))
  const cancel = await screen.findByText('Cancel search')
  await vi.waitFor(()=>expect(api.searchGraphLemurVendorPdfs).toHaveBeenCalled())
  fireEvent.click(cancel)
  const field = screen.getByTestId('vendor-pdf-search-input') as HTMLInputElement
  fireEvent.change(field,{target:{value:'Harbour'}})
  finish({items:[{title:'Late result',url:'https://example.test/old.pdf'}]})
  await new Promise(resolve=>setTimeout(resolve,0))
  expect(field.value).toBe('Harbour')
  expect(screen.queryByText('Late result')).toBeNull()
})

const chat = vi.hoisted(() => vi.fn())
vi.mock('../agent/AgentTaskProvider', () => ({ useAgentTask: chat }))
vi.mock('./ProtocolDraftingPanel', () => ({ProtocolDraftingPanel: () => <p>Procedure review</p>}))
it('loads a draft delivered from ordinary run chat on a bookmarked workbench without a native action',async()=>{
  const path='/runs/RUN-ONE/protocol?agentConversation=conversation&agentTask=task&stage=source'
  const page=<MemoryRouter initialEntries={[path]}><Routes><Route path="/runs/:runId/protocol" element={<ProtocolWorkbenchPage/>}/></Routes></MemoryRouter>
  const state={conversationId:'conversation',activeTaskId:'task',binding:{scope:'RUN-ONE'},tasks:[{taskId:'task',actions:[]}]}
  chat.mockReturnValue({view:{state}})
  const first=render(page)
  await screen.findByText('Original run')
  api.getProtocolSource.mockResolvedValue({workbench:{...saved,authoring:{phase:'review'}}})
  const delivery={deliveryId:'reply',result:{procedureDraft:{runId:'RUN-ONE',sourceId:'VPDF-ONE',sourceToken:'version'}}}
  chat.mockReturnValue({view:{state:{...state,tasks:[{...state.tasks[0],chatTurn:{delivery}}]}}})
  first.rerender(<MemoryRouter initialEntries={[path]}><Routes><Route path="/runs/:runId/protocol" element={<ProtocolWorkbenchPage/>}/></Routes></MemoryRouter>)
  await screen.findByText('Procedure review')
  expect(screen.queryByLabelText('Choose a protocol source')).toBeNull()
  expect(api.acquireProtocolSource).not.toHaveBeenCalled()
  chat.mockReset()
})

it('redirects old attachment links to the run editor', async () => {
  render(<MemoryRouter initialEntries={['/runs/RUN-ONE/protocol?attachFamily=PRT-family-abc']}>
    <Routes>
      <Route path="/runs/:runId/protocol" element={<ProtocolWorkbenchPage />} />
      <Route path="/runs/RUN-ONE" element={<p>Run editor</p>} />
    </Routes>
  </MemoryRouter>)
  expect(await screen.findByText('Run editor')).toBeTruthy()
  expect(api.getProtocolSource).not.toHaveBeenCalled()
})
