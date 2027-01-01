import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiClient } from '../../shared/api/client'
import { FormulationJourneyPage } from './FormulationJourneyPage'
const propose=vi.hoisted(()=>vi.fn())
const taskState=vi.hoisted(()=>({current:null as any}))
vi.mock('../../agent/AgentTaskProvider',()=>({useAgentTask:()=>taskState.current}))
const selections=vi.hoisted(()=>[] as unknown[])
vi.mock('../../shared/shell',()=>({AppShell:({children}:{children:React.ReactNode})=><div>{children}</div>}))
vi.mock('../../shared/ai/useWorkstateProposalFlow',()=>({useWorkstateProposalFlow:()=>({card:null,proposeWorkstate:propose})}))
vi.mock('../../event-editor/material/useMaterialSearch',()=>({useMaterialSearch:()=>({query:'compound',setQuery:vi.fn(),ontologyResults:[{source:'ols4',namespace:'TEST',curie:'TEST:compound',label:'Compound'}],localResults:[{kind:'material',recordId:'MAT-compound',title:'Compound'}]})}))
vi.mock('../../event-editor/material/SolventPicker',()=>({SolventPicker:({onChange}:{onChange:(v:unknown)=>void})=><button onClick={()=>onChange(selections.shift()??{kind:'record',recordId:'MAT-solvent',label:'Solvent'})}>Choose solvent</button>}))
vi.mock('./MaterialAcquisition',()=>({MaterialAcquisition:({onResolved}:{onResolved:(result:unknown)=>void})=><button onClick={()=>onResolved({material:{kind:'record',type:'material',id:'MAT-acquired',label:'Acquired compound'}})}>Accept sidequest material</button>}))
beforeEach(()=>{vi.spyOn(apiClient,'searchMaterials').mockResolvedValue({items:[]});vi.spyOn(apiClient,'getRecord').mockImplementation(async id=>({recordId:id,schemaId:'material',payload:{kind:'material',name:'Saved material',ontology_links:[]}}))})
afterEach(()=>{taskState.current=null;cleanup();localStorage.clear();selections.length=0;vi.restoreAllMocks();vi.clearAllMocks();vi.unstubAllGlobals()})
it('opens the native preparation form over HTTP when crypto.randomUUID is unavailable',()=>{
 const getRandomValues=crypto.getRandomValues.bind(crypto)
 vi.stubGlobal('crypto',{getRandomValues})
 render(<MemoryRouter initialEntries={['/lab/formulations/new?prefillName=Stock']}><FormulationJourneyPage /></MemoryRouter>)
 expect(screen.getByLabelText('Stock concentration')).toBeTruthy()
 fireEvent.change(screen.getByLabelText('Formulation type'),{target:{value:'mixture'}})
 expect(screen.getAllByRole('button',{name:'Choose solvent'})).toHaveLength(2)
 expect(propose).not.toHaveBeenCalled()
})
it('requires explicit preparation facts and attestation before compiling; form entry does not save inventory',()=>{
  render(<MemoryRouter initialEntries={['/lab/formulations/new?prefillName=Stock']}><FormulationJourneyPage /></MemoryRouter>)
  const review=screen.getByRole('button',{name:'Review prepared stock'}) as HTMLButtonElement
  expect(review.disabled).toBe(true)
  fireEvent.click(screen.getByRole('button',{name:'Compound · saved concept'}));fireEvent.click(screen.getByRole('button',{name:'Choose solvent'}))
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
 fireEvent.click(screen.getByRole('button',{name:'Compound · saved concept'}))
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

it('shows a saved compound selection immediately and closes its long result list',()=>{
 render(<MemoryRouter><FormulationJourneyPage /></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Compound · saved concept'}))
 expect(screen.getByLabelText('Selected compound')).toHaveTextContent('Compound')
 expect(screen.queryByRole('button',{name:'TEST:compound — Compound'})).toBeNull()
 expect(propose).not.toHaveBeenCalled()
})
it('shows the selected solvent identity, hides missing-solvent controls, and preserves quantities when changing it',async()=>{
 const identity={kind:'ontology' as const,namespace:'CHEBI',id:'CHEBI:16236',label:'ethanol'}
 vi.mocked(apiClient.getRecord).mockResolvedValue({recordId:'MAT-ethanol',schemaId:'material',payload:{kind:'material',name:'Ethanol',class:[identity],ontology_links:[{role:'identity',ref:identity}]}})
 render(<MemoryRouter><FormulationJourneyPage/></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Stock concentration'),{target:{value:'1'}})
 fireEvent.change(screen.getByLabelText('Missing solvent'),{target:{value:'ethanol'}})
 selections.push({kind:'record',recordId:'MAT-ethanol',label:'Ethanol'})
 fireEvent.click(screen.getByRole('button',{name:'Choose solvent'}))
 const selected=screen.getByRole('region',{name:'Selected solvent'})
 expect(selected).toHaveTextContent('Solvent: Ethanol');expect(selected).toHaveTextContent('MAT-ethanol')
 await waitFor(()=>expect(selected).toHaveTextContent('Ontology identity: CHEBI:16236'))
 expect(screen.queryByLabelText('Missing solvent')).toBeNull();expect(screen.queryByRole('button',{name:'Acquire solvent'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Change solvent'}))
 expect(screen.getByLabelText('Missing solvent')).toHaveValue('ethanol');expect(screen.getByRole('button',{name:'Acquire solvent'})).toBeVisible()
 expect(screen.getByLabelText('Stock concentration')).toHaveValue(1)
})
it('restores a resolved solvent from the original task without offering another acquisition',async()=>{
 const fields={'prep.prep.compound':{kind:'record',type:'material',id:'MAT-compound',label:'Compound'},'prep.prep.solvent':{kind:'record',recordId:'MAT-ethanol',label:'Ethanol'},'prep.prep.concentration':'1','prep.prep.unit':'mM'}
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{originAction:{composition:[{material:'ethanol',role:'solvent'}]}}}]}]}},beginEdit:vi.fn(),update:vi.fn(),dependency:vi.fn()}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV']}><FormulationJourneyPage/></MemoryRouter>)
 expect(screen.getByRole('region',{name:'Selected solvent'})).toHaveTextContent('Ethanol');expect(screen.getByRole('region',{name:'Selected compound'})).toHaveTextContent('Compound')
 expect(screen.queryByLabelText('Missing solvent')).toBeNull();expect(screen.queryByRole('button',{name:'Acquire solvent'})).toBeNull()
 expect(screen.getByLabelText('Stock concentration')).toHaveValue(1)
 expect(taskState.current.dependency).not.toHaveBeenCalled()
})
it('hides acquisition controls for resolved mixture components while leaving unresolved rows editable',()=>{
 render(<MemoryRouter><FormulationJourneyPage/></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Formulation type'),{target:{value:'mixture'}})
 fireEvent.click(screen.getAllByRole('button',{name:'Choose solvent'})[0])
 expect(screen.queryByLabelText('Missing component 1')).toBeNull();expect(screen.queryByRole('button',{name:'Acquire component 1'})).toBeNull()
 expect(screen.getByLabelText('Missing component 2')).toBeVisible();expect(screen.getByRole('button',{name:'Acquire component 2'})).toBeVisible()
})
it('fills an already saved ontology term directly and never starts a sidequest',async()=>{
 vi.mocked(apiClient.searchMaterials).mockResolvedValue({items:[{kind:'material',recordId:'MAT-local-compound',title:'Local compound',category:'concept-only'}]})
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'MAT-local-compound',schemaId:'material',payload:{kind:'material',name:'Local compound',class:[{kind:'ontology',namespace:'TEST',id:'TEST:compound'}]}})
 const create=vi.spyOn(apiClient,'createRecord')
 render(<MemoryRouter><FormulationJourneyPage/></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'TEST:compound — Compound'}))
 expect(await screen.findByLabelText('Selected compound')).toHaveTextContent('Local compound')
 expect(screen.queryByRole('dialog')).toBeNull()
 expect(create).not.toHaveBeenCalled()
})
it('fills a saved ingredient named in an acquire field without opening intake or losing quantities',async()=>{
 vi.mocked(apiClient.searchMaterials).mockResolvedValue({items:[{kind:'material',recordId:'MAT-dmso',title:'Dimethyl sulfoxide',category:'concept-only'}]})
 vi.spyOn(apiClient,'getRecord').mockResolvedValue({recordId:'MAT-dmso',schemaId:'material',payload:{kind:'material',name:'Dimethyl sulfoxide',synonyms:['DMSO']}})
 // Mirror acknowledged fields so the durable-field hook observes the same
 // successful update that the real task provider would publish.
 const dependency=vi.fn(),update=vi.fn(async(change:any)=>{
  const working=taskState.current.interaction.workingValues,next=typeof change==='function'?change(working):change
  Object.assign(working.fields,next.fields??{})
 })
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields:{}}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{}}]}]}},beginEdit:vi.fn(),update,dependency}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV']}><FormulationJourneyPage/></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Stock concentration'),{target:{value:'2'}})
 fireEvent.change(screen.getByLabelText('Missing solvent'),{target:{value:'DMSO'}})
 fireEvent.click(screen.getByRole('button',{name:'Acquire solvent'}))
 await waitFor(()=>expect(update.mock.calls.map(([change])=>typeof change==='function'?change({fields:{}}):change)).toEqual(expect.arrayContaining([expect.objectContaining({fields:expect.objectContaining({'prep.prep.solvent':expect.objectContaining({recordId:'MAT-dmso'})})})])))
 expect(dependency).not.toHaveBeenCalled()
 expect(taskState.current.interaction.workingValues.fields['prep.prep.concentration']).toBe('2')
 expect(screen.getByLabelText('Stock concentration')).toHaveValue(2)
})

