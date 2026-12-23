import {act,renderHook,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {AgentTaskProvider} from '../../agent/AgentTaskProvider'
import {expect,it,vi} from 'vitest'
import {useAiChat} from './useAiChat'
import {streamAssist} from '../api/aiClient'
import {apiClient} from '../api/client'
import {agentTaskApi} from '../api/agentTaskClient'
import {getThread} from '../api/aiThreadClient'
vi.mock('../api/aiClient',()=>({streamAssist:vi.fn(),getAiHealth:vi.fn().mockResolvedValue({available:true})}))
vi.mock('../api/aiThreadClient',()=>({getThread:vi.fn().mockResolvedValue({messages:[]}),appendThreadMessage:vi.fn().mockResolvedValue({}),listThreads:vi.fn().mockResolvedValue({threads:[]})}))
vi.mock('../api/client',()=>({apiClient:{getRecord:vi.fn(),getPromptTemplate:vi.fn().mockResolvedValue({error:'not found'})}}))
vi.mock('../api/agentTaskClient',()=>({agentTaskApi:{settle:vi.fn().mockResolvedValue({}),get:vi.fn(),attach:vi.fn().mockResolvedValue({view:null})}}))
it('retains earlier conversation history when a local acceptance arrives during hydration',async()=>{
 let hydrate!:(value:any)=>void;
 vi.mocked(getThread).mockImplementationOnce(()=>new Promise(resolve=>{hydrate=resolve}));
 const {result}=renderHook(()=>useAiChat({endpoint:'event-editor',scope:'RUN-history-merge',aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}}}));
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(true));
 act(()=>result.current.setPreviewEvents([{eventId:'accepted-during-load',event_type:'incubate',details:{labwareId:'plate1',duration:'PT7M'}}] as never));
 act(()=>result.current.clearStagedPreviewForExternalCommit());
 await act(async()=>hydrate({messages:[{id:'earlier-request',role:'user',content:'Place a plate',createdAt:'2026-11-21T00:00:00Z'}]}));
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(false));
 expect(result.current.messages[0]?.content).toBe('Place a plate');
 expect(result.current.messages).toHaveLength(2);
 expect(result.current.messages[1]?.role).toBe('system');
});
it('projects a stored continuation once into the native preview and only settles after explicit acceptance',async()=>{
 const onProposalDrafted=vi.fn(),onPreviewAccept=vi.fn().mockResolvedValue({adopted:true,eventCount:1})
 const {result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Original run',surfaceContext:{runId:'RUN-test'}},onProposalDrafted,onPreviewAccept}))
 const delivery={deliveryId:'delivery-one',prompt:'Add 1 uL of reagent',answer:{requestId:'reagent-fact',label:'Reagent (TEST:1)',ref:{kind:'record' as const,id:'VPR-one',type:'vendor-product'}},result:{success:true,events:[{eventId:'original-addition',event_type:'add_material',details:{labwareId:'plate1',well:'E4',volume:{value:1,unit:'uL'},material_ref:{kind:'record',id:'VPR-one'}}}],notes:['Proposed addition'],toolCalls:[]}}
 const interaction={conversationId:'CNV-one',taskId:'TASK-one',actionId:'action-one'}
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery as never,interaction)})
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery as never,interaction)})
 expect(streamAssist).not.toHaveBeenCalled();expect(onProposalDrafted).toHaveBeenCalledTimes(1)
 expect(result.current.previewEvents).toHaveLength(1);expect(result.current.messages.filter(message=>message.id===delivery.deliveryId)).toHaveLength(1)
 expect(result.current.messages.some(message=>message.materialSelectionLabel==='Reagent (TEST:1)')).toBe(true)
 expect(onPreviewAccept).not.toHaveBeenCalled();expect(agentTaskApi.settle).not.toHaveBeenCalled()
 await act(async()=>{await result.current.acceptPreview()})
 expect(onPreviewAccept).toHaveBeenCalledTimes(1)
 expect(agentTaskApi.settle).toHaveBeenCalledWith('CNV-one','TASK-one','accepted')
})
it('restores the initial chat response without inventing a material selection or rerunning the model',async()=>{
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 const delivery={deliveryId:'chat-request-reply',prompt:'Incubate',result:{success:true,events:[{eventId:'incubate-task',event_type:'incubate',details:{labwareId:'plate1',duration:'PT7M'}}],notes:['Ready for review'],toolCalls:[]}}
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery as never,{conversationId:'CNV-chat',taskId:'TASK-chat'})})
 expect(drafted).toHaveBeenCalledTimes(1);expect(result.current.messages.filter(message=>message.role==='assistant'&&message.id===delivery.deliveryId)).toHaveLength(1)
 expect(result.current.messages.some(message=>message.materialSelectionLabel)).toBe(false);expect(result.current.previewEvents).toHaveLength(1)
})
it('appends a restored question response without clearing or restaging its existing native preview',async()=>{
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 const owner={conversationId:'CNV-question',taskId:'TASK-question'},proposal={deliveryId:'preview-question',prompt:'Incubate',result:{success:true,events:[{eventId:'kept-event',event_type:'incubate',details:{labwareId:'plate1',duration:'PT7M'}}],notes:['Ready'],toolCalls:[]}}
 await act(async()=>{await result.current.receiveTaskContinuation!(proposal as never,owner)})
 await act(async()=>{await result.current.receiveTaskContinuation!({deliveryId:'question-reply',prompt:'Why seven minutes?',result:{success:true,notes:['This is the reviewed duration.']} as never},owner,'dialogue')})
 expect(drafted).toHaveBeenCalledTimes(1);expect(result.current.previewEvents.map(event=>event.eventId)).toEqual(['kept-event'])
 expect(result.current.messages.find(message=>message.id==='question-reply')?.content).toBe('This is the reviewed duration.')
})
it('stages a live server-owned reply once and settles only when the scientist applies it',async()=>{
 vi.mocked(agentTaskApi.settle).mockClear()
 const event={eventId:'live-owned-event',event_type:'incubate',details:{labwareId:'plate1',duration:'PT7M'}},drafted=vi.fn(),accept=vi.fn().mockResolvedValue({adopted:true,eventCount:1})
 let view:any
 vi.mocked(agentTaskApi.get).mockImplementation(async()=>view)
 vi.mocked(streamAssist).mockImplementation(async function*(prompt,_surface,context){
  const thread=context.journeyThread as any
  const state={conversationId:'CNV-live',revision:1,activeTaskId:'TASK-live',binding:{endpoint:thread.endpoint,scope:thread.scope,threadId:thread.threadId},tasks:[{taskId:'TASK-live',status:'active',context:{},actions:[],chatTurn:{messageId:thread.messageId,phase:'compiling'}}]}
  view={state,projection:{route:'/?agentConversation=CNV-live&agentTask=TASK-live',originRoute:'/',taskId:'TASK-live',binding:state.binding}}
  yield {type:'agent_task',view}
  const result={success:true,events:[event],notes:['Ready'],toolCalls:[]}
  view={...view,state:{...state,revision:2,tasks:[{...state.tasks[0],chatTurn:{messageId:thread.messageId,phase:'responded',delivery:{deliveryId:thread.messageId+'-reply',prompt,result}}}]}}
  yield {type:'agent_task',view};yield {type:'done',result} as never
 })
 const {result}=renderHook(()=>useAiChat({endpoint:'event-editor',scope:'RUN-live',aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted,onPreviewAccept:accept}),{wrapper:({children})=><MemoryRouter><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(false))
 await act(async()=>{await result.current.sendPrompt('Incubate')})
 expect(drafted).toHaveBeenCalledTimes(1);expect(agentTaskApi.settle).not.toHaveBeenCalled()
 await act(async()=>{await result.current.receiveTaskContinuation!(view.state.tasks[0].chatTurn.delivery,{conversationId:'CNV-live',taskId:'TASK-live'})})
 expect(drafted).toHaveBeenCalledTimes(1)
 await act(async()=>{await result.current.acceptPreview()});expect(agentTaskApi.settle).toHaveBeenCalledWith('CNV-live','TASK-live','accepted')
})

it('restores the native definition geometry and stable placement identity without creating records',async()=>{
 vi.mocked(apiClient.getRecord).mockResolvedValue({recordId:'LW-native',schemaId:'https://computable-lab.com/schema/computable-lab/labware-definition.schema.yaml',meta:{contentSha:'native-rev'},payload:{kind:'labware-definition',id:'LW-native',display_name:'Reviewed plate',topology:{addressing:'grid',rows:16,columns:24},unanchored_reason:'Reviewed fixture'}} as never)
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 const delivery={deliveryId:'native-placement',prompt:'Place plate',result:{success:true,events:[{eventId:'place-native',event_type:'create_container',details:{labwareId:'LW-native'}}],labwareAdditions:[{recordId:'LW-native'}],resolvedLabwares:[{recordId:'LW-native'}],notes:['Ready'],toolCalls:[]}}
 await act(async()=>{await Promise.all([result.current.receiveTaskContinuation!(delivery as never,{conversationId:'CNV-native',taskId:'TASK-native'}),result.current.receiveTaskContinuation!(delivery as never,{conversationId:'CNV-native',taskId:'TASK-native'})])})
 expect(drafted).toHaveBeenCalledTimes(1)
 const payload=drafted.mock.calls[0][0].labwareRecords['LW-native']
 expect(payload.topology).toEqual({addressing:'grid',rows:16,columns:24})
 expect(payload.capacity).toBeUndefined();expect(payload.definitionBinding).toEqual({definitionId:'LW-native',definitionRevision:'native-rev'})
 expect(payload.placementRequestId).toBeTruthy()
});

it('retains an owned proposal when its saved definition cannot be read, without falling back to guessed geometry',async()=>{
 vi.mocked(apiClient.getRecord).mockRejectedValue(new Error('Definition unavailable'))
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 await act(async()=>{await expect(result.current.receiveTaskContinuation!({deliveryId:'missing-definition',prompt:'Place',result:{success:true,events:[{eventId:'place-missing',event_type:'create_container',details:{labwareId:'LW-gone'}}],resolvedLabwares:[{recordId:'LW-gone'}]}} as never,{conversationId:'CNV-missing',taskId:'TASK-missing'})).rejects.toThrow(/unavailable/i)})
 expect(drafted).not.toHaveBeenCalled()
})
it('keeps an explicit library alias as the lookup key and the actual saved definition as scientific identity',async()=>{
 vi.mocked(apiClient.getRecord).mockResolvedValue({recordId:'LW-canonical',meta:{contentSha:'canonical-rev'},payload:{kind:'labware-definition',id:'LW-canonical',display_name:'Explicit library vessel',topology:{addressing:'linear',linear_count:12}}} as never)
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 const alias='def:fixture/reservoir@v1'
 await act(async()=>{await result.current.receiveTaskContinuation!({deliveryId:'explicit-library',prompt:'Place the explicit library vessel',result:{success:true,events:[{eventId:'place-explicit',event_type:'create_container',details:{labwareId:alias}}],resolvedLabwares:[{recordId:alias}]}} as never,{conversationId:'CNV-explicit',taskId:'TASK-explicit'})})
 expect(drafted.mock.calls[0][0].labwareRecords[alias]).toMatchObject({recordId:'LW-canonical',definitionBinding:{definitionId:'LW-canonical',definitionRevision:'canonical-rev'},topology:{addressing:'linear',linear_count:12}})
})
it('reuses a placed deck vessel without treating its deck key as a saved library definition',async()=>{
 vi.mocked(apiClient.getRecord).mockClear();vi.mocked(apiClient.getRecord).mockRejectedValue(new Error('Deck keys are not records'))
 const drafted=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext:{surface:'event-editor',summary:'Original plate',surfaceContext:{labwares:[{labwareId:'plate1',name:'Original plate'}]}},onProposalDrafted:drafted}))
 await act(async()=>{await result.current.receiveTaskContinuation!({deliveryId:'existing-vessel',prompt:'Add reagent',result:{success:true,events:[{eventId:'add-existing',event_type:'add_material',details:{labwareId:'plate1',well:'E4',volume:{value:1,unit:'uL'}}}],resolvedLabwares:[{recordId:'plate1',title:'Original plate'}]}} as never,{conversationId:'CNV-existing',taskId:'TASK-existing'})})
 expect(apiClient.getRecord).not.toHaveBeenCalled();expect(drafted).toHaveBeenCalledTimes(1)
 expect(drafted.mock.calls[0][0].events[0].details.labwareId).toBe('plate1')
})

