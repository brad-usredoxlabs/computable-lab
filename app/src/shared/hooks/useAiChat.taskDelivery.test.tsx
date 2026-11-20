import {act,renderHook,waitFor} from '@testing-library/react'
import {MemoryRouter} from 'react-router-dom'
import {AgentTaskProvider} from '../../agent/AgentTaskProvider'
import {expect,it,vi} from 'vitest'
import {useAiChat} from './useAiChat'
import {streamAssist} from '../api/aiClient'
import {agentTaskApi} from '../api/agentTaskClient'
vi.mock('../api/aiClient',()=>({streamAssist:vi.fn(),getAiHealth:vi.fn().mockResolvedValue({available:true})}))
vi.mock('../api/aiThreadClient',()=>({getThread:vi.fn().mockResolvedValue({messages:[]}),appendThreadMessage:vi.fn().mockResolvedValue({}),listThreads:vi.fn().mockResolvedValue({threads:[]})}))
vi.mock('../api/client',()=>({apiClient:{getPromptTemplate:vi.fn().mockResolvedValue({error:'not found'})}}))
vi.mock('../api/agentTaskClient',()=>({agentTaskApi:{settle:vi.fn().mockResolvedValue({}),get:vi.fn(),attach:vi.fn().mockResolvedValue({view:null})}}))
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
