import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {request} from '../api/client';
import {useAgentTask} from '../../agent/AgentTaskProvider';
import type {Citation,HistoryRequest,HistoryResult,ResolvedCitationReference,Locator} from '../../../../server/src/retrieval/types';
import type {SourcePin} from '../../../../server/src/provenance/types';
import type {WorkingHistory,WorkingHistoryRequest} from '../../../../server/src/provenance/types';
import type {HistoricalHistory} from '../../../../server/src/provenance/HistoricalTypes';
import './HistoryAndSources.css';

interface Presentation {title:string;workingNotice:string;contextNotice:string;sourceNotice:string;origins:Record<string,string>;operations:Record<string,string>;stages:Record<string,string>}
const post=<T,>(path:string,body:unknown)=>request<T>(path,{method:'POST',body:JSON.stringify(body)});
function anchorLabel(locator:Locator){const a=locator.anchor;return a.kind==='page'?`Page ${a.pageNumber}`:a.kind==='message'?`Message ${a.messageId}`:a.kind==='section'?`Section ${a.sectionId}`:'Passage';}
function versionLabel(locator:Locator){return locator.kind==='record'?locator.ref.revisionRef.id:locator.kind==='historical-capture'?'Retained capture '+locator.captureId:locator.commit;}
/** Optional inspection over the mounted workspace. Closing never navigates or modifies its working state. */
export function HistoryAndSources({target,citations=[],label='History and sources',context,workingTarget,includeWorkingTask=false,focusCitation,focusLocator}: {
 target:HistoryRequest['target'];citations?:ResolvedCitationReference[];label?:string;context?:Record<string,unknown>;workingTarget?:WorkingHistoryRequest['target'];includeWorkingTask?:boolean;focusCitation?:ResolvedCitationReference;focusLocator?:Locator;
}){
 const task=useAgentTask(),interaction=task?.interaction;
 const journalTarget=workingTarget??(includeWorkingTask&&interaction?{kind:'task' as const,conversationId:interaction.conversationId,taskId:interaction.taskId}:target);
 const [open,setOpen]=useState(false),[history,setHistory]=useState<HistoryResult|null>(null),[working,setWorking]=useState<WorkingHistory|null>(null),[recovered,setRecovered]=useState<HistoricalHistory|null>(null),[presentation,setPresentation]=useState<Presentation|null>(null),[error,setError]=useState(''),[sourceError,setSourceError]=useState(''),[source,setSource]=useState<Citation|null>(null),[busy,setBusy]=useState(false),[loadingSource,setLoadingSource]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null),generation=useRef(0),sourceGeneration=useRef(0),opener=useRef<HTMLElement|null>(null);
 const close=()=>{generation.current++;sourceGeneration.current++;setOpen(false);};
 const key=JSON.stringify([target,journalTarget,focusCitation?.locator,focusLocator]);
 useEffect(()=>{
  if(!open)return;
  const current=++generation.current;setHistory(null);setWorking(null);setRecovered(null);setSource(null);setError('');setSourceError('');setBusy(true);
  if(focusCitation||focusLocator){setBusy(false);void read({locator:focusLocator??focusCitation!.locator});return()=>{generation.current++;sourceGeneration.current++;};}
  void Promise.allSettled([
   post<HistoryResult>('/sources/history',{target}),
   post<WorkingHistory>('/sources/working-history',{target:journalTarget}),
   request<Presentation>('/sources/presentation'),
   journalTarget.kind==='task'?post<HistoricalHistory>('/sources/historical-history',{target:journalTarget}):Promise.resolve(null),
  ]).then(([h,w,p,recoveredHistory])=>{
   if(current!==generation.current)return;
   if(h.status==='fulfilled')setHistory(h.value);
   if(w.status==='fulfilled')setWorking(w.value);
   if(p.status==='fulfilled')setPresentation(p.value);
   if(recoveredHistory.status==='fulfilled')setRecovered(recoveredHistory.value);
   if(h.status==='rejected'||w.status==='rejected')setError('Some history is unavailable. No missing links have been inferred.');
   setBusy(false);
  });
  return()=>{generation.current++;sourceGeneration.current++;};
 },[open,key]);
 useEffect(()=>{
  if(!open)return;
  const element=dialog.current!;
  if(typeof element.showModal==='function')element.showModal();else element.setAttribute('open','');
  element.querySelector<HTMLButtonElement>('button')?.focus();
  return()=>{if(typeof element.close==='function')element.close();const menu=opener.current?.closest('details');const returnTo=menu&&!menu.open?menu.querySelector<HTMLElement>('summary'):opener.current;if(returnTo?.isConnected)returnTo.focus();};
 },[open]);
 async function read(body:{locator:Locator}|{pin:SourcePin}){
  const id=++sourceGeneration.current;setSource(null);setSourceError('');setLoadingSource(true);
  try{const result=await post<Citation>('locator'in body?'/sources/read':'/sources/resolve',body);if(id===sourceGeneration.current)setSource(result);}
  catch{if(id===sourceGeneration.current)setSourceError('Source unavailable. The cited version could not be opened; no current version was substituted.');}
  finally{if(id===sourceGeneration.current)setLoadingSource(false);}
 }
 async function more(kind:'history'|'working'){
  const current=generation.current;setBusy(true);
  try{
   if(kind==='history'&&history?.nextCursor){const page=await post<HistoryResult>('/sources/history',{target,cursor:history.nextCursor});if(current===generation.current)setHistory({...page,events:[...history.events,...page.events]});}
   if(kind==='working'&&working?.nextCursor){const page=await post<WorkingHistory>('/sources/working-history',{target:journalTarget,cursor:working.nextCursor});if(current===generation.current)setWorking({...page,actions:[...working.actions,...page.actions]});}
  }catch{if(current===generation.current)setError('History changed or is unavailable. Close and reopen it to refresh.');}
  finally{if(current===generation.current)setBusy(false);}
 }
 const refs=[...new Map([...citations,...(working?.actions.flatMap(a=>a.retrievals)??[]),...(history?.events.flatMap(e=>e.retrievals??[])??[])].map(r=>[JSON.stringify(r.locator),r])).values()];
 const recoveredView=recovered??history?.observations;
 const pinLink=(pin:SourcePin)=><button type="button" key={JSON.stringify(pin)} onClick={()=>void read({pin})}>{pin.id} · {pin.revisionRef.id}</button>;
 return <>
  <button type="button" onClick={e=>{opener.current=e.currentTarget;setOpen(true);}}>{label}</button>
  {open&&createPortal(<dialog ref={dialog} className="source-history" aria-label="History and sources" onCancel={e=>{e.preventDefault();e.stopPropagation();close();}}>
   <header><h2>{presentation?.title??'History and sources'}</h2><button type="button" aria-label="Close history" onClick={close}>Close</button></header>
   <div className="source-history__body">
    {context&&<details><summary>Current working values</summary><pre>{JSON.stringify(context,null,2)}</pre><p>These are the current display values, not a saved assertion.</p></details>}
    {busy&&<p role="status">Loading history…</p>}
    {error&&<p role="status">{error}</p>}
    {working&&<section aria-label="Working history"><h3>Working history</h3><p>{presentation?.workingNotice}</p><p>{presentation?.contextNotice}</p>
     {working.actions.map(action=><article key={action.actionId}><h4>{presentation?.operations?.[action.operation.id]??action.operation.id}</h4><p>{action.operation.component}</p>
      {action.requests.map(r=><details key={r.id} open={r.id===action.initiatingRequestId}><summary>{r.id===action.initiatingRequestId?'Initiating request':'Earlier context'} · {presentation?.origins[r.origin.kind]??r.origin.kind}</summary>
       {r.content&&<><small>Captured text{r.content.mode==='redacted'?' · redacted':''}</small><blockquote>{r.content.value}</blockquote></>}
       {r.intent&&<pre>{JSON.stringify(r.intent.values,null,2)}</pre>}
       <small>{r.observedAt}{r.origin.kind==='chat'?` · Message ${r.origin.messageId}`:''}</small>
       {r.relations.length>0&&<p>{r.relations.map(x=>`${x.relation}: ${x.requestRef.id}`).join('; ')}</p>}
      </details>)}
      <ul>{action.events.map((e,i)=><li key={i}>{presentation?.stages[e.action]??e.action} · {e.occurredAt}{e.failureCode?` · ${e.failureCode}`:''}</li>)}</ul>
     </article>)}
     {working.gaps.map(g=><p key={g} role="status">{g}</p>)}
     {working.nextCursor&&<button type="button" disabled={busy} onClick={()=>void more('working')}>More working history</button>}
    </section>}
    {history&&<section aria-label="Saved history"><h3>Saved history</h3>
     {history.events.map((e,i)=><article key={i}><h4>{presentation?.stages[e.action]??e.action}</h4><p>{e.operation?.id} · {e.occurredAt}</p>
      {!!e.requestRefs?.length&&<details><summary>Recorded requests</summary>{e.requestRefs.map(pinLink)}</details>}
      {!!e.inputs?.length&&<details><summary>Recorded inputs</summary>{e.inputs.map(pinLink)}</details>}
      {!!e.outputs?.length&&<details><summary>Recorded outputs</summary>{e.outputs.map(pinLink)}</details>}
      {e.requestRelations?.map((r,n)=><p key={n}>{r.relation} · {r.source.id} → {r.target.id}</p>)}
     </article>)}
     {history.gaps.map((g,i)=><p key={i} role="status">{g.diagnostic.message}</p>)}
     {!history.events.length&&!history.gaps.length&&<p>No recorded action link is available. Earlier history may not have been captured.</p>}
     {history.nextCursor&&<button type="button" disabled={busy} onClick={()=>void more('history')}>More saved history</button>}
    </section>}
    {recoveredView&&(recoveredView.entries.length>0||recoveredView.gaps.length>0||!!recoveredView.citations?.length)&&<section aria-label="Recovered history"><h3>Recovered history</h3><p>Recorded observations from earlier work. Missing links and confirmations are not inferred.</p>{recoveredView.entries.map(entry=><article key={entry.id}><h4>{entry.source.identity}</h4><p>{entry.coverage} history · retained {entry.capturedAt}</p>{entry.requests.map((r,i)=><div key={i}><blockquote>{r.text}</blockquote><small>{r.authorId??'Original author unavailable'} · {r.occurredAt??'Original request time unavailable'}</small>{r.status&&<p>Recorded request status: {r.status}</p>}</div>)}{entry.status&&<p>Recorded status: {entry.status}</p>}{entry.gaps.map(g=><p key={g}>{g}</p>)}</article>)}{recoveredView.citations?.map(c=><p key={c.id}><button type="button" onClick={()=>void read({locator:c.locator})}>Open recovered source · {anchorLabel(c.locator)}</button></p>)}{recoveredView.gaps.map(g=><p key={g} role="status">{g}</p>)}</section>}
    {refs.length>0&&<section aria-label="Consulted sources"><h3>Consulted sources</h3><p>Consulted context does not establish scientific use or approval.</p>{refs.map(r=><p key={JSON.stringify(r.locator)}><button type="button" onClick={()=>void read({locator:r.locator})}>Open source · {anchorLabel(r.locator)}</button> · {r.sourceState}</p>)}</section>}
    {loadingSource&&<p role="status">Opening cited version…</p>}
    {sourceError&&<p role="alert">{sourceError}</p>}
    {source&&<section aria-label="Cited passage" className="source-history__passage"><h3>{anchorLabel(source.locator)}</h3><p>{source.meaning} · {source.sourceState} · {versionLabel(source.locator)}</p><code>{source.locator.fieldPath}</code><blockquote>{source.excerpt}</blockquote>{source.diagnostics?.map(d=><p key={d.code}>{d.message}</p>)}</section>}
    <p>{presentation?.sourceNotice}</p>
   </div>
  </dialog>,document.body)}
 </>;
}

/** Resolve only server-retained citation IDs; unknown tokens remain quoted text. */
export function CitedText({text,citations=[]}:{text:string;citations?:ResolvedCitationReference[]}){
 if(!citations.length)return <>{text}</>;
 const parts:Array<string|React.ReactElement>=[];let end=0;
 for(const match of text.matchAll(/\[source:([A-Za-z0-9_-]+)\]/g)){
  const ref=citations.find(c=>c.citationId===match[1]);parts.push(text.slice(end,match.index));
  parts.push(ref?<HistoryAndSources key={match.index} label={`Source ${citations.indexOf(ref)+1}`} citations={[ref]} focusCitation={ref} target={{kind:'record',id:ref.locator.kind==='record'?ref.locator.ref.id:ref.locator.kind==='historical-capture'?ref.locator.sourceId:ref.locator.recordId}}/>:match[0]);
  end=match.index!+match[0].length;
 }
 parts.push(text.slice(end));return <>{parts}</>;
}
