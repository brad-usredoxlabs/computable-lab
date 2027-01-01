import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {useParams,useSearchParams} from 'react-router-dom'
import {AppShell} from '../shared/shell'
import {HarnessChatPane} from '../agent/HarnessChatPane'
import {ChatFocusProvider} from '../agent/ChatFocusContext'
import {useAgentTask} from '../agent/AgentTaskProvider'
import {useSurfaceChat} from '../agent/useSurfaceChat'
import {sequenceApi} from './api'
import {OligoComparison,OligoOverlayRows,type OligoComparisonHandle,type OligoComparisonResult} from './OligoComparison'
import {SequenceEditor,type SequenceEditorHandle} from './SequenceEditor'
import {SequenceResults} from './SequenceResults'
import {useOligoTask} from './useOligoTask'
import './SequencesPage.css'

export function OligoComparisonPage(){
 const {alignmentRunId=''}=useParams(),[params,setParams]=useSearchParams(),controller=useAgentTask(),task=useOligoTask(alignmentRunId,params.has('agentInspect'),params.get('agentInspect')??undefined)
 const [source,setSource]=useState<{studyId:string;labels:Record<string,string>;manifest:any}|null>(null),[endpoints,setEndpoints]=useState<any[]>([]),[contract,setContract]=useState<any>(null),[error,setError]=useState('')
 const [context,setContext]=useState<Record<string,unknown>>({}),[result,setResult]=useState<OligoComparisonResult|null>(null)
 const comparison=useRef<OligoComparisonHandle>(null),editor=useRef<SequenceEditorHandle>(null),conversation=params.get('agentConversation'),inspection=params.get('agentInspect')
 useEffect(()=>{
  let active=true;setSource(null);setError('')
  const load=conversation?sequenceApi<any>(`/oligo-placement/task/${encodeURIComponent(conversation)}/backbone${inspection?'?action='+encodeURIComponent(inspection):''}`).then(data=>({studyId:data.studyId,labels:data.labels,manifest:{artifacts:[{name:'Fixed reference alignment',dataKind:'alignment',value:data.rows}]}})):sequenceApi<any>(`/alignment/${encodeURIComponent(alignmentRunId)}`).then(data=>({studyId:data.studyId,labels:Object.fromEntries(data.members.map((row:any)=>[row.recordId,row.label])),manifest:data.manifest}))
  void load.then(async data=>{const [catalog,nextContract]=await Promise.all([sequenceApi<any>(`/alignment?studyId=${encodeURIComponent(data.studyId)}`),sequenceApi('/contract')]);if(active){setSource(data);setEndpoints(catalog.endpoints);setContract(nextContract)}}).catch(cause=>{if(active)setError(cause.message)})
  return()=>{active=false}
 },[alignmentRunId,conversation,inspection])
 const aiContext=useMemo(()=>({surface:'sequences' as const,summary:task.child?'Add supplied oligo':'Fixed-backbone oligo comparison',surfaceContext:{studyId:source?.studyId,alignmentRunId,...context}}),[task.child,source?.studyId,alignmentRunId,context])
 const proposal=useCallback((intent:Record<string,unknown>,request?:string)=>{if(task.child)editor.current?.propose(intent,request);else comparison.current?.propose(intent,request)},[task.child])
 useSurfaceChat({aiContext,endpoint:'sequences',...(source?{scope:source.studyId}:{}),onSequenceProposal:proposal,proposalScopeKey:`oligo:${alignmentRunId}:${task.child?'intake':'comparison'}`})
 return <ChatFocusProvider focus={{surface:'sequences',label:task.child?'Add oligo':'Oligo comparison'}}><AppShell brand="Oligo comparison" layout="workspace" rightPaneHasChat rightPane={<HarnessChatPane onReviewProposal={proposal}/>} leftPane={<main data-journey-board={task.child?"oligo-intake":undefined} tabIndex={-1} className="sequences-page oligo-comparison-page">
  <h1>{task.child?'Add an oligo':'Compare primers and probes'}</h1>
  {error&&<p role="alert">{error}</p>}
  {!source&&!error&&<p role="status">Loading the saved alignment…</p>}
  {source&&<>
   {task.canRevise&&<button onClick={()=>void task.revise().catch(cause=>setError(cause.message))}>Revise saved comparison</button>}
   <SequenceResults manifest={source.manifest} labels={source.labels} overlays={result?<OligoOverlayRows comparison={result.comparison} referenceId={result.referenceId}/>:undefined}/>
   {task.child?<>
    <p>The parent comparison keeps its selections and settings. Save supplied bases and modifications, then return.</p>
    {task.ready?<SequenceEditor ref={editor} recordId="" contract={contract} onSelect={()=>{}} onAccepted={async()=>{}} onContext={setContext} native={{saving:task.status==='saving',snapshot:task.snapshot,compile:task.compile,accept:task.accept,reject:task.reject,edit:task.patch,save:task.save}}/>:<p role="status">Restoring the oligo draft…</p>}
    <button disabled={task.status==='saving'} onClick={()=>void task.cancel().catch(cause=>setError(cause.message))}>Cancel and return to comparison</button>
   </>:<OligoComparison readOnly={Boolean(inspection)} key={alignmentRunId} ref={comparison} studyId={source.studyId} alignmentRunId={alignmentRunId} comparisonId={params.get('comparison')??undefined} endpoints={endpoints} referenceLabels={source.labels} onSaved={id=>setParams(previous=>{const next=new URLSearchParams(previous);next.set('comparison',id);return next},{replace:true})} onContext={setContext} onResult={setResult}/>}
  </>}
  {task.error&&<p role="alert">{task.error}</p>}
  {!controller?.view&&conversation&&<p role="status">Restoring the original conversation…</p>}
 </main>}/></ChatFocusProvider>
}
