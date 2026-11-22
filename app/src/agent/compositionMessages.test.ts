import {describe,expect,it} from 'vitest'
import {compositionMessages} from './compositionMessages'
import type {ChatMessage} from '../types/ai'
import type {AgentTaskView,TaskComposition} from '../types/agentTask'

const request=(id:string)=>({id,kind:'material' as const,menuProvider:'/m' as const,prompt:`Choose ${id}`,options:[]})
function reply(id='original-reply'):ChatMessage{
  return {id,role:'assistant',content:'Original question',timestamp:1,
    clarification:{id:'compound',prompt:'Old material picker',entityType:'material',options:[]},
    clarificationRequests:[request('compound'),request('solvent')]}
}
function controller(status:TaskComposition['status']='running'):AgentTaskView{
  const binding={endpoint:'event-editor' as const,threadId:'thread'}
  return {state:{conversationId:'conversation',revision:1,activeTaskId:status==='completed'?null:'task',binding,
    tasks:[{taskId:'task',status:status==='completed'?'completed':'active',context:{},actions:[],
      chatTurn:{messageId:'original',phase:'responded',delivery:{deliveryId:'original-reply',prompt:'Add stock',result:{success:true,events:[],notes:[]}}},
      composition:{id:'plan',revision:1,reviewHash:'hash',status,compilation:{diagnostics:[]},
        steps:[{id:'stock',title:'Prepare stock',query:'compound in solvent',status:status==='completed'?'completed':'pending',coversRequestIds:['compound','solvent']}]}}]},
    projection:{binding,taskId:'task',route:'/runs/run',originRoute:'/runs/run'}}
}

describe('journey clarification ownership',()=>{
  it.each(['proposed','running','completed'] as const)('suppresses both clarifier formats for a %s journey, retaining other questions and history',status=>{
    const message=reply()
    message.clarificationRequests!.push(request('temperature'))
    const before=JSON.stringify(message)
    const result=compositionMessages([message],controller(status),'thread')
    expect(result[0]!.clarification).toBeUndefined()
    expect(result[0]!.clarificationRequests?.map(r=>r.id)).toEqual(['temperature'])
    expect(result[0]!.content).toBe(message.content)
    expect(JSON.stringify(message)).toBe(before)
  })

  it('keeps completed ownership after a new task starts, without suppressing identical fact IDs in its reply',()=>{
    const view=controller('completed'),first=view.state.tasks[0]!
    first.turns=[first.chatTurn!]
    delete first.chatTurn
    view.state.activeTaskId='next'
    view.state.tasks.push({taskId:'next',status:'active',context:{},actions:[]})
    const fresh=reply('next-reply')
    const result=compositionMessages([reply(),fresh],view,'thread')
    expect(result[0]!.clarificationRequests).toEqual([])
    expect(result[0]!.clarification).toBeUndefined()
    expect(result[1]).toBe(fresh)
  })

  it.each(['blocked','rejected','cancelled'] as const)('leaves unresolved questions answerable when the journey is %s',status=>{
    const message=reply()
    expect(compositionMessages([message],controller(status),'thread')[0]).toBe(message)
  })

  it('keeps completed steps resolved even if a later step was cancelled',()=>{
    const view=controller('cancelled'),plan=view.state.tasks[0]!.composition!
    plan.steps[0]!.status='completed'
    plan.steps[0]!.coversRequestIds=['compound']
    const result=compositionMessages([reply()],view,'thread')
    expect(result[0]!.clarificationRequests?.map(r=>r.id)).toEqual(['solvent'])
  })

  it('handles compatibility-only clarifiers by their declared ID',()=>{
    const message=reply()
    delete message.clarificationRequests
    expect(compositionMessages([message],controller('completed'),'thread')[0]!.clarification).toBeUndefined()
    expect(message.clarification).toBeDefined()
  })

  it('ignores another thread and absent controller data',()=>{
    const messages=[reply()]
    expect(compositionMessages(messages,controller('completed'),'another-thread')).toBe(messages)
    expect(compositionMessages(messages,null,'thread')).toBe(messages)
  })
})
