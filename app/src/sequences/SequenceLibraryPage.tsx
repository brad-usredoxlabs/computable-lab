import {HistoryAndSources} from '../shared/provenance/HistoryAndSources';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {useNavigate,useSearchParams} from 'react-router-dom'
import {AppShell} from '../shared/shell'
import {useSurfaceChat} from '../agent/useSurfaceChat'
import {HarnessChatPane} from '../agent/HarnessChatPane'
import {ChatFocusProvider} from '../agent/ChatFocusContext'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {request,type NativeDraftCompileResponse} from '../shared/api/client'
import type {AgentTaskView} from '../types/agentTask'
import {newThreadTabId} from '../shared/api/threadTabIds'
import {agentTaskApi} from '../shared/api/agentTaskClient'
import {sequenceApi,recordRef,requestId} from './api'
import {useSequenceLibraryTask} from './useSequenceLibraryTask'
import {IntakeSearch} from './IntakeSearch'
import './SequenceLibraryPage.css'

interface Row {recordId:string;label:string;alphabet?:string;length?:number;members?:number;projectIds:string[];revision?:string;source?:string}
interface SequenceInput {label:string;residues:string;alphabet:string;topology:string;source?:Record<string,unknown>}
interface Saved {projectIds?:string[];sourceId:string;record:{recordId:string;payload:{kind:string}};payload:Record<string,any>;members:Array<{recordId:string;label:string;ref:{id:string};alphabet:string;length:number}>;canAlign:boolean}
export function libraryFasta(text:string,alphabet:string):SequenceInput[]{
 const rows:SequenceInput[]=[];let row:SequenceInput|undefined;
 for(const raw of text.split(/\r?\n/)){const line=raw.trim();if(!line)continue;if(line.startsWith('>')){row={label:line.slice(1).trim(),residues:'',alphabet,topology:'linear'};rows.push(row)}else{if(!row)throw new Error('Use FASTA headers beginning with > before each sequence.');row.residues+=line.replace(/\s/g,'').toUpperCase()}}
 if(!rows.length||rows.some(r=>!r.label||!r.residues)||new Set(rows.map(r=>r.label)).size!==rows.length)throw new Error('Each FASTA row needs a distinct label and nonempty sequence.');
 return rows;
}

