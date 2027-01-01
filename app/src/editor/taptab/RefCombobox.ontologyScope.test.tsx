import {cleanup,fireEvent,render,screen} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {RefCombobox} from './RefCombobox'

vi.mock('../../shared/hooks/useTagSuggestions',()=>({useTagSuggestions:()=>({suggestions:[],loading:false})}))
vi.mock('../hooks/useResolveOntology',()=>({useResolveOntology:()=>({results:[
 {curie:'CHEBI:77322',namespace:'CHEBI',label:'methyl hexanoate'},
 {curie:'FAME-LOCAL:C6',namespace:'FAME-LOCAL',label:'Local reference compound'},
 {curie:'LMFA:07010433',namespace:'LMFA',label:'Unsupported lipid identity'},
],loading:false})}))
afterEach(cleanup)

it('offers and commits only identities allowed by the field ontology plan',()=>{
 const onSelect=vi.fn()
 render(<RefCombobox value="methyl" refKind="material" suggestionPlan={{sources:['ols','local-obo'],ontologies:['chebi','fame-local'],searchField:'keywords',isRef:true,isCombobox:true,valueShape:'ontology-ref'}} onSelect={onSelect} onCancel={vi.fn()}/>)
 expect(screen.queryByText('Unsupported lipid identity')).not.toBeInTheDocument()
 expect(screen.getByText('Local reference compound')).toBeVisible()
 fireEvent.click(screen.getByText('methyl hexanoate'))
 expect(onSelect).toHaveBeenCalledWith('methyl hexanoate','ontology',expect.objectContaining({oboId:'CHEBI:77322'}))
})
