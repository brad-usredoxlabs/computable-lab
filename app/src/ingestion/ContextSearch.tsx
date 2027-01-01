import { useEffect, useRef, useState } from 'react'
import { apiClient, request, type GraphLemurPdfSearchResult } from '../shared/api/client'
import { getThread } from '../shared/api/aiThreadClient'
import { projectHistory, type Entry } from '../knowledge/inquiry/history'
import { discovery, linkInSearch, matches, type SearchContext } from './sourceDiscovery'

type Evidence = { goal:string; purpose:string; reasoning:string[]; prompts:string[] }
export type DocumentHit = GraphLemurPdfSearchResult & { publicQuery?:string; relevance?:string }
const planPath = '/vendors/graph-lemur/pdfs/plan'
const post = (body:unknown) => ({method:'POST',body:JSON.stringify(body)})

export function ContextSearch({context, initialPurpose, publish, locked}: {
  context:SearchContext; initialPurpose:string; publish:(hits:DocumentHit[])=>void; locked:boolean
}) {
  const [projects,setProjects] = useState<{id:string;title:string}[]>([])
  const [study,setStudy] = useState(context.studyId ?? '')
  const [question,setQuestion] = useState(context.questionId ?? '')
  const [entries,setEntries] = useState<Entry[]>([])
  const [purpose,setPurpose] = useState(initialPurpose)
  const [goal,setGoal] = useState('')
  const [chat,setChat] = useState(false)
  const [queries,setQueries] = useState<string[]>([])
  const [evidence,setEvidence] = useState<Evidence>()
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const [loading,setLoading] = useState(!!study)
  const [issue,setIssue] = useState('')
  const [listIssue,setListIssue] = useState(false)
  const [title,setTitle] = useState('')
  const active = useRef(true)
  const view = projectHistory(entries,question)
  const local = matches(goal,context.recent)
  useEffect(()=>{
    active.current = true
    apiClient.listRecordsByKind('study',200).then(({records})=>{
      if (active.current) setProjects(records.map(r=>({id:r.recordId,title:String(r.payload.title || r.payload.name || r.recordId)})))
    }).catch(()=>{ if (active.current) setListIssue(true) })
    return ()=>{active.current=false}
  },[])
  useEffect(()=>{
    let current = true
    setIssue('')
    setEntries([])
    setTitle('')
    setLoading(!!study)
    if (study) apiClient.getRecord(study).then(record=>{
      if (!current) return
      if (record.recordId!==study || record.payload.kind!=='study') throw Error()
      const history = (record.payload.inquiry ?? []) as Entry[]
      if (question && !history.some(e=>e.type==='question' && e.id===question)) throw Error()
      setEntries(history)
      setTitle(String(record.payload.title || record.payload.name || study))
    }).catch(()=>{ if (current) setIssue('This project or inquiry is unavailable. Choose another project or search without one.') })
      .finally(()=>{ if (current) setLoading(false) })
    return ()=>{current=false}
  },[study,question])

  function reset() {
    setStatus(''); setQueries([]); setEvidence(undefined); publish([])
  }
  async function plan() {
    reset()
    setBusy(true)
    setStatus('Drafting search terms locally…')
    try {
      const prompts = chat && study ? (await getThread('browser',{scope:study})).messages
        .filter(m=>m.role==='user').slice(-4).map(m=>m.content.slice(0,300)) : []
      if (chat && !prompts.length) throw Error('No recent prompts in this project thread. Uncheck chat to continue.')
      const reasoning = [...(view.question ? [view.question] : []), ...view.hypotheses,
        ...view.visible.filter(e=>e.type!=='question' && e.type!=='hypothesis').reverse()]
        .slice(0,12).map(e=>[e.type,e.assessment?.bearing,e.text,e.uncertainty].filter(Boolean).join(' · ').slice(0,400))
      const input = {goal:goal.trim() || view.question?.text.slice(0,500) || '',purpose,reasoning,prompts}
      const result = await request<{queries:string[]}>(planPath,post(input))
      if (!active.current) return
      if (!result.queries?.length) throw Error('No usable queries. Try a more specific question.')
      setEvidence(input); setQueries(result.queries)
      setStatus('Review for private details. Only the search terms below will go to Exa.')
    } catch(err) { setStatus(err instanceof Error ? err.message : 'Could not draft searches locally.') }
    finally {setBusy(false)}
  }

  const terms = [...new Set(queries.map(q=>q.trim()).filter(Boolean))]
  async function search() {
    if (!evidence || busy || !terms.length) return
    setBusy(true); publish([])
    setStatus('Searching Exa…')
    try {
      const responses = await Promise.allSettled(terms.map(q=>apiClient.searchGraphLemurVendorPdfs({q,reviewed:true,limit:8})))
      if (!active.current) return
      // Interleave queries so the first result set cannot crowd out the others.
      const found = new Map<string,DocumentHit>()
      for (let i=0;i<8;i++) responses.forEach((r,j)=>{
        const hit = r.status==='fulfilled' ? r.value.items[i] : undefined
        if (!hit) return
        const key = hit.url.split('#')[0]!
        if (!found.has(key)) found.set(key,{...hit,publicQuery:terms[j]})
      })
      const hits = [...found.values()].slice(0,12)
      const failures = responses.filter(r=>r.status==='rejected')
      const warning = failures.length ? failures.length+' of '+terms.length+' searches failed. ' : ''
      if (!hits.length) {
        setStatus(warning+(failures[0]?.reason?.message || 'No matching documents. Try different terms.'))
        return
      }
      setStatus(warning+'Comparing titles and excerpts locally…')
      try {
        const result = await request<{matches:{index:number;why:string}[]}>(planPath,post({...evidence,
          hits:hits.map(h=>[h.title.slice(0,160),h.vendor,h.snippet?.slice(0,320)].filter(Boolean).join(' · '))}))
        if (!active.current) return
        const best = result.matches.map(m=>({...hits[m.index]!,relevance:m.why}))
        publish([...best,...hits.filter(h=>!best.some(b=>b.url===h.url))])
        setStatus(warning+hits.length+' results. '+(best.length ? 'Suggestions use titles and excerpts. Check the originals.' : 'No strong match identified.'))
      } catch {
        if (active.current) { publish(hits); setStatus(warning+'AI ranking unavailable. Showing search results.') }
      }
    } finally { setBusy(false) }
  }
  return <fieldset className="context-search" disabled={busy || locked}>
    <label>Project
      <select value={study} onChange={e=>{reset();setStudy(e.target.value);setQuestion('');setChat(false)}}>
        <option value="">No project</option>
        {study && !projects.some(p=>p.id===study) && <option value={study}>{title || study}</option>}
        {projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
    </label>
    {listIssue && <small>Project list unavailable.</small>}
    {issue && <p role="alert">{issue}</p>}
    {view.questions.length > 1 && <label>Inquiry<select value={view.question?.id} onChange={e=>{reset();setQuestion(e.target.value)}}>
      {view.questions.map(q=><option key={q.id} value={q.id}>{q.text}</option>)}
    </select></label>}
    {view.question && <details><summary>{view.question.text}</summary>
      {view.hypotheses.map(h=><p key={h.id}>Working hypothesis · {h.text}</p>)}
      <small>Uses the question, current hypotheses and recent reasoning, up to 12 entries.</small>
    </details>}
    {study && <label><input type="checkbox" checked={chat} onChange={e=>{reset();setChat(e.target.checked)}}/> Include my last four prompts from this project thread</label>}
    <textarea aria-label="Research goal" placeholder={view.question ? 'What evidence do you need? Leave blank to use the research question.' : 'What evidence do you need?'} rows={2} maxLength={500} value={goal} onChange={e=>{reset();setGoal(e.target.value)}}/>
    <div><select aria-label="Document type" value={purpose} onChange={e=>{reset();setPurpose(e.target.value)}}>
      {Object.entries(discovery.purposes).map(([id,spec])=><option key={id} value={id}>{spec.label}</option>)}
    </select>
    <button type="button" disabled={!!issue || loading || (!goal.trim() && !view.question)} onClick={()=>void plan()}>Draft searches locally</button></div>
    {local.map(s=><button key={s.recordId} type="button" onClick={()=>context.open(s.recordId)}>Already saved · {s.title}</button>)}
    <small role="status">{status || 'Your goal and context stay local until you review and send search terms.'}</small>
    {queries.map((query,i)=><textarea key={i} rows={3} aria-label={'Public query '+(i+1)} value={query} maxLength={300} placeholder="Leave blank to omit"
      onChange={e=>{setQueries(queries.map((q,j)=>i===j?e.target.value:q));publish([]);setStatus('Only nonempty terms will be sent to Exa.')}}/>)}
    {!!queries.length && <button type="button" className="vendor-pdf-search__submit" disabled={!terms.length || terms.some(q=>q.length<2 || linkInSearch(q))}
      onClick={()=>void search()}>Search Exa ({terms.length})</button>}
  </fieldset>
}
