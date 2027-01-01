import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,Route,Routes} from 'react-router-dom'
import {afterEach,expect,it,vi} from 'vitest'
const mocks=vi.hoisted(()=>({read:vi.fn(),resume:vi.fn(async()=>{}),returnToCurrent:vi.fn(async()=>{})}))
vi.mock('../shared/shell',()=>({AppShell:({leftPane}:any)=><>{leftPane}</>}))
vi.mock('./HarnessChatPane',()=>({HarnessChatPane:()=>null}))
vi.mock('./useSurfaceChat',()=>({useSurfaceChat:()=>undefined}))
vi.mock('./ChatFocusContext',()=>({ChatFocusProvider:({children}:any)=><>{children}</>}))
vi.mock('./AgentTaskProvider',()=>({useAgentTask:()=>({resumeComponent:mocks.resume,returnToCurrent:mocks.returnToCurrent})}))
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{continuation:mocks.read}}))
import {ComponentInspectionPage} from './ComponentInspectionPage'
afterEach(()=>{cleanup();vi.resetAllMocks()})
it('reads the consumer-selected saved reference without activating an editable owner; return and resume are separate gestures',async()=>{
 mocks.read.mockResolvedValue({source:{taskId:'TASK',actionId:'source',consumerActionId:'consumer',title:'Standard review'},resumeAvailable:true,outputLabels:{standard:'Selected standard'},lifecycle:{acceptedOutputs:{standard:{status:'ready',value:{id:'GCSTD-original',revisionRef:{id:'REV-original'}}}}}})
 render(<MemoryRouter initialEntries={['/agent/inspect/CNV/TASK/source?agentConversation=CNV&agentInspect=source&forActionId=consumer']}><Routes><Route path="/agent/inspect/:conversationId/:taskId/:actionId" element={<ComponentInspectionPage/>}/></Routes></MemoryRouter>)
 expect(await screen.findByText('GCSTD-original · REV-original')).toBeTruthy();expect(mocks.read).toHaveBeenCalledWith('CNV',{taskId:'TASK',actionId:'source',consumerActionId:'consumer'});expect(mocks.resume).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Return to current work'}));await waitFor(()=>expect(mocks.returnToCurrent).toHaveBeenCalledOnce());expect(mocks.resume).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Resume Standard review edits'}));await waitFor(()=>expect(mocks.resume).toHaveBeenCalledWith(expect.objectContaining({actionId:'source'})))
})
