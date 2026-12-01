import {useAgentTask} from '../agent/AgentTaskProvider'
import {request} from '../shared/api/client'
import {newThreadTabId} from '../shared/api/threadTabIds'
import type {AgentTaskView} from '../types/agentTask'
import {AnalysisSelection} from './AnalysisSelection'
import {IntakeSearch} from './IntakeSearch'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '../shared/shell'
import { useSurfaceChat } from '../agent/useSurfaceChat'
import { ChatFocusProvider } from '../agent/ChatFocusContext'
import { HarnessChatPane } from '../agent/HarnessChatPane'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { draftApi, sequenceApi, recordRef, requestId } from './api'
import { NativeDraftController, type NativeDraftState } from './nativeDraft'
import { SequenceResults } from './SequenceResults'
import {OligoComparison,OligoOverlayRows,type OligoComparisonHandle,type OligoComparisonResult} from './OligoComparison'
import {parseDnaFasta} from './fasta'
import {useDnaAlignmentTask} from './useDnaAlignmentTask'
import './SequencesPage.css'

interface Candidate {recordId:string;label:string;length:number;alphabet:string;eligible:boolean;suggested:boolean;revisionId?:string}
interface SourceSequence {label:string;residues:string;alphabet:string;topology:string;source?:Record<string,unknown>}
interface Catalog {project?:{recordId:string;payload:{title:string}};projects:Array<{recordId:string;payload:{title:string}}>;candidates:Candidate[];endpoints:Array<{recordId:string;payload:{label:string;version:string}}>;marker:{id:string;label:string};config:{minimumMembers:number;parameters:Record<string,unknown>}}
interface SavedAlignment {studyId:string;collection:{recordId:string;label:string;revisionRef:{id:string}|null};members:Candidate[];runId?:string;status?:string;manifest?:any;parameters?:Record<string,any>;runs:Array<{recordId:string;title:string;status:string}>}

const fastaRows=parseDnaFasta
const initialDraft=():NativeDraftState=>({active:false,pending:false,saving:false,incomplete:false,error:'',compiled:null,intent:{}})

