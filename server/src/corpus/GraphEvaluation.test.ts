import {it,expect,vi} from 'vitest'
import {recordHarness} from '../contracts/recordHarness.js'
import type {ChatEntry} from './ChatCorpus.js'
import {evaluateGraph} from './GraphEvaluation.js'

it('checks graph structure and ordered payloads with the registered validator without supplying the reference',async()=>{
  const f=await recordHarness()
  try{
    const event={eventId:'new',event_type:'other',details:{label:'private reference',labwareId:'a'}}
    const graph={id:'draft',labwares:[{labwareId:'a',labwareType:'plate'}],events:[event]}
    const entry={id:'case',reviews:[{revision:1,category:'verified'}],example:{
      prompt:'Annotate the record',initial:{},history:[{answers:[],events:[{...event,eventId:'saved'}],response:'hidden'}]
    }} as unknown as ChatEntry
    const complete=vi.fn()
    async function run(value:unknown,finish_reason='stop'){
      complete.mockResolvedValueOnce({choices:[{finish_reason,message:{content:JSON.stringify(value)}}]})
      const report=await evaluateGraph(entry,{model:'test',client:{complete}},f.ctx.validator)
      return report.runs?.[0]
    }
    expect(await run(graph)).toMatchObject({verdict:'pass',eventCount:1})
    expect(JSON.stringify(complete.mock.calls)).not.toMatch(/private reference|hidden/)
    expect(complete.mock.calls[0]![0]).not.toHaveProperty('tools')
    expect(await run({...graph,events:[{...event,details:{}}]})).toMatchObject({verdict:'fail',differences:[{position:1}]})
    expect(await run({...graph,events:[event,event]})).toMatchObject({reason:expect.stringMatching(/duplicated/)})
    expect(await run({...graph,labwares:[]})).toMatchObject({reason:expect.stringMatching(/Unknown labware/)})
    expect(await run({...graph,events:[{...event,event_type:'invalid'}]})).toMatchObject({verdict:'fail'})
    expect(await run({blocked:'Missing context'})).toMatchObject({verdict:'uncertain'})
    expect(await run(graph,'length')).toMatchObject({verdict:'fail'})
    entry.reviews[0]!.category='regression'
    expect(await run(graph)).toMatchObject({verdict:'uncertain'})
    Object.assign(entry.example.history[0]!,{capture:{eventSchemaHash:'old'}})
    const count=complete.mock.calls.length
    expect(await run(graph)).toBeUndefined()
    expect(complete.mock.calls.length).toBe(count)
  }finally{await f.close()}
})
