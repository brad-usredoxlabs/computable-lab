/**
 * Tests for IngestionPage — verifies the tabbed shell renders both
 * workflow tabs and switches the active body via routing.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const listKindMock = vi.fn()
const searchMock = vi.fn()
const ingestMock = vi.fn()
vi.mock('../shared/api/client', () => ({
  request:async(path:string,...args:unknown[])=>{
 if(path==='/documents/library'){
 const {records}=await listKindMock(path)
 return {records:records.map((r:{recordId:string;payload:{title:string}})=>({recordId:r.recordId,title:r.payload.title,state:'ready'})),jobs:[]}
 }
 throw Error('Unexpected '+path+args.length)},
  apiClient: {
    listRecordsByKind: (...args: unknown[]) => listKindMock(...args),
    searchGraphLemurVendorPdfs: (...args: unknown[]) => searchMock(...args),
    ingestGraphLemurVendorPdf: (...args: unknown[]) => ingestMock(...args),
    // The workspace shell renders SurfaceIndicator, which loads the registry.
    getSurfaces: async () => ({ surfaces: [] }),
  },
}))

// The Literature tab mounts the bio-source explorer; stub it so this suite
// stays focused on the tab shell (the explorer has its own coverage).
vi.mock('../knowledge/LiteratureExplorer', () => ({
  LiteratureExplorer: () => <div data-testid="literature-explorer">literature-explorer</div>,
}))

// The Sequences tab mounts SequenceSearch (ISEQ-1); stub it the same way —
// the search surface has its own coverage in SequenceSearch.test.tsx.
vi.mock('../sequences/SequenceSearch', () => ({
  SequenceSearch: () => <div data-testid="sequence-search">sequence-search</div>,
}))

import { ThemeProvider } from '../shared/shell'
import { OpenTabsProvider } from '../shared/shell/OpenTabsContext'
import { IngestionPage } from './IngestionPage'
vi.mock('../shared/taptab/slashMenu/resolvers', () => ({ resolveMaterial: async () => [] }))

afterEach(() => {
  cleanup()
})

listKindMock.mockResolvedValue({ records: [] })

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/ingestion"
          element={
            <ThemeProvider>
              <OpenTabsProvider>
                <IngestionPage />
              </OpenTabsProvider>
            </ThemeProvider>
          }
        />
        <Route
          path="/ingestion/:tab"
          element={
            <ThemeProvider>
              <OpenTabsProvider>
                <IngestionPage />
              </OpenTabsProvider>
            </ThemeProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  )
}

describe('IngestionPage', () => {
  it('renders the ingestion page with both workflow tabs', () => {
    renderAt('/ingestion/vendor-pdf')
    expect(screen.getByTestId('ingestion-page')).toBeDefined()
    expect(screen.getByTestId('ingestion-tab-vendor-pdf')).toBeDefined()
    expect(screen.getByTestId('ingestion-tab-literature')).toBeDefined()
  })

  it('defaults to the vendor-pdf tab and renders its workflow', () => {
    renderAt('/ingestion/vendor-pdf')
    expect(screen.getByTestId('ingestion-body-vendor-pdf')).toBeDefined()
    expect(screen.getByTestId('vendor-pdf-workflow')).toBeDefined()
  })

  it('switches to the Literature tab on click', async () => {
    renderAt('/ingestion/vendor-pdf')
    fireEvent.click(screen.getByTestId('ingestion-tab-literature'))
    expect(screen.getByTestId('ingestion-body-literature')).toBeDefined()
    expect(await screen.findByTestId('literature-explorer')).toBeDefined()
  })

  // ISEQ-1: the Sequences tab sits between Literature and Primer/probe orders
  // and mounts SequenceSearch under its own body testid.
  it('shows the Sequences tab between Literature and Primer/probe orders', () => {
    renderAt('/ingestion/vendor-pdf')
    const tabIds = screen
      .getAllByTestId(/^ingestion-tab-/)
      .map((el) => el.getAttribute('data-testid'))
    expect(tabIds).toEqual([
      'ingestion-tab-vendor-pdf',
      'ingestion-tab-materials',
      'ingestion-tab-literature',
      'ingestion-tab-sequences',
      'ingestion-tab-oligo-orders',
    ])
  })

  it('renders the Sequences tab body with the SequenceSearch surface', async () => {
    renderAt('/ingestion/sequences')
    expect(screen.getByTestId('ingestion-body-sequences')).toBeDefined()
    expect(await screen.findByTestId('sequence-search')).toBeDefined()
  })

  // ---- journey door landing (L2-NOUN-CREATION-JOURNEY-1, advc c2 D1) ----
  it('shows the candidate a declared door carried in ?prefillName=', () => {
    renderAt('/ingestion?prefillName=DMEM%20medium%20X')
    expect(screen.getByTestId('ingestion-candidate-name').textContent).toBe('DMEM medium X')
  })

  it('shows the candidate again after a RELOAD of the same door URL', () => {
    const first = renderAt('/ingestion?prefillName=DMEM%20medium%20X')
    first.unmount()
    renderAt('/ingestion?prefillName=DMEM%20medium%20X')
    expect(screen.getByTestId('ingestion-candidate-name').textContent).toBe('DMEM medium X')
  })

  it('shows nothing on a plain ingestion visit', () => {
    renderAt('/ingestion')
    expect(screen.queryByTestId('ingestion-candidate')).toBeNull()
  })
})

  // DOCINGEST-A A6: only the human LABEL moves. The tab id stays `vendor-pdf`
  // and every data-testid/route keeps working (id rename is a separate
  // campaign — spec bait 11).
  it('the vendor-pdf tab reads "Documents" while its id/testid stay vendor-pdf', () => {
    renderAt('/ingestion/vendor-pdf')
    const tab = screen.getByTestId('ingestion-tab-vendor-pdf')
    expect(tab.textContent).toBe('Documents')
    expect(screen.getByTestId('ingestion-body-vendor-pdf')).toBeDefined()
  })

it('opens the material clarifier as a focused task without intake or workspace navigation', async () => {
  renderAt('/ingestion/materials?prefillName=DMEM&journey=journey-noun-create&createdType=material&returnTo=%2Fruns%2FRUN-test')
  expect(await screen.findByRole('heading', { name: 'Add a material' })).toBeDefined()
  expect(screen.queryByTestId('ingestion-tab-literature')).toBeNull()
  expect(screen.queryByTestId('ingestion-tab-vendor-pdf')).toBeNull()
  expect(screen.queryByText('Bring external documents in as first-class lab objects for extraction.')).toBeNull()
  expect(screen.getByRole('button', { name: 'Back to conversation' })).toBeDefined()
})

it('checks saved documents before using an explicit contextual web search', async () => {
  listKindMock.mockResolvedValueOnce({records:[{recordId:'VPDF-TEST',payload:{title:'Acme reference'}}]})
  searchMock.mockReset().mockResolvedValue({items:[],discovery:{purpose:'equipment',planned:true,ranked:false,searchQuery:'Acme user manual'}})
  renderAt('/ingestion/vendor-pdf?purpose=equipment&q=Acme')
  await screen.findByText('Acme reference')
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  expect(await screen.findByText('Already in your lab')).toBeTruthy()
  expect(searchMock).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Search the web instead'))
  expect(await screen.findByText(/AI-assisted search/)).toBeTruthy()
  expect(searchMock).toHaveBeenCalledWith({q:'Acme',limit:12,purpose:'equipment'})
  fireEvent.change(screen.getByLabelText('Document type'),{target:{value:'protocol'}})
  expect(screen.queryByText(/AI-assisted search/)).toBeNull()
})

it('does not send a pasted document link to search',async()=>{
  searchMock.mockClear()
  renderAt('/ingestion/vendor-pdf')
  await screen.findByText('No saved documents yet.')
  fireEvent.change(screen.getByLabelText('Find a source'),{target:{value:'https://example.org/download?private=1'}})
  fireEvent.click(screen.getByTestId('vendor-pdf-search-submit'))
  expect(await screen.findByText(/Use public search words/)).toBeTruthy()
  expect(searchMock).not.toHaveBeenCalled()
})
