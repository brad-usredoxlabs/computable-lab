import {afterEach, expect, it, vi} from 'vitest'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {VendorProductCreateModal} from './VendorProductCreateModal'
import {vendorProductApi} from '../shared/api/vendorProductClient'
vi.mock('../shared/api/vendorProductClient',()=>({vendorProductApi:{extract:vi.fn(()=>new Promise(()=>{}))}}))
import {apiClient} from '../shared/api/client'

vi.mock('../shared/lib/integrationFlags', () => ({exaVendorEnabled: async () => true}))
vi.mock('../shared/api/client', () => ({apiClient: {searchVendorProducts:vi.fn(),searchVendorExa: vi.fn()}}))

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
  vi.mocked(apiClient.searchVendorProducts).mockResolvedValue({
    vendors:[{vendor:'thermo',success:true}],
    items:[{vendor:'thermo',catalogNumber:'TEST-42',name:'Example plate',productUrl:'https://www.thermofisher.com/search/results?query=TEST-42'}]})
  const save = openReview()
  expect(screen.queryByTestId('vendor-product-definition-select')).toBeNull()
  expect(apiClient.searchVendorExa).not.toHaveBeenCalled()
  expect(screen.queryByText('Search vendors')).toBeNull()
  fireEvent.mouseDown(await screen.findByText('Example plate'))
  expect(vendorProductApi.extract).toHaveBeenCalledWith(expect.objectContaining({labwareDraft:true,url}),expect.any(AbortSignal))
  expect(apiClient.searchVendorExa).not.toHaveBeenCalled()
  expect(apiClient.searchVendorProducts).toHaveBeenCalledWith(expect.objectContaining({q:'Fixture plate'}),expect.any(AbortSignal))
  expect(screen.getByText(/Thermo Fisher Scientific · TEST-42/)).toBeVisible()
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
    fireEvent.change(screen.getByLabelText(/Search labware products/),{target:{value:url}})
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

it('uses document suggestions for empty fields without overwriting edits or accepting a material', async () => {
  vi.mocked(vendorProductApi.extract).mockResolvedValueOnce({
    extractionId:'XDR-123', sources:[], warnings:[], candidate:{facts:[],warnings:[]},
    policy:{} as import('../types/vendorProductIntake').ProductIntakePolicy,
    suggestedMappings:[{factId:'v',field:'vendor',value:'Reported vendor'},{factId:'c',field:'catalog_number',value:'F-123'}]
  })
  const save=openReview()
  fireEvent.change(screen.getByLabelText(/Search labware products/),{target:{value:'https://vendor.example/fixture'}})
  fireEvent.click(screen.getByText('Use product link'))
  fireEvent.change(screen.getByTestId('vendor-product-vendor-input'),{target:{value:'My edit'}})
  expect(await screen.findByText(/Review document draft/)).toHaveAttribute('href','/record/XDR-123')
  expect(screen.getByTestId('vendor-product-vendor-input')).toHaveValue('My edit')
  expect(screen.getByTestId('vendor-product-catalog-input')).toHaveValue('F-123')
  expect(save).not.toHaveBeenCalled()
})

it('uses the supplier catalog number even when it is absent from the URL',async()=>{
  const productUrl='https://www.vwr.com/store/product/fixture'
  vi.mocked(apiClient.searchVendorProducts).mockResolvedValue({vendors:[{vendor:'vwr',success:true}],
    items:[{name:'Fixture plate',vendor:'vwr',catalogNumber:'V-0042',productUrl}]})
  const save=openReview()
  fireEvent.mouseDown(await screen.findByText('Fixture plate'))
  expect(screen.getByText(/VWR · V-0042/)).toBeVisible()
  expect(screen.getByTestId('vendor-product-vendor-input')).toHaveValue('VWR')
  expect(screen.getByTestId('vendor-product-catalog-input')).toHaveValue('V-0042')
  expect(save).not.toHaveBeenCalled()
})

it('treats a supplier name as a filter and keeps all descriptive terms', async () => {
  vi.mocked(apiClient.searchVendorProducts).mockResolvedValue({vendors:[{vendor:'thermo',success:true}],items:[]})
  openReview()
  fireEvent.change(screen.getByLabelText(/Search labware products/),{target:{value:'96-well plate cell culture treated Thermo Fisher'}})
  await waitFor(()=>expect(apiClient.searchVendorProducts).toHaveBeenCalledWith({
    q:'96-well plate cell culture treated',category:'labware',vendors:['thermo'],limit:60
  },expect.any(AbortSignal)))
  expect(apiClient.searchVendorProducts).toHaveBeenCalledTimes(1)
  expect(screen.getByText(/See all results/)).toHaveAttribute('href','https://www.thermofisher.com/search/results?query=96-well%20plate%20cell%20culture%20treated')
})

it('mixes suppliers and filters locally before choosing a catalog product', async () => {
  const productUrl='https://ecatalog.corning.com/en/p/3595'
  vi.mocked(apiClient.searchVendorProducts).mockResolvedValue({vendors:[{vendor:'corning',success:true}],items:[
    {vendor:'thermo',name:'First plate',catalogNumber:'T1',productUrl:'https://www.thermofisher.com/p/T1'},
    {vendor:'thermo',name:'Second plate',catalogNumber:'T2',productUrl:'https://www.thermofisher.com/p/T2'},
    {vendor:'corning',name:'Third plate',catalogNumber:'3595',productUrl},
  ]})
  const save=openReview()
  const filter=await screen.findByRole('button',{name:'Corning (1)'})
  expect(screen.getByText('Third plate').compareDocumentPosition(screen.getByText('Second plate')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(filter)
  expect(screen.queryByText('First plate')).toBeNull()
  fireEvent.mouseDown(screen.getByText('Third plate'))
  expect(screen.getByTestId('vendor-product-vendor-input')).toHaveValue('Corning')
  expect(screen.getByTestId('vendor-product-catalog-input')).toHaveValue('3595')
  expect(vendorProductApi.extract).toHaveBeenCalledWith(expect.objectContaining({url:productUrl,labwareDraft:true}),expect.any(AbortSignal))
  expect(save).not.toHaveBeenCalled()
})
