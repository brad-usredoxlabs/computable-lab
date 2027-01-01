import {exampleContext,matchExample,patternMatches,type ExampleQuery,type Match} from './ExampleRetrieval.js'
import {evaluateGraph} from './GraphEvaluation.js'
import {evaluateEntry} from './CorpusEvaluation.js'
import type {InquiryModel} from '../knowledge/InquiryRead.js'
import {mkdir,readFile,readdir,rename,writeFile,rm} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import type {FastifyInstance} from 'fastify'
import type {AppContext} from '../server.js'
import {AgentTaskRuntime,AgentRuntimeError} from '../agent-runtime/AgentTaskRuntime.js'
import type {AgentTaskState,ChatTurn} from '../agent-runtime/types.js'
import {contentHash,object} from '../revisions/RecordRevisionService.js'
import {withFileLock} from '../repo/withFileLock.js'
import {withReadActor} from '../security/SourceReadService.js'
import {readableCitationReferences} from '../retrieval/SourceTools.js'

// Actor-private reviewed examples. Never feed proposals or regression cases
// into the separate anonymized, accepted-graph collection.
function snapshot(state:AgentTaskState,replyId:string) {
  for(const task of state.tasks){
    const turns=[task.chatTurn,...task.turns??[]].filter((t):t is ChatTurn=>!!t)
    const index=turns.findIndex(t=>t.delivery?.deliveryId===replyId)
    if(index<0)continue
    const editor=object(task.context.editorContext)
    const history=turns.slice(0,index+1).map(turn=>{
      const result=turn.delivery?.result
      if(!result || turn.phase==='compiling')throw new AgentRuntimeError('Wait for the reply to finish.')
      return {
        messageId:turn.messageId,finishedAt:turn.finishedAt,prompt:turn.prompt??turn.delivery?.prompt,
        sources:turn.sources.map(({recordId,revision})=>({recordId,revision})),
        answers:turn.answers??[],questions:result.clarificationRequests??(result.clarification?[result.clarification]:[]),
        response:result.error||result.clarificationNeeded||result.notes?.join('\n')||'',
        success:result.success,refusal:result.refusal,passages:result.sourceCitations??[],
        ...(result.shorthandRejections?.length ? {shorthandRejections:result.shorthandRejections} : {}),
        capture:turn.capture,shorthand:result.shorthand,events:result.events??[],
        labwareAdditions:result.labwareAdditions,recordCreations:result.recordCreations,
        requirements:result.requirementsReview,proposal:result.workstateProposal??result.inquiryProposal??result.sequenceProposal,
      }
    })
    return {conversationId:state.conversationId,taskId:task.taskId,replyId,prompt:task.prompt,
      initial:{surface:task.context.surface,route:task.context.originRoute,labwares:editor.labwares,
        eventSummary:editor.eventSummary,recordId:editor.recordId,eventGraphId:editor.eventGraphId,runId:editor.runId},
      history}
  }
  throw new AgentRuntimeError('The saved response is unavailable.',404)
}
type TaskSnapshot=ReturnType<typeof snapshot>
export type ChatExample=Omit<TaskSnapshot,'history'>&{
  scope?:'conversation'
  history:Array<TaskSnapshot['history'][number]&{taskId?:string;replyId?:string;workspace?:TaskSnapshot['initial']}>
}

// Capture each stored turn once, including a return to a previously active task.
// Task positions alone cannot order interleaved continuations.
function conversationSnapshot(state:AgentTaskState):ChatExample{
  const history:ChatExample['history']=[]
  for(const task of state.tasks){
    const turns=[task.chatTurn,...task.turns??[]].filter((t):t is ChatTurn=>!!t)
    if(!turns.length)continue
    const end=turns.at(-1)?.delivery?.deliveryId
    if(!end)throw new AgentRuntimeError('Wait for the conversation to finish before saving.')
    const part=snapshot({...state,tasks:[task]},end)
    for(const [index,item] of part.history.entries()){
      const replyId=turns[index]!.delivery!.deliveryId
      const result=turns[index]!.delivery!.result
      history.push({...item,taskId:task.taskId,replyId,
        ...(index===0?{workspace:part.initial}:{}),
        response:result.error||result.clarificationNeeded||result.clarification?.prompt||
          result.clarificationRequests?.[0]?.prompt||item.response,
        ...(result.notes?.length?{notes:result.notes}:{}),
      })
    }
  }
  if(!history.length)throw new AgentRuntimeError('This conversation has no saved replies.',400)
  if(history.every(t=>t.finishedAt))history.sort((a,b)=>a.finishedAt!.localeCompare(b.finishedAt!))
  const first=history[0]!
  return {scope:'conversation',conversationId:state.conversationId,taskId:first.taskId!,
    replyId:history.at(-1)!.replyId!,prompt:first.prompt??'',initial:first.workspace!,history}
}
export type Review={category:'verified'|'corrected'|'regression';title:string;notes:string}
export type CorpusRevision=Review&{revision:number;savedAt:string}
export type ChatEntry={format:'computable-lab-chat-corpus';version:1;id:string;example:ChatExample;reviews:CorpusRevision[]}

