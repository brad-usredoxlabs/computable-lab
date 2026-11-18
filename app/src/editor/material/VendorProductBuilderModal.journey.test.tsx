import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient } from '../../shared/api/client'
import { ApiError } from '../../shared/api/errors'
import type { RecordEnvelope } from '../../types/kernel'
import { VendorProductBuilderModal } from './VendorProductBuilderModal'
import { ontologyMaterialId } from './materialCreation'

const ontology = { kind: 'ontology' as const, id: 'NCIT:C185409', namespace: 'NCIT', label: "Dulbecco's Modified Eagle Medium" }
const seed = { vendor: 'sigma' as const, name: 'DMEM - high glucose', catalogNumber: 'D6429-500ML' }
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
it('recovers a committed product after a dropped response and reload without creating a second product', async () => {
  const material = { recordId: ontologyMaterialId(ontology), schemaId: 'material', payload: { kind: 'material', class: [ontology] }, meta: { contentSha: 'mat-r1' } }
  let product: RecordEnvelope | undefined
  vi.spyOn(apiClient, 'getRecord').mockImplementation(async id => {
    if (id === material.recordId) return material
    if (product?.recordId === id) return product
    throw new ApiError({ status: 404, code: 'not_found', message: 'Missing' })
  })
  vi.spyOn(apiClient, 'listRecordsByKind').mockResolvedValue({ records: [], total: 0 })
  vi.spyOn(apiClient, 'searchVendorProducts').mockResolvedValue({ items: [], vendors: [] })
  const create = vi.spyOn(apiClient, 'createRecord').mockImplementation(async (schemaId, payload) => {
    product = { schemaId, recordId: String(payload.id), payload, meta: { contentSha: 'product-r1' } }
    throw new Error('Response lost after commit')
  })
  const update = vi.spyOn(apiClient, 'updateRecord').mockResolvedValue({} as Awaited<ReturnType<typeof apiClient.updateRecord>>)
  const onSave = vi.fn()
  const props = { isOpen: true, onClose: vi.fn(), ontologyRef: ontology, initialSearchResult: seed, creationRequest: 'same-origin-turn', onSave }
  const view = render(<VendorProductBuilderModal {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Save Vendor Product' }))
  await screen.findByText('Response lost after commit')
  expect(onSave).not.toHaveBeenCalled()
  const id = product!.recordId
  view.unmount()
  render(<VendorProductBuilderModal {...props} />)
  fireEvent.click(screen.getByRole('button', { name: 'Save Vendor Product' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id })))
  expect(create).toHaveBeenCalledTimes(1)
  expect(update).toHaveBeenCalledWith(id, expect.objectContaining({ material_ref: expect.objectContaining({ id: material.recordId }) }), { expectedSha: 'product-r1' })
})
