import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { MaterialAcquisition } from './MaterialAcquisition'
import { ontologyMaterialId } from './materialCreation'

vi.mock('../../event-editor/material/useMaterialSearch', () => ({ useMaterialSearch: () => ({
  query: 'DMEM', setQuery: vi.fn(), loadingOntology: false, error: null,
  ontologyResults: [
    { source: 'ols4', namespace: 'NCIT', curie: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium", definition: 'DMEM culture medium' },
    { source: 'ols4', namespace: 'XCO', curie: 'XCO:0001366', label: 'DMEM/F-12', definition: 'A different mixture' },
  ],
}) }))
vi.mock('./VendorProductBuilderModal', () => ({ VendorProductBuilderModal: () => <div>Vendor product builder</div> }))
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
const checkpoint = { checkpointId: 'cp:original-turn', endpoint: 'run-workspace', threadId: 'thread1', scope: 'run-RUN-test' }
function Location() { return <output data-testid="location">{useLocation().pathname}{useLocation().search}</output> }
function mount() {
  const query = new URLSearchParams({ prefillName: 'DMEM', pendingCheckpoint: JSON.stringify(checkpoint), returnTo: '/runs/RUN-test' })
  return render(<MemoryRouter initialEntries={[`/ingestion?${query}`]}><MaterialAcquisition /><Location /></MemoryRouter>)
}
it('keeps search and exact-term selection unwritten; explicit ontology acceptance returns only the committed concept', async () => {
  vi.spyOn(apiClient, 'searchVendorProducts').mockResolvedValue({ items: [], vendors: [] })
  const ref = { kind: 'ontology' as const, namespace: 'NCIT', id: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium" }
  const saved = { recordId: ontologyMaterialId(ref), schemaId: 'material', payload: { kind: 'material', class: [ref] }, meta: { contentSha: 'mat-r1' } }
  vi.spyOn(apiClient, 'getRecord').mockRejectedValueOnce(new ApiError({ status: 404, code: 'not_found', message: 'Missing' })).mockResolvedValue(saved)
  const create = vi.spyOn(apiClient, 'createRecord').mockResolvedValue({ record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } })
  mount()
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /^NCIT:C185409/ }))
  expect(screen.getByRole('button', { name: 'Accept ontology material' })).toBeDefined()
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Accept ontology material' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('/runs/RUN-test?materialReturn='))
  expect(create).toHaveBeenCalledTimes(1)
  const location = new URL(screen.getByTestId('location').textContent!, 'http://localhost')
  const returned = JSON.parse(location.searchParams.get('materialReturn')!)
  expect(returned).toEqual({ checkpoint, materialId: saved.recordId, materialRevision: 'mat-r1' })
  expect(JSON.stringify(create.mock.calls)).not.toContain('XCO:0001366')
})