function reviewOf(raw:Record<string,unknown>):Review{
  const {category,title,notes}=raw
  if((category!=='verified'&&category!=='corrected'&&category!=='regression') ||
    typeof title!=='string'||!title.trim()||title.length>160||typeof notes!=='string'||notes.length>12000||
    (category==='corrected'&&!notes.trim()))throw new AgentRuntimeError('Check the title, category and correction notes.',400)
  return {category,title:title.trim(),notes:notes.trim()}
}

export class ChatCorpus {
  private readonly dir:string
  constructor(private ctx:AppContext,private root:string,private actor:string){
    this.dir=join(root,'_chat-corpus',contentHash(actor))
  }
  private async authorize(example:ChatExample){
    const ids=new Set(example.history.flatMap(t=>t.sources.map(s=>s.recordId)))
    for(const id of ids){
      const record=await this.ctx.store.get(id)
      if(!record || !await this.ctx.authorizationService.canAccess(this.actor,'read',record))
        throw new AgentRuntimeError('A source for this example is unavailable.',403)
    }
    const refs=example.history.flatMap(t=>t.passages)
    if(refs.length && (await readableCitationReferences(this.ctx,refs)).length!==refs.length)
      throw new AgentRuntimeError('A cited passage is unavailable.',403)
  }
  private async load(id:string):Promise<ChatEntry|undefined>{
    if(!/^[a-f0-9]{64}$/.test(id))throw new AgentRuntimeError('Invalid example ID.',400)
    try {
      const entry:ChatEntry=JSON.parse(await readFile(join(this.dir,id+'.json'),'utf8'))
      if(entry.version!==1 || entry.id!==id || entry.format!=='computable-lab-chat-corpus')throw new Error()
      return entry
    }catch(e){
      if((e as NodeJS.ErrnoException).code==='ENOENT')return
      throw new AgentRuntimeError('Cannot read the saved example.',503)
    }
  }
  async retrieve(query:ExampleQuery){
    const names=await readdir(this.dir).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    const matches:Match[]=patternMatches(query)
    for(const name of names.filter(n=>/^[a-f0-9]{64}\.json$/.test(n))){
      try {
        const entry=await this.load(name.slice(0,-5))
        if(!entry)continue
        const match=matchExample(entry,query)
        if(!match)continue
        await this.authorize(entry.example)
        matches.push(match)
      }catch{continue} // A missing, unreadable or revoked example contributes nothing.
    }
    return exampleContext(matches)
  }
  async list(){
    const names=await readdir(this.dir).catch(e=>{if(e.code==='ENOENT')return [];throw e})
    const items=[]
    for(const name of names.filter(n=>n.endsWith('.json'))){
      const entry=await this.load(name.slice(0,-5))
      if(!entry)continue
      try{await this.authorize(entry.example)}catch(e){if(e instanceof AgentRuntimeError&&e.status===403)continue;throw e}
      const {title,revision,category,savedAt}=entry.reviews.at(-1)!
      items.push({id:entry.id,title,revision,category,savedAt,
        ...(entry.example.scope==='conversation'?{turnCount:entry.example.history.length}:{})})
    }
    return items.sort((a,b)=>b.savedAt.localeCompare(a.savedAt))
  }
  async preview(raw:Record<string,unknown>):Promise<ChatEntry>{
    if(typeof raw.id==='string'){
      const entry=await this.load(raw.id)
      if(!entry)throw new AgentRuntimeError('Example unavailable.',404)
      await this.authorize(entry.example)
      return entry
    }
    if(raw.scope==='conversation' && typeof raw.conversationId==='string' && raw.replyId===undefined){
      const state=await new AgentTaskRuntime(this.ctx,this.root,this.actor).get(raw.conversationId)
      const example=conversationSnapshot(state)
      const id=contentHash({conversationId:state.conversationId,scope:'conversation',replies:example.history.map(t=>[t.taskId,t.replyId])})
      const entry=await this.load(id)
      await this.authorize(entry?.example??example)
      return entry??{format:'computable-lab-chat-corpus',version:1,id,example,reviews:[]}
    }
    if(typeof raw.conversationId!=='string'||typeof raw.replyId!=='string')throw new AgentRuntimeError('Choose a saved reply.',400)
    const state=await new AgentTaskRuntime(this.ctx,this.root,this.actor).get(raw.conversationId)
    const example=snapshot(state,raw.replyId)
    const id=contentHash({conversationId:state.conversationId,replyId:raw.replyId})
    const entry=await this.load(id)
    await this.authorize(entry?.example??example)
    return entry??{format:'computable-lab-chat-corpus',version:1,id,example,reviews:[]}
  }
  async save(raw:Record<string,unknown>){
    const review=reviewOf(raw)
    const entry=await this.preview(raw)
    const last=entry.example.history.at(-1)!
    const ends=entry.example.scope==='conversation'
      ? [...new Map(entry.example.history.map(t=>[t.taskId,t])).values()]:[last]
    if(review.category==='verified'&&ends.some(t=>!t.success||t.refusal||t.questions.length))
      throw new AgentRuntimeError('An unsuccessful or unanswered request cannot be verified.',400)
    if(raw.digest!==contentHash(entry.example))throw new AgentRuntimeError('The response changed. Reopen the review.')
    await mkdir(this.dir,{recursive:true,mode:0o700})
    const path=join(this.dir,entry.id+'.json')
    return withFileLock(path+'.lock',async()=>{
      const saved=await this.load(entry.id)??entry
      const prev=saved.reviews.at(-1)
      if(prev && contentHash(reviewOf({...prev}))===contentHash(review))return saved
      if(raw.expectedRevision!==saved.reviews.length)throw new AgentRuntimeError('Another review was saved. Reopen the entry.')
      saved.reviews.push({...review,revision:saved.reviews.length+1,savedAt:new Date().toISOString()})
      const tmp=path+'.'+randomUUID()
      try {
        await writeFile(tmp,JSON.stringify(saved),{mode:0o600,flag:'wx'})
        await rename(tmp,path)
      } finally {await rm(tmp,{force:true})}
      return saved
    })
  }
}