/** Focused ingestion → reviewed immutable collection → the existing MAFFT executor. */
export function DNAAlignmentPage() {
 const {studyId=''}=useParams();const navigate=useNavigate();const [search,setSearch]=useSearchParams();const openTab=useOptionalOpenTabs()?.openTab
 const task=useDnaAlignmentTask(studyId,search.has('agentInspect')),nativeOwner=useAgentTask()
 const [analysisEvidence,setAnalysisEvidence]=useState<any>(null),[componentReview,setComponentReview]=useState<any>(null),[revisionCollection,setRevisionCollection]=useState('')
 const taskRef=useRef(task);taskRef.current=task
 const comparisonRef=useRef<OligoComparisonHandle>(null)
 const [oligoContext,setOligoContext]=useState<Record<string,unknown>>({});const [oligoResult,setOligoResult]=useState<OligoComparisonResult|null>(null)
 const [catalog,setCatalog]=useState<Catalog|null>(null);const [saved,setSaved]=useState<SavedAlignment|null>(null)
 const [fasta,setFasta]=useState('');const [accessions,setAccessions]=useState('');const sourceRows=useRef<SourceSequence[]>([])
 const [selection,setSelection]=useState<string[]>([]);const [label,setLabel]=useState('');const [endpoint,setEndpoint]=useState('')
 const [parameters,setParameters]=useState<Record<string,any>>({strategy:'auto',maxIterations:0})
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');const [draft,setDraft]=useState(initialDraft)
 const [adapter,setAdapter]=useState('sequence-ingestion');const controller=useRef<NativeDraftController|null>(null)
 const marker=task.owned?task.fields.marker??search.get('marker'):search.get('marker');const savedId=task.owned?task.displayedAlignmentId??(task.execution?.runExists===true?task.execution.runId:undefined)??task.collection?.revisionRef?.id:search.get('alignment')??search.get('collection');const selectedParam=search.get('selected')
 const stage=savedId?'result':(task.owned?task.fields.stage:search.get('stage'))==='review'?'review':'ingestion'
 const storageKey=`cl.dna-alignment:${studyId}`
 const attemptKey=`${storageKey}:execution:${search.get('collection')??''}`
 const newController=useCallback((kind:string)=>{
  const next=new NativeDraftController(body=>task.owned?task.compile(body):draftApi('/compile',body),body=>task.owned?task.accept(body):draftApi('/accept',body),state=>{
   setDraft(state)
   if(task.owned)return
   try {
    if(state.active&&state.compiled)sessionStorage.setItem(storageKey,JSON.stringify({adapter:kind,...next.checkpoint()}))
    if(!state.active)sessionStorage.removeItem(storageKey)
   }catch{setError('The browser could not retain this review checkpoint. Keep this page open until acceptance completes.')}
  },kind)
  controller.current=next;setAdapter(kind);return next
 },[storageKey,task.owned,task.compile,task.accept])
 const restoreKey=useRef('')
 useEffect(()=>{
  const snapshot=task.snapshot
  if(!task.owned||!snapshot||restoreKey.current===snapshot.key)return
  restoreKey.current=snapshot.key
  const fields=snapshot.fields
  setFasta(snapshot.source.fasta);sourceRows.current=snapshot.source.sourceRows
  setAccessions(fields.accessions??'')
  if(Array.isArray(fields.selection))setSelection(fields.selection)
  if(typeof fields.label==='string')setLabel(fields.label)
  if(typeof fields.endpoint==='string')setEndpoint(fields.endpoint)
  if(fields.parameters)setParameters(fields.parameters)
  if(snapshot.review){
   const intent=snapshot.review.normalizedIntent?.payload??snapshot.review.projection
   if(['review_alignment_settings','use_saved_alignment'].includes(String(intent.operation))){setComponentReview(snapshot.review);return}
   const kind=intent.operation==='save_collection'?'sequence-collection':'sequence-ingestion'
   if(controller.current?.state.compiled?.draftId!==snapshot.review.draftId||controller.current?.state.compiled?.revision!==snapshot.review.revision){
    newController(kind).restore(snapshot.review,intent)
    if(Array.isArray(intent.sequences))setFasta(intent.sequences.map((row:SourceSequence)=>`>${row.label}\n${row.residues}`).join('\n'))
   }
  }else {setComponentReview(null);if(controller.current?.state.active&&!controller.current.state.pending&&!controller.current.state.saving){controller.current=null;setDraft(initialDraft())}}
 },[task.owned,task.snapshot,newController])
 useEffect(()=>{
  let cancelled=false;setError('');setCatalog(null)
  void sequenceApi(`/alignment${studyId?`?studyId=${encodeURIComponent(studyId)}`:''}${marker?`${studyId?'&':'?'}marker=${encodeURIComponent(marker)}`:''}`).then((data:Catalog)=>{
   if(cancelled)return;setCatalog(data)
   const currentTask=taskRef.current
   const restored=controller.current?.state.active&&controller.current.state.intent.operation==='save_collection'?controller.current.state.intent:null
   setSelection(restored?restored.members.map((row:{id:string})=>row.id):currentTask.owned&&Array.isArray(currentTask.fields.selection)?currentTask.fields.selection:data.candidates.filter(r=>selectedParam?selectedParam.split(',').includes(r.recordId):r.suggested).map(r=>r.recordId))
   setLabel(restored?restored.label:currentTask.owned&&typeof currentTask.fields.label==='string'?currentTask.fields.label:`${data.marker.label} references`);setEndpoint(currentTask.owned&&typeof currentTask.fields.endpoint==='string'?currentTask.fields.endpoint:data.endpoints[0]?.recordId??'')
   setParameters(currentTask.owned&&currentTask.fields.parameters?currentTask.fields.parameters:data.config.parameters)
  }).catch(e=>{if(!cancelled)setError(e.message)})
  return()=>{cancelled=true}
 },[studyId,marker,notice,selectedParam])
 useEffect(()=>{
  let cancelled=false
  if(!savedId){setSaved(null);return}
  setSaved(null);setError('')
  void sequenceApi(`/alignment/${encodeURIComponent(savedId)}`).then((data:SavedAlignment)=>{
   if(cancelled)return
   setSaved(data);setSelection(data.members.map(r=>r.recordId));setLabel(data.collection.label)
  }).catch(e=>{if(!cancelled)setError(e.message)})
  return()=>{cancelled=true}
 },[savedId,studyId,task.execution?.phase])
 useEffect(()=>{let active=true;setAnalysisEvidence(null);if(saved?.runId&&saved.status==='succeeded')void sequenceApi('/alignment/'+encodeURIComponent(saved.runId)+'/evidence').then(data=>{if(active)setAnalysisEvidence(data)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[saved?.runId,saved?.status])
 const startAlignmentReview=async()=>{
  if(!saved?.collection.revisionRef)return
  setBusy(true);setError('')
  try{const scope='dna-alignment.'+savedId,input={binding:{endpoint:'sequences',scope,threadId:newThreadTabId(scope)},requestId:requestId(),projectIds:studyId?[studyId]:[],collectionRef:recordRef(saved.collection.revisionRef.id,'record-revision'),...(saved.runId&&saved.status==='succeeded'?{alignmentRef:recordRef(saved.runId,'analysis-run')}:{})};nativeOwner?.observe(await request<AgentTaskView>('/agent/interactions/start',{method:'POST',body:JSON.stringify({adapterId:'dna-alignment',input})}))}catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const previousAlignment=nativeOwner?.view?.state?.tasks.flatMap(t=>t.actions.map(a=>({task:t,action:a}))).find(item=>item.action.adapterId==='dna-alignment'&&item.action.status==='consumed'&&(item.action.continuation?.nativeSelection as any)?.alignmentRunId===saved?.runId)
 const reviseAlignment=async()=>{if(!nativeOwner?.view||!previousAlignment)return;setBusy(true);setError('');try{const body={taskId:previousAlignment.task.taskId,actionId:previousAlignment.action.actionId,expectedRevision:nativeOwner.view.state.revision,...(revisionCollection.trim()?{collectionRef:recordRef(revisionCollection.trim(),'record-revision')}:{})};nativeOwner.observe(await request<AgentTaskView>('/agent/interactions/'+encodeURIComponent(nativeOwner.view.state.conversationId)+'/revise',{method:'POST',body:JSON.stringify(body)}))}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 const proposeAnalysis=async(intent:Record<string,unknown>)=>{setBusy(true);setError('');try{const compiled=await task.compile({intent});if(intent.operation==='review_alignment_settings'&&task.workflow?.consent==='consequence-based'&&compiled.canAccept)await task.accept({draftId:compiled.draftId,revision:compiled.revision,reviewHash:compiled.reviewHash});else setComponentReview(compiled)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 const collectionParam=search.get('collection');const alignmentParam=search.get('alignment');const comparisonParam=search.get('comparison')
 useEffect(()=>{
  if(!studyId||!catalog?.project)return
  openTab?.({id:`sequence-alignment:${studyId}`,kind:'sequence-alignment',studyId,title:`DNA · ${catalog.project.payload.title}`,...(collectionParam?{collectionId:collectionParam}:{}),...(alignmentParam?{alignmentRunId:alignmentParam}:{}),...(comparisonParam?{comparisonRunId:comparisonParam}:{}),...(stage==='review'?{stage:'review' as const}:{})},true)
 },[openTab,studyId,catalog?.project?.payload.title,collectionParam,alignmentParam,comparisonParam,stage])
 useEffect(()=>{
  if(task.owned)return
  controller.current=null;setDraft(initialDraft())
  if(savedId)return
  try {
   const raw=JSON.parse(sessionStorage.getItem(storageKey)??'null')
   if(raw?.compiled&&raw?.intent){newController(raw.adapter).restore(raw.compiled,raw.intent,raw.baseline??{},raw.incomplete===true);if(raw.intent.sequences)setFasta(raw.intent.sequences.map((r:SourceSequence)=>`>${r.label}\n${r.residues}`).join('\n'));if(raw.intent.members){setSelection(raw.intent.members.map((r:{id:string})=>r.id));setLabel(raw.intent.label)}}
  }catch{sessionStorage.removeItem(storageKey)}
 },[storageKey,newController,savedId,task.owned])
 const compile=useCallback((kind:string,intent:Record<string,unknown>)=>{
  setError('');let active=controller.current
  if(!active||kind!==adapter||!active.state.active)active=newController(kind)
  active.propose({selection,label,fasta,stage},intent)
 },[adapter,newController,selection,label,fasta,stage])
 function rejectReview() {
  if(task.owned){void task.reject().catch(e=>setError(e.message));return}
  const baseline=controller.current?.reject()
  if(!baseline)return
  if(Array.isArray(baseline.selection))setSelection(baseline.selection)
  if(typeof baseline.label==='string')setLabel(baseline.label)
  if(typeof baseline.fasta==='string')setFasta(baseline.fasta)
  if(baseline.stage==='review'||baseline.stage==='ingestion')setSearch(prev=>{const next=new URLSearchParams(prev);baseline.stage==='review'?next.set('stage','review'):next.delete('stage');return next},{replace:true})
 }
 function reviewImport() {
  try {
   const rows=fastaRows(fasta).map(row=>({...row,...(sourceRows.current.find(source=>source.label===row.label&&source.residues===row.residues)?.source?{source:sourceRows.current.find(source=>source.label===row.label&&source.residues===row.residues)!.source}:{})}))
   compile('sequence-ingestion',{operation:'import_sequences',studyId,sequences:rows})
  }catch(e){setError((e as Error).message)}
 }
 function reviewCollection(nextSelection=selection,nextLabel=label) {
  compile('sequence-collection',{operation:'save_collection',label:nextLabel,links:{studyId},members:nextSelection.map(id=>recordRef(id))})
 }
 async function accept() {
  setError('')
  try {
   const result=await controller.current!.accept()
   if(adapter==='sequence-ingestion') {
    setNotice(`Imported ${result.sequences.length} sequences.`);setFasta('')
    setSearch(prev=>{const next=new URLSearchParams(prev);next.set('stage','review');next.set('selected',result.sequences.map((row:{recordId:string})=>row.recordId).join(','));return next},{replace:true})
   }else {
    setSearch(prev=>{const next=new URLSearchParams(prev);next.delete('alignment');next.set('collection',result.revisionRef.id);return next},{replace:true})
   }
  }catch(e){setError((e as Error).message)}
 }
 async function fetchAccessions(selectedAccessions?:string[]) {
  setBusy(true);setError('')
  try {
   const rows:SourceSequence[]=[]
   for(const accession of selectedAccessions??accessions.split(/[\s,;]+/).filter(Boolean)) {
    const data=await sequenceApi(`/source?source=ncbi&db=nucleotide&accession=${encodeURIComponent(accession)}`)
    if(!data.sequences?.length)throw new Error(`No nucleotide sequences returned for ${accession}.`)
    for(const row of data.sequences)rows.push({...row,alphabet:/U/i.test(row.residues)?'iupac_rna':'iupac_dna'})
   }
   sourceRows.current=[...sourceRows.current,...rows];const next=[fasta,...rows.map(row=>`>${row.label}\n${row.residues}`)].filter(Boolean).join('\n');setFasta(next);task.patch({}, {fasta:next,sourceRows:sourceRows.current})
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function run(newAttempt=false) {
  if(!saved?.collection.revisionRef||!endpoint||!catalog)return
  setBusy(true);setError('')
  if(task.owned){try{if(!task.execution?.runId||newAttempt)task.patch({endpoint,parameters});await task.run(newAttempt)}catch(e){setError((e as Error).message)}finally{setBusy(false)}return}
  setError('Start alignment review before running MAFFT.');setBusy(false);return

 }
 const aiContext=useMemo(()=>({surface:'sequences' as const,summary:`DNA alignment — ${stage}`,surfaceContext:{studyId,alignmentStage:stage,oligoComparison:oligoContext.sourceAlignmentId===saved?.runId?oligoContext:{},marker:catalog?.marker,collectionSelection:selection,collection:saved?.collection,alignmentRunId:saved?.runId,records:catalog?.candidates,workingImport:fasta,...(draft.active?{draft:draft.intent,diagnostics:draft.compiled?.diagnostics}:{})}}),[studyId,stage,catalog,selection,saved,fasta,draft,oligoContext])
 const onProposal=useCallback((proposal:Record<string,unknown>,userRequest?:string)=>{
  if(saved?.runId&&saved.status==='succeeded'&&['prepare_oligo_placement','import_sequences','create_oligo','save_sequence'].includes(String(proposal.operation))){comparisonRef.current?.propose(proposal,userRequest);return}
  if(proposal.operation==='import_sequences'){setFasta((proposal.sequences as SourceSequence[]).map(r=>`>${r.label}\n${r.residues}`).join('\n'));compile('sequence-ingestion',{...proposal,studyId});return}
  if(proposal.operation==='save_collection'&&!savedId){compile('sequence-collection',{...proposal,links:{studyId}});setSelection((proposal.members as Array<{id:string}>).map(row=>row.id));setLabel(String(proposal.label));setSearch(prev=>{const next=new URLSearchParams(prev);next.set('stage','review');return next},{replace:true});return}
  setError('Review the DNA import and collection here, then use Run MAFFT on the saved collection.')
 },[compile,studyId,savedId,setSearch,saved?.runId,saved?.status])
 const surfaceChat=useSurfaceChat({aiContext,endpoint:'sequences',scope:task.owned?nativeOwner?.view?.state?.binding?.scope: savedId?'dna-alignment.'+savedId:studyId||'dna-alignment',onSequenceProposal:onProposal,proposalScopeKey:`alignment:${studyId}:${stage}:${savedId??''}`})
 const locked=busy||Boolean(componentReview)||draft.saving||draft.incomplete||!task.ready||['running','queued','not-started','uncertain'].includes(task.execution?.phase)
 const executionFailed=task.owned&&task.execution?.phase==='failed'
 const reviewBar=draft.active&&<div className="sequence-review-bar" data-consent-scope="scientific-commitment" aria-label="Review proposed sequences">
  <span>{draft.pending?'Compiling review…':adapter==='sequence-ingestion'?`${draft.intent.sequences?.length??0} sequences ready for review`:`${draft.intent.members?.length??0} references in this collection`}</span>
  <button disabled={busy||draft.saving||draft.pending||!draft.compiled?.canAccept} onClick={()=>void accept()}>{draft.incomplete?'Retry acceptance':adapter==='sequence-ingestion'?`Accept and import ${draft.intent.sequences?.length??0} sequences`:'Accept and save collection'}</button>
  <button disabled={locked} onClick={rejectReview}>Reject</button>
  {draft.compiled?.diagnostics.map((d,i)=><p key={i} role="alert">{d.message}</p>)}
 </div>
 const reviewRows=(catalog?.candidates??[]).map(row=>{
  const revision=draft.active&&adapter==='sequence-collection'?draft.compiled?.writes.find(write=>write.payload.kind==='record-revision'&&write.payload.sourceRecordId===row.recordId):null
  const snapshot=revision?.payload.snapshot
  return snapshot?{...row,label:String(snapshot.label??row.recordId),length:String(snapshot.residues).length}:row
 })
 return <ChatFocusProvider focus={{surface:'sequences',label:`DNA alignment${catalog?.project?` · ${catalog.project.payload.title}`:''}`}}><AppShell brand="DNA alignment" layout="workspace" rightPaneHasChat rightPane={<HarnessChatPane onReviewProposal={onProposal}/>} leftPane={<main data-journey-board="dna-alignment" tabIndex={-1} className={`sequences-page dna-alignment-page${draft.active?' sequence-proposed':''}`}>
  <p className="sequence-hint">DNA ingestion → Review collection → Alignment</p>
  {catalog?.project&&<p>Project: <strong>{catalog.project.payload.title}</strong></p>}
  {!studyId&&!savedId?<><h1>DNA ingestion</h1>{catalog&&!catalog.projects.length?<p>No saved projects are available. <a href="/record/new/study">Create project</a>, then return here to ingest its DNA sequences.</p>:<><p>Choose the project that will own the ingested sequences.</p><label>Project<select aria-label="Project" defaultValue="" onChange={e=>{if(e.target.value)navigate(`/ingestion/dna/${encodeURIComponent(e.target.value)}`)}}><option value="">Choose a project…</option>{catalog?.projects.map(project=><option key={project.recordId} value={project.recordId}>{project.payload.title}</option>)}</select></label></>}</>:stage==='ingestion'?<>
   <h1>DNA ingestion</h1><p>Upload or paste multiple FASTA sequences. Review every sequence before importing it into this project.</p>
   {reviewBar}
   <fieldset disabled={locked} className={draft.active?'sequence-proposed sequence-native-fields':''}>
    <label>FASTA file<input aria-label="DNA FASTA file" type="file" accept=".fasta,.fa,.fna,.txt" onChange={e=>{const file=e.target.files?.[0];if(file)void file.text().then(text=>{setFasta(text);task.patch({}, {fasta:text,sourceRows:sourceRows.current});if(draft.active)controller.current?.reject()}).catch(e=>setError(e.message))}}/></label>
    <label>DNA FASTA<textarea aria-label="DNA FASTA" rows={10} spellCheck={false} value={fasta} onChange={e=>{setFasta(e.target.value);task.patch({}, {fasta:e.target.value,sourceRows:sourceRows.current});if(draft.active)controller.current?.reject()}}/></label>
    <button disabled={!fasta.trim()} onClick={reviewImport}>Review import</button>
   </fieldset>
   {task.owned&&task.conversationId&&<IntakeSearch conversationId={task.conversationId} searchRefs={task.searchRefs} decisions={task.fields.searchDecisions??{}} disabled={locked} search={task.search} patch={task.patch} fetchSelected={fetchAccessions}/>}
   <details><summary>Fetch sequences by NCBI accession</summary><label>Accessions<textarea aria-label="NCBI accessions" rows={2} value={accessions} disabled={locked} onChange={e=>{setAccessions(e.target.value);task.patch({accessions:e.target.value})}}/></label><button disabled={locked||!accessions.trim()} onClick={()=>void fetchAccessions()}>Fetch for review</button></details>
   {(catalog?.candidates.length??0)>0&&<button disabled={locked} onClick={()=>{task.patch({stage:'review',selection,label,endpoint});setSearch(prev=>{const next=new URLSearchParams(prev);next.set('stage','review');return next})}}>Review existing project sequences</button>}
  </>:stage==='review'?<>
   <h1>Review alignment collection</h1><p>{catalog?.marker.label} matches are suggestions. Confirm the references you want to align.</p>
   {reviewBar}
   <label>Collection name<input value={label} disabled={locked} onChange={e=>{setLabel(e.target.value);task.patch({label:e.target.value});if(draft.active)reviewCollection(selection,e.target.value)}}/></label>
   <p role="status">{selection.length} selected</p>
   {reviewRows.map(row=><label className="dna-alignment-row" key={row.recordId}><input type="checkbox" aria-label={`Select ${row.label}`} checked={selection.includes(row.recordId)} disabled={locked||!row.eligible} onChange={e=>{const next=e.target.checked?[...selection,row.recordId]:selection.filter(id=>id!==row.recordId);setSelection(next);task.patch({selection:next});if(draft.active)reviewCollection(next)}}/><span>{row.label}<small>{row.length} bases · {row.alphabet}{row.suggested?' · suggested':''}</small></span></label>)}
   {!catalog?.candidates.length&&<p>No sequences are filed in this project yet.</p>}
   <button disabled={locked||!label.trim()||selection.length<(catalog?.config.minimumMembers??2)} onClick={()=>reviewCollection()}>Review collection</button>
   <button disabled={locked} onClick={()=>{if(task.owned){if(draft.active)void task.reject().catch(e=>setError(e.message));task.patch({stage:'ingestion'})}else controller.current?.reject();setSearch(prev=>{const next=new URLSearchParams(prev);next.delete('stage');return next})}}>Ingest more DNA</button>
  </>:<>
   <h1>Sequence alignment</h1>
   {saved&&<>{!task.owned&&<button disabled={busy||nativeOwner?.loading} onClick={()=>void startAlignmentReview()}>Start alignment review</button>}<h2>{saved.collection.label}</h2><p>{saved.members.length} saved references · {saved.runId?`Run ${saved.runId} · ${saved.status}`:'Collection saved. Ready to align.'}</p>
    <details><summary>Saved selection and revisions</summary>{saved.members.map(row=><p key={row.revisionId}>{row.label} · {row.length} bases <small>{row.revisionId}</small></p>)}</details>
    {!task.owned&&previousAlignment&&<section><label>New input collection revision (optional)<input value={revisionCollection} onChange={e=>setRevisionCollection(e.target.value)} placeholder={saved.collection.revisionRef?.id}/></label><button disabled={busy} onClick={()=>void reviseAlignment()}>Revise saved alignment</button><p>A revision keeps prior results and requires a new explicit run plus dependency review.</p></section>}
    {task.owned&&<p>Collection for a new run: {task.collection?.revisionRef?.id}. The displayed alignment retains its producing inputs.</p>}
    {search.get('dependencyReview')&&<p role="status">Earlier analysis dependencies require review. <a href={'/record/'+search.get('dependencyReview')}>Inspect the dependency receipt</a>.</p>}
    {saved.parameters&&<p>Saved MAFFT settings: {String(saved.parameters.strategy)} · {String(saved.parameters.maxIterations)} refinement iterations.</p>}
    {componentReview&&<section aria-label="Native alignment review"><h2>Review alignment changes</h2><pre>{JSON.stringify(componentReview.normalizedIntent?.payload??componentReview.projection,null,2)}</pre>{componentReview.diagnostics?.map((d:any,i:number)=><p key={i}>{d.message}</p>)}<button disabled={busy||!componentReview.canAccept} onClick={()=>{setBusy(true);void task.accept(componentReview).then(()=>setComponentReview(null)).catch(e=>setError(e.message)).finally(()=>setBusy(false))}}>Accept and save alignment review</button><button disabled={busy} onClick={()=>void task.reject().then(()=>setComponentReview(null)).catch(e=>setError(e.message))}>Reject alignment proposal</button></section>}
    {(task.owned||!saved.runId||saved.status==='failed')&&<><label>MAFFT endpoint<select aria-label="MAFFT endpoint" value={endpoint} disabled={busy||task.owned&&Boolean(task.execution?.request)&&!executionFailed||(!task.owned&&!saved.runId&&!!sessionStorage.getItem(attemptKey))} onChange={e=>{setEndpoint(e.target.value);task.patch({endpoint:e.target.value})}}><option value="">Choose MAFFT…</option>{catalog?.endpoints.map(row=><option key={row.recordId} value={row.recordId}>{row.payload.label} · {row.payload.version}</option>)}</select></label>
     {!catalog?.endpoints.length&&<p>No MAFFT endpoint is configured. The saved collection is retained. <a href="/sequences?tab=Setup">Configure an engine</a>.</p>}
     <fieldset disabled={busy||saved.status==='queued'||task.owned&&Boolean(task.execution?.request)&&!executionFailed}><legend>MAFFT settings</legend>
      <label>Alignment strategy<select aria-label="Alignment strategy" value={parameters.strategy} onChange={e=>{const next={...parameters,strategy:e.target.value};setParameters(next);task.patch({parameters:next})}}><option value="auto">Automatic</option><option value="globalpair">Global pair</option><option value="localpair">Local pair</option></select></label>
      {parameters.strategy==='auto'&&<p>Automatic strategy lets MAFFT choose refinement; the iteration setting is used only for global or local pair strategies.</p>}<label>Refinement iterations<input type="number" min="0" step="1" value={parameters.maxIterations} onChange={e=>{const next={...parameters,maxIterations:Number(e.target.value)};setParameters(next);task.patch({parameters:next})}}/></label>
     </fieldset>
     {saved.status==='failed'&&<p role="alert">MAFFT failed. The saved collection is unchanged; review the endpoint and start a new attempt.</p>}
     {task.owned&&<button disabled={locked||!endpoint} onClick={()=>void proposeAnalysis({operation:'review_alignment_settings',collectionRef:recordRef(task.collection?.revisionRef?.id??saved.collection.revisionRef!.id,'record-revision'),endpointRef:recordRef(endpoint,'sequence-endpoint'),parameters})}>Review MAFFT settings</button>}
     <button disabled={locked||!task.owned||!endpoint||!saved.collection.revisionRef} onClick={()=>void run(saved.status==='failed'||executionFailed)}>{task.execution?.needsDependencyReview?'Complete dependency review':saved.status==='failed'||executionFailed?'Start a new MAFFT attempt':task.owned&&Boolean(task.execution?.request)||error&&sessionStorage.getItem(attemptKey)?'Retry MAFFT request':'Run MAFFT'}</button>
    </>}
    {analysisEvidence&&<><details><summary>Producing engine and saved inputs</summary><pre>{JSON.stringify(analysisEvidence.producing,null,2)}</pre><p>Current working settings apply only to a new explicit run. Existing residues and coordinates remain unchanged.</p></details>{task.owned&&<AnalysisSelection rows={analysisEvidence.rows} labels={Object.fromEntries(saved.members.map(row=>[row.recordId,row.label]))} value={task.fields.alignmentSelection} onChange={value=>task.patch({alignmentSelection:value})} disabled={locked}/>}</>}
    {saved.runId&&saved.status==='succeeded'&&<><button disabled={busy} onClick={()=>void task.flush().then(()=>{nativeOwner?.detach?.();surfaceChat?.chat.switchThread?.(newThreadTabId('sequence-regions.'+saved.runId));navigate('/sequences/regions/'+encodeURIComponent(saved.runId!))}).catch(e=>setError(e.message))}>Open Region Analysis</button>{task.owned&&<button disabled={locked} onClick={()=>void proposeAnalysis({operation:'use_saved_alignment',alignmentRef:recordRef(saved.runId!,'analysis-run')})}>Review use of saved alignment</button>}</>}
    <SequenceResults manifest={saved.manifest} regions={task.fields.alignmentSelection?.start?[{start:task.fields.alignmentSelection.start,end:task.fields.alignmentSelection.end}]:[]} labels={Object.fromEntries(saved.members.map(row=>[row.recordId,row.label]))} overlays={oligoResult&&oligoResult.comparison.sourceAlignmentId===saved.runId?<OligoOverlayRows comparison={oligoResult.comparison} referenceId={oligoResult.referenceId}/>:undefined}/>
    {saved.runId&&saved.status==='succeeded'&&<OligoComparison key={saved.runId} ref={comparisonRef} studyId={studyId} alignmentRunId={saved.runId} comparisonId={comparisonParam??undefined} endpoints={catalog?.endpoints??[]} referenceLabels={Object.fromEntries(saved.members.map(row=>[row.recordId,row.label]))} onSaved={id=>setSearch(prev=>{const next=new URLSearchParams(prev);next.set('comparison',id);return next},{replace:true})} onContext={setOligoContext} onResult={setOligoResult}/>}
    {saved.runs.filter(row=>row.recordId!==saved.runId).map(row=><p key={row.recordId}><button onClick={()=>setSearch(prev=>{const next=new URLSearchParams(prev);next.set('alignment',row.recordId);next.delete('comparison');return next})}>Reopen {row.title} · {row.status}</button></p>)}
   </>}
  </>}
  {task.owned&&task.execution?.error&&<p role="alert">{task.execution.error}</p>}{task.owned&&task.execution?.phase==='not-started'&&<p>No saved MAFFT run was found. Retry the same request to continue.</p>}{busy&&<p role="status">{stage==='result'?'Running MAFFT…':'Fetching sequences…'}</p>}{notice&&<p role="status">{notice}</p>}{(error||draft.error||task.error)&&<p role="alert">{error||draft.error||task.error}</p>}
 </main>}/></ChatFocusProvider>
}
