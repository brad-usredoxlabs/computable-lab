import {it,expect,vi} from 'vitest'
import {backgroundIntake,pendingProductJob} from './productJobs'
import {request} from './client'
vi.mock('./client',()=>({request:vi.fn()}))
it('rejoins a detached review by job ID without reuploading or authorizing save',async()=>{
  const controller=new AbortController()
  const body={url:'https://vendor.example/item',title:'Item'}
  const done={status:'ready',result:{extractionId:'XDR-1'}}
  vi.mocked(request).mockResolvedValueOnce({jobId:'job1'}).mockResolvedValue(done)
  controller.abort()
  await backgroundIntake(body,controller.signal)
  expect(pendingProductJob(body)).toBe('job1')
  expect(await backgroundIntake(body)).toMatchObject({requiresReview:true,extractionId:'XDR-1'})
  expect(vi.mocked(request).mock.calls.filter(([,o])=>o?.method==='POST')).toHaveLength(1)
  expect(pendingProductJob(body)).toBeNull()
})
