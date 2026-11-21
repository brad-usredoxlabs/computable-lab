import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { FormulationJourneyPage } from './FormulationJourneyPage'
const propose=vi.hoisted(()=>vi.fn())
const taskState=vi.hoisted(()=>({current:null as any}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>taskState.current}))
const selections=vi.hoisted(()=>[] as unknown[])
vi.mock('../../shared/shell',()=>({AppShell:({children}:{children:React.ReactNode})=><div>{children}</div>}))
vi.mock('../../shared/ai/useWorkstateProposalFlow',()=>({useWorkstateProposalFlow:()=>({card:null,proposeWorkstate:propose})}))
vi.mock('../../event-editor/material/useMaterialSearch',()=>({useMaterialSearch:()=>({query:'compound',setQuery:vi.fn(),ontologyResults:[{source:'ols4',namespace:'TEST',curie:'TEST:compound',label:'Compound'}],localResults:[]})}))
vi.mock('../../event-editor/material/SolventPicker',()=>({SolventPicker:({onChange}:{onChange:(v:unknown)=>void})=><button onClick={()=>onChange(selections.shift()??{kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'Solvent'})}>Choose solvent</button>}))
afterEach(()=>{taskState.current=null;cleanup();localStorage.clear();selections.length=0;vi.restoreAllMocks();vi.clearAllMocks()})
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

it('requires a complete mixture and explicit local-concept reason, and sends both ingredient contributions for review',async()=>{
 selections.push({kind:'record',recordId:'VPR-medium',label:'Medium'})
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'VPR-medium',schemaId:'vendor-product',payload:{kind:'vendor-product',name:'Vendor medium'}})
 render(<MemoryRouter initialEntries={['/lab/formulations/new?prefillName=Medium']}><FormulationJourneyPage /></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Formulation type'),{target:{value:'mixture'}})
 const review=screen.getByRole('button',{name:'Review prepared stock'}) as HTMLButtonElement
 const pickers=screen.getAllByRole('button',{name:'Choose solvent'})
 fireEvent.click(pickers[0]);fireEvent.click(pickers[1])
 fireEvent.change(screen.getByLabelText('Component 1 quantity'),{target:{value:'9'}})
 fireEvent.change(screen.getByLabelText('Component 1 unit'),{target:{value:'mL'}})
 fireEvent.change(screen.getByLabelText('Component 2 quantity'),{target:{value:'10'}})
 fireEvent.change(screen.getByLabelText('Component 2 unit'),{target:{value:'% v/v'}})
 fireEvent.change(screen.getByLabelText('Amount prepared'),{target:{value:'10'}})
 fireEvent.change(screen.getByLabelText('Prepared volume unit'),{target:{value:'mL'}})
 fireEvent.change(screen.getByLabelText('Prepared on'),{target:{value:'2026-11-18T10:00'}})
 fireEvent.click(screen.getByRole('checkbox'))
 expect(review.disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('Why this mixture is unanchored'),{target:{value:'No exact ontology term for this local recipe.'}})
 expect(propose).not.toHaveBeenCalled();expect(review.disabled).toBe(false)
 fireEvent.click(review)
 await waitFor(()=>expect(propose).toHaveBeenCalledWith('formulation-preparation',expect.objectContaining({mixtureConcept:{kind:'local',label:'Medium',unanchoredReason:'No exact ontology term for this local recipe.'},components:[expect.objectContaining({ref:{kind:'record',id:'VPR-medium',type:'vendor-product',label:'Vendor medium'},quantity:{value:9,unit:'mL'}}),expect.objectContaining({quantity:{value:10,unit:'% v/v'}})]})))
})

