import {it,expect,vi} from 'vitest'
import {recordHarness} from '../contracts/recordHarness.js'
import {proposeGraph} from './graphFallback.js'
import type {AgentResult} from './types.js'

it('keeps direct drafts separate and checks evidence, schema, references and source coverage',async()=>{
  const f=await recordHarness()
  try{
    const positions=['A2','B2']
    const result:AgentResult={success:true,events:[],requirementsReview:{
      operation:'project-preview',intendedUse:'design',
      requirements:[{domain:'labware',label:'rack',reason:'unrealized-declared-argument',
        requiredFor:'event-generation',rule:'layout-only',location:{actionIndex:0,action:'serial_dilution',argument:'sourceWells'}}],
      containers:[{id:'0',label:'rack',mentions:[{actionIndex:0,action:'serial_dilution',role:'source',positions,unresolved:[]}]}]}}
    const graph={id:'draft',labwares:[{labwareId:'x',labwareType:'plate',name:'rack'}],
      events:positions.map((source_well,i)=>({eventId:'e'+i,event_type:'read',details:{source_labware:'x',source_well}}))}
    const generate=vi.fn()
    const evidence={status:'available' as const,documents:[{recordId:'doc',title:'Reference',passages:[{citationId:'s',excerpt:'Reference excerpt'}]}]}
    const run=(output:unknown)=>{
      generate.mockResolvedValueOnce(JSON.stringify(output))
      return proposeGraph(result,f.ctx.validator,{goal:'Review'},evidence,generate)
    }
    expect(await proposeGraph(result,f.ctx.validator,{}, {...evidence,documents:[]},generate)).toMatchObject({status:'blocked'})
    expect(generate).not.toHaveBeenCalled()
    expect(await run({graph,citationIds:['s']})).toEqual({status:'proposal',graph,citationIds:['s']})
    expect(generate.mock.calls[0]?.[1]).toContain('Reference excerpt')
    expect(await run({graph,citationIds:['bad']})).toMatchObject({status:'blocked'})
    for(const events of [[],graph.events.slice(1),graph.events.map(e=>({...e,event_type:'serial_dilution'})),
      graph.events.map(e=>({...e,details:{...e.details,target_labware:'absent'}}))]){
      expect(await run({graph:{...graph,events},citationIds:['s']})).toMatchObject({status:'blocked'})
    }
    expect(result.events).toEqual([])
  }finally{await f.close()}
})
