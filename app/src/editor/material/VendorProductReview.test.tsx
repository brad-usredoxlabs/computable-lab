import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { VendorProductReview } from './VendorProductReview'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import { StrictMode } from 'react'
vi.mock('../../shared/api/vendorProductClient', () => ({ vendorProductApi: { policy: vi.fn(), extract: vi.fn(), compile: vi.fn(), accept: vi.fn(), ontology: vi.fn(), download: vi.fn() } }))
const field = (label: string, path: string, type = 'string') => ({ label, target: 'material', path, type })
const policy = { fields: { material_name: field('Material name', 'name'), product_name: field('Product name', 'name'), vendor: field('Vendor', 'vendor'), catalog_number: field('Catalog number', 'catalog_number'), cas_number: field('CAS number', 'chemical_properties.cas_number'), molecular_weight: {...field('Molecular weight','molecular_weight','number'),unit:'g/mol'} }, ontologyRoles: [{id:'chemical',label:'Chemical identity',ontologies:['chebi'],prefixes:['CHEBI']},{id:'species',label:'Species',ontologies:['ncbitaxon'],prefixes:['NCBITaxon']}], source:{documentRoles:[{kind:'safety_data_sheet',pattern:'sds'}],maxBytes:1000000} }
const facts = [['material_name','Clofibrate'],['product_name','Clofibrate'],['vendor','Supplier'],['catalog_number','CAT-123'],['cas_number','637-07-0'],['molecular_weight',242.7]].map(([key,value],i)=>({id:`f${i}`,field:String(key),value:value!,evidence:{sourceId:'VPDF-PRODUCT',page:1,quote:`${value}`}}))
const extraction = { extractionId:'XDR-review',candidate:{facts,warnings:[]},warnings:[],policy,sources:[{id:'VPDF-PRODUCT',title:'Product PDF',documentKind:'product_sheet',mediaType:'application/pdf',sha256:'abc',pages:[{pageNumber:1,text:'Clofibrate CAS 637-07-0. Molecular weight 242.7 g/mol.'}]},{id:'VPDF-SDS',title:'Safety data sheet',documentKind:'safety_data_sheet',mediaType:'application/pdf',sha256:'def',pages:[]}] }
const candidate = {id:'hit',title:'Supplier full search title',url:'https://vendor.example/product',category:'catalog' as const,source:'exa' as const}
const compiled = {draftId:'DRAFT-product',revision:1,reviewHash:'review-hash',canAccept:true,diagnostics:[],result:{materialId:'MAT-clofibrate',productId:'VPR-product',label:'Clofibrate'}}
beforeEach(()=>{vi.mocked(vendorProductApi.policy).mockResolvedValue(policy);vi.mocked(vendorProductApi.extract).mockResolvedValue(extraction);vi.mocked(vendorProductApi.compile).mockResolvedValue(compiled);vi.mocked(vendorProductApi.accept).mockResolvedValue(compiled.result)})
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('lets a blocked review recheck the repaired stored evidence without editing a field or extracting again',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,compiled:{...compiled,canAccept:false,diagnostics:[{message:'The stored evidence changed'}]}})
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:'Recheck review'}))
 await screen.findByRole('button',{name:'Save product and return'})
 expect(vendorProductApi.compile).toHaveBeenCalledTimes(1)
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(1)
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
const gradeFacts=['97%','98%'].map((value,index)=>({id:`grade-${index}`,field:'grade',value,evidence:{sourceId:'VPDF-PRODUCT',page:1,quote:`Purity: ${value}`}}))
function conflictingGradeExtraction(){
 return {...extraction,policy:{...policy,fields:{...policy.fields,grade:field('Grade or purity','grade')}},candidate:{facts:[...facts,...gradeFacts],warnings:[]},compiled:{...compiled,canAccept:false,diagnostics:[{message:'Choose one value for grade'}]}}
}
it('lets the reviewer choose and switch between conflicting purity values before saving',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue(conflictingGradeExtraction())
 const accepted=vi.fn();render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={accepted}/> )
 const higher=await screen.findByRole('radio',{name:/98%/})
 const lower=screen.getByRole('radio',{name:/97%/})
 expect(higher).not.toBeChecked();expect(lower).not.toBeChecked()
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
 fireEvent.change(screen.getByRole('textbox',{name:'Catalog number'}),{target:{value:'REVIEWED-CATALOG'}})
 fireEvent.click(lower);expect(lower).toBeChecked()
 fireEvent.click(higher);expect(higher).toBeChecked();expect(lower).not.toBeChecked()
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 const save=await screen.findByRole('button',{name:'Save product and return'})
 const review=vi.mocked(vendorProductApi.compile).mock.calls[0]![0]
 expect(review.mappings.filter(row=>row.field==='grade')).toEqual([{factId:'grade-1',field:'grade',value:'98%'}])
 expect(review.mappings).toContainEqual({factId:'grade-0',field:null,value:'97%'})
 expect(review.mappings).toContainEqual(expect.objectContaining({field:'catalog_number',value:'REVIEWED-CATALOG'}))
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(1)
 fireEvent.click(save);await waitFor(()=>expect(accepted).toHaveBeenCalledWith(compiled.result))
 expect(vendorProductApi.accept).toHaveBeenCalledTimes(1)
})
it('can exclude both alternatives and choose one again without losing the evidence',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue(conflictingGradeExtraction())
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('radio',{name:'Do not use these values'}))
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await screen.findByRole('button',{name:'Save product and return'})
 expect(vi.mocked(vendorProductApi.compile).mock.calls[0]![0].mappings.filter(row=>row.field==='grade')).toEqual([])
 fireEvent.click(screen.getByRole('radio',{name:/97%/}))
 expect(screen.queryByRole('button',{name:'Save product and return'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await screen.findByRole('button',{name:'Save product and return'})
 expect(vi.mocked(vendorProductApi.compile).mock.calls[1]![0].mappings.filter(row=>row.field==='grade')).toEqual([{factId:'grade-0',field:'grade',value:'97%'}])
 expect(screen.getByRole('radio',{name:/98%/})).not.toBeChecked()
})
it('uses the initial compiled preview while requiring an explicit save',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,compiled})
 const accepted=vi.fn();render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={accepted}/> )
 const save=await screen.findByRole('button',{name:'Save product and return'})
 expect(vendorProductApi.accept).not.toHaveBeenCalled();expect(vendorProductApi.compile).not.toHaveBeenCalled()
 fireEvent.click(save)
 await waitFor(()=>expect(accepted).toHaveBeenCalledWith(compiled.result))
})
it('ingests the selected product and returns a complete journey exactly once under StrictMode',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,policy:{...policy,journey:{selectionAuthorizesIntake:true}},compiled})
 const accepted=vi.fn()
 render(<StrictMode><VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={accepted}/></StrictMode>)
 await waitFor(()=>expect(accepted).toHaveBeenCalledWith(compiled.result))
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(1)
 expect(vendorProductApi.accept).toHaveBeenCalledTimes(1)
 expect(screen.queryByRole('button',{name:'Download and extract'})).toBeNull()
})
it('pauses a journey for missing required facts instead of accepting a blocked compilation',async()=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,compiled:{...compiled,canAccept:false,diagnostics:[{message:'Review the missing Catalog number'}]}})
 render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/> )
 await screen.findByText('Review the missing Catalog number')
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
 expect(screen.getByRole('textbox',{name:'Catalog number'})).toBeEnabled()
})
it('leaving the surface prevents a pending extraction from accepting or returning',async()=>{
 let resolve!:(value:typeof extraction&{compiled:typeof compiled})=>void
 vi.mocked(vendorProductApi.extract).mockReturnValue(new Promise(done=>{resolve=done}))
 const accepted=vi.fn(),view=render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={accepted}/>)
 view.unmount();resolve({...extraction,compiled})
 await waitFor(()=>expect(vendorProductApi.extract).toHaveBeenCalledTimes(1))
 expect(vendorProductApi.accept).not.toHaveBeenCalled();expect(accepted).not.toHaveBeenCalled()
})
it('reviews evidence and editable mappings before an explicit compiled acceptance',async()=>{
 const accepted=vi.fn();render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={accepted}/> )
 await screen.findByDisplayValue('637-07-0')
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
 expect(screen.getByText('Safety data sheet')).toBeTruthy()
 fireEvent.change(screen.getByRole('textbox',{name:'CAS number'}),{target:{value:'reviewed-CAS'}})
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await screen.findByRole('button',{name:'Save product and return'})
 expect(vendorProductApi.compile).toHaveBeenCalledWith(expect.objectContaining({mappings:expect.arrayContaining([expect.objectContaining({field:'cas_number',value:'reviewed-CAS'})])}),undefined)
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(1)
 fireEvent.click(screen.getByRole('button',{name:'Save product and return'}))
 await waitFor(()=>expect(accepted).toHaveBeenCalledWith(compiled.result))
})
it('invalidates a compiled review after native edits without invoking AI again',async()=>{
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 await screen.findByDisplayValue('637-07-0');fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await screen.findByRole('button',{name:'Save product and return'})
 fireEvent.change(screen.getByRole('textbox',{name:'Catalog number'}),{target:{value:'CAT-456'}})
 expect(screen.queryByRole('button',{name:'Save product and return'})).toBeNull()
 expect(screen.getByRole('button',{name:'Review mapped fields'})).toBeEnabled()
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(1)
})
it('scopes species links to NCBI Taxonomy and retains their ontology role',async()=>{
 vi.mocked(vendorProductApi.ontology).mockResolvedValue({results:[{id:'CHEBI:1',label:'Wrong chemical',namespace:'CHEBI',uri:'https://example.test/CHEBI_1'},{id:'NCBITaxon:9606',label:'Homo sapiens',namespace:'ncbitaxon',uri:'http://purl.obolibrary.org/obo/NCBITaxon_9606'}]})
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 await screen.findByDisplayValue('637-07-0')
 fireEvent.change(screen.getByRole('combobox',{name:'Ontology role'}),{target:{value:'species'}})
 fireEvent.change(screen.getByRole('textbox',{name:'Search Species ontology'}),{target:{value:'human'}})
 fireEvent.click(await screen.findByRole('button',{name:/Homo sapiens/}))
 expect(screen.queryByText('Wrong chemical')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await waitFor(()=>expect(vendorProductApi.compile).toHaveBeenCalledWith(expect.objectContaining({ontologyLinks:[{role:'species',ref:expect.objectContaining({id:'NCBITaxon:9606',namespace:'NCBITaxon'})}]}),undefined))
})
it('restores saved ontology links and retains them when another source is extracted',async()=>{
 const links=[{role:'species',ref:{kind:'ontology' as const,id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}}]
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,ontologyLinks:links,compiled})
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 expect(await screen.findByRole('textbox',{name:'Species ontology link'})).toHaveValue('Homo sapiens')
 fireEvent.click(screen.getByText('Add a source manually'))
 fireEvent.change(screen.getByRole('textbox',{name:'Document URL (PDF or HTML)'}),{target:{value:'https://vendor.example/extra.pdf'}})
 fireEvent.click(screen.getByRole('button',{name:'Add source and extract again'}))
 await waitFor(()=>expect(vendorProductApi.extract).toHaveBeenCalledTimes(2))
 expect(screen.getByRole('textbox',{name:'Species ontology link'})).toHaveValue('Homo sapiens')
})
it('keeps a removed link removed when another source is extracted',async()=>{
 const species={role:'species',ref:{kind:'ontology' as const,id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}}
 const tissue={role:'tissue',ref:{kind:'ontology' as const,id:'UBERON:0002107',namespace:'UBERON',label:'liver'}}
 const tissueRole={id:'tissue',label:'Tissue origin',ontologies:['uberon'],prefixes:['UBERON']}
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,policy:{...policy,ontologyRoles:[...policy.ontologyRoles,tissueRole]},ontologyLinks:[species,tissue],compiled})
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 fireEvent.click(await screen.findByRole('button',{name:'Remove Homo sapiens'}))
 fireEvent.click(screen.getByText('Add a source manually'))
 fireEvent.change(screen.getByRole('textbox',{name:'Document URL (PDF or HTML)'}),{target:{value:'https://vendor.example/extra.pdf'}})
 fireEvent.click(screen.getByRole('button',{name:'Add source and extract again'}))
 await waitFor(()=>expect(vendorProductApi.extract).toHaveBeenCalledTimes(2))
 expect(screen.queryByRole('textbox',{name:'Species ontology link'})).toBeNull()
 expect(screen.getByRole('textbox',{name:'Tissue origin ontology link'})).toHaveValue('liver')
 fireEvent.click(await screen.findByRole('button',{name:'Review mapped fields'}))
 await waitFor(()=>expect(vendorProductApi.compile).toHaveBeenCalledWith(expect.objectContaining({ontologyLinks:[tissue]}),expect.anything()))
})
