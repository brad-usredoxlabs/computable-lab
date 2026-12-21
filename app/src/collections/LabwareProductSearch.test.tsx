import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {VendorProductCreateModal} from './VendorProductCreateModal'
import {apiClient} from '../shared/api/client'

vi.mock('../shared/lib/integrationFlags', () => ({exaVendorEnabled: async () => true}))
vi.mock('../shared/api/client', () => ({apiClient: {searchVendorExa: vi.fn()}}))

afterEach(() => {cleanup(); localStorage.clear(); vi.clearAllMocks()})

function openReview() {
  const save = vi.fn().mockResolvedValue(undefined)
  render(<VendorProductCreateModal inline isOpen initialDefinitionId="DEF-1" recordId="VPR-1"
    definitions={[{recordId:'DEF-1',schemaId:'',payload:{display_name:'Fixture plate'}}]}
    onSave={save} onSuccess={() => {}} onClose={() => {}} />)
  return save
}

it('uses labware search and the saved definition, then submits only on explicit save', async () => {
  const url = 'https://www.thermofisher.com/order/catalog/product/TEST-42'
  vi.mocked(apiClient.searchVendorExa).mockResolvedValue({configured:true,query:'Fixture plate',
    items:[{source:'exa',category:'labware',title:'Example plate',id:'ex',url}]})
  const save = openReview()
  expect(screen.queryByTestId('vendor-product-definition-select')).toBeNull()
  expect(apiClient.searchVendorExa).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Search vendors'))
  fireEvent.click(await screen.findByText('Example plate'))
  expect(apiClient.searchVendorExa).toHaveBeenCalledWith(expect.objectContaining({q:'Fixture plate',category:'labware'}))
  expect(screen.getByTestId('vendor-product-catalog-input')).toHaveValue('TEST-42')
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Save product and continue'))
  await waitFor(() => expect(save).toHaveBeenCalledWith({
    kind:'vendor-product',id:'VPR-1',name:'Example plate',vendor:'Thermo Fisher Scientific',
    catalog_number:'TEST-42',product_url:url,labware_definition_ref:{kind:'record',id:'DEF-1',type:'labware'}
  }))
})

it('accepts direct links and clears stale vendor details when changing products', () => {
  const save = openReview()
  const pick = (url:string) => {
    fireEvent.change(screen.getByLabelText(/Search vendor catalogs/),{target:{value:url}})
    fireEvent.click(screen.getByText('Use product link'))
  }
  pick('https://www.thermofisher.com/order/catalog/product/ABC42')
  fireEvent.click(screen.getByText('Change product'))
  pick('https://example.org/product/42')
  expect(screen.getByTestId('vendor-product-vendor-input')).toHaveValue('')
  expect(screen.getByTestId('vendor-product-catalog-input')).toHaveValue('')
  fireEvent.click(screen.getByText('Save product and continue'))
  expect(save).not.toHaveBeenCalled()
  expect(apiClient.searchVendorExa).not.toHaveBeenCalled()
})
