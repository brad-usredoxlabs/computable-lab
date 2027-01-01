import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {request} from '../shared/api/client'
import {ChatPassages} from '../shared/provenance/ChatPassages'
import type {ChatMessage} from '../types/ai'
import {DraftExamples} from './DraftExamples'
import './ChatCorpus.css'

const categories={verified:'Verified example',corrected:'Corrected example',regression:'Regression case'}
type Category=keyof typeof categories
type Review={title:string;category:Category;notes:string;revision:number;savedAt:string}
type Reply={conversationId:string;replyId:string;scope?:never}|{conversationId:string;scope:'conversation';replyId?:never}
type Entry={id:string;digest:string;reviews:Review[];example:{scope?:'conversation';prompt:string;initial:unknown;history:Array<{
  taskId?:string;messageId:string;prompt:string;response:string;success:boolean;questions:unknown[];answers:unknown[]
  passages:NonNullable<ChatMessage['sourceCitations']>;events:unknown[];refusal?:unknown
  capture?:{workPlan?:string[];objectives?:Array<{status:string;examples?:Array<{title:string;revision:number}>}>;model?:string;plan?:unknown;tools:unknown[];eventSchemaHash?:string}
}>}}
type Row=Omit<Review,'notes'>&{id:string;turnCount?:number}

function post<T>(action:string,body:object,signal?:AbortSignal){
  return request<T>('/agent/corpus/'+action,{method:'POST',body:JSON.stringify(body),signal})
}

export function ChatCorpus({reply,disabled}:{reply?:Reply;disabled?:boolean}){
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" className="corpus-open" disabled={disabled} onClick={()=>setOpen(true)}>{reply?.scope==='conversation'?'Add conversation to corpus':reply?'Add to corpus':'Corpus'}</button>
    {open && createPortal(<CorpusDialog reply={reply} close={()=>setOpen(false)}/>,document.body)}
  </>
}

