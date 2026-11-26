import {expect,it,vi} from 'vitest'
import {renderHook,waitFor} from '@testing-library/react'
import {useGcNativeReview} from './useGcNativeReview'
it('loads server-owned AI reviews and revisions without proposing or accepting anything',async()=>{
 const flow={restoreNativeDraft:vi.fn().mockResolvedValue(undefined),invalidateWorkstate:vi.fn()},onError=vi.fn(),first={draftId:'DRAFT-GC-1',revision:1,reviewHash:'hash-1'}
 const {rerender}=renderHook(({review})=>useGcNativeReview(flow,review,onError),{initialProps:{review:undefined as typeof first|undefined}})
 expect(flow.invalidateWorkstate).toHaveBeenCalledOnce();expect(flow.restoreNativeDraft).not.toHaveBeenCalled()
 rerender({review:first});await waitFor(()=>expect(flow.restoreNativeDraft).toHaveBeenCalledWith('DRAFT-GC-1'))
 rerender({review:{...first}});expect(flow.restoreNativeDraft).toHaveBeenCalledTimes(1)
 rerender({review:{...first,revision:2,reviewHash:'hash-2'}});await waitFor(()=>expect(flow.restoreNativeDraft).toHaveBeenCalledTimes(2))
 rerender({review:undefined});expect(flow.invalidateWorkstate).toHaveBeenCalledTimes(4);expect(onError).not.toHaveBeenCalled()
})
it('surfaces an unreadable native review as an error',async()=>{
 const onError=vi.fn(),flow={restoreNativeDraft:vi.fn().mockRejectedValue(new Error('Review unavailable')),invalidateWorkstate:vi.fn()}
 renderHook(()=>useGcNativeReview(flow,{draftId:'DRAFT-GC-1',revision:1,reviewHash:'hash'},onError))
 await waitFor(()=>expect(onError).toHaveBeenCalledWith('Review unavailable'))
})
