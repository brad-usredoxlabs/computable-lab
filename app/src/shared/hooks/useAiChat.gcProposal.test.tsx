import {beforeEach,expect,it,vi} from 'vitest'
import {act,renderHook,waitFor} from '@testing-library/react'
import {useAiChat} from './useAiChat'
import {streamAssist} from '../api/aiClient'
import type {AiContext} from '../../types/aiContext'
vi.mock('../api/aiClient',()=>({streamAssist:vi.fn(),getAiHealth:vi.fn().mockResolvedValue({available:true})}))
vi.mock('../api/client',()=>({apiClient:{getRecord:vi.fn(),getPromptTemplate:vi.fn().mockResolvedValue({error:'not found'})}}))
const aiContext:AiContext={surface:'analysis',summary:'GC review',surfaceContext:{}}
const gcReview={operation:'integrate-gc',measurementId:'MSR-TEST',parameters:{area_reject_pa_min:100}}
const delivery={deliveryId:'gc-reply',prompt:'Integrate this acquisition',result:{success:true,events:[],notes:[],gcReviewProposal:gcReview}}
const owner={conversationId:'CNV-test',taskId:'TASK-test'}
beforeEach(()=>{vi.clearAllMocks()})
it('keeps an unbound thin GC frame from compiling or accepting scientific work',async()=>{
 vi.mocked(streamAssist).mockImplementation(async function*(){yield {type:'gc_review_proposal',gcReview};yield {type:'done',result:{success:true,events:[],notes:[]}}})
 const onGcReviewProposal=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext,onGcReviewProposal}))
 act(()=>{result.current.sendPrompt('Integrate this acquisition')});await waitFor(()=>expect(result.current.isStreaming).toBe(false));expect(onGcReviewProposal).not.toHaveBeenCalled()
})
it('delivers a restored GC proposal with its durable identity once',async()=>{
 const onGcReviewProposal=vi.fn(),{result}=renderHook(()=>useAiChat({aiContext,onGcReviewProposal}))
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery,owner)})
 expect(onGcReviewProposal).toHaveBeenCalledWith(gcReview,'gc-reply')
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery,owner)})
 expect(onGcReviewProposal).toHaveBeenCalledTimes(1)
})
it('allows native proposal restoration to retry when its first request fails',async()=>{
 const onGcReviewProposal=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined),{result}=renderHook(()=>useAiChat({aiContext,onGcReviewProposal}))
 await act(async()=>{await expect(result.current.receiveTaskContinuation!(delivery,owner)).rejects.toThrow('offline')})
 await act(async()=>{await result.current.receiveTaskContinuation!(delivery,owner)})
 expect(onGcReviewProposal).toHaveBeenCalledTimes(2)
})
