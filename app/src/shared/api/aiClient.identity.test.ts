import {afterEach,expect,it,vi} from 'vitest'
import {streamAssist} from './aiClient'
import {setCurrentUserId,setSessionToken} from './base'
afterEach(()=>{vi.unstubAllGlobals();setCurrentUserId(null);setSessionToken(null)})
it.each([false,true])('sends the selected actor and login session on chat streaming (multipart=%s)',async multipart=>{
 setCurrentUserId('USR-chat-test');setSessionToken('session-fixture')
 const fetch=vi.fn().mockResolvedValue({ok:true,body:new ReadableStream({start(controller){controller.close()}})})
 vi.stubGlobal('fetch',fetch)
 for await(const _ of streamAssist('Request','run-workspace',{},[],undefined,multipart?[new File(['fixture'],'fixture.txt',{type:'text/plain'})]:undefined)){}
 const init=fetch.mock.calls[0]![1],headers=new Headers(init.headers)
 expect(headers.get('x-user-id')).toBe('USR-chat-test');expect(headers.get('x-cl-session')).toBe('session-fixture')
 if(multipart)expect(headers.has('content-type')).toBe(false)
})
