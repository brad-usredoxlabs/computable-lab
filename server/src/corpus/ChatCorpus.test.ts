import {it,expect,vi} from 'vitest'
import Fastify from 'fastify'
import {join} from 'node:path'
import {recordHarness} from '../contracts/recordHarness.js'
import {AgentTaskRuntime} from '../agent-runtime/AgentTaskRuntime.js'
import {registerChatCorpus} from './ChatCorpus.js'

it('captures a task through the selected answer and keeps reviews private, immutable and versioned',async()=>{
  const f=await recordHarness(),api=Fastify()
  try{
    const root=join(f.root,'threads')
    let actor='USR-CONTRACT'
    const runtime=new AgentTaskRuntime(f.ctx,root,actor)
    const {conversationId}=await runtime.attach({binding:{endpoint:'browser',threadId:'test'}})
    const turn={requestId:'one',messageId:'one',phase:'compiling' as const,requestHash:'h1',sources:[],prompt:'Compare documents'}
    const initial=await runtime.beginChat(conversationId,{requestId:turn.requestId,prompt:turn.prompt,turn,
      context:{editorContext:{eventSummary:'Initial state',secret:'Exclude this'}}})
    const taskId=initial.activeTaskId!
    const state=await runtime.finishChat(conversationId,taskId,{deliveryId:'one-reply',prompt:turn.prompt,
      result:{success:true,clarificationRequests:[{id:'q',kind:'general',prompt:'Which?',menuProvider:'choice',options:[],origin:'model'}]}})
    const ref={conversationId,taskId,expectedRevision:state.revision,purpose:'revise' as const}
    const next={...turn,requestId:'two',messageId:'two',requestHash:'h2',prompt:'First',answers:[{requestId:'q',question:'Which?',value:'First'}]}
    await runtime.beginBoundTurn(conversationId,ref,next)
    const second=await runtime.finishBoundTurn(conversationId,taskId,'two',{deliveryId:'two-reply',prompt:'First',result:{success:true,notes:['Summary'],events:[]}}, {},undefined,undefined,undefined,
      {model:'local',eventSchemaHash:'version',tools:[{type:'tool_result',toolName:'read',success:true,durationMs:5}]})
    await runtime.beginBoundTurn(conversationId,{...ref,expectedRevision:second.revision},{...turn,messageId:'three',requestId:'three',prompt:'Exclude this'})
    const reply=(content:string)=>({choices:[{finish_reason:'stop',message:{content}}]})
    const complete=vi.fn().mockResolvedValueOnce(reply('Summary'))
      .mockResolvedValueOnce(reply(JSON.stringify({grades:[{verdict:'pass',reason:'Covered'}]})))
    registerChatCorpus(api,{...f.ctx,localIdentityService:{resolveRequestUser:vi.fn(async()=>({userId:actor}))}} as unknown as typeof f.ctx,root,()=>({model:"test",client:{complete}}))
    const post=async(action:string,payload:object)=>api.inject({method:'POST',url:'/agent/corpus/'+action,payload})
    const target={conversationId,replyId:'two-reply'}
    const preview=(await post('preview',target)).json()
    expect(preview.example.history).toHaveLength(2)
    expect(preview.example.history[1]).toMatchObject({answers:next.answers,capture:{model:'local'},response:'Summary'})
    expect(JSON.stringify(preview)).not.toContain('Exclude this')
    const save={...target,title:'Document comparison',category:'verified',notes:'',expectedRevision:0,digest:preview.digest}
    expect((await post('save',{...save,digest:'wrong'})).statusCode).toBe(409)
    const first=(await post('save',save)).json()
    const evaluation={id:first.id,revision:1}
    expect((await post('evaluate',evaluation)).json().runs[0].verdict).toBe('pass')
    expect(first.reviews[0].revision).toBe(1)
    expect((await post('evaluate',{...evaluation,mode:'unknown'})).statusCode).toBe(400)
    const graphReplay=await post('evaluate',{...evaluation,mode:'graph'})
    expect(graphReplay.json()).toMatchObject({mode:'graph',skipped:expect.stringMatching(/schema/)})
    expect(complete).toHaveBeenCalledTimes(2)
    expect((await post('save',save)).json().reviews).toHaveLength(1)
    expect((await post('save',{...save,title:'Changed'})).statusCode).toBe(409)
    const revise={...save,expectedRevision:1,category:'corrected'}
    expect((await post('save',revise)).statusCode).toBe(400)
    const updated=(await post('save',{...revise,notes:'Corrected wording'})).json()
    expect((await post('evaluate',evaluation)).statusCode).toBe(409)
    expect(updated.reviews).toHaveLength(2)
    expect(updated.example).toEqual(preview.example)
    expect((await post('list',{})).json()[0].revision).toBe(2)
    expect((await post('preview',{id:first.id})).json()).toEqual(updated)
    const question={conversationId,replyId:'one-reply'}
    const {digest}=(await post('preview',question)).json()
    expect((await post('save',{...save,...question,digest})).statusCode).toBe(400)
    actor='USR-OTHER'
    expect((await post('evaluate',evaluation)).statusCode).toBe(404)
    expect(complete).toHaveBeenCalledTimes(2)
    expect((await post('list',{})).json()).toEqual([])
    expect((await post('preview',{id:first.id})).statusCode).toBe(404)
    expect((await post('preview',target)).statusCode).toBe(404)
  }finally{await api.close();await f.close()}
})

