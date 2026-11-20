import {afterEach,expect,it,vi} from 'vitest'
import {cleanup,render,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import type {SurfaceChat} from './useOwnedSurfaceChat'
const task=vi.hoisted(()=>({loading:false,error:'',connect:undefined,view:{state:{conversationId:'CNV-one',activeTaskId:null,binding:{endpoint:'event-editor',scope:'RUN-one',threadId:'original'},tasks:[{taskId:'TASK-one',status:'completed',actions:[]}]},projection:{originRoute:'/runs/RUN-one',taskId:'TASK-one',delivery:{mode:'preview',payload:{deliveryId:'saved-attach',prompt:'Attach the source',result:{success:true,notes:['Attached the reviewed revision.']},nativeSelection:{runId:'RUN-one',protocolId:'PRT-one',revisionRef:{id:'REV-one'}}}}}}}))
vi.mock('./AgentTaskProvider',()=>({useAgentTask:()=>task}))
import {AgentTaskBridge} from './AgentTaskBridge'
afterEach(()=>{cleanup();vi.clearAllMocks()})
it('delivers a verified completed native selection to the still-open original chat',async()=>{
 const receive=vi.fn().mockResolvedValue(undefined),session={chat:{isThreadLoading:false,isStreaming:false,threadId:'original',previewEvents:[],receiveTaskContinuation:receive}} as unknown as SurfaceChat
 render(<MemoryRouter initialEntries={['/runs/RUN-one']}><AgentTaskBridge session={session} options={{endpoint:'event-editor',scope:'RUN-one',aiContext:{surface:'analysis',summary:'Original run',surfaceContext:{runId:'RUN-one'}}}} ready /></MemoryRouter>)
 await waitFor(()=>expect(receive).toHaveBeenCalledWith(task.view.projection.delivery.payload,{conversationId:'CNV-one',taskId:'TASK-one'},'preview'))
})