export function registerChatCorpus(app:FastifyInstance,ctx:AppContext,root:string,getModel:()=>InquiryModel|undefined=()=>undefined){
  const evaluating=new Set<string>()
  for(const action of ['list','preview','save','evaluate'] as const){
    app.post('/agent/corpus/'+action,async(request,reply)=>{
      reply.header('Cache-Control','no-store')
      try{
        const {userId}=await ctx.localIdentityService.resolveRequestUser(request,{requireExplicitIdentity:true})
        if(!userId)throw new AgentRuntimeError('Select a user to access chat examples.',401)
        const corpus=new ChatCorpus(ctx,root,userId)
        return await withReadActor({userId},async()=>{
          if(action==='list')return corpus.list()
          if(action==='evaluate'){
            const input=object(request.body)
            if(typeof input.id!=='string')throw new AgentRuntimeError('Select a saved example.',400)
            if(input.mode!==undefined && input.mode!=='graph')throw new AgentRuntimeError('Unknown evaluation mode.',400)
            const ai=getModel()
            if(!ai)throw new AgentRuntimeError('The chat model is unavailable.',503)
            if(evaluating.has(userId))throw new AgentRuntimeError('An evaluation is already running.')
            evaluating.add(userId)
            try {
              const entry=await corpus.preview(input)
              if(entry.reviews.at(-1)?.revision!==input.revision)throw new AgentRuntimeError('The example changed. Reload the corpus.')
              if(input.mode==='graph'){
                try{return await evaluateGraph(entry,ai,ctx.validator)}
                catch{throw new AgentRuntimeError('Graph evaluation failed. Check the configured model and schema.',502)}
              }
              const {example}=entry,last=example.history.at(-1)!
              const projectId=example.history[0]?.sources[0]?.recordId
              const examples=projectId && !example.history.some(t=>t.taskId && t.taskId!==example.taskId) ? await corpus.retrieve({prompt:example.prompt+' '+(last.prompt??''),projectId,
                surface:example.initial.surface,taskId:example.taskId,planning:example.history.length===1&&!!last.capture?.plan,
                ...(last.capture?.eventSchemaHash?{schemaHash:last.capture.eventSchemaHash}:{})}) : {refs:[],text:''}
              try{return await evaluateEntry(entry,examples,ai)}
              catch{throw new AgentRuntimeError('The model did not return a complete replay and valid grades. Retry this case.',502)}
            }finally{evaluating.delete(userId)}
          }
          const entry=await corpus[action](object(request.body))
          return {...entry,digest:contentHash(entry.example)}
        })
      }catch(e){
        if(e instanceof AgentRuntimeError)return reply.code(e.status).send({error:'CHAT_CORPUS',message:e.message})
        return reply.code(500).send({error:'CHAT_CORPUS',message:'Unable to access the chat corpus.'})
      }
    })
  }
}