it('opens a compound sidequest under the original task instead of directly binding an unsaved ontology term',async()=>{
 const dependency=vi.fn().mockResolvedValue(undefined),update=vi.fn().mockResolvedValue(undefined)
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields:{}}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{}}]}]}},beginEdit:vi.fn(),update,dependency}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV&agentTask=TASK&agentAction=prep']}><FormulationJourneyPage /></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'TEST:compound — Compound'}))
 await waitFor(()=>expect(dependency).toHaveBeenCalledWith('compound','Compound'))
 expect(screen.queryByLabelText('Selected compound')).toBeNull()
 expect(propose).not.toHaveBeenCalled()
})

it('routes unsaved solvents and component terms into their exact sidequest slots',async()=>{
 const dependency=vi.fn().mockResolvedValue(undefined),update=vi.fn().mockResolvedValue(undefined)
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields:{}}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{}}]}]}},beginEdit:vi.fn(),update,dependency}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV&agentTask=TASK&agentAction=prep']}><FormulationJourneyPage /></MemoryRouter>)
 selections.push({kind:'ontology',namespace:'TEST',id:'TEST:solvent',label:'Solvent'})
 fireEvent.click(screen.getByRole('button',{name:'Choose solvent'}))
 await waitFor(()=>expect(dependency).toHaveBeenCalledWith('solvent','Solvent'))
 fireEvent.change(screen.getByLabelText('Formulation type'),{target:{value:'mixture'}})
 selections.push({kind:'ontology',namespace:'TEST',id:'TEST:component',label:'Component'})
 fireEvent.click(screen.getAllByRole('button',{name:'Choose solvent'})[0])
 await waitFor(()=>expect(dependency).toHaveBeenCalledWith(expect.stringMatching(/^component\./),'Component'))
 expect(update).toHaveBeenCalled()
 expect(propose).not.toHaveBeenCalled()
})

