import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {request} from '../shared/api/client'
import {ChatPassages} from '../shared/provenance/ChatPassages'
import type {ChatMessage} from '../types/ai'
import './ChatCorpus.css'

const categories={verified:'Verified example',corrected:'Corrected example',regression:'Regression case'}
type Category=keyof typeof categories
type Review={title:string;category:Category;notes:string;revision:number;savedAt:string}
type Reply={conversationId:string;replyId:string}
type Entry={id:string;digest:string;reviews:Review[];example:{prompt:string;initial:unknown;history:Array<{
  messageId:string;prompt:string;response:string;success:boolean;questions:unknown[];answers:unknown[]
  passages:NonNullable<ChatMessage['sourceCitations']>;events:unknown[];refusal?:unknown
  capture?:{model?:string;plan?:unknown;tools:unknown[];eventSchemaHash?:string}
}>}}
type Row=Omit<Review,'notes'>&{id:string}

function post<T>(action:string,body:object,signal?:AbortSignal){
  return request<T>('/agent/corpus/'+action,{method:'POST',body:JSON.stringify(body),signal})
}

export function ChatCorpus({reply}:{reply?:Reply}){
  const [open,setOpen]=useState(false)
  return <>
    <button type="button" className="corpus-open" onClick={()=>setOpen(true)}>{reply?'Add to corpus':'Corpus'}</button>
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
      if(id||target){
        const response=await post<Entry>('preview',id?{id}:{replyId:target,conversationId},signal)
        if(!signal.aborted)setEntry(response)
      }else{
        const list=await post<Row[]>('list',{},signal)
        if(!signal.aborted)setRows(list)
      }
    }
    void load().catch(e=>{if(!signal.aborted)setError(e.message)})
    return ()=>controller.abort()
  },[id,target,conversationId,retry])
  return <dialog ref={dialog} className="corpus-dialog" aria-label="Chat corpus" onCancel={close}>
    <header>
      {id && <button type="button" onClick={()=>setId(undefined)}>Back</button>}
      <h2>{target||id?'Review example':'Chat corpus'}</h2>
      <button type="button" onClick={close}>Close</button>
    </header>
    <p>Private to your account. Saving here keeps a copy of this example for review. It does not train the model or apply changes.</p>
    {error?<p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:
      entry?<ReviewEntry key={entry.id} original={entry} reply={reply}/>:
      rows?rows.length?rows.map(row=><button className="corpus-row" key={row.id} onClick={()=>setId(row.id)}>
        <strong>{row.title}</strong>
        <small>{categories[row.category]} · v{row.revision} · {new Date(row.savedAt).toLocaleString()}</small>
      </button>):<p>No examples yet. Choose Add to corpus on a saved reply.</p>:<p role="status">Loading…</p>}
  </dialog>
}

function ReviewEntry({original,reply}:{original:Entry;reply?:Reply}){
  const [entry,setEntry]=useState(original)
  const {history,prompt}=entry.example
  const last=history.at(-1)!
  const latest=entry.reviews.at(-1)
  const eligible=last.success&&!last.refusal&&!last.questions.length
  const [category,setCategory]=useState<Category|''>(latest?.category??(eligible?'':'regression'))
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
    <details><summary>Starting workspace</summary><pre>{JSON.stringify(entry.example.initial,null,2)}</pre></details>
    {history.map((turn,i)=><details key={turn.messageId} open={turn===last}>
      <summary>{i+1}. {turn.prompt?.slice(0,70)} · {turn.events.length} emitted events</summary>
      <p>{turn.prompt}</p>
      <p>{turn.response}</p>
      <small>{turn.capture?.model??'Model unavailable'} · {turn.questions.length} questions · {turn.answers.length} answers · {turn.capture?.tools.length??0} tool updates</small>
      {!!turn.passages.length && <ChatPassages citations={turn.passages} text={turn.response}/>}
      <details><summary>Full saved evidence</summary><pre>{JSON.stringify(turn,null,2)}</pre></details>
    </details>)}
    <p>Includes this task through the selected reply. Passages are linked to their saved versions. Emitted events may still be proposals.</p>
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
    {error && <p role="alert">{error}</p>}
    {saved && !changed && <p role="status">Saved to corpus · v{latest?.revision}</p>}
  </>
}
