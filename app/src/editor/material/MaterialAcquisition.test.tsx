import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import { MaterialAcquisition } from './MaterialAcquisition'
import { ontologyMaterialId } from './materialCreation'
import { resolveMaterial } from '../../shared/taptab/slashMenu/resolvers'
import type { SlashSuggestion } from '../../shared/taptab/slashMenu/types'

vi.mock('../../shared/surfaces/registry', () => ({ useSurfaceRegistry: () => [{ id: 'material-acquisition', selectableKinds: ['material', 'vendor-product'] }] }))
vi.mock('../../shared/taptab/slashMenu/resolvers', () => ({ resolveMaterial: vi.fn() }))
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
const checkpoint = { checkpointId: 'cp:original-turn', endpoint: 'event-editor', threadId: 'thread1', scope: 'run-RUN-test' }
const ontology: SlashSuggestion = { key: 'ontology:NCIT:C185409', label: "Dulbecco's Modified Eagle Medium", badge: 'NCIT', subtitle: 'NCIT:C185409', detail: { ontology: 'NCIT', definition: 'DMEM culture medium' }, mention: { type: 'material', entityKind: 'material', id: 'NCIT:C185409', label: "Dulbecco's Modified Eagle Medium" } }
function Location() { return <output data-testid="location">{useLocation().pathname}{useLocation().search}</output> }
function mount() {
  const query = new URLSearchParams({ prefillName: 'DMEM', clarificationRequest: 'material-fact', pendingCheckpoint: JSON.stringify(checkpoint), returnTo: '/runs/RUN-test' })
  return render(<MemoryRouter initialEntries={[`/ingestion/materials?${query}`]}><MaterialAcquisition /><Location /></MemoryRouter>)
}
it('uses the /m resolver, stages the exact term without writes, and returns the committed concept on confirmation', async () => {
  vi.mocked(resolveMaterial).mockImplementation(async (_query, ctx) => { ctx.onUpdate?.([ontology]); return [] })
  const ref = { kind: 'ontology' as const, namespace: 'NCIT', id: 'NCIT:C185409', label: ontology.label }
  const saved = { recordId: ontologyMaterialId(ref), schemaId: 'material', payload: { kind: 'material', class: [ref] }, meta: { contentSha: 'mat-r1' } }
  vi.spyOn(apiClient, 'getRecord').mockRejectedValueOnce(new ApiError({ status: 404, code: 'not_found', message: 'Missing' })).mockResolvedValue(saved)
  const create = vi.spyOn(apiClient, 'createRecord').mockResolvedValue({ record: saved, validation: { valid: true, errors: [] }, lint: { passed: true, diagnostics: [] } })
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  expect(resolveMaterial).toHaveBeenCalledWith('DMEM', expect.objectContaining({ onUpdate: expect.any(Function) }))
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('/runs/RUN-test?materialReturn='))
  expect(create).toHaveBeenCalledTimes(1)
  const url = new URL(screen.getByTestId('location').textContent!, 'http://localhost')
  expect(url.searchParams.get('materialReturnRequest')).toBe('material-fact')
  const returned = JSON.parse(url.searchParams.get('materialReturn')!)
  expect(returned).toEqual({ checkpoint, materialId: saved.recordId, materialRevision: 'mat-r1' })
})
it('uses a saved material without creating a duplicate', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([{ ...ontology, key: 'material:MAT-DMEM', mention: { type: 'material', entityKind: 'material', id: 'MAT-DMEM', label: 'DMEM' } }])
  vi.spyOn(apiClient, 'getRecord').mockResolvedValue({ recordId: 'MAT-DMEM', schemaId: 'material', payload: { kind: 'material' }, meta: { contentSha: 'r1' } })
  const create = vi.spyOn(apiClient, 'createRecord')
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  await waitFor(() => expect(screen.getByTestId('location').textContent).toContain('materialReturn='))
  expect(create).not.toHaveBeenCalled()
})
it('defers the /m local-creation callback until confirmation and keeps errors on the focused surface', async () => {
  const mint = vi.fn().mockRejectedValue(new Error('Material could not be saved'))
  vi.mocked(resolveMaterial).mockResolvedValue([{ ...ontology, key: 'mint:DMEM', label: 'Create DMEM', resolveMention: mint }])
  mount()
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Create DMEM/ }))
  expect(mint).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use material and return' }))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Material could not be saved')
  expect(mint).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('location').textContent).toContain('/ingestion/materials')
})

it('keeps confirmation present but disabled until a result is reviewed, and resets it when the query changes', async () => {
  vi.mocked(resolveMaterial).mockResolvedValue([ontology])
  const create = vi.spyOn(apiClient, 'createRecord')
  mount()
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', true)
  fireEvent.mouseDown(await screen.findByRole('button', { name: /Dulbecco/ }))
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', false)
  fireEvent.change(screen.getByRole('textbox', { name: 'Search materials' }), { target: { value: 'water' } })
  expect(screen.getByRole('button', { name: 'Use material and return' })).toHaveProperty('disabled', true)
  expect(create).not.toHaveBeenCalled()
})