it('returns a standalone material sidequest to the mounted formulation without losing entered quantities',async()=>{
 render(<MemoryRouter><FormulationJourneyPage /></MemoryRouter>)
 fireEvent.change(screen.getByLabelText('Stock concentration'),{target:{value:'1'}})
 fireEvent.click(screen.getByRole('button',{name:'TEST:compound — Compound'}))
 expect(await screen.findByRole('dialog',{name:'Material sidequest'})).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Accept sidequest material'}))
 await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull())
 expect(screen.getByLabelText('Stock concentration')).toHaveValue(1)
 expect(screen.getByLabelText('Selected compound')).toHaveTextContent('Acquired compound')
 expect(propose).not.toHaveBeenCalled()
})

it('reads nested typed composition like the compiler without inventing a batch or stock',async()=>{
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
 await waitFor(()=>expect(dependency).toHaveBeenCalledWith(expect.stringMatching(/^component\./),'Dye one'))
 expect(update).toHaveBeenCalled()
 expect(propose).not.toHaveBeenCalled()
})

it('opens the source recipe as a planned mixture even when the draft only has a role ID',()=>{
 const sourceFormulation={name:'Blue blend',quote:'Formulation: Blue blend',components:[{material:'Carrier',volume:{value:7,unit:'mL'}},{material:'Dye',volume:{value:2,unit:'mL'}}]}
 const input={originAction:{action:'add_material',material:'mat-blend',volumeUl:100},sourceFormulation}
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields:{}}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input}]}]}},beginEdit:vi.fn(),update:vi.fn(),dependency:vi.fn()}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV&agentTask=TASK&agentAction=prep']}><FormulationJourneyPage /></MemoryRouter>)
 expect(screen.getByText(sourceFormulation.quote)).toBeTruthy()
 expect((screen.getByLabelText('Stock name') as HTMLInputElement).value).toBe('Blue blend')
 expect((screen.getByLabelText('Missing component 2') as HTMLInputElement).value).toBe('Dye')
 expect((screen.getByLabelText('Component 1 quantity') as HTMLInputElement).value).toBe('7')
 expect((screen.getByLabelText('Component 1 unit') as HTMLSelectElement).value).toBe('mL')
 expect((screen.getByLabelText('Planned batch volume') as HTMLInputElement).value).toBe('')
 expect(screen.queryByLabelText('Find compound')).toBeNull()
})

