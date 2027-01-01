import {useState} from 'react'
import {cleanup, fireEvent, render, screen} from '@testing-library/react'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {ProductOntologyLinks} from './ProductOntologyLinks'
import {vendorProductApi} from '../../shared/api/vendorProductClient'
import type {ProductReview} from '../../types/vendorProductIntake'

vi.mock('../../shared/api/vendorProductClient',()=>({vendorProductApi:{ontology:vi.fn()}}))
const roles=[{id:'species',label:'Species',ontologies:['ncbitaxon'],prefixes:['NCBITaxon']},{id:'tissue',label:'Tissue origin',ontologies:['uberon'],prefixes:['UBERON']}]
const organism={role:'species',ref:{kind:'ontology' as const,id:'NCBITaxon:9606',namespace:'NCBITaxon',label:'Homo sapiens'}}
const tissue={role:'tissue',ref:{kind:'ontology' as const,id:'UBERON:0002107',namespace:'UBERON',label:'liver'}}
function Editor({initial=[]}:{initial?:ProductReview['ontologyLinks']}){
 const [links,setLinks]=useState(initial)
 return <><ProductOntologyLinks roles={roles} links={links} onChange={setLinks} disabled={false}/><output data-testid="saved-links">{JSON.stringify(links)}</output></>
}
beforeEach(()=>{vi.mocked(vendorProductApi.ontology).mockImplementation(async(_query,ontologies)=>({results:ontologies.includes('uberon')?[{id:tissue.ref.id,label:tissue.ref.label,namespace:'UBERON',uri:'http://purl.obolibrary.org/obo/UBERON_0002107'}]:[{id:organism.ref.id,label:organism.ref.label,namespace:'NCBITaxon',uri:'http://purl.obolibrary.org/obo/NCBITaxon_9606'}]}))})
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('keeps a selected value visible and adds tissue without replacing organism',async()=>{
 render(<Editor/> )
 fireEvent.change(screen.getByRole('textbox',{name:'Search Species ontology'}),{target:{value:'human'}})
 fireEvent.click(await screen.findByRole('button',{name:/Homo sapiens/}))
 expect(screen.getByRole('textbox',{name:'Species ontology link'})).toHaveValue('Homo sapiens')
 fireEvent.click(screen.getByRole('button',{name:'Add another ontology link'}))
 fireEvent.change(screen.getByRole('combobox',{name:'Ontology role'}),{target:{value:'tissue'}})
 fireEvent.change(screen.getByRole('textbox',{name:'Search Tissue origin ontology'}),{target:{value:'liver'}})
 fireEvent.click(await screen.findByRole('button',{name:/liver/}))
 expect(screen.getByRole('textbox',{name:'Species ontology link'})).toHaveValue('Homo sapiens')
 expect(screen.getByRole('textbox',{name:'Tissue origin ontology link'})).toHaveValue('liver')
 expect(JSON.parse(screen.getByTestId('saved-links').textContent!)).toMatchObject([organism,tissue])
})
it('removes one existing link while retaining another role',()=>{
 render(<Editor initial={[organism,tissue]}/> )
 fireEvent.click(screen.getByRole('button',{name:'Remove Homo sapiens'}))
 expect(screen.queryByRole('textbox',{name:'Species ontology link'})).toBeNull()
 expect(screen.getByRole('textbox',{name:'Tissue origin ontology link'})).toHaveValue('liver')
 expect(JSON.parse(screen.getByTestId('saved-links').textContent!)).toEqual([tissue])
})
it('replaces the single primary identity without replacing organism or tissue links',async()=>{
 const identityRole={id:'identity',label:'Primary identity (I am)',relationship:'identity' as const,ontologies:['clo','efo'],prefixes:['CLO','EFO']}
 function PrimaryEditor(){
  const [links,setLinks]=useState<ProductReview['ontologyLinks']>([organism,tissue])
  return <><ProductOntologyLinks roles={[identityRole,...roles]} links={links} onChange={setLinks} disabled={false}/><output data-testid="identity-links">{JSON.stringify(links)}</output></>
 }
 vi.mocked(vendorProductApi.ontology).mockResolvedValue({results:[{id:'CLO:0000001',label:'Cell line fixture',namespace:'CLO',uri:'http://purl.obolibrary.org/obo/CLO_0000001'}]})
 render(<PrimaryEditor/> )
 fireEvent.click(screen.getByRole('button',{name:'Add another ontology link'}))
 fireEvent.change(screen.getByRole('textbox',{name:'Search Primary identity (I am) ontology'}),{target:{value:'cell line'}})
 fireEvent.click(await screen.findByRole('button',{name:/Cell line fixture/}))
 vi.mocked(vendorProductApi.ontology).mockResolvedValue({results:[{id:'EFO:0000001',label:'Better identity fixture',namespace:'EFO',uri:'http://www.ebi.ac.uk/efo/EFO_0000001'}]})
 fireEvent.click(screen.getByRole('button',{name:'Change primary identity'}))
 fireEvent.change(screen.getByRole('textbox',{name:'Search Primary identity (I am) ontology'}),{target:{value:'better'}})
 fireEvent.click(await screen.findByRole('button',{name:/Better identity fixture/}))
 const links=JSON.parse(screen.getByTestId('identity-links').textContent!) as ProductReview['ontologyLinks']
 expect(links.filter(link=>link.role==='identity')).toEqual([expect.objectContaining({ref:expect.objectContaining({id:'EFO:0000001'})})])
 expect(links).toEqual(expect.arrayContaining([organism,tissue]));expect(links).toHaveLength(3)
})
