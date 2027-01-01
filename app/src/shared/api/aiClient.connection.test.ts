import {afterEach,expect,it,vi} from 'vitest'
import {streamAssist} from './aiClient'
afterEach(()=>{vi.unstubAllGlobals()})
async function drain(signal?:AbortSignal,files?:File[]){for await(const _ of streamAssist('Add 10uL of DMEM','run-workspace',{},[],signal,files))void _}
it.each([false,true])('explains a browser network failure and never retries the POST automatically (multipart=%s)',async multipart=>{
 const fetch=vi.fn().mockRejectedValue(new TypeError('Load failed'));vi.stubGlobal('fetch',fetch)
 await expect(drain(undefined,multipart?[new File(['text'],'notes.txt')]:undefined)).rejects.toThrow('The chat connection failed (Load failed). Your message is kept. Reload the conversation to check its status before retrying.')
 expect(fetch).toHaveBeenCalledTimes(1)
})
it('retains received progress and explains an interrupted response without replaying it',async()=>{
 let read=0;const fetch=vi.fn().mockResolvedValue(new Response(new ReadableStream({pull(controller){if(read++===0)controller.enqueue(new TextEncoder().encode('data: {"type":"status","message":"Working"}\n\n'));else controller.error(new TypeError('Load failed'))}})))
 vi.stubGlobal('fetch',fetch);const stream=streamAssist('Request','run-workspace',{})
 expect((await stream.next()).value).toEqual({type:'status',message:'Working'})
 await expect(stream.next()).rejects.toThrow('Reload the conversation to check its status before retrying.')
 expect(fetch).toHaveBeenCalledTimes(1)
})
it('keeps cancellation distinct from a broken connection',async()=>{
 const controller=new AbortController();controller.abort();const error=new DOMException('Cancelled','AbortError');vi.stubGlobal('fetch',vi.fn().mockRejectedValue(error))
 await expect(drain(controller.signal)).rejects.toBe(error)
})