it('captures all tasks and clarifications as one separate, immutable conversation',async()=>{
  const f=await recordHarness(),api=Fastify()
  try{
    const actor='USR-CONTRACT',root=join(f.root,'threads')
    const runtime=new AgentTaskRuntime(f.ctx,root,actor)
    const {conversationId}=await runtime.attach({binding:{endpoint:'browser',threadId:'full'}})
    registerChatCorpus(api,{...f.ctx,localIdentityService:{resolveRequestUser:async()=>({userId:actor})}} as unknown as typeof f.ctx,root)
    const post=(action:string,payload:object)=>api.inject({method:'POST',url:'/agent/corpus/'+action,payload})
    const start=async(prompt:string)=>{
      const turn={messageId:prompt,requestId:prompt,requestHash:prompt,prompt,phase:'compiling' as const,sources:[]}
      const state=await runtime.beginChat(conversationId,{requestId:prompt,prompt,turn,context:{surface:'analysis',editorContext:{eventSummary:prompt,secret:'hidden'}}})
      return state.activeTaskId!
    }
    const target={conversationId,scope:'conversation'}
    const first=await start('first')
    expect((await post('preview',target)).statusCode).toBe(409)
    const question={id:'q',kind:'general' as const,prompt:'Which?',options:[]}
    const state=await runtime.finishChat(conversationId,first,{deliveryId:'first-reply',prompt:'first',result:{success:true,clarificationRequests:[question]}})
    const answers=[{requestId:'q',question:'Which?',value:'blue'}]
    await runtime.beginBoundTurn(conversationId,{conversationId,taskId:first,expectedRevision:state.revision,purpose:'revise'},
      {messageId:'answer',requestId:'answer',requestHash:'answer',prompt:'blue',phase:'compiling',sources:[],answers})
    await runtime.finishBoundTurn(conversationId,first,'answer',{deliveryId:'answer-reply',prompt:'blue',result:{success:true,notes:['Blue selected']}},{})
    const prior=(await post('preview',target)).json()
    const second=await start('second')
    await runtime.finishChat(conversationId,second,{deliveryId:'second-reply',prompt:'second',result:{success:false,error:'Unavailable'}})
    const preview=(await post('preview',target)).json()
    expect(preview.example.history.map((t:{response:string})=>t.response)).toEqual(['Which?','Blue selected','Unavailable'])
    expect(preview.example.history[1].answers).toEqual(answers)
    expect(preview.example.history[2].workspace.eventSummary).toBe('second')
    expect(JSON.stringify(preview)).not.toContain('hidden')
    expect(preview.id).not.toBe(prior.id)
    const reply=(await post('preview',{conversationId,replyId:'second-reply'})).json()
    expect(reply.example.history).toHaveLength(1)
    expect(reply.id).not.toBe(preview.id)
    const save={...target,category:'regression',title:'Transcript',notes:'Expected outcome',expectedRevision:0,digest:preview.digest}
    expect((await post('save',{...save,digest:prior.digest})).statusCode).toBe(409)
    expect((await post('save',{...save,category:'verified'})).statusCode).toBe(400)
    expect((await post('save',save)).json().example).toEqual(preview.example)
    expect((await post('list',{})).json()[0]).toMatchObject({turnCount:3})
    expect((await post('preview',{id:preview.id})).json().example).toEqual(preview.example)
  }finally{await api.close();await f.close()}
})