export function SequenceLibraryPage(){
 const native=useSequenceLibraryTask(),navigate=useNavigate(),[query]=useSearchParams(),openTab=useOptionalOpenTabs()?.openTab;
 const [project,setProject]=useState(query.get('project')??''),[shared,setShared]=useState(false),[catalog,setCatalog]=useState<{projects:Row[];sequences:Row[];collections:Row[]}>({projects:[],sequences:[],collections:[]});
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[saved,setSaved]=useState<Saved|null>(null),[inspected,setInspected]=useState<Saved|null>(null);
 const [review,setReview]=useState<NativeDraftCompileResponse|null>(null),[matches,setMatches]=useState<Array<{index:number;exact:Row[];differentSource:Row[]}>>([]);
 const [targetSetView,setTargetSetView]=useState<{payload:Record<string,any>;revisionRef:{id:string};current:boolean}|null>(null),[targetSetError,setTargetSetError]=useState('');
 const board=useRef<HTMLElement>(null),fields=native.fields,action=native.action,working=action?.workingValues??{},filing=action?.adapterId==='sequence-library'&&query.has('agentConversation')||native.owned?(action?.input.projectIds as string[]??[]):project?[project]:[];
 const destination=filing[0]??'',selection=fields.selection as string[]??[],fetched=working.fetched as SequenceInput[]??[];
 const collection=working.collection as {recordId:string;revisionRef:{id:string}}|undefined;
 const savedId=collection?.revisionRef.id??(action?.input.base as {ref?:{id:string}}|undefined)?.ref?.id??query.get('collection');
 const locked=busy||native.controller?.loading||native.controller?.chatPending||action?.status==='saving';
 const act=useCallback(async(work:()=>Promise<void>)=>{setBusy(true);setError('');try{await work()}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}},[]);
 useEffect(()=>{let active=true;void sequenceApi(`/library?${new URLSearchParams(shared?{scope:'all'}:destination?{project:destination}:{})}`).then(data=>{if(active)setCatalog(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[destination,shared,refresh,working.lastAccepted]);
 useEffect(()=>{if(!savedId){setSaved(null);return}setSaved(null);let active=true;void sequenceApi('/library/record/'+encodeURIComponent(savedId)).then(data=>{if(active)setSaved(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[savedId]);
 useEffect(()=>{let active=true;if(!action?.review){setReview(null);return}void agentTaskApi.nativeReview(native.controller!.view!.state.conversationId).then(value=>{if(active)setReview(value as NativeDraftCompileResponse)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[action?.review?.draftId,action?.review?.revision]);
 useEffect(()=>{openTab?.({kind:'sequence-library',id:'sequence-library:'+destination,studyId:destination,title:'Sequence Library'},true)},[openTab,destination]);
 useEffect(()=>{if(!fields.inspectedRef){if(native.owned)setInspected(null);return}setInspected(null);let active=true;void sequenceApi('/library/record/'+encodeURIComponent(String(fields.inspectedRef))).then(value=>{if(active)setInspected(value)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[fields.inspectedRef]);
 useEffect(()=>{if(query.get('board')==='sequence-library')board.current?.focus({preventScroll:true})},[query]);
 // The exact target-set revision this curation was started from: evidence is
 // shown before analytical choices. Reading it saves nothing.
 const targetSet=action?.adapterId==='sequence-library'?(action?.input.targetSet as {id:string;revisionRef:{id:string}}|undefined):undefined;
 useEffect(()=>{if(!targetSet){setTargetSetView(null);setTargetSetError('');return}let active=true;void sequenceApi('/library/target-set/'+encodeURIComponent(targetSet.id)+'?revision='+encodeURIComponent(targetSet.revisionRef.id)).then(value=>{if(active){setTargetSetView(value);setTargetSetError('')}}).catch(e=>{if(active){setTargetSetView(null);setTargetSetError((e as Error).message)}});return()=>{active=false}},[targetSet?.id,targetSet?.revisionRef.id]);
 const context=useMemo(()=>({surface:'sequences' as const,summary:'Sequence Library',surfaceContext:{...(destination?{studyId:destination}:{}),libraryCollectionId:savedId??null}}),[destination,savedId]);
 // A bookmarked version is an independent inspection entry. Restoring another
 // project curation must not replace the explicitly requested collection.
 const chatScope=!native.owned&&query.get('collection')?'sequence-library.'+destination+'.'+query.get('collection'):destination||'sequence-library';
 const surface=useSurfaceChat({aiContext:context,endpoint:'sequences',scope:chatScope});
 const start=async(collectionRef?:string)=>{
  const input={binding:{endpoint:'sequences',scope:destination||'sequence-library',threadId:newThreadTabId(destination||'sequence-library')},requestId:'library-'+requestId(),projectIds:filing,...(collectionRef?{collectionRef:recordRef(collectionRef,'sequence-collection')}:{})};
  const view=await request<AgentTaskView>('/agent/interactions/start',{method:'POST',body:JSON.stringify({adapterId:'sequence-library',input})});native.controller?.observe(view);
 };
 const patch=(changes:Record<string,unknown>)=>{native.patch(changes);setMatches([])};
 const inspect=async(id:string)=>{if(native.owned)patch({inspectedRef:id});else setInspected(await sequenceApi('/library/record/'+encodeURIComponent(id)))};
 const sequences=()=>[...(String(fields.importText??'').trim()?libraryFasta(String(fields.importText),String(fields.alphabet??'iupac_dna')):[]),...fetched];
 const selectedFor=(recordId:string)=>selection.filter(id=>id===recordId||saved?.members.some(m=>m.recordId===recordId&&m.ref.id===id));
 const importRows=()=>sequences().filter((_row,index)=>!(fields.importOmissions as number[]??[]).includes(index));
 const compile=async(intent:Record<string,unknown>)=>{setReview(await native.compile(intent) as NativeDraftCompileResponse)};
 const sourceOperation=async(operation:'fetch'|'search',args:Record<string,unknown>)=>{const {conversationId,...scope}=await native.scope();native.controller?.observe(await sequenceApi(`/library/task/${encodeURIComponent(conversationId)}/${operation}`,{...scope,...args}))};
 const accepted=async()=>{if(!review)return;await native.accept(review);setReview(null);setMatches([]);setRefresh(n=>n+1)};
 const openAlignment=async()=>{
  if(!saved||!savedId)return
  await native.flush()
  if(action?.adapterId==='sequence-library'&&native.task&&native.controller?.view){
   const context=await agentTaskApi.continuation(native.controller.view.state.conversationId,{taskId:native.task.taskId,actionId:action.actionId})
   const selected=context.lifecycle.acceptedOutputs.collectionRevision
   if(selected?.status!=='ready'||(selected.value as {id?:string})?.id!==savedId)throw new Error('The saved collection changed. Review its selected version before opening alignment.')
   await native.controller.continueComponent(context,'align-collection')
   return
  }
  const projectId=saved.projectIds?.[0]??saved.payload.projectIds?.[0]??saved.payload.links?.studyId??''
  // Keep the curation recoverable in its original conversation. The next
  // component starts its own thread and consumes only the saved revision.
  const thread=newThreadTabId(projectId||undefined)
  native.controller?.detach?.()
  surface?.chat.switchThread?.(thread)
  navigate('/ingestion/dna'+(projectId?'/'+encodeURIComponent(projectId):'')+'?collection='+encodeURIComponent(savedId))
 };
 const reviewRecords=(review as NativeDraftCompileResponse&{writes?:Array<{recordId:string;payload:Record<string,any>}>}|null)?.writes?.filter(row=>['sequence','sequence-collection'].includes(row.payload.kind))??[];
 return <ChatFocusProvider focus={{surface:'sequences',label:'Sequence Library'}}><AppShell brand="Sequence Library" layout="workspace" rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<main className="sequence-library-page" data-journey-board="sequence-library" ref={board} tabIndex={-1}>
  <h1>Sequence Library</h1><p>Curate sequences and reviewed collections before analysis.</p>
  {(error||native.error||native.controller?.error)&&<p role="alert">{error||native.error||native.controller?.error}</p>}
  {query.has('gather')&&!native.owned&&<p>Start curation, choose the alphabet and load the gathered FASTA for review.</p>}
  <label>Destination project<select aria-label="Destination project" disabled={native.owned||busy} value={destination} onChange={e=>setProject(e.target.value)}><option value="">Unfiled</option>{catalog.projects.map(row=><option key={row.recordId} value={row.recordId}>{row.label}</option>)}</select></label>
  <label className="sequence-library-page__choice"><input type="checkbox" checked={shared} onChange={e=>setShared(e.target.checked)}/>Browse other authorized projects</label>
  {!native.owned&&<button type="button" disabled={busy||native.controller?.loading} onClick={()=>void act(()=>start(query.get('collection')??undefined))}>Start curation</button>}
  {native.owned&&<>
   {targetSet&&<section aria-label="Evidence-backed target set"><h2>Target set{targetSetView?`: ${String(targetSetView.payload.title??targetSetView.payload.id)}`:''}</h2>
    {targetSetError&&<p role="alert">{targetSetError}</p>}
    {targetSetView&&<>
     <p>Pinned revision {targetSetView.revisionRef.id}{targetSetView.current?'':' — this revision is no longer current; the search and save authorities refuse it.'}</p>
     <p>Cohort: {String(targetSetView.payload.cohort??'')}</p>
     <p>Prevalence meaning: {String((targetSetView.payload.prevalence as Record<string,any>|undefined)?.meaning??'')}</p>
     <ul aria-label="Target set members">{(targetSetView.payload.members as Array<Record<string,any>>??[]).map((member,index)=><li key={index}><strong>{String(member.label??'')}</strong> · {typeof member.identity?.id==='string'?String(member.identity.id):'no CURIE taxon identity'}{((member.evidenceRefs as Array<Record<string,unknown>>??[])).map((ref,refIndex)=><small key={refIndex}> · {String(ref.kind??'evidence')} {String(ref.recordId)}@{String(ref.revisionId)}</small>)}</li>)}
     </ul>
    </>}
   </section>}
   <section aria-label="Sequence intake"><h2>Import sequences</h2><fieldset disabled={locked||!!review}>
    <label>Sequence alphabet<select aria-label="Sequence alphabet" value={String(fields.alphabet??'iupac_dna')} onChange={e=>patch({alphabet:e.target.value})}><option value="iupac_dna">DNA (IUPAC)</option><option value="iupac_rna">RNA (IUPAC)</option><option value="protein">Protein</option></select></label>
    {query.get('gather')&&<button disabled={!!locked} onClick={()=>void act(async()=>{
      const source=await request<{name:string;text:string}>('/gather/'+encodeURIComponent(query.get('gather')!)+'/sequence')
      libraryFasta(source.text,String(fields.alphabet??'iupac_dna'))
      patch({importText:source.text,sourceName:source.name,importOmissions:[]})
    })}>Load gathered FASTA</button>}
    <label>FASTA file<input aria-label="FASTA file" type="file" accept=".fa,.fasta,.fna,.faa,.txt" onChange={e=>{const file=e.target.files?.[0];if(file)void act(async()=>{if(file.size>1048576)throw new Error('Choose a FASTA file under 1 MB.');patch({importText:await file.text(),sourceName:file.name,importOmissions:[]})})}}/></label>
    <label>FASTA sequences<textarea aria-label="FASTA sequences" spellCheck={false} rows={7} value={String(fields.importText??'')} onChange={e=>patch({importText:e.target.value,importOmissions:[]})}/></label>
    {Boolean(fields.sourceName)&&<p>Supplied file: {String(fields.sourceName)}</p>}
    <label>GenBank accession<input aria-label="GenBank accession" value={String(fields.accessions??'')} onChange={e=>patch({accessions:e.target.value})}/></label>
    <button disabled={!String(fields.accessions??'').trim()} onClick={()=>void act(()=>sourceOperation('fetch',{accession:fields.accessions}))}>Retrieve accession</button>
    {fetched.map((row,index)=><p key={index}>{row.label} · {row.residues.length} bases · {String(row.source?.accession??'')} · retained for import review</p>)}
    <button onClick={()=>void act(async()=>{setMatches(await sequenceApi('/library/reuse',{sequences:sequences(),sourceText:fields.importText,sourceName:fields.sourceName}))})}>Check for existing sequences</button>
    {matches.map(match=><div key={match.index}>{match.differentSource.length>0&&<p>Row {match.index+1} has matching bases with different provenance. Importing retains a separate source record.</p>}{match.exact.map(row=><button key={row.recordId} onClick={()=>patch({selection:[...new Set([...selection,row.recordId])],importOmissions:[...(fields.importOmissions as number[]??[]),match.index]})}>Use existing {row.label}</button>)}</div>)}
    <button disabled={!String(fields.importText??'').trim()&&!fetched.length} onClick={()=>void act(()=>compile({operation:'import_sequences',sequences:importRows()}))}>Review import</button>
   </fieldset></section>
   <IntakeSearch evidencePath="library" targetSet={targetSet?{id:targetSet.id}:undefined} conversationId={native.controller!.view!.state.conversationId} searchRefs={working.searches??[]} decisions={fields.searchDecisions as Record<string,any>??{}} disabled={!!locked||!!review} search={query=>sourceOperation('search',{query,filters:{}})} patch={patch} fetchSelected={async accessions=>{for(const accession of accessions)await sourceOperation('fetch',{accession})}}/>
  </>}
  <section aria-label="Sequence catalogue"><h2>Sequences</h2><p>{selection.length} selected. Selecting an existing record reuses it without changing its filing.</p>{native.owned&&selection.length>0&&<ul aria-label="Selected collection members">{selection.map(id=>{const label=saved?.members.find(m=>m.ref.id===id||m.recordId===id)?.label??catalog.sequences.find(r=>r.recordId===id)?.label??id;return <li key={id}>{label}<small> · {id}</small><button disabled={locked||!!review} onClick={()=>patch({selection:selection.filter(selected=>selected!==id)})}>Remove {label}</button></li>})}</ul>}
   {catalog.sequences.map(row=><div className="sequence-library-page__row" key={row.recordId}>{native.owned&&<input aria-label={'Select '+row.label} type="checkbox" checked={selectedFor(row.recordId).length>0} disabled={locked||!!review} onChange={e=>patch({selection:e.target.checked?[...selection,row.recordId]:selection.filter(id=>!selectedFor(row.recordId).includes(id))})}/>}<button type="button" onClick={()=>void act(()=>inspect(row.recordId))}>{row.label}</button><span>{row.length} residues · {row.alphabet}{row.source?' · '+row.source:''}</span></div>)}
   {!catalog.sequences.length&&<p>No sequences in this filing. Import supplied sequences or browse other authorized projects.</p>}
   {native.owned&&<fieldset disabled={locked||!!review}><label>Collection name<input aria-label="Collection name" value={String(fields.label??'')} onChange={e=>patch({label:e.target.value})}/></label><button disabled={!selection.length||!String(fields.label??'').trim()} onClick={()=>void act(()=>compile({operation:'save_collection',label:fields.label,members:selection.map(id=>recordRef(id))}))}>Review collection</button></fieldset>}
  </section>
  {review&&<section aria-label="Native library review" className="sequence-library-page__review"><h2>Review proposed changes</h2>{review.diagnostics?.map((d,index)=><p key={index}>{d.message}</p>)}{reviewRecords.map(row=><article key={row.recordId}><h3>{row.payload.label}</h3>{row.payload.kind==='sequence'?<><p>{row.payload.alphabet} · {String(row.payload.residues).length} residues</p><pre>{row.payload.residues}</pre></>:<p>{row.payload.members.length} pinned members in this collection version.</p>}<details><summary>Source and revision evidence</summary><pre>{JSON.stringify(row.payload,null,2)}</pre></details></article>)}{!reviewRecords.length&&<p>The selected accepted collection will complete this curation.</p>}<button disabled={busy||!review.canAccept} onClick={()=>void act(accepted)}>{action?.status==='saving'?'Retry save':'Accept and save'}</button><button disabled={busy||action?.status==='saving'} onClick={()=>void act(async()=>{await native.reject();setReview(null)})}>Reject proposal</button></section>}
  <section aria-label="Saved collections"><h2>Saved collections</h2>{catalog.collections.map(row=><div className="sequence-library-page__row" key={row.recordId}><button onClick={()=>void act(()=>inspect(row.recordId))}>{row.label}</button><span>{row.members} members</span>{!native.owned&&<button onClick={()=>void act(()=>start(row.recordId))}>Revise {row.label}</button>}</div>)}</section>
  {saved&&<section aria-label="Accepted collection"><h2>{String(saved.payload.label)}</h2><p>{saved.members.length} exact member revisions. Later collection edits preserve this version.</p>{saved.members.map(m=><p key={m.ref.id}>{m.label} · {m.length} residues <small>{m.ref.id}</small></p>)}{saved.canAlign&&<button disabled={busy||!!review} onClick={()=>void act(openAlignment)}>Open saved version in MSA</button>}{native.owned&&<button disabled={busy||!!review} onClick={()=>void act(()=>compile({operation:'finish-sequence-library',collectionRef:recordRef(savedId!,'record-revision')}))}>Review finish curation</button>}</section>}
  {inspected&&<section aria-label="Sequence evidence"><h2>{String(inspected.payload.label??inspected.sourceId)}</h2>{inspected.payload.kind==='sequence'?<><p>{String(inspected.payload.alphabet)} · {String(inspected.payload.residues).length} residues</p><pre>{String(inspected.payload.residues)}</pre></>:<><p>{inspected.members.length} pinned members</p>{inspected.members.map(m=><p key={m.ref.id}>{m.label} · {m.ref.id}</p>)}{!native.owned&&<button onClick={()=>void act(()=>start(inspected.record.recordId))}>Revise this collection</button>}</>}<HistoryAndSources target={{kind:"record",id:inspected.record.recordId}}/><details><summary>Provenance and annotations</summary><pre>{JSON.stringify(inspected.payload,null,2)}</pre></details></section>}
 </main>}/></ChatFocusProvider>
}