function CorpusDialog({reply,close}:{reply?:Reply;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [id,setId]=useState<string>()
  const [entry,setEntry]=useState<Entry>()
  const [rows,setRows]=useState<Row[]>()
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const target=reply?.replyId,conversationId=reply?.conversationId
  const conversation=reply?.scope==='conversation'
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    setError('')
    setEntry(undefined)
    setRows(undefined)
    const load=async()=>{
      if(id||target||conversation){
        const response=await post<Entry>('preview',id?{id}:conversation?{conversationId,scope:'conversation'}:{replyId:target,conversationId},signal)
        if(!signal.aborted)setEntry(response)
      }else{
        const list=await post<Row[]>('list',{},signal)
        if(!signal.aborted)setRows(list)
      }
    }
    void load().catch(e=>{if(!signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[id,target,conversationId,conversation,retry])
  return <dialog ref={dialog} className="corpus-dialog" aria-label="Chat corpus" onCancel={close}>
    <header>
      {id && <button type="button" onClick={()=>setId(undefined)}>Back</button>}
      <h2>{conversation?'Review conversation':target||id?'Review example':'Chat corpus'}</h2>
      <button type="button" onClick={close}>Close</button>
    </header>
    <p>Project chat can send relevant verified examples and correction notes to the configured model. Regression cases stay out of chat prompts. Saving does not train the model or apply changes.</p>
    {!reply && !id && <DraftExamples/>}
    {error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:
      entry?<ReviewEntry key={entry.id} original={entry} reply={reply}/>:
      rows?rows.length?<><EvaluationPanel cases={rows}/>{rows.map(row=><button className="corpus-row" key={row.id} onClick={()=>setId(row.id)}>
        <strong>{row.title}</strong>{row.turnCount && <span>Conversation · {row.turnCount} turns</span>}
        <small>{categories[row.category]} · v{row.revision} · {new Date(row.savedAt).toLocaleString()}</small>
      </button>)}</>:<p>No saved chat examples yet. Choose Add to corpus on a saved reply.</p>:<p role="status">Loading…</p>}
  </dialog>
}

function ReviewEntry({original,reply}:{original:Entry;reply?:Reply}){
  const [entry,setEntry]=useState(original)
  const {history,prompt}=entry.example
  const last=history.at(-1)!
  const latest=entry.reviews.at(-1)
  const conversation=entry.example.scope==='conversation'
  const ends=conversation?[...new Map(history.map(t=>[t.taskId,t])).values()]:[last]
  const eligible=ends.every(t=>t.success&&!t.refusal&&!t.questions.length)
  const [category,setCategory]=useState<Category|''>(latest?.category??(eligible&&!conversation?'':'regression'))
  const [title,setTitle]=useState(latest?.title??prompt.replace(/^\/plan\s+/,'').slice(0,100))
  const [notes,setNotes]=useState(latest?.notes??'')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [saved,setSaved]=useState(false)
  const changed=title.trim()!==latest?.title||category!==latest?.category||notes.trim()!==latest?.notes
  async function save(){
    setError('')
    setSaving(true)
    try{
      const result=await post<Entry>('save',{...(reply??{id:entry.id}),expectedRevision:latest?.revision??0,digest:entry.digest,category,title,notes})
      setEntry(result)
      setSaved(true)
    }catch(e){setError((e as Error).message)}
    finally{setSaving(false)}
  }
  return <>
    {conversation && <p><strong>{history.length} {history.length===1?'turn':'turns'} across {ends.length} {ends.length===1?'task':'tasks'}</strong> · All saved replies in this thread. Replay evaluates the final response with earlier turns as context.{ends.length>1?' Multi-task conversations stay out of chat prompts.':''}</p>}
    <details><summary>Starting workspace</summary><pre>{JSON.stringify(entry.example.initial,null,2)}</pre></details>
    {history.map((turn,i)=><details key={turn.messageId} open={conversation||turn===last}>
      <summary>{i+1}. {conversation && ends.length>1 && 'Task '+(ends.findIndex(t=>t.taskId===turn.taskId)+1)+' · '}{turn.prompt?.slice(0,70)} · {turn.events.length} emitted events</summary>
      <p>{turn.prompt}</p>
      <p>{turn.response}</p>
      <small>{turn.capture?.model??'Model unavailable'} · {turn.questions.length} questions · {turn.answers.length} answers · {turn.capture?.tools.length??0} tool updates</small>
      {!!turn.capture?.objectives?.length && <details>
        <summary>Examples by objective</summary>
        <ol>{turn.capture.objectives.map((step,index)=><li key={index}>
          {turn.capture?.workPlan?.[index]} · {step.status}
          <p>{step.examples?.map(ref=>ref.title+' v'+ref.revision).join(', ') || (step.examples?'No matches':'No lookup recorded')}</p>
        </li>)}</ol>
      </details>}
      {!!turn.passages.length && <ChatPassages citations={turn.passages} text={turn.response}/>}
      <details><summary>Full saved evidence</summary><pre>{JSON.stringify(turn,null,2)}</pre></details>
    </details>)}
    <p>{!conversation && 'Includes this task through the selected reply. '} Passages are linked to their saved versions. Emitted events may still be proposals.</p>
    {!!entry.reviews.length && <details><summary>Review history ({entry.reviews.length})</summary>
      {entry.reviews.slice().reverse().map(r=><p key={r.revision}>v{r.revision} · {new Date(r.savedAt).toLocaleString()} · {categories[r.category]}<br/>{r.title}<br/>{r.notes}</p>)}
    </details>}
    <fieldset disabled={saving}>
      <label>Title<input maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Classification<select value={category} onChange={e=>setCategory(e.target.value as Category)}>
        <option disabled value="">Choose a classification</option>
        {Object.entries(categories).map(([key,text])=><option key={key} value={key} disabled={!eligible&&key==='verified'}>{text}</option>)}
      </select></label>
      <label>{category==='corrected'?'Correction (required)':category==='regression'?'Expected behavior':'Review notes'}
        <textarea rows={3} maxLength={12000} value={notes} onChange={e=>setNotes(e.target.value)}/>
      </label>
      <button type="button" disabled={!category||!title.trim()||!changed||(category==='corrected'&&!notes.trim())} onClick={()=>void save()}>
        {saving?'Saving…':latest?'Save new version':'Save to corpus'}
      </button>
    </fieldset>
    {latest && !changed && <EvaluationPanel key={latest.revision} cases={[{id:entry.id,...latest}]}/>}
    {error && <p role="alert">{error}</p>}
    {saved && !changed && <p role="status">Saved to corpus · v{latest?.revision}</p>}
  </>
}

type Trial={eventCount?:number;labwareCount?:number;expectedCount?:number;differences?:unknown[];text:string;assisted:boolean;elapsedMs:number;tokens?:number;verdict:'pass'|'fail'|'uncertain';reason:string}
type Evaluation={model?:string;examples?:Array<{id:string;title:string;revision:number}>;runs?:Trial[];skipped?:string;error?:string}
type Case=Pick<Row,'id'|'title'|'revision'|'category'>
type Report=Case & Evaluation

function EvaluationPanel({cases}:{cases:Case[]}){
  const [graph,setGraph]=useState(false)
  const [reports,setReports]=useState<Report[]>([])
  const [running,setRunning]=useState('')
  const [stopping,setStopping]=useState(false)
  const stop=useRef(false)
  useEffect(()=>()=>{stop.current=true},[])
  async function run(){
    stop.current=false
    setReports([])
    for(const {id,title,category,revision} of cases){
      const item={id,title,category,revision}
      if(stop.current)break
      setRunning(item.title)
      try{
        const result=await post<Evaluation>('evaluate',{id:item.id,revision:item.revision,...(graph?{mode:'graph'}:{})})
        setReports(prev=>[...prev,{...item,...result}])
      }catch(e){setReports(prev=>[...prev,{...item,error:(e as Error).message}])}
    }
    setRunning('')
    setStopping(false)
  }
  const paired=reports.filter(r=>r.runs?.length===2)
  const passes=(i:number)=>paired.filter(r=>r.runs?.[i]?.verdict==='pass').length
  function download(){
    const url=URL.createObjectURL(new Blob([JSON.stringify({format:'chat-corpus-evaluation',version:1,mode:graph?'graph':'text',reports},null,2)],{type:'application/json'}))
    const a=document.createElement('a')
    a.href=url
    a.download='corpus-evaluation.json'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <section className="corpus-evaluation" aria-label="Corpus evaluation">
    <label>Evaluation mode
      <select disabled={!!running} value={graph?'graph':'text'} onChange={e=>{setGraph(e.target.value==='graph');setReports([])}}>
        <option value="text">Response with and without examples</option>
        <option value="graph">Direct event graph</option>
      </select>
    </label>
    {graph?<p>Ask the configured model for JSON without examples or tools. Check graph structure and compare ordered event payloads with verified replies. No project changes. A match does not establish scientific correctness.</p>:<p>Replay sends saved cases to the configured chat model with tools disabled. The same model grades its replies. Grades are estimates. Cases without a match run once.</p>}
    {running?<button disabled={stopping} onClick={()=>{stop.current=true;setStopping(true)}}>Stop after current case</button>:
      <button onClick={()=>void run()}>{cases.length===1?'Evaluate example':'Evaluate all ('+cases.length+')'}</button>}
    {!!reports.length && <button onClick={download}>Export results</button>}
    {running && <p role="status">Evaluating {reports.length+1} of {cases.length} · {running}</p>}
    {graph && !!reports.length && <p>Direct graphs · {reports.filter(r=>r.runs?.[0]?.verdict==='pass').length} matched · {reports.filter(r=>r.runs?.[0]?.verdict==='fail').length} failed · {reports.filter(r=>r.runs?.[0]?.verdict==='uncertain').length} inconclusive · {reports.filter(r=>r.error||r.skipped).length} skipped or errored</p>}
    {!!paired.length && <p>Matched cases passed · Without examples {passes(0)}/{paired.length} · With examples {passes(1)}/{paired.length}</p>}
    {reports.map(report=><details key={report.id}>
      <summary>{report.title} · v{report.revision} · {report.error?'Error':report.skipped?'Skipped':report.runs?.map(r=>r.verdict).join(' → ')}</summary>
      {report.model && <small>{report.model}</small>}
      {!!report.examples?.length && <p>Retrieved {report.examples.map(e=>e.title+' v'+e.revision).join(', ')}</p>}
      {(report.error||report.skipped) && <p>{report.error||report.skipped}</p>}
      {report.runs?.map(r=><article key={String(r.assisted)}>
        <strong>{graph?'Direct graph':r.assisted?'With examples':'Without examples'} · {r.verdict}</strong>
        <small> · {(r.elapsedMs/1000).toFixed(1)}s {r.tokens!==undefined && ' · '+r.tokens+' tokens'}</small>
        <p>{r.reason}</p>
        {r.eventCount!==undefined && <p>{r.eventCount} events · {r.labwareCount} labwares {r.expectedCount!==undefined && '· '+r.expectedCount+' expected events'}</p>}
        {!!r.differences?.length && <details><summary>Event differences (first 20)</summary><pre>{JSON.stringify(r.differences,null,2)}</pre></details>}
        <details><summary>Model response</summary><pre>{r.text}</pre></details>
      </article>)}
    </details>)}
  </section>
}
