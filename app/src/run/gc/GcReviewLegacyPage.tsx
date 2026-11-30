import {FormProposalProvider,FormProposalActions} from '../../shared/ai/FormProposal'
import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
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
import {GcStandardContinuation} from './GcStandardContinuation'
import {ChromatogramCanvas,type ChromatogramPeak,type SolventExclusion} from './ChromatogramCanvas'
import {PeakTable} from './PeakTable'
import type {UnavailableComponent} from './CompoundAssignmentPanel'
import type {GcCompoundClass} from '../../shared/api/client'
import {useTaskDecision} from '../../journeys/useTaskDecision'
import {useGcNativeReview} from './useGcNativeReview'
import {NativeJourneyMap} from '../../journeys/NativeJourneyMap'
import './GcReviewPage.css'
type RecordView={recordId:string;payload:Record<string,any>}
export interface GcRunView {run:RecordView;measurements:RecordView[];methods:RecordView[];packages:RecordView[];entries:RecordView[];policy:{sourceDocumentRoles:string[]}}
interface ReferenceFile {deviceId:string;path:string;role:string}
const obj=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{}
export function GcReviewLegacyPage(){
 const task=useAgentTask(),[params]=useSearchParams(),{runId=''}=useParams(),current=task?.view?.state.tasks.find(item=>item.taskId===task.view?.state.activeTaskId),action=current?.actions.find(action=>action.actionId===current.currentActionId),owned=action?.adapterId==='gc-review'&&action.input.runId===runId;
 if(params.has('agentConversation')&&!owned){
  const requestedTask=params.get('agentTask'),requestedAction=params.get('agentAction')??(requestedTask===task?.view?.projection.taskId?task?.view?.projection.componentSourceActionId:undefined)
  const saved=task?.view?.state.tasks.filter(t=>!requestedTask||t.taskId===requestedTask).flatMap(t=>t.actions.filter(a=>a.adapterId==='gc-review'&&a.input.runId===runId&&(!requestedAction||a.actionId===requestedAction)).map(a=>({taskId:t.taskId,actionId:a.actionId}))).at(-1)
  return <GcReviewHistory runId={runId} source={saved}/>;
 }
 return <GcReviewContent key={owned?action.actionId:runId} runId={runId} owned={owned}/>
}
function GcReviewHistory({runId,source}:{runId:string;source?:{taskId:string;actionId:string}}){
 const task=useAgentTask()
 useSurfaceChat({endpoint:task?.view?.state.binding.endpoint??'event-editor',scope:task?.view?.state.binding.scope??runId,aiContext:{surface:'analysis',summary:'Saved GC standard review',surfaceContext:{runId}}},2)
 return <AppShell brand="GC standard review" layout="workspace" journeyMap={false} topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={source?<main className="gc-workflow"><h1>GC standard review</h1><p>Saved review inspection. Current editing work remains retained in the conversation.</p><GcStandardContinuation source={source} history/></main>:<p role="status">Restoring GC review…</p>}/>;
}
function GcReviewContent({runId,owned}:{runId:string;owned:boolean}){
 const task=useAgentTask(),tabs=useOptionalOpenTabs(),[view,setView]=useState<GcRunView|null>(null),[error,setError]=useState(''),busy=false,interaction=owned?task?.interaction:undefined,fields=obj(interaction?.workingValues.fields),last=obj(interaction?.workingValues.lastAccepted),execution=obj(interaction?.workingValues.execution);
 // The selected measurement is LOCAL state first: the accepted receipt names it
 // directly, so the page advances even if the conversation task has already been
 // settled by the accept (a settled task cannot take a working-value edit).
 const [localMeasurementId,setLocalMeasurementId]=useState('');
 const [accepting,setAccepting]=useState(false),[directSaving,setDirectSaving]=useState(''),runAfterAccept=useRef(false);
 const pendingOperation=String(obj(interaction?.workingValues.pendingCompile).intent?.operation??'');
 const pendingIdentity=interaction?.review;
 // The attachment stage owns the live preview + the selected standard library;
 // it reports them up so the integration review can keep the plot visible and
 // carry the library provenance into the one accepted save.
 const attachAnotherRef=useRef(false);
 // The declared standard library is shared by BOTH stages: it is chosen where
 // the acquisition is attached and used again for the peak-matching table in
 // the review (one selection, no second copy of the list).
 const [libraries,setLibraries]=useState<GcCompoundClass[]>([]);
 const [libraryId,setLibraryId]=useState('');
 useEffect(()=>{let active=true;void apiClient.getGcCompoundLibraries().then(result=>{if(active)setLibraries(result.libraries??[])}).catch(()=>{if(active)setLibraries([])});return()=>{active=false}},[]);
 const library=libraries.find(entry=>entry.id===libraryId)??null;
 const unavailable:UnavailableComponent[]=(Array.isArray(fields['standard.unavailable'])?fields['standard.unavailable'] as UnavailableComponent[]:library?.unavailable??[]).map(component=>({label:component.label,reason:component.reason,...(component.note?{note:component.note}:{})}));
 const [liveContext,setLiveContext]=useState<{traceData:{timeMin:number[];signalPa:number[];t0Min:number;tEndMin:number}|null;peaks:ChromatogramPeak[];solventExclusions:SolventExclusion[];addExclusion:(region:SolventExclusion)=>void;libraryId:string;areaRejectPaS:number;deviceId:string}|null>(null);
 const measurementId=localMeasurementId||String(fields.measurementId??'');
 // A run that already has a measurement must never fall back to the attach
 // form on reload: the review continues from the newest attached acquisition.
 useEffect(()=>{
  if(attachAnotherRef.current||localMeasurementId||measurementId)return;
  const existing=view?.measurements??[];
  if(existing.length>0)setLocalMeasurementId(existing[existing.length-1]!.recordId);
 },[view?.measurements,localMeasurementId,measurementId]);
 const refresh=useCallback(async()=>{try{const next=await request<GcRunView>(`/runs/${encodeURIComponent(runId)}/gc-review`);setView(next);setError('');return next}catch(cause){setError((cause as Error).message);return null}},[runId]);
 const nativeDecision=useTaskDecision('gc-review');
 const afterAccepted=async (receipt:Record<string,unknown>)=>{
  // The accept receipt is authoritative: it names the measurement the save
  // minted. Fall back to the newest measurement in the run view only when the
  // receipt carries none.
  if(runAfterAccept.current&&receipt.analysisRunId&&task){runAfterAccept.current=false;await task.saveInput({operation:'execute-integration',analysisRunId:receipt.analysisRunId})}
  const fromReceipt=String((receipt as {measurementId?:unknown}).measurementId??'');
  attachAnotherRef.current=false;
  if(fromReceipt)setLocalMeasurementId(fromReceipt);
  const next=await refresh();
  if(!fromReceipt&&!measurementId&&next&&next.measurements.length>0){
   setLocalMeasurementId(next.measurements[next.measurements.length-1]!.recordId);
  }
 };
 const flow=useWorkstateProposalFlow({...(owned&&task?{transport:task.draftTransport}:{}),onAccepted:afterAccepted});
 // A one-click save owns its temporary draft. Only a review awaiting an
 // explicit decision (including recovery after failure) opens acceptance UI.
 useGcNativeReview(flow,pendingIdentity,setError,owned&&!directSaving);
 const commit=async(intent:Record<string,unknown>)=>{
  setDirectSaving(String(intent.operation));setAccepting(true);setError('');
  try{const receipt=await nativeDecision(intent);void afterAccepted(receipt).catch(cause=>setError((cause as Error).message));return receipt}
  finally{setDirectSaving('');setAccepting(false)}
 };
 const changed=String(obj(last.review).draftId??'')+':'+String(execution.phase??'');
 useEffect(()=>{void refresh()},[refresh,changed]);
 useEffect(()=>{if(view)tabs?.openTab({id:'gc-review:'+runId,kind:'gc-review',runId,title:'GC · '+String(view.run.payload.title??runId)},true)},[view?.run.recordId,tabs?.openTab,runId]);
 const review=async(intent:Record<string,unknown>)=>{if(!owned)throw new Error('Start this review from the conversation.');setError('');await flow.proposeWorkstate('gc-review',intent)};
 const session=useSurfaceChat({endpoint:task?.view?.state.binding.endpoint??'event-editor',scope:task?.view?.state.binding.scope??runId,aiContext:{surface:'analysis',summary:'GC standard review for '+runId,surfaceContext:{runId,gcReview:{fields,lastAccepted:last,execution,measurementId,review:interaction?.review,availableMethods:view?.methods.map(record=>({id:record.recordId,name:record.payload.name})),availableAcquisitions:view?.packages.map(record=>({id:record.recordId,deviceId:record.payload.storageDeviceId,directoryKey:record.payload.directoryKey}))}}},onGcReviewProposal:async(intent,deliveryId)=>{if(deliveryId&&obj(interaction?.workingValues.proposalReviews)[deliveryId])return;await review({...intent,...(deliveryId?{proposalDeliveryId:deliveryId}:{})})}},2);
 const change=async(key:string,value:unknown)=>{if(!task)return;task.beginEdit();await task.update(values=>({fields:{...obj(values.fields),[key]:value}}))};
 useEffect(()=>{if(typeof fields['standard.libraryId']==='string')setLibraryId(fields['standard.libraryId'])},[fields['standard.libraryId']]);
 useEffect(()=>{if(owned&&measurementId&&fields.measurementId!==measurementId)void change('measurementId',measurementId)},[owned,measurementId,fields.measurementId]);
 const selectLibrary=(id:string)=>{setLibraryId(id);if(owned)void change('standard.libraryId',id).catch(()=>{})};
 const saveAttachment=async(intent:Record<string,unknown>)=>{setAccepting(true);setError('');try{await commit(intent)}catch(cause){setError((cause as Error).message)}finally{setAccepting(false)}};
 // ONE accept path: the card's control, with visible progress. The save re-runs
 // the stage (file hashing), so silence for ~30 s reads as a broken app.
 const acceptReviewed=async()=>{setAccepting(true);setError('');try{runAfterAccept.current=pendingOperation==='integrate-gc';await flow.acceptWorkstate()}catch(cause){setError((cause as Error).message)}finally{runAfterAccept.current=false;setAccepting(false)}};
 const controller=useMemo(()=>owned&&task&&interaction?{actionId:interaction.actionId,changed,review,commit,execute:async(analysisRunId:string)=>{await task.saveInput({operation:'execute-integration',analysisRunId});void refresh()}}:undefined,[owned,interaction?.actionId,changed,task,refresh]);
 const disabled=busy||accepting||task?.loading||flow.card?.phase==='compiling'||flow.card?.phase==='incomplete'||interaction?.status==='saving'||execution.phase==='running';
 const proposalReview=!directSaving&&pendingIdentity&&flow.card?{label:pendingOperation==='integrate-gc'?'Accept and re-integrate':pendingOperation==='identify-gc-standard'?'Accept assignments and save':'Accept changes and save',busy:accepting||!!task?.chatPending||flow.card.phase==='compiling',busyLabel:task?.chatPending?'Preparing AI response…':accepting?(pendingOperation==='integrate-gc'?'Accepting and integrating…':'Saving…'):'Preparing review…',canAccept:flow.card.phase==='review',diagnostics:flow.card.diagnostics,onAccept:()=>void acceptReviewed(),onReject:()=>flow.rejectWorkstate()}:undefined;
 const content=<main className="gc-workflow" data-testid="gc-review-page">
  <header><h1>GC standard review</h1><p>{String(view?.run.payload.title??runId)}</p>{owned?<button type="button" onClick={()=>task?.defer()}>Return to conversation</button>:<Link to={'/runs/'+encodeURIComponent(runId)}>Return to run</Link>}</header>
  {!measurementId&&proposalReview&&<FormProposalActions {...proposalReview}/>}
  {(error||task?.error)&&<p role="alert">{error||task?.error}</p>}{busy&&<p role="status">Loading saved data…</p>}
  {!owned?<><p>Start a conversation-owned review to attach data, integrate the trace and name peaks.</p><button type="button" disabled={session.chat.isStreaming||session.chat.isThreadLoading} onClick={()=>session.chat.sendPrompt('Open the GC standard review for this run so I can attach and analyze its acquisition data.')}>Start GC review in conversation</button></>:<>
   <p>Original files stay on their storage device. Integration and peak names remain separate from calibrated sample quantities.</p>
   {view&&<>
    {!measurementId?<><NativeJourneyMap definition="gc-review" context={{runId}} revision={changed}/><div data-journey-board="gc-attach" tabIndex={-1}><GcAttachment disabled={!!disabled} view={view} review={saveAttachment} onRefresh={refresh} onLiveContext={setLiveContext} libraries={libraries} libraryId={libraryId} onSelectLibrary={selectLibrary} unavailable={unavailable}/></div></>:<>
     <div className="gc-workflow__review-bar">
      {view.measurements.length>1&&<label>Attached GC acquisition<select aria-label="Attached GC acquisition" value={measurementId} disabled={!!disabled} onChange={event=>{setLocalMeasurementId(event.target.value);void change('measurementId',event.target.value)}}>{view.measurements.map(record=><option key={record.recordId} value={record.recordId}>{String(record.payload.title??record.recordId)}</option>)}</select></label>}
      <button type="button" disabled={!!disabled} onClick={()=>{attachAnotherRef.current=true;setLocalMeasurementId('');void change('measurementId','')}}>Attach a different acquisition</button>
     </div>
     <div data-journey-board="gc-attach" tabIndex={-1}><GcSourceDetails measurement={view.measurements.find(record=>record.recordId===measurementId)} /></div>
     <GcStandardContinuation/>
     <GcIntegrationReview
      measurementId={measurementId}
      onClose={()=>{setLocalMeasurementId('');void change('measurementId','')}}
      onUpdated={()=>void refresh()}
      {...(controller?{controller}:{})}
      {...(libraryId?{libraryId}:{})}
      libraries={libraries}
      {...(library?{library}:{})}
      unavailable={unavailable}
      onSelectLibrary={selectLibrary}
      {...(liveContext?.traceData?{liveTrace:{
       timeMin:liveContext.traceData.timeMin,
       signalPa:liveContext.traceData.signalPa,
       peaks:liveContext.peaks,
       t0Min:liveContext.traceData.t0Min,
       tEndMin:liveContext.traceData.tEndMin,
       solventExclusions:liveContext.solventExclusions,
       areaRejectPaS:liveContext.areaRejectPaS,
       ...(liveContext.traceData?{comparison:{
        deviceId:liveContext.deviceId,
        timedEvents:liveContext.solventExclusions.flatMap(ex=>[{at_min:ex.startMin,integration:'off' as const},{at_min:ex.endMin,integration:'on' as const}]).sort((a,b)=>a.at_min-b.at_min),
        areaRejectPaMin:Number((liveContext.areaRejectPaS/60).toFixed(6)),
       }}:{}),
      }}:{})}
     />
    </>}
    {!measurementId&&view.measurements.length>0&&<section aria-label="Previously attached GC data"><h2>Saved GC acquisitions</h2>{view.measurements.map(record=><button type="button" key={record.recordId} disabled={!!disabled} onClick={()=>void change('measurementId',record.recordId)}>Review {String(record.payload.title??record.recordId)}</button>)}</section>}
   </>}
   {execution.phase==='running'&&<p role="status">Integration is running or was interrupted. Restoring this page will inspect its saved status without launching it again.</p>}{execution.error&&<p role="alert">{String(execution.error)}</p>}
   {accepting&&(
    <p className="gc-workflow__saving" role="status" data-testid="gc-accept-progress">
     {(directSaving||pendingOperation)==='integrate-gc'?'Saving the reviewed settings and running the peak integrator…':(directSaving||pendingOperation)==='identify-gc-standard'?'Saving the reviewed peak assignments…':'Saving the reviewed acquisition and its pinned records…'}
    </p>
   )}
   {!directSaving&&!pendingIdentity&&flow.card&&<WorkstateProposalCard {...flow.card} onAccept={()=>void acceptReviewed()} onReject={()=>flow.rejectWorkstate()}/>}
   <footer>
    <span>{flow.card&&(flow.card.phase==='review'||flow.card.phase==='incomplete')
     ? 'Review the proposed values in the form, then accept once.'
     : 'Review before saving. Running an integration requires its explicit action.'}</span>
   </footer>
  </>}
 </main>;
 return <CreationFieldsProvider values={fields} change={change}><FormProposalProvider baseline={obj(interaction?.workingValues.reviewBaseline)} active={!directSaving&&!!pendingIdentity} operation={pendingOperation} saving={accepting} review={proposalReview}><AppShell brand="GC standard review" layout="workspace" journeyMap={false} topbarTabs={<WorkspaceTabStrip/>} rightPaneHasChat rightPane={<HarnessChatPane/>} leftPane={content}/></FormProposalProvider></CreationFieldsProvider>;
}
export function GcAttachment({view,disabled,review,onRefresh,onLiveContext,libraries=[],libraryId='',onSelectLibrary=()=>{},unavailable=[]}:{view:GcRunView;disabled:boolean;review:(intent:Record<string,unknown>)=>Promise<void>;onRefresh?:()=>Promise<unknown>;onLiveContext?:(value:{traceData:{timeMin:number[];signalPa:number[];t0Min:number;tEndMin:number}|null;peaks:ChromatogramPeak[];solventExclusions:SolventExclusion[];addExclusion:(region:SolventExclusion)=>void;libraryId:string;areaRejectPaS:number;deviceId:string})=>void;libraries?:GcCompoundClass[];libraryId?:string;onSelectLibrary?:(id:string)=>void;unavailable?:UnavailableComponent[]}){
 const [devices,setDevices]=useState<Array<{id:string;label:string;default:boolean}>>([]),[error,setError]=useState('');
 const [deviceId,setDeviceId]=useCreationField('intake','deviceId',''),[directoryKey,setDirectoryKey]=useCreationField('intake','directoryKey',''),[methodId,setMethodId]=useCreationField('intake','methodId',''),[packageId,setPackageId]=useCreationField('intake','packageId',''),[documents,setDocuments]=useCreationField<ReferenceFile[]>('intake','sourceDocuments',[]),[note,setNote]=useCreationField('intake','note',''),[path,setPath]=useCreationField('intake','browsePath','');
 const [pickerMode,setPickerMode]=useState<'acquisition'|'method'|null>(null);
 const [entries,setEntries]=useState<Array<{name:string;path:string;isDirectory:boolean}>>([]);
 const [browseBusy,setBrowseBusy]=useState(false);
 const [creatingMethod,setCreatingMethod]=useState(false);

 // Live read-only trace & integration preview state (Phase 2: immediate chromatogram, zero draft ceremony)
 const [traceData,setTraceData]=useState<{timeMin:number[];signalPa:number[];t0Min:number;tEndMin:number;nPoints:number}|null>(null);
 const [traceBusy,setTraceBusy]=useState(false);
 const [traceError,setTraceError]=useState('');
 const [previewPeaks,setPreviewPeaks]=useState<ChromatogramPeak[]>([]);
 const [previewDiagnostics,setPreviewDiagnostics]=useState<Awaited<ReturnType<typeof apiClient.previewGcIntegration>>['diagnostics']>();
 // null = use the engine's declared default slope sensitivity (nothing is invented here).
 const [slopeSensitivity,setSlopeSensitivity]=useState<number|null>(null);
 const [effectiveSlope,setEffectiveSlope]=useState<number|null>(null);
 const [previewBusy,setPreviewBusy]=useState(false);
 const [selectedPeak,setSelectedPeak]=useState<number|null>(null);
 // NO invented analysis settings: the solvent region is declared by the
 // scientist per analysis (it depends on the run's own temperature program and
 // column), and the minimum peak area starts undeclared. The declared starting
 // threshold comes from the standard library record as DATA (below) and is
 // applied only when asked for.
 const [areaRejectPaS,setAreaRejectPaS]=useState<number>(0);
 const [solventExclusions,setSolventExclusions]=useState<SolventExclusion[]>([]);

 // Stage 3/4 working state — durable working values, committed only through the
 // page's explicit identification/calibration actions.
 // libraries/libraryId/unavailable arrive as props (shared with the review).
 const library=libraries.find(entry=>entry.id===libraryId)??null;
 // The starting threshold is DECLARED DATA on the standard library — shown as a
 // suggestion with a reason, applied only by an explicit click.
 const declaredAreaReject=typeof library?.integrationDefaults?.areaRejectPaS==='number'
  ? library.integrationDefaults.areaRejectPaS
  : null;

 const selectedPackage=view.packages.find(record=>record.recordId===packageId);
 const activeDeviceId=selectedPackage?String(selectedPackage.payload.storageDeviceId??''):deviceId;
 const activeDirKey=selectedPackage?String(selectedPackage.payload.directoryKey??''):directoryKey;

 const runPreview=useCallback(async(devId:string,dirKey:string,minAreaPaS:number,exclusions:SolventExclusion[],slope:number|null=null)=>{
  if(!devId||!dirKey)return;
  setPreviewBusy(true);
  try{
   const res=await apiClient.previewGcIntegration({deviceId:devId,directoryKey:dirKey,areaRejectPaS:minAreaPaS,solventExclusions:exclusions,...(slope!==null?{slopeSensitivity:slope}:{})});
   setPreviewPeaks((res.peaks??[]) as ChromatogramPeak[]);
   setPreviewDiagnostics(res.diagnostics);
   setEffectiveSlope(res.effectiveParams?.slopeSensitivity??null);
  }catch(cause){setTraceError((cause as Error).message)}
  finally{setPreviewBusy(false)}
 },[]);

 useEffect(()=>{
  if(!activeDeviceId||!activeDirKey){setTraceData(null);setPreviewPeaks([]);setTraceError('');return}
  let active=true;
  setTraceBusy(true);setTraceError('');setSelectedPeak(null);
  void apiClient.getGcTrace(activeDeviceId,activeDirKey,4000).then(res=>{
   if(!active)return;
   setTraceData({timeMin:res.timeMin,signalPa:res.signalPa,t0Min:res.t0Min,tEndMin:res.tEndMin,nPoints:res.nPoints});
   void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,solventExclusions,slopeSensitivity);
  }).catch(cause=>{if(active)setTraceError((cause as Error).message)}).finally(()=>{if(active)setTraceBusy(false)});
  return()=>{active=false};
 },[activeDeviceId,activeDirKey]);

 useEffect(()=>{let active=true;void apiClient.listStorageDevices().then(result=>{if(active){setDevices(result.devices);if(!deviceId&&result.devices.length){const gcDev=result.devices.find(device=>/gc/i.test(device.id)||/gc/i.test(device.label));setDeviceId((gcDev??result.devices.find(device=>device.default)??result.devices[0]!).id)}}}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[]);

 const browse=async(targetDeviceId:string,nextPath:string)=>{
  if(!targetDeviceId)return;
  setBrowseBusy(true);setError('');
  try{
   const result=await apiClient.browseStorage(targetDeviceId,nextPath);
   const sorted=[...(result.entries??[])].sort((a,b)=>Number(b.isDirectory)-Number(a.isDirectory)||a.name.localeCompare(b.name));
   setEntries(sorted);setPath(result.path??nextPath);
  }catch(cause){setError((cause as Error).message)}
  finally{setBrowseBusy(false)}
 };

 // Opening can precede the asynchronous default-device read. Browse when
 // that device arrives as well as on an explicit device switch.
 useEffect(()=>{
  if(!pickerMode||!deviceId)return;
  const startPath=pickerMode==='method'&&directoryKey?directoryKey.split('/').slice(0,-1).join('/'):path;
  void browse(deviceId,startPath);
 },[pickerMode,deviceId]);
 const openPicker=(mode:'acquisition'|'method')=>setPickerMode(mode);

 const selectMethodFolder=async(folderPath:string,folderName:string)=>{
  const existing=view.methods.find(record=>String(record.payload.method_name??'')===folderPath||String(record.payload.name??'')===folderName);
  if(existing){setMethodId(existing.recordId);setPickerMode(null);return}
  setCreatingMethod(true);setError('');
  try{
   const slug=folderName.replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')||'METHOD';
   const methodRecordId=`GCM-${slug}-${Date.now().toString(36)}`;
   const created=await apiClient.createRecord(
    'https://computable-lab.com/schema/computable-lab/gc-method.schema.yaml',
    {kind:'gc-method',id:methodRecordId,name:folderName,method_name:folderPath,method_version:1},
   );
   const newId=(created as {recordId?:string;record?:{recordId?:string}}).recordId??(created as {record?:{recordId?:string}}).record?.recordId??methodRecordId;
   if(onRefresh)await onRefresh();
   setMethodId(newId);
   setPickerMode(null);
  }catch(cause){setError((cause as Error).message)}
  finally{setCreatingMethod(false)}
 };

 // Report the live preview + selected library upward (the integration review
 // reuses them so the plot never disappears and the library provenance rides
 // the one accepted save).
 useEffect(()=>{
  if(!onLiveContext)return;
  onLiveContext({
   traceData:traceData?{timeMin:traceData.timeMin,signalPa:traceData.signalPa,t0Min:traceData.t0Min,tEndMin:traceData.tEndMin}:null,
   peaks:previewPeaks,
   solventExclusions,
   addExclusion:(region:SolventExclusion)=>{
    const next=[region];
    setSolventExclusions(next);
    void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,next,slopeSensitivity);
   },
   libraryId,
   areaRejectPaS,
   deviceId:activeDeviceId,
  });
 },[onLiveContext,traceData,previewPeaks,solventExclusions,libraryId,areaRejectPaS,slopeSensitivity,activeDeviceId,activeDirKey]);

 const runId=view.run.recordId;
 const selectedMethod=view.methods.find(record=>record.recordId===methodId);
 const acquisitionLabel=selectedPackage?String(selectedPackage.payload.title??selectedPackage.recordId):(directoryKey?`${deviceId?deviceId+': ':''}${directoryKey}`:'None selected');
 const methodLabel=selectedMethod?String(selectedMethod.payload.name??selectedMethod.recordId):'None selected';
 const canReview=!disabled&&!creatingMethod&&Boolean(methodId)&&(Boolean(packageId)||(Boolean(deviceId)&&Boolean(directoryKey)));

 return <section aria-label="Attach GC acquisition" className="gc-workflow__card">
  <p className="gc-workflow__hint" style={{marginBottom:'14px'}}>
   <strong>Select the standard&rsquo;s <code>.D</code> folder</strong> (e.g. <code>RES35077-5.D</code>) and its <code>.M</code> method to integrate and name reference peaks. Your <strong>sample&rsquo;s</strong> <code>.D</code> folder will be selected in the next step to align and quantify against this standard.
  </p>
  {error&&<p role="alert">{error}</p>}

  <div className="gc-workflow__picker-row">
   <div className="gc-workflow__picker-info">
    <strong>1. Standard&rsquo;s .D folder</strong>
    <span className="gc-workflow__picker-value">{acquisitionLabel}</span>
   </div>
   <button type="button" className="gc-workflow__primary" disabled={disabled} onClick={()=>openPicker('acquisition')}>Choose standard .D…</button>
  </div>

  <div className="gc-workflow__picker-row">
   <div className="gc-workflow__picker-info">
    <strong>2. Method (.M folder or saved method)</strong>
    <span className="gc-workflow__picker-value">{creatingMethod?'Importing method…':methodLabel}</span>
   </div>
   <button type="button" className="gc-workflow__primary" disabled={disabled||creatingMethod} onClick={()=>openPicker('method')}>Choose method…</button>
  </div>

  {(traceBusy||traceError||traceData)&&<div className="gc-workflow__preview-stage" data-testid="gc-live-preview">
   <div className="gc-workflow__preview-head">
    <strong>Live Standard Chromatogram</strong>
    {traceData&&<span className="gc-workflow__hint" style={{margin:0}}>
     {previewBusy?'Integrating…':`${previewPeaks.length} candidates; identities still need review`} · {traceData.nPoints.toLocaleString()} raw points
    </span>}
   </div>
   {traceError&&<p role="alert">{traceError}</p>}
   {traceBusy&&<p role="status">Decoding FID1A.CH trace…</p>}
   {traceData&&<>
    <div className="gc-workflow__controls">
     <label>
      Minimum peak area (pA·s)
      <input
       type="number"
       min={0}
       step={10}
       value={areaRejectPaS}
       onChange={e=>setAreaRejectPaS(Math.max(0,Number(e.target.value)||0))}
      />
      <span className="gc-workflow__hint" style={{margin:0}}>
       = {(areaRejectPaS/60).toFixed(2)} pA·min{areaRejectPaS===0?' (no minimum declared)':''}
      </span>
     </label>
     {declaredAreaReject!==null&&areaRejectPaS!==declaredAreaReject&&(
      <div className="gc-workflow__declared" data-testid="gc-declared-threshold">
       <span className="gc-workflow__hint" style={{margin:0}}>
        Declared starting threshold for <strong>{library?.name}</strong>: <strong>{declaredAreaReject} pA·s</strong>
        {library?.integrationDefaults?.note?` — ${library.integrationDefaults.note}`:''}
       </span>
       <button
        type="button"
        disabled={previewBusy}
        onClick={()=>{
         setAreaRejectPaS(declaredAreaReject);
         void runPreview(activeDeviceId,activeDirKey,declaredAreaReject,solventExclusions,slopeSensitivity);
        }}
       >
        Use declared threshold
       </button>
      </div>
     )}
     {solventExclusions.length===0
      ? <div className="gc-workflow__declared" data-testid="gc-no-solvent-exclusion">
         <span className="gc-workflow__hint" style={{margin:0}}>
          <strong>No solvent region excluded.</strong> Drag across the solvent peak with <em>Exclude solvent</em> selected (or type the times) — nothing is excluded until you declare it.
         </span>
         <button
          type="button"
          disabled={previewBusy}
          onClick={()=>{
           const next=[{startMin:0,endMin:0}];
           setSolventExclusions(next);
           void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,next,slopeSensitivity);
          }}
         >
          Add exclusion manually
         </button>
        </div>
      : <>
         <label>
          Solvent start (min)
          <input
           type="number"
           min={0}
           step={0.1}
           value={solventExclusions[0]?.startMin??0}
           onChange={e=>{
            const v=Math.max(0,Number(e.target.value)||0);
            setSolventExclusions(prev=>[{startMin:v,endMin:prev[0]?.endMin??v},...prev.slice(1)]);
           }}
          />
         </label>
         <label>
          Solvent end (min)
          <input
           type="number"
           min={0}
           step={0.1}
           value={solventExclusions[0]?.endMin??0}
           onChange={e=>{
            const v=Math.max(0,Number(e.target.value)||0);
            setSolventExclusions(prev=>[{startMin:prev[0]?.startMin??0,endMin:v},...prev.slice(1)]);
           }}
          />
         </label>
        </>
     }
     <div style={{display:'flex',gap:'6px',alignItems:'flex-end',paddingBottom:'2px'}}>
      <button type="button" className="gc-workflow__primary" disabled={previewBusy} onClick={()=>void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,solventExclusions,slopeSensitivity)}>
       {previewBusy?'Integrating…':'Update preview'}
      </button>
      {solventExclusions.length>0&&<button type="button" disabled={previewBusy} onClick={()=>{setSolventExclusions([]);void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,[],slopeSensitivity)}}>
       Clear exclusion
      </button>}
     </div>
    </div>
    <div className="gc-workflow__diagnostics" data-testid="gc-detection-diagnostics">
     <label className="gc-workflow__sensitivity">
      Detection sensitivity (slope)
      <input
       type="number"
       min={0}
       step={0.0001}
       value={slopeSensitivity===null?'':String(slopeSensitivity)}
       disabled={previewBusy}
       onChange={e=>{
        const raw=e.target.value.trim();
        setSlopeSensitivity(raw===''?null:Math.max(0,Number(raw)||0));
       }}
      />
      <span className="gc-workflow__hint" style={{margin:0}}>
       {effectiveSlope===null
        ? 'blank = the engine\'s declared default'
        : `in effect: ${effectiveSlope}`}
      </span>
     </label>
     {previewDiagnostics&&(
      <div className="gc-workflow__diagnostics-body">
       <p className="gc-workflow__hint" style={{margin:0}}>
        <strong>Detection floor: {previewDiagnostics.prominenceFloorPa.toFixed(1)} pA.</strong>{' '}
        It scales from the tallest peak inside the analysed window
        {previewDiagnostics.floors.length>0&&<> (segment max {Math.max(...previewDiagnostics.floors.map(f=>f.segmentMaxPa)).toLocaleString()} pA)</>}
        {' '}— a large solvent peak left inside the window raises the floor for every smaller peak beside it.
       </p>
       {previewDiagnostics.suppressedCount>0&&(
        <div className="gc-workflow__diagnostics-warn" data-testid="gc-suppressed-candidates">
         <strong>{previewDiagnostics.suppressedCount} visible peak(s) fell below that floor and were not tabled:</strong>
         <ul>
          {previewDiagnostics.suppressedCandidates.map(item=>(
           <li key={item.rtMin}>{item.rtMin.toFixed(2)} min · {item.heightPa.toFixed(1)} pA</li>
          ))}
         </ul>
         <span>Exclude the solvent region, or lower the detection sensitivity, and re-run the preview.</span>
        </div>
       )}
       {previewDiagnostics.drift&&previewDiagnostics.drift.length>1&&(
        <details className="gc-workflow__drift" data-testid="gc-drift-readout">
         <summary>Baseline drift by region ({previewDiagnostics.drift.length} bands)</summary>
         <p className="gc-workflow__hint" style={{margin:'4px 0'}}>
          Residual (signal − baseline) per band. A <strong>rising median with a small noise</strong> is baseline drift, not peaks —
          declare a higher minimum peak area for that region instead of lowering it everywhere.
         </p>
         <table className="gc-peak-table" style={{fontSize:'0.75rem'}}>
          <thead><tr><th>Region (min)</th><th>Residual median (pA)</th><th>Local noise (pA)</th></tr></thead>
          <tbody>
           {previewDiagnostics.drift.map(band=>(
            <tr key={band.startMin}>
             <td>{band.startMin.toFixed(1)}–{band.endMin.toFixed(1)}</td>
             <td>{band.medianResidualPa.toFixed(2)}</td>
             <td>{band.noisePa.toFixed(2)}</td>
            </tr>
           ))}
          </tbody>
         </table>
        </details>
       )}
       {previewDiagnostics.skippedInExcludedWindow>0&&(
        <p className="gc-workflow__hint" style={{margin:0}} data-testid="gc-skipped-in-exclusion">
         {previewDiagnostics.skippedInExcludedWindow} candidate peak(s) have their apex inside the excluded window and were skipped entirely.
        </p>
       )}
       {previewDiagnostics.truncatedAtExclusionBoundary>0&&(
        <p className="gc-workflow__hint" style={{margin:0}}>
         {previewDiagnostics.truncatedAtExclusionBoundary} peak(s) were truncated at the exclusion boundary (area stops at the edge).
        </p>
       )}
      </div>
     )}
    </div>
    <ChromatogramCanvas
     timeMin={traceData.timeMin}
     signalPa={traceData.signalPa}
     peaks={previewPeaks}
     selectedPeak={selectedPeak}
     onSelectPeak={setSelectedPeak}
     solventExclusions={solventExclusions}
     onAddSolventExclusion={region=>{
      const next=[region];
      setSolventExclusions(next);
      void runPreview(activeDeviceId,activeDirKey,areaRejectPaS,next,slopeSensitivity);
     }}
     t0Min={traceData.t0Min}
     tEndMin={traceData.tEndMin}
    />
    <PeakTable peaks={previewPeaks} selectedPeak={selectedPeak} onSelectPeak={setSelectedPeak}/>
   </>}
  </div>}

  {/* The standard's DECLARED component library — provenance for the names the
      scientist later saves in the review. Naming and calibration no longer have
      a second home here: the review owns one save. */}
  <section className="gc-workflow__library" data-testid="gc-standard-library">
   <label>
    Standard library (declared components)
    <select value={libraryId} disabled={disabled} onChange={e=>onSelectLibrary(e.target.value)}>
     <option value="">No declared library (name peaks from your own reference material)</option>
     {libraries.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
    </select>
   </label>
   {library&&(
    <p className="gc-workflow__hint" style={{margin:'6px 0 0'}}>
     {library.candidates.length} declared components
     {library.standard?.fractionBasis?` · ${library.standard.fractionBasis}`:''}
     {library.elutionOrderAssumption?` · elution order is a declared assumption (${library.elutionOrderAssumption})`:''}
     {unavailable.length>0?` · not determined: ${unavailable.map(item=>item.label).join(', ')}`:''}
    </p>
   )}
  </section>

  {pickerMode&&<div className="gc-workflow__modal-backdrop" onClick={()=>setPickerMode(null)}>
   <div className="gc-workflow__modal" role="dialog" aria-label={pickerMode==='acquisition'?'Choose standard .D folder':'Choose method'} onClick={event=>event.stopPropagation()}>
    <div className="gc-workflow__modal-head">
     <h3>{pickerMode==='acquisition'?'Choose standard .D folder':'Choose GC method (.M folder)'}</h3>
     <button type="button" onClick={()=>setPickerMode(null)}>Close</button>
    </div>
    {error&&<p role="alert">{error}</p>}

    {pickerMode==='acquisition'&&view.packages.length>0&&<div className="gc-workflow__modal-section">
     <div className="gc-workflow__hint">Already attached to this run:</div>
     <ul className="gc-workflow__files">
      {view.packages.map(record=><li key={record.recordId}><button type="button" className="gc-workflow__file-main" onClick={()=>{setPackageId(record.recordId);setPickerMode(null)}}>📦 {String(record.payload.title??record.recordId)}</button></li>)}
     </ul>
    </div>}

    {pickerMode==='method'&&view.methods.length>0&&<div className="gc-workflow__modal-section">
     <div className="gc-workflow__hint">Saved GC methods:</div>
     <ul className="gc-workflow__files">
      {view.methods.map(record=><li key={record.recordId}><button type="button" className="gc-workflow__file-main" onClick={()=>{setMethodId(record.recordId);setPickerMode(null)}}>🧪 {String(record.payload.name??record.recordId)}</button></li>)}
     </ul>
    </div>}

    <div className="gc-workflow__modal-section">
     <div className="gc-workflow__browser-bar">
      <select aria-label="Storage device" value={deviceId} onChange={event=>{const next=event.target.value;setDeviceId(next);setEntries([]);setPath('')}}>
       <option value="">Storage device…</option>
       {devices.map(device=><option key={device.id} value={device.id}>{device.label}</option>)}
      </select>
      <span className="gc-workflow__file-name">/{path}</span>
      {path&&<button type="button" disabled={browseBusy} onClick={()=>void browse(deviceId,path.split('/').slice(0,-1).join('/'))}>Up</button>}
      <button type="button" disabled={browseBusy||!deviceId} onClick={()=>void browse(deviceId,path)}>{browseBusy?'Loading…':'Refresh'}</button>
     </div>
     {entries.length===0&&!browseBusy&&<p className="gc-workflow__hint">No folders in this directory.</p>}
     {entries.length>0&&<ul className="gc-workflow__files">
      {entries.filter(entry=>{
       if(!entry.isDirectory)return false;
       const lower=entry.name.toLowerCase();
       if(pickerMode==='acquisition')return !lower.endsWith('.m');
       return !lower.endsWith('.d');
      }).map(entry=>{
       const lower=entry.name.toLowerCase();
       const isTarget=pickerMode==='acquisition'?lower.endsWith('.d'):lower.endsWith('.m');
       const choose=()=>{
        if(pickerMode==='acquisition'){setDirectoryKey(entry.path);setPackageId('');setPickerMode(null)}
        else{void selectMethodFolder(entry.path,entry.name)}
       };
       return <li key={entry.path}>
        <button type="button" className="gc-workflow__file-main" disabled={creatingMethod} onClick={()=>{if(isTarget)choose();else void browse(deviceId,entry.path)}}>{isTarget?(pickerMode==='acquisition'?'📦 ':'🧪 '):'📁 '}{entry.name}</button>
        {isTarget&&<button type="button" className="gc-workflow__file-sub gc-workflow__primary" disabled={creatingMethod} onClick={choose}>Select</button>}
       </li>;
      })}
     </ul>}
    </div>
   </div>
  </div>}

  <details className="gc-workflow__optional"><summary>Optional: context note &amp; reference documents{documents.length>0?` (${documents.length} attached)`:''}</summary>
   <label>Experimental context note<textarea aria-label="Experimental context note" value={note} onChange={event=>setNote(event.target.value)} disabled={disabled}/></label>
   {documents.length>0&&<section aria-label="Reference documents"><h3>Reference documents</h3>{documents.map((document,index)=><div key={document.deviceId+document.path} className="gc-workflow__ref"><p>{document.deviceId} · {document.path}</p><label>Document role<select aria-label={'Document role '+document.path} value={document.role} onChange={event=>setDocuments(current=>current.map((item,i)=>i===index?{...item,role:event.target.value}:item))}>{view.policy.sourceDocumentRoles.map(role=><option key={role} value={role}>{role.replace(/-/g,' ')}</option>)}</select></label><button type="button" onClick={()=>setDocuments(current=>current.filter((_,i)=>i!==index))}>Remove</button></div>)}</section>}
  </details>

  <div className="gc-workflow__submit">
   <button type="button" className="gc-workflow__primary" disabled={!canReview} onClick={()=>void review({operation:packageId?'use-gc-package':'attach-gc-package',runId,methodId,...(packageId?{packageId}:{deviceId,directoryKey}),sourceDocuments:documents,...(note?{note}:{})})}>Attach acquisition and continue</button>
   {!canReview&&!disabled&&<span className="gc-workflow__hint">Choose both the standard&rsquo;s .D folder and a method to continue.</span>}
  </div>
 </section>;
}
function GcSourceDetails({measurement}:{measurement?:RecordView}){
 const context=obj(measurement?.payload.gcSourceContext),documents=(context.sourceDocuments??[]) as Array<{role:string;ref:{id:string}}>;
 return <details><summary>Original files and experimental context</summary><p>{String(context.availability??'Context not linked')}. Source acquisition: {String(obj(measurement?.payload.acquisitionPackageRef).id??'')}</p>{context.note&&<p>{String(context.note)}</p>}{documents.map(document=><p key={document.ref.id}>{document.role} · <Link to={'/record/'+document.ref.id}>{document.ref.id}</Link></p>)}{context.actualExecutionRef&&<p>Actual execution: {String(obj(context.actualExecutionRef).id)}</p>}</details>;
}
