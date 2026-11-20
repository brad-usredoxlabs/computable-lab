import {act,renderHook} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {useAiChat} from './useAiChat'
import {streamAssist} from '../api/aiClient'
import {agentTaskApi} from '../api/agentTaskClient'
vi.mock('../api/aiClient',()=>({streamAssist:vi.fn(),getAiHealth:vi.fn().mockResolvedValue({available:true})}))
vi.mock('../api/aiThreadClient',()=>({getThread:vi.fn().mockResolvedValue({messages:[]}),appendThreadMessage:vi.fn(),listThreads:vi.fn().mockResolvedValue({threads:[]})}))
vi.mock('../api/client',()=>({apiClient:{getPromptTemplate:vi.fn().mockResolvedValue({error:'not found'})}}))
vi.mock('../api/agentTaskClient',()=>({agentTaskApi:{settle:vi.fn().mockResolvedValue({})}}))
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
