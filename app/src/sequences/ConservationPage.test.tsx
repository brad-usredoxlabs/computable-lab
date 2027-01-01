import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {ConservationPage} from './ConservationPage'
const mocks=vi.hoisted(()=>({task:null as any,api:vi.fn()}))
vi.mock('./useRegionTask',()=>({useRegionTask:()=>mocks.task}))
vi.mock('./api',()=>({sequenceApi:mocks.api}))
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>({view:{}})}))
vi.mock('../agent/useSurfaceChat',()=>({useSurfaceChat:()=>({})}))
vi.mock('../agent/HarnessChatPane',()=>({HarnessChatPane:()=>null}))
vi.mock('../agent/ChatFocusContext',()=>({ChatFocusProvider:({children}:any)=>children}))
vi.mock('../shared/shell',()=>({AppShell:({leftPane}:any)=>leftPane}))
const members=[{sequenceId:'one',label:'Target one',accession:'TEST1.1'},{sequenceId:'two',label:'Target two',accession:'TEST2.1'},{sequenceId:'out',label:'Outgroup',accession:'TEST3.1'}]
const policy={metrics:{target_outgroup_separation_v1:{label:'Target versus outgroup separation',objective:'taxon_discrimination',numerator:'Explicit group separation',denominators:['non_gap_columns','all_columns'],weightings:['sequence_count','unique_taxa'],ambiguity:['exclude_column']}},gapEffects:{exclude_column:'Exclude columns',count_as_mismatch:'Count gaps'},uncertainty:{description:'Descriptive column standard error, unresolved with fewer than two columns.'}}
const fields={label:'Retained region choice',question:'Separate my supplied target and outgroup',metric:'target_outgroup_separation_v1',denominator:'non_gap_columns',weighting:'sequence_count',gap:'exclude_column',ambiguity:'exclude_column',coverage:0,coverageDenominator:'all_columns',membership:{one:{role:'target'},two:{role:'target'},out:{role:'outgroup'}},regions:[{start:1,end:4}],notes:'Keep my manual note'}
beforeEach(()=>{mocks.task={fields,ready:true,owned:true,snapshot:{key:'1',fields,review:null},searchRefs:[],status:'pending',patch:vi.fn(),preview:vi.fn(async()=>({results:[]})),save:vi.fn(async()=>{}),reject:vi.fn(),compile:vi.fn()};mocks.api.mockImplementation(async(path:string)=>path.split('?')[0]!.endsWith('/source')?{studyId:'STU',rows:members.map((m,i)=>({...m,revisionId:'REV'+i,aligned:'ACGT',coordinateMap:[1,2,3,4]})),members,policy,sourceScope:'Pinned alignment only'}:path.includes('/searches')?[]:{recordId:'CSET',declaration:{objective:{question:fields.question},metric:{id:fields.metric,numerator:'Actual saved formula',denominator:'non_gap_columns',weighting:'sequence_count'},groups:{target:['one'],outgroup:['out'],excluded:[{sequenceId:'two',reason:'Explicit saved exclusion'}]},gap_policy:{treatment:'exclude_column'},ambiguity_policy:{treatment:'exclude_column'},coverage:{threshold:.8,denominator:'all_columns'}},artifactRef:{id:'REVART'},declarationRef:{id:'REVDECL'},intervals:[],sourceScope:'Saved scope'})})
afterEach(()=>{cleanup();vi.clearAllMocks()})
const mount=(search='')=>render(<MemoryRouter initialEntries={['/sequences/regions/ANR?agentConversation=CNV'+search]}><Routes><Route path="/sequences/regions/:alignmentRunId" element={<ConservationPage/>}/></Routes></MemoryRouter>)
it('shows the alignment and retained choices with one native Save and collapsed policies',async()=>{
 mount();await waitFor(()=>expect(screen.getByLabelText('Region set name')).toHaveValue(fields.label));expect(screen.getByLabelText('Aligned sequences')).toHaveTextContent('ACGT');expect(screen.getByLabelText('Review notes')).toHaveValue(fields.notes)
 const save=screen.getByRole('button',{name:/^Save regions$/});expect(save).toBeEnabled();fireEvent.click(save);await waitFor(()=>expect(mocks.task.save).toHaveBeenCalledTimes(1));expect(screen.queryByRole('button',{name:/accept|approve|review and save/i})).not.toBeInTheDocument()
})
it('inspects saved group choices rather than an active draft and performs no save or preview',async()=>{
 mount('&agentInspect=original&regions=CSET');await screen.findByText('Saved regions · verified');expect(screen.getByLabelText('Saved scientific choices')).toHaveTextContent('Targets: Target one');expect(screen.getByLabelText('Saved scientific choices')).toHaveTextContent('Explicit saved exclusion');expect(screen.queryByRole('button',{name:/^Save regions$/})).not.toBeInTheDocument();expect(mocks.task.save).not.toHaveBeenCalled();expect(mocks.task.preview).not.toHaveBeenCalled()
})

it('requires an explicit retry after an unfinished save and keeps its scientific fields frozen',async()=>{
 mocks.task.status='saving';mount();const retry=await screen.findByRole('button',{name:/^Retry original save$/});expect(retry).toBeEnabled();expect(screen.getByLabelText('Scientific question')).toBeDisabled();expect(mocks.task.save).not.toHaveBeenCalled();fireEvent.click(retry);await waitFor(()=>expect(mocks.task.save).toHaveBeenCalledTimes(1));
});
