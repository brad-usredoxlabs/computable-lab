import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { FormulationJourneyPage } from './FormulationJourneyPage'
const propose=vi.hoisted(()=>vi.fn())
vi.mock('../../shared/shell',()=>({AppShell:({children}:{children:React.ReactNode})=><div>{children}</div>}))
vi.mock('../../shared/ai/useWorkstateProposalFlow',()=>({useWorkstateProposalFlow:()=>({card:null,proposeWorkstate:propose})}))
vi.mock('../../event-editor/material/useMaterialSearch',()=>({useMaterialSearch:()=>({query:'compound',setQuery:vi.fn(),ontologyResults:[{source:'ols4',namespace:'TEST',curie:'TEST:compound',label:'Compound'}],localResults:[]})}))
vi.mock('../../event-editor/material/SolventPicker',()=>({SolventPicker:({onChange}:{onChange:(v:unknown)=>void})=><button onClick={()=>onChange({kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'Solvent'})}>Choose solvent</button>}))
afterEach(()=>{cleanup();localStorage.clear();vi.clearAllMocks()})
it('requires explicit preparation facts and attestation before compiling; form entry does not save inventory',()=>{
  render(<MemoryRouter initialEntries={['/lab/formulations/new?prefillName=Stock']}><FormulationJourneyPage /></MemoryRouter>)
  const review=screen.getByRole('button',{name:'Review prepared stock'}) as HTMLButtonElement
  expect(review.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button',{name:'TEST:compound — Compound'}));fireEvent.click(screen.getByRole('button',{name:'Choose solvent'}))
  fireEvent.change(screen.getByLabelText('Stock concentration'),{target:{value:'1'}})
  fireEvent.change(screen.getByLabelText('Concentration unit'),{target:{value:'mM'}})
  expect((screen.getByLabelText('Amount prepared') as HTMLInputElement).value).toBe('')
  expect((screen.getByLabelText('Prepared on') as HTMLInputElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('Amount prepared'),{target:{value:'1'}})
  fireEvent.change(screen.getByLabelText('Prepared volume unit'),{target:{value:'mL'}})
  fireEvent.change(screen.getByLabelText('Prepared on'),{target:{value:'2026-11-18T10:00'}})
  expect(review.disabled).toBe(true)
  expect(propose).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(review.disabled).toBe(false)
  fireEvent.click(review)
  expect(propose).toHaveBeenCalledWith('formulation-preparation',expect.objectContaining({concentration:{value:1,unit:'mM',basis:'molar'},preparation:expect.objectContaining({attested:true,volume:{value:1,unit:'mL'}})}))
})
