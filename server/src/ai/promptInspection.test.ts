import { afterEach, expect, it, vi } from 'vitest'
import { createInferenceClient } from './InferenceClient.js'
import { inspectRequest, type PromptFrame } from './promptInspection.js'
import type { CompletionRequest } from './types.js'

afterEach(()=>vi.unstubAllGlobals())

it('captures the exact local request per call, excluding headers and reporting provider usage',async()=>{
  const bodies:string[]=[]
  vi.stubGlobal('fetch',vi.fn(async (_url,init)=>{
    bodies.push(init.body)
    return new Response('data: {"choices":[],"usage":{"prompt_tokens":83}}\n\ndata: [DONE]\n\n')
  }))
  const client=createInferenceClient({provider:'openai-compatible',model:'qwen',baseUrl:'http://localhost',apiKey:'private-key'})
  const frames:PromptFrame[]=[]
  const request:CompletionRequest={model:'qwen',messages:[{role:'system',content:'one\n\n---\n\ntwo'}],max_tokens:100}
  inspectRequest(request,f=>frames.push(f),'Chat',new Map([[0,[{source:'A',text:'one'},{source:'B',text:'two'}]]]))
  for(const req of [request,{...request}]) for await(const chunk of client.completeStream(req)) expect(chunk.usage?.prompt_tokens).toBe(83)
  expect(bodies[0]).toEqual(bodies[1])
  expect(JSON.parse(bodies[0]!)).toMatchObject({max_completion_tokens:100,stream:true})
  expect(frames).toMatchObject([{body:bodies[0],sections:[{source:'A',start:0,end:3},{source:'B',start:10,end:13}]},{id:frames[0]?.id,promptTokens:83}])
  expect(JSON.stringify(frames)).not.toContain('private-key')
})
