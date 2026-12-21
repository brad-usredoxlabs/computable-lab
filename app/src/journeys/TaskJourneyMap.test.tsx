import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {useEffect,useState} from 'react'
import {TaskJourneyMap} from './TaskJourneyMap'
import {useJourneyView} from './useJourneyView'
import type {JourneyView} from '../../../server/src/journeys/types'
vi.mock('../agent/AgentTaskProvider',()=>({useAgentTask:()=>({view:local})}))
vi.mock('../shared/surfaces/registry',()=>({useSurfaceRegistry:()=>[]}))
vi.mock('./GenomicsContinuation',()=>({GenomicsContinuation:()=>null}))
vi.mock('./useJourneyView',()=>({useJourneyView:vi.fn()}))
const local={
 state:{conversationId:'CNV',revision:8,tasks:[{
  taskId:'TASK',status:'active',actions:[{actionId:'material',adapterId:'material-acquisition',status:'consumed',input:{},workingValues:{},boundResult:{references:{material:{recordId:'MAT',revision:'old'}}}}],
 }]},
 projection:{taskId:'TASK',route:'/ingestion/materials?agentConversation=CNV&agentTask=TASK&agentAction=material',journeyDefinition:'controller'},
}
const view:JourneyView={id:'TASK',definitionId:'controller',definitionVersion:1,title:'Original scientific request',status:'active',currentStepId:'action:material',lanes:[{id:'main',label:'Original request',steps:[{id:'action:material',label:'Choose material',description:'Inspect the native identity.',status:'attention',completion:'absent',execution:'idle',freshness:'unresolved',pendingChanges:null,sources:[],canOpen:true,board:'material-acquisition',href:local.projection.route,attention:'The saved native result cannot be verified.'}]}]}
afterEach(()=>{cleanup();vi.useRealTimers();vi.resetAllMocks()})
it('uses server facts even when browser task flags claim completion and focuses the current native board',()=>{
 vi.mocked(useJourneyView).mockReturnValue({key:'current',view,refresh:vi.fn()})
 render(<MemoryRouter initialEntries={[local.projection.route]}><TaskJourneyMap/><section data-journey-board="material-acquisition" tabIndex={-1}><input aria-label="Unfinished query" defaultValue="scientist edits"/></section></MemoryRouter>)
 expect(screen.getByRole('button',{name:'Choose material Needs attention'})).toBeVisible();expect(screen.queryByRole('button',{name:'Choose material Done'})).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Choose material Needs attention'}))
 fireEvent.click(screen.getByRole('button',{name:'Open Choose material'}))
 expect(document.activeElement).toBe(document.querySelector('[data-journey-board]'));expect(screen.getByLabelText('Unfinished query')).toHaveValue('scientist edits')
 expect(useJourneyView).toHaveBeenCalledWith('controller',{conversationId:'CNV',taskId:'TASK'},8,undefined)
})
it('keeps an unavailable fact reader explicit instead of falling back to browser completion flags',()=>{
 const refresh=vi.fn();vi.mocked(useJourneyView).mockReturnValue({key:'error',error:'Evidence access denied',refresh})
 render(<MemoryRouter><TaskJourneyMap/></MemoryRouter>);expect(screen.getByRole('alert')).toHaveTextContent('Evidence access denied');expect(screen.queryByTestId('journey-map')).toBeNull()
 fireEvent.click(screen.getByRole('button',{name:'Refresh journey evidence'}));expect(refresh).toHaveBeenCalledOnce()
})
it('carries board focus across native navigation and loading without starting a scientific operation',async()=>{
 vi.mocked(useJourneyView).mockReturnValue({key:'current',view,refresh:vi.fn()})
 function NativeSurface(){const location=useLocation();return <><output data-testid="route">{location.pathname}{location.search}</output>{location.pathname==='/ingestion/materials'&&<section data-journey-board="material-acquisition" tabIndex={-1}>Native review</section>}</>}
 render(<MemoryRouter initialEntries={['/runs/ORIGINAL']}><TaskJourneyMap/><NativeSurface/></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Choose material Needs attention'}))
 fireEvent.click(screen.getByRole('button',{name:'Open Choose material'}))
 await waitFor(()=>expect(document.activeElement).toBe(document.querySelector('[data-journey-board]')))
 expect(screen.getByTestId('route')).toHaveTextContent('journeyBoard=material-acquisition')
})
it('navigates to the requested historical owner even when another board with the same id is already mounted',async()=>{
 const history=structuredClone(view),step=history.lanes[0]!.steps[0]!;step.board='dna-alignment';step.href='/ingestion/dna/STUDY?agentConversation=CNV&agentTask=TASK&agentInspect=earlier'
 vi.mocked(useJourneyView).mockReturnValue({key:'history',view:history,refresh:vi.fn()})
 function NativeSurface(){return <><output data-testid="route">{useLocation().search}</output><section data-journey-board="dna-alignment" tabIndex={-1}>Mounted later revision</section></>}
 render(<MemoryRouter initialEntries={['/ingestion/dna/STUDY?agentConversation=CNV&agentTask=TASK&agentAction=later']}><TaskJourneyMap/><NativeSurface/></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Choose material Needs attention'}))
 fireEvent.click(screen.getByRole('button',{name:'Open Choose material'}))
 await waitFor(()=>expect(screen.getByTestId('route')).toHaveTextContent('agentInspect=earlier'))
})
it('waits for a slow native board without an arbitrary focus deadline',async()=>{
 vi.useFakeTimers();vi.mocked(useJourneyView).mockReturnValue({key:'slow',view,refresh:vi.fn()})
 function SlowBoard(){const [ready,setReady]=useState(false);useEffect(()=>{const timer=setTimeout(()=>setReady(true),12000);return()=>clearTimeout(timer)},[]);return ready?<section data-journey-board="material-acquisition" tabIndex={-1}>Loaded native board</section>:<p>Loading native evidence</p>}
 render(<MemoryRouter initialEntries={['/ingestion/materials?journeyBoard=material-acquisition']}><TaskJourneyMap/><SlowBoard/></MemoryRouter>)
 await act(async()=>{await vi.advanceTimersByTimeAsync(12001)})
 expect(document.activeElement).toBe(document.querySelector('[data-journey-board]'))
})

it('renders the single current-step paper journey visibly through the real wrapper, never collapsed behind a disclosure',()=>{
 const paper:JourneyView={id:'TASK-PAPER',definitionId:'controller',definitionVersion:1,title:'Take me to the paper ingestion',status:'active',currentStepId:'action:claims',lanes:[{id:'main',label:'Paper ingestion',steps:[{id:'action:claims',label:'Review and save paper claims',description:'Review a finding against its pinned PDF and save the selected claims and evidence.',status:'current',completion:'absent',execution:'idle',freshness:'current',pendingChanges:null,sources:[],canOpen:true,board:'paper-claims',href:'/literature/paper-intake'}]}]}
 vi.mocked(useJourneyView).mockReturnValue({key:'paper',view:paper,refresh:vi.fn()})
 render(<MemoryRouter><TaskJourneyMap compactSingleStep/></MemoryRouter>)
 const map=screen.getByTestId('journey-map')
 expect(map).toBeVisible()
 // No caret may hide the navigator: no details/summary ancestor, no disclosure wrapper anywhere.
 expect(map.closest('details')).toBeNull();expect(map.closest('summary')).toBeNull()
 expect(document.querySelector('.journey-map-disclosure')).toBeNull()
 expect(document.querySelectorAll('details')).toHaveLength(0)
 // One dot + one visible label for the single current step; nothing invented.
 const marker=map.querySelector('.journey-map__steps button[aria-current=step]')
 expect(marker).not.toBeNull()
 expect(marker!.querySelector('.journey-map__label')).toHaveTextContent('Review and save paper claims')
 expect(map.querySelectorAll('.journey-map__steps button')).toHaveLength(1)
 expect(screen.getByRole('button',{name:'Review and save paper claims You are here'})).toBeVisible()
 expect(screen.getByRole('heading',{name:'Take me to the paper ingestion'})).toBeVisible()
 expect(screen.getByText('Current: Review and save paper claims')).toBeVisible()
})
it('selects the explicitly inspected native action instead of a newer result or a future milestone',()=>{
 const history=structuredClone(view);history.currentStepId='action:later';history.lanes[0]!.steps=[{...history.lanes[0]!.steps[0]!,id:'action:earlier',label:'Earlier alignment',status:'completed',completion:'saved',attention:undefined},{...history.lanes[0]!.steps[0]!,id:'action:later',label:'Current regions',status:'current'}];
 vi.mocked(useJourneyView).mockReturnValue({key:'inspection',view:history,refresh:vi.fn()});render(<MemoryRouter initialEntries={['/ingestion/dna/STU?agentInspect=earlier']}><TaskJourneyMap/></MemoryRouter>);
 expect(screen.getByRole('heading',{name:'Viewing: Earlier alignment'})).toBeVisible();fireEvent.click(screen.getByRole('button',{name:'Return to current'}));expect(screen.getByRole('heading',{name:'Current regions'})).toBeVisible();
});
