import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {afterEach,expect,it,vi} from 'vitest'
import {AgentTaskProvider,useAgentTask} from './AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{start:vi.fn(),get:vi.fn(),update:vi.fn(),advance:vi.fn(),select:vi.fn(),save:vi.fn(),settle:vi.fn()}}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const view={state:{conversationId:'CNV-test',revision:2,activeTaskId:'TASK-test',binding:{endpoint:'event-editor' as const,threadId:'original-thread',scope:'RUN-test'},tasks:[{taskId:'TASK-test',status:'waiting',context:{},currentActionId:'action-test',actions:[{actionId:'action-test',status:'pending' as const,input:{},workingValues:{query:'Saved query'}}]}]},projection:{route:'/ingestion/materials?agentConversation=CNV-test&agentTask=TASK-test',originRoute:'/runs/RUN-test',taskId:'TASK-test',binding:{endpoint:'event-editor' as const,threadId:'original-thread',scope:'RUN-test'}}}
function Probe(){const task=useAgentTask(),location=useLocation();return <><output data-testid="route">{location.pathname}{location.search}</output><output>{task?.view?.state.binding.threadId}</output><output>{String(task?.interaction?.workingValues.query??'')}</output><button onClick={()=>void task?.launch('/ingestion/materials?taskAdapter=material-acquisition&pendingCheckpoint='+encodeURIComponent(JSON.stringify({checkpointId:'cp-original',endpoint:'event-editor',threadId:'original-thread'}))+'&clarificationRequest=fact-one&door=add-from-vendor-or-ontology')}>Open interaction</button></>}
it('persists the interaction before projecting the page and restores its original conversation',async()=>{
 let finish:(value:typeof view)=>void=()=>{};vi.mocked(agentTaskApi.start).mockReturnValue(new Promise(resolve=>{finish=resolve}));vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={['/runs/RUN-test']}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 fireEvent.click(screen.getByRole('button',{name:'Open interaction'}));expect(screen.getByTestId('route').textContent).toBe('/runs/RUN-test')
 finish(view);await waitFor(()=>expect(screen.getByTestId('route').textContent).toContain('agentConversation=CNV-test'))
 expect(await screen.findByText('original-thread')).toBeTruthy()
})
it('cold-loads server working values using only task identity',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 render(<MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider><Probe/></AgentTaskProvider></MemoryRouter>)
 expect(await screen.findByText('Saved query')).toBeTruthy();expect(screen.getByText('original-thread')).toBeTruthy()
})
