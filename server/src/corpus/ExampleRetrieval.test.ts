import {expect,it,vi} from 'vitest'
import {matchExample,exampleContext} from './ExampleRetrieval.js'
import {evaluateEntry} from './CorpusEvaluation.js'
import type {ChatEntry} from './ChatCorpus.js'
const query={prompt:'review project decisions',projectId:'A',taskId:'current',surface:'analysis',planning:false,schemaHash:'v1'}
function fixture(category='verified',id='first'){
  return {id,reviews:[{category,title:query.prompt,notes:'Highlight contradictions',revision:1}],
    example:{taskId:id,initial:{surface:'analysis'},prompt:query.prompt,history:[{response:'Saved reference',questions:[],answers:[],events:[],
      success:true,sources:[{recordId:'A'}],capture:{eventSchemaHash:'v1'}}]}} as unknown as ChatEntry
}
it('excludes unrelated, held-out, regression, mismatched workspace, planning and schema examples',()=>{
  for(const diff of [{prompt:'unrelated discussion'},{taskId:'first'},{surface:'other'},{projectId:'B'},{planning:true},{schemaHash:'v2'}])
    expect(matchExample(fixture(),{...query,...diff})).toBeUndefined()
  expect(matchExample(fixture('regression'),query)).toBeUndefined()
  const correction=matchExample(fixture('corrected'),query)!
  expect(correction.sample).toHaveProperty('correction','Highlight contradictions')
  expect(JSON.stringify(correction.sample)).not.toContain('Saved reference')
})
it('bounds context and picks at most one demonstration per task',()=>{
  const matches=['a','a','b','c','d'].map(id=>matchExample(fixture('verified',id),query)!)
  const context=exampleContext(matches)
  expect(context.refs.map(r=>r.id)).toEqual(['a','b','c'])
  expect(exampleContext([]).text).toBe('')
  matches.forEach(m=>m.sample.response='x'.repeat(1500))
  expect(exampleContext(matches).refs).toHaveLength(2)
})
it('runs paired isolated completions, withholds the rubric and rejects malformed grading',async()=>{
  const reply=(content:string)=>({choices:[{finish_reason:'stop',message:{content}}]})
  const complete=vi.fn().mockResolvedValueOnce(reply('A')).mockResolvedValueOnce(reply('B'))
    .mockResolvedValueOnce(reply(JSON.stringify({grades:[{verdict:'fail',reason:'Missing'},{verdict:'pass',reason:'Covered'}]})))
  const ai={model:'test',client:{complete}}
  const context=exampleContext([matchExample(fixture('verified','other'),query)!])
  const result=await evaluateEntry(fixture('regression'),context,ai)
  expect(result.runs?.map(t=>t.verdict)).toEqual(['fail','pass'])
  expect(complete.mock.calls.every(([request])=>!request.tools)).toBe(true)
  expect(JSON.stringify(complete.mock.calls[0])).not.toContain('Saved reference')
  expect(JSON.stringify(complete.mock.calls[1])).toContain('Saved reference')
  expect(JSON.stringify(complete.mock.calls.slice(0,2))).not.toContain('Highlight contradictions')
  expect(JSON.stringify(complete.mock.calls[2])).toContain('Highlight contradictions')
  complete.mockResolvedValue(reply('{}'))
  await expect(evaluateEntry(fixture(),exampleContext([]),ai)).rejects.toThrow('Invalid grader')
})

it('ignores secondary project mentions and excludes event identifiers from demonstrations',()=>{
  const entry=fixture()
  const turn=entry.example.history[0]!
  turn.sources.unshift({recordId:'other',revision:'v'})
  expect(matchExample(entry,query)).toBeUndefined()
  turn.sources.shift()
  turn.response=''
  Object.assign(turn,{events:[{event_type:'annotation',id:'private-id'}]})
  expect(matchExample(entry,query)?.sample.response).toBe('annotation')
  const match=matchExample(entry,query)!
  match.sample.response='<'.repeat(1000)
  expect(exampleContext([match]).text).toBe('')
})

it('retrieves synthetic serial dilution examples for project drafting even inside long requests',async()=>{
  const {patternMatches}=await import('./ExampleRetrieval.js')
  const request={...query,prompt:'Review a complex layout including a dilution series and several other objectives'}
  const context=exampleContext(patternMatches(request))
  expect(context.refs.map(r=>r.category)).toEqual(['builtin','builtin'])
  expect(context.text).toContain('Layout only')
  expect(patternMatches(query)).toEqual([])
  expect(patternMatches({...request,planning:true})).toEqual([])
  expect(patternMatches({...request,projectId:''})).toEqual([])
})