it('keeps cell density, origin, phenotype and protocol parameter explicit before preparing a suspension',async()=>{
 vi.spyOn(apiClient,'getRunProtocolView').mockResolvedValue({runId:'RUN-cell',protocolId:'PRT-cell',protocol:{recordId:'PRT-cell',schemaId:'protocol',payload:{kind:'protocol',title:'Preserved cell preparation',parameters:[{name:'source_density',unit:'cells/uL'}]}},readOnly:true,bindings:{}} as never)
 vi.spyOn(apiClient,'getRecord').mockImplementation(async id=>id==='RUN-cell'?{recordId:id,schemaId:'run',payload:{kind:'run',localProtocolRefs:[{kind:'record',type:'protocol',id:'PRT-cell'}]}}:{recordId:id,schemaId:'protocol',payload:{kind:'protocol',title:'Cell preparation',parameters:[{name:'source_density',unit:'cells/uL'}]}})
 render(<MemoryRouter initialEntries={['/lab/formulations/new?prefillName=Cell%20suspension&runId=RUN-cell']}><FormulationJourneyPage /></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Formulation type'),{target:{value:'cell'}})
 fireEvent.click(screen.getByRole('button',{name:'TEST:compound — Compound'}))
 await screen.findByRole('option',{name:'Cell preparation'})
 expect((screen.getByLabelText('Source cell density') as HTMLInputElement).value).toBe('')
 fireEvent.change(screen.getByLabelText('Source cell density'),{target:{value:'483'}})
 fireEvent.change(screen.getByLabelText('Source density unit'),{target:{value:'cells/uL'}})
 fireEvent.change(screen.getByLabelText('Growth mode'),{target:{value:'adherent'}})
 fireEvent.change(screen.getByLabelText('Preparation protocol'),{target:{value:'PRT-cell'}})
 fireEvent.change(screen.getByLabelText('Density parameter'),{target:{value:'source_density'}})
 for(const index of [0,1]){
  fireEvent.click(screen.getAllByRole('button',{name:'Choose solvent'})[index])
  fireEvent.change(screen.getByLabelText(`Component ${index+1} quantity`),{target:{value:'2'}})
  fireEvent.change(screen.getByLabelText(`Component ${index+1} unit`),{target:{value:'mL'}})
 }
 fireEvent.change(screen.getByLabelText('Amount prepared'),{target:{value:'4'}})
 fireEvent.change(screen.getByLabelText('Prepared volume unit'),{target:{value:'mL'}})
 fireEvent.change(screen.getByLabelText('Prepared on'),{target:{value:'2026-11-18T11:00'}})
 fireEvent.click(screen.getByRole('checkbox'))
 const review=screen.getByRole('button',{name:'Review prepared stock'}) as HTMLButtonElement
 expect(review.disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('Density origin'),{target:{value:'assumed'}})
 expect(review.disabled).toBe(false);fireEvent.click(review)
 await waitFor(()=>expect(propose).toHaveBeenCalledWith('formulation-preparation',expect.objectContaining({cellCulture:expect.objectContaining({density:{value:483,unit:'cells/uL',basis:'count_per_volume'},densityOrigin:'assumed',growthMode:'adherent',runId:'RUN-cell',densityParameter:'source_density'})})))
})

it('reads nested typed composition like the compiler without inventing a batch or stock',()=>{
 const dependency=vi.fn().mockResolvedValue(undefined),update=vi.fn().mockResolvedValue(undefined)
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields:{}}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{originAction:{action:'add_material',params:{composition:[{material:'Dye one',role:'solute',volumeUl:10},{material:'Dye two',role:'solute',volumeUl:10},{material:'Carrier',role:'solvent',volumeUl:9980}]}}}}]}]}},beginEdit:vi.fn(),update,dependency}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV&agentTask=TASK&agentAction=prep']}><FormulationJourneyPage /></MemoryRouter>)
 expect((screen.getByLabelText('Formulation type') as HTMLSelectElement).value).toBe('mixture')
 for(const [i,label,value] of [[1,'Dye one','10'],[2,'Dye two','10'],[3,'Carrier','9980']] as const){
  expect((screen.getByLabelText(`Missing component ${i}`) as HTMLInputElement).value).toBe(label)
  expect((screen.getByLabelText(`Component ${i} quantity`) as HTMLInputElement).value).toBe(value)
  expect((screen.getByLabelText(`Component ${i} unit`) as HTMLSelectElement).value).toBe('uL')
 }
 expect((screen.getByLabelText('Planned batch volume') as HTMLInputElement).value).toBe('')
 expect(screen.queryByLabelText('Prepared on')).toBeNull()
 expect((screen.getByRole('button',{name:'Review formulation'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'Acquire component 1'}))
 expect(update).toHaveBeenCalled()
 expect(dependency).toHaveBeenCalledWith(expect.stringMatching(/^component\./),'Dye one')
 expect(propose).not.toHaveBeenCalled()
})