it('keeps a controller-owned equipment proposal out of the legacy deck Apply path',async()=>{
 const drafted=vi.fn()
 vi.mocked(streamAssist).mockImplementation(async function*(prompt,_surface,context){
  const thread=context.journeyThread as any,result={success:true,events:[],recordCreations:[{kind:'equipment',name:'MVP',source:'user-description'}],notes:['Review your local equipment.']}
  yield {type:'agent_task',view:{state:{conversationId:'CNV-equipment',revision:2,activeTaskId:'TASK-equipment',binding:{endpoint:thread.endpoint,scope:thread.scope,threadId:thread.threadId},tasks:[{taskId:'TASK-equipment',status:'active',context:{nativeCreationRequests:[{adapterId:'local-equipment-creation',creationIndex:0,name:'MVP'}]},actions:[],chatTurn:{messageId:thread.messageId,phase:'responded',delivery:{deliveryId:thread.messageId+'-reply',prompt,result}}}]},projection:{route:'/',originRoute:'/',taskId:'TASK-equipment'}}} as never
  yield {type:'done',result} as never
 })
 const {result}=renderHook(()=>useAiChat({endpoint:'event-editor',scope:'RUN-equipment',aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:drafted}))
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(false))
 await act(async()=>{await result.current.sendPrompt('Create a local spatula called MVP')})
 expect(drafted).not.toHaveBeenCalled();expect(result.current.previewEvents).toEqual([])
 expect(result.current.messages.some(message=>message.content.includes('Review your local equipment.'))).toBe(true)
})