it('explains a missing whole-mixture link and reviews a restored protocol recipe without losing the chosen ingredients',async()=>{
 const sourceFormulation={name:'Blue blend',quote:'Formulation: Blue blend',components:[{material:'Carrier',volume:{value:7,unit:'mL'}},{material:'Dye',volume:{value:2,unit:'mL'}}]}
 const components=sourceFormulation.components.map(({material,volume})=>({id:material,picked:{kind:'record',recordId:'MAT-'+material,label:material},role:'other',value:String(volume.value),unit:volume.unit}))
 const fields={'prep.prep.conceptMode':'linked','prep.prep.components':components,'prep.prep.volume':'9','prep.prep.volumeUnit':'mL'}
 const update=vi.fn().mockResolvedValue(undefined)
 taskState.current={interaction:{conversationId:'CNV',taskId:'TASK',actionId:'prep',workingValues:{fields}},view:{state:{binding:{scope:'RUN'},tasks:[{taskId:'TASK',actions:[{actionId:'prep',input:{sourceFormulation}}]}]}},beginEdit:vi.fn(),update}
 render(<MemoryRouter initialEntries={['/lab/formulations/new?agentConversation=CNV']}><FormulationJourneyPage /></MemoryRouter>)
 const review=screen.getByRole('button',{name:'Review formulation'}) as HTMLButtonElement
 expect(review.disabled).toBe(true)
 expect(screen.getByText(/Select a saved record for the whole mixture/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Use protocol recipe as a local mixture'}))
 expect(review.disabled).toBe(false)
 expect(propose).not.toHaveBeenCalled()
 fireEvent.click(review)
 await waitFor(()=>expect(propose).toHaveBeenCalledWith('formulation-preparation',expect.objectContaining({
   purpose:'plan',mixtureConcept:{kind:'local',label:'Blue blend',unanchoredReason:expect.stringContaining('attached protocol')},
   components:components.map(row=>expect.objectContaining({ref:expect.objectContaining({id:row.picked.recordId})})),preparation:{volume:{value:9,unit:'mL'}}
 })))
})
