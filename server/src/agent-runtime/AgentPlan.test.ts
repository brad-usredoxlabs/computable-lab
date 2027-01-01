import {expect,it} from 'vitest'
import {changePlan,planTitles,settlePhase,startPhase,type AgentPlan} from './AgentPlan.js'
import type {ChatTurn} from './types.js'

it('keeps unsupported work blocked even on a successful turn, then permits edits and retry',()=>{
  const plan:AgentPlan={status:'active',steps:[{status:'pending',title:'Read'}]}
  const turn:ChatTurn={messageId:'one',phase:'compiling',requestHash:'hash',sources:[],prompt:'Run phase 1 of my plan.\nRead'}
  startPhase(plan,turn)
  turn.delivery={deliveryId:'one-reply',prompt:'Read',result:{success:true,clarificationRequests:[
    {id:'missing',kind:'general',prompt:'Unavailable',menuProvider:'choice',options:[],origin:'harness',
      unresolvedFact:{label:'test',reason:'unrealized-declared-argument'}}
  ]}}
  settlePhase(plan,turn)
  expect(plan.steps[0]?.status).toBe('blocked')
  expect(()=>changePlan(plan,'confirm')).toThrow()
  changePlan(plan,'edit',['Inspect'])
  expect(plan.steps[0]).toEqual({status:'pending',title:'Inspect'})
  changePlan(plan,'cancel')
  expect(()=>changePlan(plan,'resume')).toThrow()
})

it('rejects empty, unbounded, multiline and malformed proposals',()=>{
  for(const title of [[],Array(13).fill('a'),['a\nb'],[null],[' '],['a'.repeat(501)]])
    expect(()=>planTitles(title)).toThrow()
})