it.each([false,true])('waits for deck acceptance before binding the next request (lost acknowledgement: %s)',async lostAck=>{
 vi.mocked(streamAssist).mockReset()
 const binding={endpoint:'event-editor' as const,scope:'RUN-continuous',threadId:'continuous-thread'}
 const state={conversationId:'CNV-continuous',revision:3,activeTaskId:'TASK-first',binding,tasks:[{taskId:'TASK-first',status:'active',context:{},actions:[]}]}
 const view={state,projection:{route:'/?agentConversation=CNV-continuous&agentTask=TASK-first',originRoute:'/',binding,taskId:'TASK-first',turnPurpose:'revise' as const}}
 const completed={...view,state:{...state,revision:4,tasks:[{...state.tasks[0],status:'completed'}]},projection:{...view.projection,turnPurpose:'new-task' as const}}
 vi.mocked(agentTaskApi.get).mockResolvedValue(view)
 let finish!:(value:typeof completed)=>void
 vi.mocked(agentTaskApi.settle).mockReset().mockImplementationOnce(()=>new Promise((resolve,reject)=>{finish=lostAck?()=>reject(new Error('Lost acknowledgement')):resolve})).mockResolvedValue(completed)
 vi.mocked(streamAssist).mockImplementation(async function*(){yield {type:'done',result:{success:true,events:[],notes:['Next request']}} as never})
 const {result}=renderHook(()=>useAiChat({endpoint:'event-editor',scope:binding.scope,aiContext:{surface:'event-editor',summary:'Run',surfaceContext:{}},onProposalDrafted:vi.fn()}),{wrapper:({children})=><MemoryRouter initialEntries={['/?agentConversation=CNV-continuous&agentTask=TASK-first']}><AgentTaskProvider>{children}</AgentTaskProvider></MemoryRouter>})
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(false))
 binding.threadId=result.current.threadId!
 await act(async()=>{await result.current.receiveTaskContinuation!({deliveryId:'first-preview',prompt:'Add reagent',result:{success:true,events:[{eventId:'first',event_type:'add_material',details:{labwareId:'plate1',well:'A2',volume:{value:100,unit:'uL'}}}]}} as never,{conversationId:state.conversationId,taskId:'TASK-first'})})
 act(()=>result.current.clearStagedPreviewForExternalCommit())
 let sent!:Promise<void>
 act(()=>{sent=Promise.resolve(result.current.sendPrompt('Open protocol ingestion'))})
 await waitFor(()=>expect(agentTaskApi.settle).toHaveBeenCalledWith(state.conversationId,'TASK-first','accepted'))
 expect(streamAssist).not.toHaveBeenCalled()
 await act(async()=>{finish(completed);await sent})
 expect(streamAssist).toHaveBeenCalledTimes(1)
 expect(agentTaskApi.settle).toHaveBeenCalledTimes(lostAck?2:1)
 expect(vi.mocked(streamAssist).mock.calls[0][2].agentTaskTurn).toEqual({conversationId:state.conversationId,taskId:'TASK-first',expectedRevision:4,purpose:'new-task'})
})

