import * as productJobs from '../../shared/api/productJobs'
import {agentTaskApi} from '../../shared/api/agentTaskClient'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { VendorProductReview } from './VendorProductReview'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import { StrictMode } from 'react'
const controllerState=vi.hoisted(()=>({current:null as any}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>controllerState.current}))
vi.mock('../../shared/api/vendorProductClient', () => ({ vendorProductApi: { policy: vi.fn(), extract: vi.fn(), compile: vi.fn(), accept: vi.fn(), ontology: vi.fn(), download: vi.fn() } }))
const field = (label: string, path: string, type = 'string') => ({ label, target: 'material', path, type })
const policy = { fields: { material_name: field('Material name', 'name'), product_name: field('Product name', 'name'), vendor: field('Vendor', 'vendor'), catalog_number: field('Catalog number', 'catalog_number'), package_size:field('Package size','package_size'), cas_number: field('CAS number', 'chemical_properties.cas_number'), molecular_weight: {...field('Molecular weight','molecular_weight','number'),unit:'g/mol'} }, ontologyRoles: [{id:'chemical',label:'Chemical identity',ontologies:['chebi'],prefixes:['CHEBI']},{id:'species',label:'Species',ontologies:['ncbitaxon'],prefixes:['NCBITaxon']}], source:{documentRoles:[{kind:'safety_data_sheet',pattern:'sds'}],maxBytes:1000000} }
const facts = [['material_name','Clofibrate'],['product_name','Clofibrate'],['vendor','Supplier'],['catalog_number','CAT-123'],['cas_number','637-07-0'],['molecular_weight',242.7]].map(([key,value],i)=>({id:`f${i}`,field:String(key),value:value!,evidence:{sourceId:'VPDF-PRODUCT',page:1,quote:`${value}`}}))
const extraction = { extractionId:'XDR-review',candidate:{facts,warnings:[]},warnings:[],policy,sources:[{id:'VPDF-PRODUCT',title:'Product PDF',documentKind:'product_sheet',mediaType:'application/pdf',sha256:'abc',pages:[{pageNumber:1,text:'Clofibrate CAS 637-07-0. Molecular weight 242.7 g/mol.'}]},{id:'VPDF-SDS',title:'Safety data sheet',documentKind:'safety_data_sheet',mediaType:'application/pdf',sha256:'def',pages:[]}] }
const candidate = {id:'hit',title:'Supplier full search title',url:'https://vendor.example/product',category:'catalog' as const,source:'exa' as const}
const compiled = {draftId:'DRAFT-product',revision:1,reviewHash:'review-hash',canAccept:true,diagnostics:[],result:{materialId:'MAT-clofibrate',productId:'VPR-product',label:'Clofibrate'}}
beforeEach(()=>{vi.mocked(vendorProductApi.policy).mockResolvedValue(policy);vi.mocked(vendorProductApi.extract).mockResolvedValue(extraction);vi.mocked(vendorProductApi.compile).mockResolvedValue(compiled);vi.mocked(vendorProductApi.accept).mockResolvedValue(compiled.result)})
afterEach(()=>{cleanup();controllerState.current=null;vi.resetAllMocks()})
it('offers a material-only save when the scrape has no catalog identity, retaining its recovered facts',async()=>{
 const materialFacts=facts.filter(fact=>!['product_name','catalog_number'].includes(fact.field));
 const partial={...compiled,result:{materialId:'MAT-clofibrate',label:'Clofibrate',intakeKind:'material' as const,missingProductFields:['Catalog number']}};
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,candidate:{facts:materialFacts,warnings:[]},requiresReview:true,compiled:partial});
 vi.mocked(vendorProductApi.accept).mockResolvedValue(partial.result);
 const accepted=vi.fn();render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={accepted}/>);
 const save=await screen.findByRole('button',{name:'Save material and return'});
 expect(screen.getByText(/material concept can be saved/)).toBeVisible();expect(save).toBeEnabled();
 expect(screen.getByRole('textbox',{name:'CAS number'})).toHaveValue('637-07-0');
 expect(screen.getByRole('textbox',{name:'Catalog number'})).toHaveValue('');
 expect(vendorProductApi.accept).not.toHaveBeenCalled();fireEvent.click(save);
 await waitFor(()=>expect(accepted).toHaveBeenCalledWith(partial.result));
});
it('sends selected metadata on both the initial request and retry for any vendor',async()=>{
 const selected={...candidate,url:'https://another-supplier.example/methanol',title:'Methanol | Another supplier',snippet:'Catalog M42. Size 1 L.'}
 vi.mocked(vendorProductApi.extract).mockRejectedValueOnce(new Error('Backend restarted')).mockResolvedValueOnce(extraction)
 render(<VendorProductReview candidate={selected} onBack={vi.fn()} onAccepted={vi.fn()}/>)
 fireEvent.click(await screen.findByRole('button',{name:'Try again'}))
 await screen.findByRole('textbox',{name:'Vendor'})
 expect(vendorProductApi.extract).toHaveBeenCalledTimes(2)
 for(const [input] of vi.mocked(vendorProductApi.extract).mock.calls)expect(input).toMatchObject({url:selected.url,title:selected.title,snippet:selected.snippet})
})
it('shows several package sizes as available options without requiring one bottle to be chosen',async()=>{
 const sizes=['500 mL','1 L'].map((value,index)=>({id:`size-${index}`,field:'package_size',value,evidence:{sourceId:'VPDF-PRODUCT',page:1,quote:value}}))
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,requiresReview:true,candidate:{facts:[...facts,...sizes],warnings:[]},compiled})
 render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/>)
 expect(await screen.findByRole('region',{name:'Available package sizes'})).toHaveTextContent('500 mL · 1 L')
 expect(screen.getByText(/No package is selected or received/)).toBeVisible()
 expect(screen.queryAllByRole('radio')).toHaveLength(0)
 expect(screen.getByRole('button',{name:'Save product and return'})).toBeEnabled()
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
it('retains catalog details after a failed initial request and requires review of restored details before saving',async()=>{
 const suggestedMappings=[...facts.filter(fact=>!['vendor','catalog_number'].includes(fact.field)).map(fact=>({factId:fact.id,field:fact.field,value:fact.value})),{factId:'manual:vendor',field:'vendor',value:'Sigma-Aldrich'},{factId:'manual:catalog_number',field:'catalog_number',value:'B7273'},{factId:'manual:package_size',field:'package_size',value:'100 mg'}]
 vi.mocked(vendorProductApi.extract).mockRejectedValueOnce(new Error('Backend reloaded')).mockResolvedValueOnce({...extraction,suggestedMappings,requiresReview:true,compiled,policy:{...policy,journey:{selectionAuthorizesIntake:true}}})
 render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/>)
 fireEvent.click(await screen.findByRole('button',{name:'Try again'}))
 expect(await screen.findByRole('textbox',{name:'Vendor'})).toHaveValue('Sigma-Aldrich')
 expect(screen.getByRole('textbox',{name:'Catalog number'})).toHaveValue('B7273')
 expect(screen.getByRole('textbox',{name:'Package size'})).toHaveValue('100 mg')
 expect(screen.getByRole('textbox',{name:'CAS number'})).toHaveValue('637-07-0')
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
 expect(screen.getByRole('button',{name:'Save product and return'})).toBeEnabled()
})
it('keeps reviewed vendor, catalog and package fields when adding another source',async()=>{
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/>)
 fireEvent.change(await screen.findByRole('textbox',{name:'Vendor'}),{target:{value:'Reviewed supplier'}})
 fireEvent.change(screen.getByRole('textbox',{name:'Catalog number'}),{target:{value:'REVIEWED-123'}})
 fireEvent.change(screen.getByRole('textbox',{name:'Package size'}),{target:{value:'100 mg'}})
 fireEvent.click(screen.getByText('Add a source manually'))
 fireEvent.change(screen.getByRole('textbox',{name:'Document URL (PDF or HTML)'}),{target:{value:'https://vendor.example/extra'}})
 fireEvent.click(screen.getByRole('button',{name:'Add source and extract again'}))
 await waitFor(()=>expect(vendorProductApi.extract).toHaveBeenCalledTimes(2))
 await waitFor(()=>expect(screen.getByRole('textbox',{name:'Vendor'})).toBeEnabled())
 expect(screen.getByRole('textbox',{name:'Vendor'})).toHaveValue('Reviewed supplier')
 expect(screen.getByRole('textbox',{name:'Catalog number'})).toHaveValue('REVIEWED-123')
 expect(screen.getByRole('textbox',{name:'Package size'})).toHaveValue('100 mg')
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await waitFor(()=>expect(vendorProductApi.compile).toHaveBeenCalledWith(expect.objectContaining({mappings:expect.arrayContaining([
  expect.objectContaining({field:'vendor',value:'Reviewed supplier'}),expect.objectContaining({field:'catalog_number',value:'REVIEWED-123'}),expect.objectContaining({field:'package_size',value:'100 mg'}),
 ])}),undefined))
})
it('restores an unfinished task paste without restarting downloads and persists its edited text',async()=>{
 const update=vi.fn().mockResolvedValue(undefined)
 controllerState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'ACTION',workingValues:{paused:true,pastedSource:{text:'CAS 67-68-5',url:'https://vendor.example/specifications'},pastedDocumentKind:'specification_sheet'}},beginEdit:vi.fn(),update}
 render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/>)
 const input=await screen.findByRole('textbox',{name:'Pasted specifications'})
 expect(input).toHaveValue('CAS 67-68-5');expect(input).toBeEnabled()
 expect(vendorProductApi.extract).not.toHaveBeenCalled()
 fireEvent.change(input,{target:{value:'CAS 67-68-5\nMolecular Formula C2H6OS'}})
 expect(update).toHaveBeenCalledWith(expect.objectContaining({paused:true,pastedSource:{text:'CAS 67-68-5\nMolecular Formula C2H6OS',url:'https://vendor.example/specifications'}}))
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
it('lets a user paste specifications while a download is stuck and ignores its late result without auto-saving',async()=>{
 let finishDownload!:(value:typeof extraction&{compiled:typeof compiled})=>void
 vi.mocked(vendorProductApi.extract).mockReturnValueOnce(new Promise(resolve=>{finishDownload=resolve})).mockResolvedValueOnce({...extraction,compiled})
 render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/>)
 fireEvent.click(screen.getByRole('button',{name:'Paste specifications'}))
 const text='CAS 67-68-5\nMolecular Formula C2H6OS\nMolecular Weight (g/mol) 78.13'
 fireEvent.change(screen.getByRole('textbox',{name:'Pasted specifications'}),{target:{value:text}})
 fireEvent.change(screen.getByRole('textbox',{name:'Copied from URL'}),{target:{value:'https://vendor.example/specifications'}})
 fireEvent.click(screen.getByRole('button',{name:'Extract pasted specifications'}))
 await waitFor(()=>expect(vendorProductApi.extract).toHaveBeenCalledWith(expect.objectContaining({url:candidate.url,pastedSource:{text,url:'https://vendor.example/specifications'},documentKind:'specification_sheet'}),expect.any(AbortSignal)))
 await screen.findByRole('button',{name:'Save product and return'})
 finishDownload({...extraction,compiled:{...compiled,canAccept:false}})
 await waitFor(()=>expect(vi.mocked(vendorProductApi.extract).mock.calls[0]![1]!.aborted).toBe(true))
 expect(screen.getByRole('button',{name:'Save product and return'})).toBeEnabled()
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
it('keeps pasted text available for correction when its extraction fails',async()=>{
 vi.mocked(vendorProductApi.extract).mockRejectedValueOnce(new Error('Vendor blocks downloads')).mockRejectedValueOnce(new Error('Extraction unavailable'))
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/>)
 await screen.findByText('Vendor blocks downloads')
 fireEvent.click(screen.getByRole('button',{name:'Paste specifications'}))
 fireEvent.change(screen.getByRole('textbox',{name:'Pasted specifications'}),{target:{value:'CAS 67-68-5'}})
 fireEvent.click(screen.getByRole('button',{name:'Extract pasted specifications'}))
 await screen.findByText('Extraction unavailable')
 expect(screen.getByRole('textbox',{name:'Pasted specifications'})).toHaveValue('CAS 67-68-5')
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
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
it.each([false,true])('restores manual fields without blanking supplied values (empty first: %s)',async emptyFirst=>{
 vi.mocked(vendorProductApi.extract).mockResolvedValue({...extraction,candidate:{facts:[facts[2]!],warnings:[]},suggestedMappings:[{factId:'f2',field:'vendor',value:'Supplier'},...((emptyFirst?['','DMEM']:['DMEM','']).map(value=>({factId:'manual:material_name',field:'material_name',value}))),{factId:'manual:catalog_number',field:'catalog_number',value:'D6429-500ML'}]})
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/> )
 await screen.findByRole('button',{name:'Review mapped fields'})
 expect(screen.getAllByRole('textbox',{name:'Material name'})).toHaveLength(1)
 expect(screen.getByRole('textbox',{name:'Material name'})).toHaveValue('DMEM')
 expect(screen.getByRole('textbox',{name:'Catalog number'})).toHaveValue('D6429-500ML')
 fireEvent.click(screen.getByRole('button',{name:'Review mapped fields'}))
 await waitFor(()=>expect(vendorProductApi.compile).toHaveBeenCalled())
 const mappings=vi.mocked(vendorProductApi.compile).mock.calls[0]![0].mappings
 expect(new Set(mappings.map(row=>row.factId)).size).toBe(mappings.length)
})

it('moves on at job acknowledgement without accepting the product',async()=>{
 const task={conversationId:'CNV',taskId:'TASK',actionId:'ACTION'}
 const compose=vi.fn().mockResolvedValue(undefined)
 const owner={taskId:'TASK',actions:[{actionId:'ACTION'}]}
 controllerState.current={compose,interaction:{...task,workingValues:{vendorCandidate:candidate}},
   view:{state:{tasks:[owner]},projection:{nextAfterIntake:'Another choice'}}}
 const review=vi.spyOn(agentTaskApi,'review').mockResolvedValue(null)
 const notices=vi.spyOn(productJobs,'productNotices').mockReturnValue([{key:productJobs.jobKey({task,url:candidate.url}),user:null,route:'/',message:'Intake queued',done:false}])
 try{
   vi.mocked(vendorProductApi.extract).mockReturnValue(new Promise(()=>{}))
   render(<VendorProductReview candidate={candidate} autoComplete onBack={vi.fn()} onAccepted={vi.fn()}/>)
   await waitFor(()=>expect(compose).toHaveBeenCalledWith('defer','ACTION'))
   expect(vendorProductApi.accept).not.toHaveBeenCalled()
 }finally{review.mockRestore();notices.mockRestore()}
})

it('takes the reviewer straight to a missing required field instead of rechecking unchanged input',async()=>{
 const required = {...policy,fields:{...policy.fields,material_name:{...policy.fields.material_name,required:true}}}
 const missing = {...extraction,policy:required,candidate:{facts:facts.slice(1),warnings:[]},
   compiled:{...compiled,canAccept:false,diagnostics:[{message:'Review the missing Material name'}]}}
 vi.mocked(vendorProductApi.extract).mockResolvedValue(missing)
 render(<VendorProductReview candidate={candidate} onBack={vi.fn()} onAccepted={vi.fn()}/>)
 fireEvent.click(await screen.findByRole('button',{name:'Enter Material name'}))
 const input = screen.getByRole('textbox',{name:'Material name'})
 expect(screen.getByText(/The vendor product name stays separate/)).toBeTruthy()
 expect(input).toHaveFocus()
 expect(screen.queryByText('Recheck review')).toBeNull()
 fireEvent.change(input,{target:{value:'Reviewed name'}})
 fireEvent.click(screen.getByText('Review mapped fields'))
 await screen.findByText('Save product and return')
 expect(vendorProductApi.accept).not.toHaveBeenCalled()
})
