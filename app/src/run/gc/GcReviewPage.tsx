import {useCallback,useEffect,useMemo,useState} from 'react'
import {Link,useParams,useSearchParams} from 'react-router-dom'
import {AppShell} from '../../shared/shell'
import {WorkspaceTabStrip} from '../../shared/shell/WorkspaceTabStrip'
import {useOptionalOpenTabs} from '../../shared/shell/OpenTabsContext'
import {apiClient,request} from '../../shared/api/client'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {useSurfaceChat} from '../../agent/useSurfaceChat'
import {HarnessChatPane} from '../../agent/HarnessChatPane'
import {useWorkstateProposalFlow} from '../../shared/ai/useWorkstateProposalFlow'
import {WorkstateProposalCard} from '../../event-editor/right-pane/ai/WorkstateProposalCard'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
import {useCreationField} from '../../collections/useCreationField'
import {GcIntegrationReview} from './GcIntegrationReview'
import './GcReviewPage.css'
type RecordView={recordId:string;payload:Record<string,any>}
export interface GcRunView {run:RecordView;measurements:RecordView[];methods:RecordView[];packages:RecordView[];entries:RecordView[];policy:{sourceDocumentRoles:string[]}}
interface ReferenceFile {deviceId:string;path:string;role:string}
const obj=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{}
export function GcReviewPage(){
 const task=useAgentTask(),[params]=useSearchParams(),{runId=''}=useParams(),current=task?.view?.state.tasks.find(item=>item.taskId===task.view?.state.activeTaskId),action=current?.actions.find(action=>action.actionId===current.currentActionId),owned=action?.adapterId==='gc-review'&&action.input.runId===runId;
 if(params.has('agentConversation')&&!owned)return <AppShell brand="GC standard review" layout="workspace" topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={<p role="status">Restoring GC review…</p>}/>;
 return <GcReviewContent key={owned?action.actionId:runId} runId={runId} owned={owned}/>
}
function GcReviewContent({runId,owned}:{runId:string;owned:boolean}){
 const task=useAgentTask(),tabs=useOptionalOpenTabs(),[view,setView]=useState<GcRunView|null>(null),[error,setError]=useState(''),busy=false,interaction=owned?task?.interaction:undefined,fields=obj(interaction?.workingValues.fields),last=obj(interaction?.workingValues.lastAccepted),execution=obj(interaction?.workingValues.execution),measurementId=String(fields.measurementId??'');
 const refresh=useCallback(async()=>{try{setView(await request<GcRunView>(`/runs/${encodeURIComponent(runId)}/gc-review`));setError('')}catch(cause){setError((cause as Error).message)}},[runId]);
 const flow=useWorkstateProposalFlow({...(owned&&task?{transport:task.draftTransport}:{}),onAccepted:async()=>{await refresh()}});
 const changed=String(obj(last.review).draftId??'')+':'+String(execution.phase??'');
 useEffect(()=>{void refresh()},[refresh,changed]);
 useEffect(()=>{if(view)tabs?.openTab({id:'gc-review:'+runId,kind:'gc-review',runId,title:'GC · '+String(view.run.payload.title??runId)},true)},[view?.run.recordId,tabs?.openTab,runId]);
 const review=async(intent:Record<string,unknown>)=>{if(!owned)throw new Error('Start this review from the conversation.');setError('');await flow.proposeWorkstate('gc-review',intent)};
 const session=useSurfaceChat({endpoint:task?.view?.state.binding.endpoint??'event-editor',scope:task?.view?.state.binding.scope??runId,aiContext:{surface:'analysis',summary:'GC standard review for '+runId,surfaceContext:{runId,gcReview:{fields,lastAccepted:last,execution,measurementId,review:interaction?.review,availableMethods:view?.methods.map(record=>({id:record.recordId,name:record.payload.name})),availableAcquisitions:view?.packages.map(record=>({id:record.recordId,deviceId:record.payload.storageDeviceId,directoryKey:record.payload.directoryKey}))}}},onGcReviewProposal:async(intent,deliveryId)=>{if(deliveryId&&obj(interaction?.workingValues.proposalReviews)[deliveryId])return;await review({...intent,...(deliveryId?{proposalDeliveryId:deliveryId}:{})})}},2);
 const change=async(key:string,value:unknown)=>{if(!task)return;flow.invalidateWorkstate();task.beginEdit();await task.update(values=>({fields:{...obj(values.fields),[key]:value}}))};
 const controller=useMemo(()=>owned&&task&&interaction?{actionId:interaction.actionId,changed,review,execute:async(analysisRunId:string)=>{await task.saveInput({operation:'execute-integration',analysisRunId});await refresh()}}:undefined,[owned,interaction?.actionId,changed,task,refresh]);
 const disabled=busy||task?.loading||flow.card?.phase==='compiling'||flow.card?.phase==='incomplete'||interaction?.status==='saving'||execution.phase==='running';
 const content=<main className="gc-workflow" data-testid="gc-review-page">
  <header><h1>GC standard review</h1><p>{String(view?.run.payload.title??runId)}</p>{owned?<button type="button" onClick={()=>task?.defer()}>Return to conversation</button>:<Link to={'/runs/'+encodeURIComponent(runId)}>Return to run</Link>}</header>
  {(error||task?.error)&&<p role="alert">{error||task?.error}</p>}{busy&&<p role="status">Loading saved data…</p>}
  {!owned?<><p>Start a conversation-owned review to attach data, integrate the trace and name peaks.</p><button type="button" disabled={session.chat.isStreaming||session.chat.isThreadLoading} onClick={()=>session.chat.sendPrompt('Open the GC standard review for this run so I can attach and analyze its acquisition data.')}>Start GC review in conversation</button></>:<>
   <p>Original files stay on their storage device. Integration and peak names remain separate from calibrated sample quantities.</p>
   {view&&<>
    {!measurementId?<GcAttachment disabled={!!disabled} view={view} review={review}/>:<>
     {view.measurements.length>1&&<label>Attached GC acquisition<select aria-label="Attached GC acquisition" value={measurementId} disabled={!!disabled} onChange={event=>void change('measurementId',event.target.value)}>{view.measurements.map(record=><option key={record.recordId} value={record.recordId}>{String(record.payload.title??record.recordId)}</option>)}</select></label>}
     <GcSourceDetails measurement={view.measurements.find(record=>record.recordId===measurementId)} />
     <GcIntegrationReview measurementId={measurementId} onClose={()=>void change('measurementId','')} onUpdated={()=>void refresh()} {...(controller?{controller}:{})}/>
     <GcCompletion disabled={!!disabled} measurementId={measurementId} review={review}/>
    </>}
    {!measurementId&&view.measurements.length>0&&<section aria-label="Previously attached GC data"><h2>Saved GC acquisitions</h2>{view.measurements.map(record=><button type="button" key={record.recordId} disabled={!!disabled} onClick={()=>void change('measurementId',record.recordId)}>Review {String(record.payload.title??record.recordId)}</button>)}</section>}
   </>}
   {execution.phase==='running'&&<p role="status">Integration is running or was interrupted. Restoring this page will inspect its saved status without launching it again.</p>}{execution.error&&<p role="alert">{String(execution.error)}</p>}
   {flow.card&&<WorkstateProposalCard {...flow.card} onAccept={()=>void flow.acceptWorkstate()} onReject={()=>flow.rejectWorkstate()}/>}
   <footer>{flow.card&&(flow.card.phase==='review'||flow.card.phase==='incomplete')?<><button type="button" onClick={()=>void flow.acceptWorkstate()}>{flow.card.phase==='incomplete'?'Retry GC save':'Accept GC review'}</button>{flow.card.phase==='review'&&<button type="button" onClick={()=>flow.rejectWorkstate()}>Reject GC review</button>}</>:<span>Review before saving. Running an integration requires its explicit action.</span>}</footer>
  </>}
 </main>;
 return <CreationFieldsProvider values={fields} change={change}><AppShell brand="GC standard review" layout="workspace" topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={content}/></CreationFieldsProvider>;
}
export function GcAttachment({view,disabled,review}:{view:GcRunView;disabled:boolean;review:(intent:Record<string,unknown>)=>Promise<void>}){
 const [devices,setDevices]=useState<Array<{id:string;label:string;default:boolean}>>([]),[error,setError]=useState('');
 const [deviceId,setDeviceId]=useCreationField('intake','deviceId',''),[directoryKey,setDirectoryKey]=useCreationField('intake','directoryKey',''),[methodId,setMethodId]=useCreationField('intake','methodId',''),[packageId,setPackageId]=useCreationField('intake','packageId',''),[documents,setDocuments]=useCreationField<ReferenceFile[]>('intake','sourceDocuments',[]),[note,setNote]=useCreationField('intake','note',''),[path,setPath]=useCreationField('intake','browsePath','');
 const [entries,setEntries]=useState<Array<{name:string;path:string;isDirectory:boolean}>>([]);
 useEffect(()=>{let active=true;void apiClient.listStorageDevices().then(result=>{if(active){setDevices(result.devices);if(!deviceId&&result.devices.length)setDeviceId((result.devices.find(device=>device.default)??result.devices[0]!).id)}}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[]);
 const browse=async(next=path)=>{setError('');try{const result=await apiClient.browseStorage(deviceId,next);setEntries(result.entries);setPath(next)}catch(cause){setError((cause as Error).message)}};
 const runId=view.run.recordId;
 return <section aria-label="Attach GC acquisition"><h2>Attach the original acquisition</h2>{error&&<p role="alert">{error}</p>}
  <label>Storage device<select aria-label="Storage device" value={deviceId} disabled={disabled} onChange={event=>{setDeviceId(event.target.value);setEntries([]);setPath('')}}><option value="">Choose configured storage</option>{devices.map(device=><option key={device.id} value={device.id}>{device.label}</option>)}</select></label>
  <label>Acquisition directory<input aria-label="Acquisition directory" value={directoryKey} disabled={disabled} onChange={event=>{setDirectoryKey(event.target.value);setPackageId('')}}/></label>
  <details><summary>Browse acquisitions and reference documents</summary><label>Folder<input aria-label="Storage folder" value={path} onChange={event=>setPath(event.target.value)}/></label><button type="button" disabled={disabled||!deviceId} onClick={()=>void browse()}>Browse storage</button>{path&&<button type="button" onClick={()=>void browse(path.split('/').slice(0,-1).join('/'))}>Parent folder</button>}<ul className="gc-workflow__files">{entries.map(entry=><li key={entry.path}><span>{entry.name}</span>{entry.isDirectory?<><button type="button" onClick={()=>void browse(entry.path)}>Open {entry.name}</button><button type="button" onClick={()=>{setDirectoryKey(entry.path);setPackageId('')}}>Use acquisition {entry.name}</button></>:<button type="button" onClick={()=>setDocuments(current=>current.some(document=>document.deviceId===deviceId&&document.path===entry.path)?current:[...current,{deviceId,path:entry.path,role:view.policy.sourceDocumentRoles[0]??'other'}])}>Add reference {entry.name}</button>}</li>)}</ul></details>
  {documents.length>0&&<section aria-label="Reference documents"><h3>Reference documents</h3>{documents.map((document,index)=><div key={document.deviceId+document.path}><p>{document.deviceId} · {document.path}</p><label>Document role<select aria-label={'Document role '+document.path} value={document.role} onChange={event=>setDocuments(current=>current.map((item,i)=>i===index?{...item,role:event.target.value}:item))}>{view.policy.sourceDocumentRoles.map(role=><option key={role} value={role}>{role.replace(/-/g,' ')}</option>)}</select></label><button type="button" onClick={()=>setDocuments(current=>current.filter((_,i)=>i!==index))}>Remove reference {document.path}</button></div>)}</section>}
  <label>GC method<select aria-label="GC method" disabled={disabled} value={methodId} onChange={event=>setMethodId(event.target.value)}><option value="">Choose a saved method</option>{view.methods.map(record=><option key={record.recordId} value={record.recordId}>{String(record.payload.name)}</option>)}</select></label>
  <p>A separate working method will retain this source version; naming peaks will leave the source method unchanged.</p>
  <label>Experimental context note<textarea aria-label="Experimental context note" value={note} onChange={event=>setNote(event.target.value)} disabled={disabled}/></label>
  {view.packages.length>0&&<label>Or use an already attached package<select aria-label="Existing acquisition" value={packageId} onChange={event=>setPackageId(event.target.value)}><option value="">Register the directory above</option>{view.packages.map(record=><option key={record.recordId} value={record.recordId}>{String(record.payload.title)}</option>)}</select></label>}
  <button type="button" disabled={disabled||!methodId||!packageId&&(!deviceId||!directoryKey)} onClick={()=>void review({operation:packageId?'use-gc-package':'attach-gc-package',runId,methodId,...(packageId?{packageId}:{deviceId,directoryKey}),sourceDocuments:documents,...(note?{note}:{})})}>Review GC attachment</button>
 </section>;
}
function GcCompletion({measurementId,disabled,review}:{measurementId:string;disabled:boolean;review:(intent:Record<string,unknown>)=>Promise<void>}){
 const [runId]=useCreationField('gc','selectedRunId',''),[reason,setReason]=useCreationField('intake','unassignedReason','');
 return <details><summary>Finish standard review</summary><p>Return the saved integration and provisional names to the conversation. Unassigned peaks remain unresolved.</p><label>Unassigned peak explanation<textarea aria-label="Unassigned peak explanation" value={reason} onChange={event=>setReason(event.target.value)}/></label><button type="button" disabled={disabled||!runId} onClick={()=>void review({operation:'finish-gc-review',measurementId,analysisRunId:runId,...(reason?{unassignedReason:reason}:{})})}>Review standard completion</button></details>;
}
function GcSourceDetails({measurement}:{measurement?:RecordView}){
 const context=obj(measurement?.payload.gcSourceContext),documents=(context.sourceDocuments??[]) as Array<{role:string;ref:{id:string}}>;
 return <details><summary>Original files and experimental context</summary><p>{String(context.availability??'Context not linked')}. Source acquisition: {String(obj(measurement?.payload.acquisitionPackageRef).id??'')}</p>{context.note&&<p>{String(context.note)}</p>}{documents.map(document=><p key={document.ref.id}>{document.role} · <Link to={'/record/'+document.ref.id}>{document.ref.id}</Link></p>)}{context.actualExecutionRef&&<p>Actual execution: {String(obj(context.actualExecutionRef).id)}</p>}</details>;
}
