import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const listKindMock = vi.fn()
const searchMock = vi.fn()
const ingestMock = vi.fn()
const uploadMock = vi.fn()
const queueMock = vi.fn()
let jobs: unknown[]=[]
const planMock = vi.fn()
const projectMock = vi.fn()
const threadMock = vi.fn()
vi.mock('../shared/api/aiThreadClient', async importOriginal => ({
  ...await importOriginal<typeof import('../shared/api/aiThreadClient')>(),
  getThread:(...args:unknown[])=>threadMock(...args),
}))
vi.mock('../shared/api/client', () => ({
  request:async(path:string,...args:unknown[])=>{
 if(path==='/workspace') return {jobs:[]}
 if(path.startsWith('/documents/search-results/')) return queueMock(path,...args)
 if(path==='/documents/library'){
 const {records}=await listKindMock(path)
 return {records:records.map((r:{recordId:string;payload:{title:string}})=>({recordId:r.recordId,title:r.payload.title,state:'ready'})),jobs}
 }
 return path==='/documents/uploads'?uploadMock(...args):planMock(path,...args)
 },
  apiClient: {
    getRecord:(...args:unknown[])=>projectMock(...args),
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
  jobs=[]
  queueMock.mockReset()
  ingestMock.mockReset()
})

afterEach(() => cleanup())

const sampleRecord = {
  recordId: 'VPDF-ABC123',
  payload: {
    kind: 'vendor-pdf',
    recordId: 'VPDF-ABC123',
    title: 'NEBNext Ultra II',
    state: 'ingested',
    source: { engine: 'exa', vendor: 'NEB' },
    extractedText: [{ pageNumber: 1, text: 'Step 1. Add reagent\nStep 2. Incubate' }],
  },
}

function ReviewProbe() {
  return <div data-testid="review-surface" />
}

function renderTab(records = [sampleRecord]) {
  listKindMock.mockResolvedValue({ records })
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
        <Route path="/ingestion/vendor-pdf/:recordId" element={<ReviewProbe />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('VendorPdfWorkflowTab', () => {
  it('renders the search section and the recent-ingests list', async () => {
    renderTab()
    expect(screen.getByTestId('vendor-pdf-workflow')).toBeDefined()
    expect(screen.getByTestId('vendor-pdf-search-input')).toBeDefined()
    // QMS7-9: the standalone surface shows the first-class upload control as
    // a peer of search (mount-level proof it reaches /ingestion/vendor-pdf).
    expect(screen.getByTestId('vendor-pdf-upload-button').textContent).toBe('Choose files')
    await waitFor(() =>
      expect(screen.getByTestId('recent-vendor-pdf-VPDF-ABC123')).toBeDefined(),
    )
    expect(screen.getByText('NEBNext Ultra II')).toBeTruthy()
  })

  it('loads compact library metadata', async () => {
    renderTab()
    await waitFor(() => expect(listKindMock).toHaveBeenCalledWith('/documents/library'))
  })

  it('reads without running intake and offers protocol drafting separately', async () => {
    renderTab()
    await waitFor(() => expect(screen.getByTestId('recent-vendor-pdf-VPDF-ABC123')).toBeDefined())
    projectMock.mockResolvedValueOnce(sampleRecord)
    fireEvent.click(screen.getByTestId('recent-extract-VPDF-ABC123'))
    expect(await screen.findByText(/Step 1/)).toBeTruthy()
    expect(screen.queryByTestId('review-surface')).toBeNull()
    expect(screen.getByText('Scan document')).toBeTruthy()
    fireEvent.click(screen.getByText('Advanced protocol review'))
    expect(screen.getByTestId('review-surface')).toBeDefined()
  })

  it('shows an empty state when no vendor PDFs are ingested', async () => {
    renderTab([])
    await waitFor(() =>
      expect(screen.getByText('No saved documents yet.')).toBeTruthy(),
    )
  })
})
it('continues a binary batch after navigation and retains failures for retry',async()=>{
  const tab=renderTab([])
  let reject!:(err:Error)=>void
  uploadMock.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail})).mockResolvedValue({})
  const files=['one.pdf','two.pdf'].map(name=>new File(['A'],name))
  Object.defineProperty(files[1],'size',{value:26*1024*1024})
  fireEvent.change(screen.getByTestId('vendor-pdf-upload-input'),{target:{files}})
  await screen.findByText('Uploading')
  tab.unmount()
  reject(Error('Storage unavailable'))
  await waitFor(()=>expect(uploadMock).toHaveBeenCalledTimes(2))
  expect(uploadMock.mock.calls[1]?.[0].body).toBe(files[1])
  renderTab([])
  await screen.findByText('Storage unavailable')
  fireEvent.click(screen.getByText('Retry'))
  await waitFor(()=>expect(screen.queryByText('Storage unavailable')).toBeNull())
  expect(uploadMock.mock.calls[2]?.[0].headers['x-upload-id']).toBe(uploadMock.mock.calls[0]?.[0].headers['x-upload-id'])
  expect(searchMock).not.toHaveBeenCalled()
})

it('reviews private project searches locally, deduplicates results and saves the matching public query',async()=>{
  renderTab([])
  await screen.findByText('No saved documents yet.')
  const study = {recordId:'STU-a',payload:{kind:'study',title:'Agreement',inquiry:[
    {id:'q',type:'question',text:'Why do measurements differ?'},
    {id:'h',type:'hypothesis',questionId:'q',text:'Private hypothesis'},
  ]}}
  listKindMock.mockResolvedValue({records:[study]})
  projectMock.mockResolvedValue(study)
  threadMock.mockResolvedValue({messages:[{role:'user',content:'Private request'}]})
  planMock.mockResolvedValueOnce({queries:['first','delete this','last']})
    .mockResolvedValueOnce({matches:[{index:1,why:'Closer match'}]})
  fireEvent.click(screen.getByText('Contextual AI search'))
  await screen.findByText('Agreement')
  fireEvent.change(screen.getByLabelText('Project'),{target:{value:'STU-a'}})
  await screen.findByText('Why do measurements differ?')
  fireEvent.click(screen.getByLabelText(/Include my last four/))
  fireEvent.click(screen.getByText('Draft searches locally'))
  await screen.findByDisplayValue('first')
  expect(threadMock).toHaveBeenCalledWith('browser',{scope:'STU-a'})
  expect(planMock.mock.calls[0]![1].body).toContain('Private hypothesis')
  expect(planMock.mock.calls[0]![1].body).toContain('Private request')
  expect(searchMock).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Public query 1'),{target:{value:'edited'}})
  fireEvent.change(screen.getByLabelText('Public query 2'),{target:{value:''}})
  const a = {title:'Manual',url:'https://example.org/a.pdf'}
  const b = {libraryKey:'hit-2',title:'Study',url:'https://example.org/b.pdf'}
  searchMock.mockResolvedValueOnce({items:[a]}).mockResolvedValueOnce({items:[b,a]})
  fireEvent.click(screen.getByText('Search Exa (2)'))
  await screen.findByText(/Closer match/)
  expect(searchMock.mock.calls.map(([body])=>body)).toEqual(['edited','last'].map(q=>({q,reviewed:true,limit:8})))
  expect(screen.getAllByText('Save document')).toHaveLength(2)
  expect(ingestMock).not.toHaveBeenCalled()
  queueMock.mockImplementation(async()=>{jobs=[{id:'hit-2',state:'saved',recordId:'VPDF-b'}]})
  fireEvent.click(screen.getAllByText('Save document')[0]!)
  await screen.findByText('Open saved document')
  expect(queueMock).toHaveBeenCalledWith('/documents/search-results/hit-2',{method:'POST'})
  expect(ingestMock).not.toHaveBeenCalled()
  projectMock.mockResolvedValueOnce(sampleRecord)
  fireEvent.click(screen.getByText('Open saved document'))
  await screen.findByText(/Step 1/)
  expect(screen.queryByTestId('review-surface')).toBeNull()
})

it('queues quick web results without opening protocol intake',async()=>{
  renderTab([])
  await screen.findByText('No saved documents yet.')
  searchMock.mockResolvedValue({items:[{title:'Ferry guide',url:'https://example.org/ferry.pdf',libraryKey:'hit-1'}]})
  queueMock.mockImplementation(async()=>{jobs=[{id:'hit-1',name:'Ferry guide',state:'waiting'}]})
  fireEvent.change(screen.getByLabelText('Find a source'),{target:{value:'Ferry guide'}})
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  fireEvent.click(await screen.findByText('Save document'))
  await screen.findByText('Queued')
  expect(queueMock).toHaveBeenCalledWith('/documents/search-results/hit-1',{method:'POST'})
  expect(ingestMock).not.toHaveBeenCalled()
  expect(screen.queryByText('Save and review')).toBeNull()
})
