vi.mock('../shared/surfaces/registry', async () => {
  const {parse} = await import('yaml')
  const raw = await import('../../../schema/registry/surfaces/surfaces.yaml?raw')
  const registry = parse(raw.default).surfaces
  return {useSurfaceRegistry: () => registry}
})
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

it('waits for the editor and ignores duplicate, stale task and other thread deliveries',async()=>{
 const original=task.view
 const receive=vi.fn().mockResolvedValue(undefined),switchThread=vi.fn()
 const payload={deliveryId:'review',prompt:'Saved proposal',result:{success:true,events:[{eventId:'one'}]}}
 const state={...original.state,activeTaskId:'TASK-one',tasks:[{taskId:'TASK-one',status:'active',actions:[]}]}
 const projection={...original.projection,delivery:{mode:'preview',payload}}
 const show=(editor:boolean,threadId='original')=>{
   const session={chat:{threadId,switchThread,previewEvents:[],receiveTaskContinuation:receive}} as unknown as SurfaceChat
   return <MemoryRouter initialEntries={['/runs/RUN-one']}><AgentTaskBridge session={session}
     options={{endpoint:'event-editor',scope:'RUN-one',aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},
       ...(editor?{onProposalDrafted:vi.fn()}:{})}} ready /></MemoryRouter>
 }
 try{
   Object.assign(task,{view:{state,projection:{...projection,taskId:'stale'}}})
   const {rerender}=render(show(true))
   expect(receive).not.toHaveBeenCalled()
   Object.assign(task,{view:{state,projection}})
   rerender(show(false))
   rerender(show(true,'different'))
   expect(switchThread).not.toHaveBeenCalled()
   expect(receive).not.toHaveBeenCalled()
   rerender(show(true))
   await waitFor(()=>expect(receive).toHaveBeenCalledTimes(1))
   rerender(show(false))
   rerender(show(true))
   expect(receive).toHaveBeenCalledTimes(1)
 }finally{task.view=original}
})

it('restores project questions on an empty pane without an editor or a route change',async()=>{
 const original=task.view,receive=vi.fn().mockResolvedValue(undefined)
 const session={chat:{projectConversation:true,threadId:'original',previewEvents:[],receiveTaskContinuation:receive}} as unknown as SurfaceChat
 const state={...original.state,binding:{endpoint:'browser',scope:'STU-one',threadId:'original'},activeTaskId:'TASK-one',tasks:[{taskId:'TASK-one',status:'active',actions:[]}]}
 const payload={deliveryId:'ask',prompt:'Review',result:{success:true,clarificationRequests:[{id:'width'}]}}
 try{
   Object.assign(task,{view:{state,projection:{...original.projection,originRoute:'/project/STU-one',delivery:{mode:'preview',payload}}}})
   render(<MemoryRouter initialEntries={['/settings']}><AgentTaskBridge session={session} retained ready={false}
     options={{endpoint:'browser',scope:'STU-one',aiContext:{surface:'analysis',summary:'',surfaceContext:{}}}} /></MemoryRouter>)
   await waitFor(()=>expect(receive).toHaveBeenCalledTimes(1))
 }finally{task.view=original}
})

it('recovers an ingestion canvas only in its own project editor',async()=>{
 const original=task.view
 const receive=vi.fn().mockResolvedValue(undefined)
 const session={chat:{threadId:'original',previewEvents:[],receiveTaskContinuation:receive}} as unknown as SurfaceChat
 const payload={deliveryId:'pending',prompt:'Navigate to the plate layout view',result:{success:true,events:[{event_type:'create_container'}]}}
 const state={...original.state,binding:{endpoint:'browser',scope:'STU-one',threadId:'original'},
   activeTaskId:'TASK-one',tasks:[{taskId:'TASK-one',status:'active',actions:[],context:{conversationProjectId:'STU-one'}}]}
 const projection={originRoute:'/ingestion',taskId:'TASK-one',delivery:{mode:'preview',payload}}
 const show=(route:string)=>render(<MemoryRouter initialEntries={[route]}><AgentTaskBridge session={session}
   options={{endpoint:'browser',scope:'STU-one',aiContext:{surface:'event-editor',summary:'Editor',surfaceContext:{}},onProposalDrafted:vi.fn()}} ready /></MemoryRouter>)
 try{
   Object.assign(task,{view:{state,projection}})
   show('/project/STU-other').unmount()
   expect(receive).not.toHaveBeenCalled()
   show('/ingestion')
   await waitFor(()=>expect(receive).toHaveBeenCalledTimes(1))
   expect(receive).toHaveBeenCalledWith(payload,{conversationId:'CNV-one',taskId:'TASK-one'},'preview')
 }finally{task.view=original}
})

it('returns a protocol preview to its own run and waits for the editor before staging once',async()=>{
  const original=task.view
  const receive=vi.fn().mockResolvedValue(undefined)
  const session={chat:{threadId:'original',previewEvents:[],receiveTaskContinuation:receive}} as unknown as SurfaceChat
  const state={conversationId:'CNV-one',activeTaskId:'TASK-one',binding:{endpoint:'browser',scope:'RUN-one',threadId:'original'},
    tasks:[{taskId:'TASK-one',status:'active',actions:[]}]}
  const payload={deliveryId:'D',result:{events:[{eventId:'event'}]},originRecordRevisions:[{record_id:'RUN-one',revision:'r1'}]}
  const projection={originRoute:'/runs/RUN-one/protocol',taskId:'TASK-one',delivery:{mode:'preview',payload}}
  function show(runId:string){
    return <MemoryRouter initialEntries={['/runs/RUN-one/protocol?agentConversation=CNV-one&agentTask=TASK-one']}>
      <AgentTaskBridge session={session} ready options={{endpoint:'browser',scope:'RUN-one',
        aiContext:{surface:'run-workspace',summary:'',surfaceContext:{runId}},
        ...(runId?{onProposalDrafted:vi.fn(),onPreviewAccept:vi.fn()}:{})}}/>
    </MemoryRouter>
  }
  try{
    Object.assign(task,{view:{state,projection}})
    const {rerender}=render(show(''))
    rerender(show('RUN-other'))
    expect(receive).not.toHaveBeenCalled()
    rerender(show('RUN-one'))
    await waitFor(()=>expect(receive).toHaveBeenCalledTimes(1))
    rerender(show('RUN-one'))
    expect(receive).toHaveBeenCalledTimes(1)
  }finally{task.view=original}
})
