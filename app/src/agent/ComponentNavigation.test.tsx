import {act,cleanup,fireEvent,render,renderHook,screen,waitFor} from '@testing-library/react'
import {MemoryRouter,useLocation} from 'react-router-dom'
import {afterEach,expect,it,vi} from 'vitest'
import {AgentTaskProvider,useAgentTask} from './AgentTaskProvider'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import type {AgentTaskView,ComponentContext} from '../types/agentTask'
vi.mock('../shared/api/agentTaskClient',()=>({agentTaskApi:{get:vi.fn(),update:vi.fn(),continuation:vi.fn(),transition:vi.fn(),resume:vi.fn(),advance:vi.fn()}}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const binding={endpoint:'sequences' as const,threadId:'original'}
const view:AgentTaskView={state:{conversationId:'CNV-fixture',revision:2,activeTaskId:'TASK-fixture',binding,tasks:[{taskId:'TASK-fixture',status:'waiting',context:{},currentActionId:'producer',actions:[{actionId:'producer',status:'pending',adapterId:'sequence-library',input:{},workingValues:{fields:{label:'Keep me'}}}]}]},projection:{route:'/sequences/library?agentConversation=CNV-fixture&agentTask=TASK-fixture',originRoute:'/sequences',taskId:'TASK-fixture',binding}}
const context:ComponentContext={source:{taskId:'TASK-fixture',actionId:'producer',component:'sequence-library',title:'Sequence Library',status:'pending'},lifecycle:{contractHash:'displayed-contract',pendingReview:null,acceptedOutputs:{collectionRevision:{status:'ready',value:{id:'REV-selected'}}},destinations:[{id:'align-collection',component:'dna-alignment',title:'Align reviewed collection',status:'ready',transitionSupported:true,evidenceHash:'displayed-evidence'}]},currentRoute:view.projection.route,inspectionRoute:'/agent/inspect/CNV-fixture/TASK-fixture/producer?agentConversation=CNV-fixture&agentInspect=producer',outputLabels:{collectionRevision:'Saved collection'},resumeAvailable:false}
function wrapper({children}:{children:React.ReactNode}){return <MemoryRouter initialEntries={[view.projection.route]}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>}
it('flushes buffered edits and queued writes before capturing revision; keeps the displayed saved-input hashes and follows only the server route',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 const next={...view,state:{...view.state,revision:3}},opened={...view,state:{...view.state,revision:4},projection:{...view.projection,route:'/server-selected?agentConversation=CNV-fixture'}}
 vi.mocked(agentTaskApi.update).mockResolvedValue(next);vi.mocked(agentTaskApi.transition).mockResolvedValue(opened)
 const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy())
 let flush!:(()=>void),pending!:Promise<void>
 act(()=>{hook.result.current!.registerWorkingFlush(async()=>{await new Promise<void>(resolve=>{flush=resolve});await hook.result.current!.update({fields:{label:'Buffered edit'}})});pending=hook.result.current!.continueComponent(context,'align-collection')})
 await waitFor(()=>expect(flush).toBeTypeOf('function'));expect(agentTaskApi.transition).not.toHaveBeenCalled()
 await act(async()=>{flush();await pending})
 expect(agentTaskApi.transition).toHaveBeenCalledWith('CNV-fixture',expect.objectContaining({taskId:'TASK-fixture',sourceActionId:'producer',expectedRevision:3,transitionId:'align-collection',contractHash:'displayed-contract',evidenceHash:'displayed-evidence',disposition:'keep-working-values'}))
 expect(hook.result.current!.view!.projection.route).toBe('/server-selected?agentConversation=CNV-fixture');expect(agentTaskApi.continuation).not.toHaveBeenCalled()
})
it('blocks navigation after a failed flush, leaving ownership and pending review intact',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view);const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy())
 hook.result.current!.registerWorkingFlush(async()=>{throw new Error('Conflicting edit')})
 await act(async()=>{await expect(hook.result.current!.continueComponent(context,'align-collection')).rejects.toThrow('Conflicting edit')})
 expect(agentTaskApi.transition).not.toHaveBeenCalled();expect(hook.result.current!.interaction!.actionId).toBe('producer')
})
it('pins inspection to the selected consumer and never resumes an owner when opening or returning from history',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view);vi.mocked(agentTaskApi.continuation).mockResolvedValue(context)
 const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.interaction).toBeTruthy())
 const source={taskId:'TASK-fixture',actionId:'producer',consumerActionId:'consumer'}
 await act(async()=>{await hook.result.current!.inspectComponent(source)})
 expect(agentTaskApi.continuation).toHaveBeenCalledWith('CNV-fixture',source);expect(hook.result.current!.interaction!.actionId).toBe('producer')
 await act(async()=>{await hook.result.current!.returnToCurrent()});expect(agentTaskApi.resume).not.toHaveBeenCalled();expect(agentTaskApi.transition).not.toHaveBeenCalled()
})
it('offers actual declared controls, identifies the saved version and retains the original thread after navigation',async()=>{
 vi.mocked(agentTaskApi.get).mockResolvedValue(view);vi.mocked(agentTaskApi.continuation).mockResolvedValue(context)
 vi.mocked(agentTaskApi.transition).mockResolvedValue({...view,state:{...view.state,revision:3},projection:{...view.projection,route:'/ingestion/dna?agentConversation=CNV-fixture'}})
 function Probe(){const task=useAgentTask(),location=useLocation();return <><div ref={task?.setNoticeContainer}/><output data-testid="route">{location.pathname}</output></>}
 render(wrapper({children:<Probe/>}));expect(await screen.findByText('REV-selected')).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'Align reviewed collection'}));await waitFor(()=>expect(screen.getByTestId('route').textContent).toBe('/ingestion/dna'))
 expect(agentTaskApi.transition).toHaveBeenCalledTimes(1)
})
it('binds continued dialogue to a completed saved producer without manufacturing an editable owner',async()=>{
 const saved:AgentTaskView=structuredClone(view);saved.state.activeTaskId=null;delete saved.state.tasks[0]!.currentActionId;saved.state.tasks[0]!.status='completed';saved.state.tasks[0]!.actions[0]!.status='consumed';saved.projection.componentSourceActionId='producer';saved.projection.turnPurpose='continue'
 vi.mocked(agentTaskApi.get).mockResolvedValue(saved);const hook=renderHook(()=>useAgentTask(),{wrapper});await waitFor(()=>expect(hook.result.current?.view).toBeTruthy())
 await act(async()=>{expect(await hook.result.current!.prepareTurn(binding)).toEqual({conversationId:'CNV-fixture',taskId:'TASK-fixture',actionId:'producer',expectedRevision:2,purpose:'continue'})})
 expect(hook.result.current!.interaction).toBeUndefined();expect(agentTaskApi.resume).not.toHaveBeenCalled()
})

it('explains the AI lock and re-enables a ready destination after a response without a transition',async()=>{
 const pending=structuredClone(view);pending.state.tasks[0]!.turns=[{phase:'compiling',messageId:'pending'} as any]
 vi.mocked(agentTaskApi.get).mockResolvedValue(pending);vi.mocked(agentTaskApi.continuation).mockResolvedValue(context)
 let controller:ReturnType<typeof useAgentTask>
 function Probe(){controller=useAgentTask();return <div ref={controller?.setNoticeContainer}/>}
 render(wrapper({children:<Probe/>}));expect(await screen.findByText('REV-selected')).toBeTruthy()
 expect(screen.getByRole('button',{name:'Align reviewed collection'})).toBeDisabled();expect(screen.getByRole('status').textContent).toContain('Preparing AI response')
 const finished=structuredClone(pending);finished.state.revision++;finished.state.tasks[0]!.turns![0]!.phase='responded'
 act(()=>controller!.observe(finished))
 await waitFor(()=>expect(screen.getByRole('button',{name:'Align reviewed collection'})).toBeEnabled());expect(screen.queryByText(/Preparing AI response/)).toBeNull();expect(agentTaskApi.transition).not.toHaveBeenCalled()
})