it('drops a late restore after a thread switch in the same scope',async()=>{
 let release!:()=>void
 const waiting=new Promise<void>(resolve=>{release=resolve})
 const onGcReviewProposal=vi.fn(()=>waiting)
 const {result}=renderHook(()=>useAiChat({endpoint:'browser',scope:'STU-late',aiContext:{surface:'analysis',summary:'Review',surfaceContext:{}},onGcReviewProposal}))
 await waitFor(()=>expect(result.current.isThreadLoading).toBe(false))
 const delivery={deliveryId:'old-review',prompt:'Before switching',result:{success:true,events:[],gcReviewProposal:{},notes:['Old thread']}}
 const owner={conversationId:'CNV-old',taskId:'TASK-old'}
 const pending=result.current.receiveTaskContinuation!(delivery,owner)
 expect(result.current.receiveTaskContinuation!(delivery,owner)).toBe(pending)
 act(()=>result.current.switchThread!('new-thread'))
 await waitFor(()=>expect(result.current.threadId).toBe('new-thread'))
 await act(async()=>{release();await pending})
 expect(onGcReviewProposal).toHaveBeenCalledTimes(1)
 expect(result.current.messages.some(m=>m.id===delivery.deliveryId)).toBe(false)
 expect(result.current.previewEvents).toEqual([])
})

it('keeps live provider frames outside message history during and after streaming', async () => {
  let release!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  vi.mocked(streamAssist).mockImplementationOnce(async function* () {
    yield { type: 'thinking', text: 'transient fixture' } as const
    yield { type: 'prompt_inspection', frame:{id:'call',stage:'Chat',body:'transient fixture',sections:[]} } as const
    yield { type: 'status', message: 'Generating response…' } as const
    await pause
    yield { type: 'done', result: { success: true, notes: ['Complete'] } } as never
  })
  const { result } = renderHook(() => useAiChat({ endpoint: 'event-editor', scope: 'RUN-live-output',
    aiContext: { surface: 'event-editor', summary: 'Run', surfaceContext: {} } }))
  await waitFor(() => expect(result.current.isThreadLoading).toBe(false))
  let pending!: Promise<void>
  act(() => { pending = Promise.resolve(result.current.sendPrompt('Check progress')) })
  try {
    await waitFor(() => expect(result.current.messages.at(-1)?.content).toBe('Generating response…'))
    expect(JSON.stringify(result.current.messages)).not.toContain('transient fixture')
  } finally {
    await act(async () => { release(); await pending })
  }
  expect(JSON.stringify(result.current.messages)).not.toContain('transient fixture')
})
