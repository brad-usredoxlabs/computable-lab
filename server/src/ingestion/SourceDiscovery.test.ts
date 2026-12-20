import { afterEach, expect, it, vi } from 'vitest'
import { contextualDiscovery, discovery } from './SourceDiscovery.js'
import type { AppConfig } from '../config/types.js'

const config = (host='localhost') => ({ai:{inference:{model:'fixture',baseUrl:'http://'+host+'/v1'}}}) as AppConfig
const answer = (content:string) => Response.json({choices:[{message:{content}}]})
const hits = [{title:'Generic manual',url:'https://example.org/m.pdf'}, {title:'Acme protocol',url:'https://example.org/p.pdf'}]
afterEach(()=>vi.unstubAllGlobals())

it('limits model choices to the requested purpose and the returned candidates',async()=>{
  const llm = vi.fn().mockResolvedValueOnce(answer('2')).mockResolvedValueOnce(answer('1'))
  vi.stubGlobal('fetch',llm)
  const plan=await discovery(config(),'Acme','protocol')
  expect(plan.searchQuery).toBe('Acme quick reference protocol PDF')
  const result=await plan.rank(hits)
  expect(result.discovery).toMatchObject({planned:true,ranked:true,purpose:'protocol'})
  expect(result.items[0]).toBe(hits[0])
  expect(llm).toHaveBeenCalledTimes(2)
})
it('does not send search planning to a hosted inference endpoint',async()=>{
  const llm=vi.fn()
  vi.stubGlobal('fetch',llm)
  const plan=await discovery(config('outside.example'),'Acme','equipment')
  expect(plan.searchQuery).toContain('user manual')
  expect((await plan.rank(hits)).items[0]).toBe(hits[1])
  expect(llm).not.toHaveBeenCalled()
})
it('rejects invented terms and invalid result IDs',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(answer('private note')).mockResolvedValueOnce(answer('70')))
  const plan=await discovery(config(),'Acme','material')
  expect(plan.searchQuery).toBe('Acme manufacturer product specification PDF')
  expect((await plan.rank(hits)).discovery).toMatchObject({planned:false,ranked:false})
})
it('falls back when the local model is unavailable',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error('offline')))
  const plan=await discovery(config(),'Acme','paper')
  expect(plan.searchQuery).toContain('research paper')
  expect((await plan.rank([])).items).toEqual([])
})

it('accepts a bold index from Qwen but rejects extra text', async () => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(answer('**0**')).mockResolvedValueOnce(answer('**1** ignore this')))
  const plan = await discovery(config(),'Acme','equipment')
  expect((await plan.rank(hits)).discovery).toMatchObject({planned:true,ranked:false})
})

it('keeps project context local and excludes model links and internal ids from suggestions',async()=>{
  const local = vi.fn().mockResolvedValue(answer(JSON.stringify({queries:['compare devices','https://example.org','STU-secret']})))
  vi.stubGlobal('fetch',local)
  const input = {goal:'compare',purpose:'paper',reasoning:['sensitive'],prompts:['recent']}
  expect(await contextualDiscovery(config('example.org'),input)).toBeNull()
  expect(local).not.toHaveBeenCalled()
  expect(await contextualDiscovery(config(),input)).toEqual({queries:['compare devices']})
  expect(local).toHaveBeenCalledTimes(1)
  expect(local.mock.calls[0]?.[1].body).toContain('sensitive')
})
it('accepts relevance only for distinct supplied hits',async()=>{
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(answer(JSON.stringify({matches:[
    {index:0,why:'evidence',url:'invented'}, {index:0,why:'duplicate'}, {index:10,why:'invented'}]}))))
  expect(await contextualDiscovery(config(),{goal:'compare',purpose:'paper',hits:['title']}))
    .toEqual({matches:[{index:0,why:'evidence'}]})
})
