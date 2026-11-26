import {useFormProposal,FormProposalField} from '../../shared/ai/FormProposal'
import {GcIntegrationFailure,integrationFailure} from './GcIntegrationFailure'
import {useEffect,useRef,useState} from 'react'
import {gcReviewApi,type GcReviewState,type GcAssignment} from './gcReviewClient'
import {apiClient} from '../../shared/api/client'
import type {OntologyRef} from '../../shared/ref'
import {ParameterForm,collectDefaults} from '../../analysis/ParameterForm'
import {ChromatogramView} from '../../analysis/ChromatogramView'
import type {RenderableArtifact} from '../../analysis/ViewRenderer'
import {RefCombobox} from '../../editor/taptab/RefCombobox'
import {ChromatogramCanvas,type ChromatogramPeak,type SolventExclusion} from './ChromatogramCanvas'
import {CompoundAssignmentPanel,type DraftAssignment,type UnavailableComponent} from './CompoundAssignmentPanel'
import type {GcCompoundClass} from '../../shared/api/client'
import {GcSampleComparison} from './GcSampleComparison'
import {GcGroupEditor,type GcDraftGroup} from './GcGroupEditor'
import './GcIntegrationReview.css'
import {useCreationField} from '../../collections/useCreationField'
import {NativeJourneyMap} from '../../journeys/NativeJourneyMap'
import {GcProposalReview,revealGcProposalBoard} from './GcProposalReview'
import {GcAssignmentChanges,gcAssignmentChanges} from './GcAssignmentChanges'

type Peak=Record<string,unknown>
interface Result {runId:string;signal:RenderableArtifact;peaks:RenderableArtifact;rows:Peak[];columns:Array<{name:string;units?:string}>}
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
export interface GcReviewController {actionId:string;changed:string;review:(intent:Record<string,unknown>)=>Promise<void>;execute:(runId:string)=>Promise<void>;commit?:(intent:Record<string,unknown>)=>Promise<Record<string,unknown>>}
/** The live (pre-integration) trace, so the plot never disappears between the
 *  attachment step and the first successful integration. */
export interface GcLiveTrace {timeMin:number[];signalPa:number[];peaks:ChromatogramPeak[];t0Min:number;tEndMin:number;solventExclusions:SolventExclusion[];onAddSolventExclusion?:(region:SolventExclusion)=>void;areaRejectPaS?:number;comparison?:{deviceId:string;timedEvents:Array<{at_min:number;integration:'on'|'off'}>;areaRejectPaMin?:number}}
/** One peak name collected in the review, not yet saved. */
interface DraftName {sourceRunId?:string;peak:number;compoundRef?:OntologyRef;group?:GcDraftGroup;rtWindowMin:number;measuredRtMin?:number;state?:DraftAssignment['state'];evidence?:string}

export interface GcReviewStatus {runId:string|null;runStatus:string|null;detected:number;named:number;pendingNames:number}
export function GcIntegrationReview({entryId='',measurementId,onClose,onUpdated,controller,fieldScope="gc",liveTrace,libraryId,libraries=[],library=null,unavailable=[],onSelectLibrary,onStatus,samplePreparation=false}:{samplePreparation?:boolean;entryId?:string;measurementId?:string;onClose:()=>void;onUpdated:()=>void;controller?:GcReviewController;fieldScope?:string;liveTrace?:GcLiveTrace;libraryId?:string;libraries?:GcCompoundClass[];library?:GcCompoundClass|null;unavailable?:UnavailableComponent[];onSelectLibrary?:(id:string)=>void;onStatus?:(status:GcReviewStatus)=>void}){
 const formProposal=useFormProposal(),proposalPending=!!formProposal?.active;
 const [data,setData]=useState<GcReviewState|null>(null),[parameters,setParameters]=useCreationField<Record<string,unknown>|null>(controller?fieldScope:undefined,'parameters',null)
 const [result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState('Loading chromatogram review…'),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [selected,setSelected]=useCreationField<string|null>(controller?fieldScope:undefined,'selected',null),[compound,setCompound]=useCreationField<OntologyRef|null>(controller?fieldScope:undefined,'compound',null),[picking,setPicking]=useCreationField(controller?fieldScope:undefined,'picking',false),[windowMin,setWindowMin]=useCreationField<number|null>(controller?fieldScope:undefined,'windowMin',null)
 const [selectedRunId,setSelectedRunId]=useCreationField(controller?fieldScope:undefined,'selectedRunId',''),[identityQuery,setIdentityQuery]=useCreationField(controller?fieldScope:undefined,'identityQuery','')
 const [areaReject,setAreaReject]=useCreationField<{value:number;unit:string}|null>(controller?fieldScope:undefined,'areaReject',null)
 // Names collected in THIS review, saved in ONE accept (never one draft per peak).
 const [draftNames,setDraftNames]=useCreationField<Record<string,DraftName>>(controller?fieldScope:undefined,'draftNames',{})
 const [clearedNames,setClearedNames]=useCreationField<Record<string,boolean>>(controller?fieldScope:undefined,'clearedNames',{})
 const [unassignedReason,setUnassignedReason]=useCreationField(controller?fieldScope:undefined,'unassignedReason','')
 const [savedReceipt,setSavedReceipt]=useState<{names:number;methodRevisionId?:string;finished:boolean}|null>(null)
 const context=measurementId?{measurementId}:{entryId}
 const operationActive=useRef(false),mounted=useRef(true),editor=useRef<HTMLElement>(null),resultRequest=useRef(0)
 const mapContainer=useRef<HTMLElement>(null)
 async function showRun(runId:string,policy:GcReviewState['policy'],restoring=false){
  const request=++resultRequest.current
  const {record}=await apiClient.getAnalysisRun(runId),payload=record.payload
  if(payload.status!=='succeeded')throw new Error(`Integration ${payload.status}. No new peak results are available.`)
  const refs=object(object(payload.outputManifest).artifactRefs)
  async function artifact(name:string){
   const id=object(refs[name]).artifactRecordId;if(typeof id!=='string')throw new Error(`This integration has no ${name} output.`)
   const record=await apiClient.getRecord(id),p=record.payload
   return {id,name:String(p.name),dataKind:String(p.dataKind),...(p.inlineValue!==undefined?{inlineValue:p.inlineValue}:{}),...(p.dataReferenceRef?{dataReferenceRef:p.dataReferenceRef as {id:string}}:{})} as RenderableArtifact
  }
  const [signal,peaks]=await Promise.all([artifact(policy.outputs.signal),artifact(policy.outputs.peaks)])
  const table=object(peaks.inlineValue??await apiClient.getAnalysisArtifactContent(peaks.id!))
  if(!Array.isArray(table.rows))throw new Error('The integration has no measured peak table.')
  if(!mounted.current||request!==resultRequest.current)return
  setParameters(current=>controller&&restoring&&current?current:{...collectDefaults(policy.parameterSchema),...object(payload.parameters)})
  setResult({runId,signal,peaks,rows:table.rows.map(object),columns:Array.isArray(table.columns)?table.columns:[]});if(!restoring){setSelected(null);setCompound(null);setPicking(false);setDraftNames({});setClearedNames({})}
 }
 /**
  * The solvent region and the area reject the scientist declared on the
  * attachment board are the SAME declaration: carry them into the integration
  * parameters instead of silently integrating the solvent front.
  */
 function withDeclaredSettings(params:Record<string,unknown>,policy:GcReviewState['policy']):Record<string,unknown>{
  const next={...params}
  const events=Array.isArray(next.timed_events)?next.timed_events as Array<Record<string,unknown>>:[]
  const declared=liveTrace?.solventExclusions??[]
  if(events.length===0&&declared.length>0){
   next.timed_events=declared
    .flatMap(ex=>[{at_min:ex.startMin,integration:'off'},{at_min:ex.endMin,integration:'on'}])
    .sort((a,b)=>Number(a.at_min)-Number(b.at_min))
  }
  const rejectField=policy.areaRejectField
  if(rejectField&&liveTrace?.areaRejectPaS&&!(Number(next[rejectField])>0)){
   next[rejectField]=Number((liveTrace.areaRejectPaS/60).toFixed(6))
  }
  return next
 }
 async function load(){
  const next=await gcReviewApi.load(entryId,measurementId);if(!mounted.current)return next
  setData(next);setParameters(current=>current??withDeclaredSettings(collectDefaults(next.policy.parameterSchema),next.policy))
  return next
 }
 useEffect(()=>{
  mounted.current=true;let current=true
  void (async()=>{
   try{const next=await gcReviewApi.load(entryId,measurementId);if(!current)return;setData(next);setParameters(current=>controller&&current?current:withDeclaredSettings(collectDefaults(next.policy.parameterSchema),next.policy));if(windowMin===null)setWindowMin(next.policy.assignmentSchema.properties.rtWindowMin.default)
    const prior=controller&&selectedRunId?next.runs.find(run=>run.recordId===selectedRunId):[...next.runs].reverse().find(run=>run.status==='succeeded');if(prior?.status==='succeeded'){await showRun(prior.recordId,next.policy,!!controller);if(selectedRunId!==prior.recordId)setSelectedRunId(prior.recordId)}else setResult(null)
   }catch(e){if(current)setError((e as Error).message)}finally{if(current&&!operationActive.current)setBusy('')}
  })()
  return()=>{current=false;mounted.current=false;resultRequest.current++}
 },[entryId,measurementId,controller?.changed])
 /**
  * The scientist's own click IS the review. It goes through the deterministic
  * compiler (POST /drafts/compile → Ajv + policy + canAccept) and is then
  * accepted in the same gesture: the page does not ask the chat to reopen the
  * same decision as a second card. AI-delivered intents still arrive through
  * the controller and keep their own card.
  */
 async function acceptIntent(intent:Record<string,unknown>){
  if(proposalPending)throw new Error("Accept or reject the proposed form changes before starting another save.");
  if(controller){
   if(controller.commit)return controller.commit(intent)
   await controller.review(intent);return null
  }
  const draft=await gcReviewApi.compile(intent)
  if(!draft.canAccept)throw new Error(draft.diagnostics.map(d=>d.message).join('\n')||'Review the integration settings.')
  if(!mounted.current)return null
  return gcReviewApi.accept(draft)
 }
 /** ONE explicit action: integrate (compile+accept+run). The button says it runs. */
 async function integrate(override:Record<string,unknown>|null=parameters){
  if(!data||!parameters||busy)return
  operationActive.current=true;setBusy('Integrating the attached signal…');setError('');setNotice('')
  try{
   const normalized={...override};if(areaReject&&data.policy.areaRejectField)delete normalized[data.policy.areaRejectField];
   const accepted=await acceptIntent({operation:'integrate-gc',...context,parameters:normalized,...(areaReject?{areaReject}:{})})
   if(!accepted?.analysisRunId)return
   // The deliberate Integrate gesture remains authorized while the board
   // rehydrates its accepted receipt. Its native owner rechecks task/run scope.
   if(controller)await controller.execute(String(accepted.analysisRunId))
   else if(mounted.current)await apiClient.executeAnalysisRun(String(accepted.analysisRunId))
   else return
   if(!mounted.current)return
   const next=await load();await showRun(String(accepted.analysisRunId),next.policy);setNotice('Integration complete. Name the peaks you can support, then save once.');onUpdated()
  }catch(e){if(mounted.current){setError((e as Error).message);await load().catch(()=>{});onUpdated()}}
  finally{operationActive.current=false;if(mounted.current)setBusy('')}
 }
 // What the standard was actually integrated with, read from the run's stored
 // parameters (not from the attachment board, which a reload unmounts).
 const comparisonTimedEvents=(()=>{
  const stored=(parameters as Record<string,unknown>|null)?.timed_events
  const fromRun=Array.isArray(stored)?stored as Array<Record<string,unknown>>:[]
  const fromBoard=liveTrace?.comparison?.timedEvents??[]
  const events=fromRun.length>0
   ?fromRun.map(event=>({at_min:Number(event.at_min),integration:(String(event.integration)==='off'?'off':'on') as 'on'|'off'}))
   :fromBoard
  return events.filter(event=>Number.isFinite(event.at_min))
 })()
 const comparisonAreaRejectPaMin=(()=>{
  const field=data?.policy.areaRejectField
  if(field){const value=Number((parameters as Record<string,unknown>|null)?.[field]);if(Number.isFinite(value)&&value>0)return value}
  return liveTrace?.comparison?.areaRejectPaMin
 })()
 const comparisonDeviceId=String(liveTrace?.comparison?.deviceId??data?.package.payload.storageDeviceId??'')
 // A comparison uses only assignments from its selected measured integration.
 // Other integrations remain in history without being mixed into this result.
 const namedPeaks=(data?.method.payload.analysis?.compound_assignments??[]).filter(assignment=>Number.isFinite(assignment.expected_rt_min)&&assignment.provenance.source_run_ref.id===result?.runId)
 const fields=data?.policy.peakFields
 const peak=selected!==null?result?.rows[Number(selected)]:undefined
 const assignments=data?.method.payload.analysis?.compound_assignments??[]
 function saved(row:Peak):GcAssignment|undefined{return clearedNames[String(row[fields!.id!])]?undefined:assignments.find(a=>a.provenance.source_run_ref.id===result?.runId&&a.provenance.source_peak_label===String(row[fields!.id!]))}
 function currentDraft(label:string):DraftName|undefined{const draft=draftNames[label];return !draft?.sourceRunId||draft.sourceRunId===result?.runId?draft:undefined}
 function draftFor(row:Peak):DraftName|undefined{return currentDraft(String(row[fields!.id!]))}
 function select(index:string|null){
  setSelected(index);const row=index!==null?result?.rows[Number(index)]:undefined
  setCompound(row?draftFor(row)?.compoundRef??saved(row)?.compound_ref??null:null);setPicking(!!row)
  setNotice('');setError('')
  if(row)setWindowMin(saved(row)?.rt_window_min??draftFor(row)?.rtWindowMin??data!.policy.assignmentSchema.properties.rtWindowMin.default)
  if(index!==null)requestAnimationFrame(()=>editor.current?.scrollIntoView?.({block:'nearest'}))
 }
 /** Collect (do not save) the identity for the selected peak. */
 function addName(){
  if(!peak||!compound||!fields)return
  const peakNumber=Number(peak[fields.id!])
  const rt=Number(peak[fields.rt!])
  setClearedNames(current=>{const next={...current};delete next[String(peakNumber)];return next})
  setDraftNames(current=>({...current,[String(peakNumber)]:{sourceRunId:result!.runId,peak:peakNumber,compoundRef:compound,rtWindowMin:Number(windowMin??data!.policy.assignmentSchema.properties.rtWindowMin.default),...(Number.isFinite(rt)?{measuredRtMin:rt}:{})}}))
  setPicking(false);setNotice(`Peak ${peakNumber} will be saved as ${compound.label} when you save this review.`)
 }
 /** Remove a collected name (or clear a saved one in this same save). */
 function clearName(row:Peak){
  const label=String(row[fields!.id!])
  setClearedNames(current=>({...current,[label]:true}))
  setDraftNames(current=>{const next={...current};delete next[label];return next})
  setNotice(`Peak ${label} will be saved with no identity in this review.`)
 }
 const pendingCount=Object.keys(draftNames).length+Object.keys(clearedNames).length
 /** ONE accepted save for every name in this review, plus the completion. */
 async function saveNamesAndFinish(finish=true){
  if(!data||!result||!fields||busy)return
  const collected:Array<Record<string,unknown>>=[]
  for(const row of result.rows){
   const label=String(row[fields.id!])
   const draft=currentDraft(label),existing=saved(row)
   if(draft?.group){
    collected.push({peak:Number(label),group:{id:draft.group.id,basis:draft.group.basis,members:draft.group.members},assignmentState:draft.state==='confirmed'?'verified':'provisional',...(draft.evidence?{evidence:draft.evidence}:{}),rtWindowMin:draft.rtWindowMin})
   }else if(draft?.compoundRef){
    collected.push({peak:Number(label),compoundRef:{...draft.compoundRef,namespace:String(draft.compoundRef.id).split(':')[0]},assignmentState:draft.state==='confirmed'?'verified':'provisional',...(draft.evidence?{evidence:draft.evidence}:{}),...(draft.rtWindowMin>0?{rtWindowMin:draft.rtWindowMin}:{})})
   }else if(existing){
    const group=(existing as GcAssignment&{group?:{id:string;basis:string;members:Array<{compound_ref:OntologyRef;declared_fraction?:number}>}}).group
    const evidence=object(object(existing).reporting_basis_ref).label
    collected.push({peak:Number(label),...(group?{group:{id:group.id,basis:group.basis,members:group.members.map(m=>({compoundRef:m.compound_ref,...(m.declared_fraction!==undefined?{declaredFraction:m.declared_fraction}:{})}))}}:{compoundRef:existing.compound_ref}),assignmentState:existing.assignment_state==='verified'?'verified':'provisional',...(evidence?{evidence}:{}),...(existing.rt_window_min>0?{rtWindowMin:existing.rt_window_min}:{})})
   }
  }
  if(collected.length===0&&Object.keys(clearedNames).length===0){setError('Assign or clear at least one peak before saving this review.');return}
  operationActive.current=true;setBusy(finish?'Saving the named peaks and finishing the standard…':'Saving the name changes…');setError('');setNotice('')
  try{
   const accepted=await acceptIntent({
    operation:'identify-gc-standard',
    ...context,
    methodId:data.method.recordId,
    analysisRunId:result.runId,
    ...(libraryId?{libraryId}:{}),
    ...(collected.length?{assignments:collected}:{}),
    ...(Object.keys(clearedNames).length?{unassignedPeaks:Object.keys(clearedNames).map(Number)}:{}),
    ...(finish?{complete:{...(unassignedReason.trim()?{unassignedReason:unassignedReason.trim()}:{})}}:{}),
   })
   if(accepted&&mounted.current){
    const receipt=accepted as Record<string,unknown>
    // The native acceptance already cleared its durable fields. Rewriting
    // them here races the accepted snapshot and needlessly edits a saved review.
    if(!controller){setDraftNames({});setClearedNames({})}
    await load()
    setSavedReceipt({names:collected.length,...(receipt.methodRevisionId?{methodRevisionId:String(receipt.methodRevisionId)}:{}),finished:Boolean(receipt.completion)})
    setNotice(receipt.completion?'Named peaks saved and the standard is marked reviewed.':'Named peaks saved.')
    onUpdated()
   }

  }catch(e){if(mounted.current)setError((e as Error).message)}finally{operationActive.current=false;if(mounted.current)setBusy('')}
 }
 // The measured peaks, in the shape the matching table uses.
 const measuredPeaks:ChromatogramPeak[]=(result?.rows??[]).map(row=>{
  const rt=Number(row[fields?.rt??'rt_min']??0)
  return {peak:Number(row[fields?.id??'peak']??0),rtMin:rt,startMin:Number(row.start_min??rt),endMin:Number(row.end_min??rt),heightPa:row[fields?.height??'height_pa']===undefined?null:Number(row[fields?.height??'height_pa']),areaPaMin:row[fields?.area??'area_pa_min']===undefined?null:Number(row[fields?.area??'area_pa_min']),areaPaS:null,areaPercent:null,widthMin:null,symmetry:null,saturated:Boolean(row[fields?.saturated??'saturated']),flags:Array.isArray(row[fields?.flags??'flags'])?(row[fields?.flags??'flags'] as string[]):[]}
 })
 // The matching table's draft list IS the collected name set: changing a row
 // here changes what the single save will write.
 const panelAssignments:DraftAssignment[]=measuredPeaks.flatMap(peak=>{
  const savedName=saved(result!.rows.find(row=>Number(row[fields!.id!])===peak.peak)!)
  const draft=currentDraft(String(peak.peak))
  const savedGroup=(savedName as GcAssignment&{group?:{id:string;basis:GcDraftGroup['basis'];members:Array<{compound_ref:OntologyRef;declared_fraction?:number}>}}|undefined)?.group
  const group=draft?.group??(savedGroup?{...savedGroup,label:savedName!.label,members:savedGroup.members.map(m=>({compoundRef:m.compound_ref,...(m.declared_fraction!==undefined?{declaredFraction:m.declared_fraction}:{})}))}:undefined)
  if(group)return [{peak:peak.peak,compoundId:group.id,label:group.label,state:draft?.state??(savedName?.assignment_state==='verified'?'confirmed':'suggested'),evidence:draft?.evidence??String(object(object(savedName).reporting_basis_ref).label??'Scientist-declared co-eluting group'),rtWindowMin:draft?.rtWindowMin??savedName?.rt_window_min??.15}]
  const ref=draft?.compoundRef??savedName?.compound_ref
  if(!ref)return []
  return [{peak:peak.peak,compoundId:ref.id,label:ref.label,state:draft?.state??(savedName?.assignment_state==='verified'?'confirmed':'suggested'),evidence:draft?.evidence??String(object(object(savedName).reporting_basis_ref).label??(draft?'Selected identity':'Saved in this method')),rtWindowMin:draft?.rtWindowMin??savedName?.rt_window_min??0.15}]
 })
 const applyPanelAssignments=(next:DraftAssignment[])=>{
  if(next.length===0){setCompound(null);setPicking(false);setNotice('All assignments for this integration are cleared in the working review. Save name changes to persist them.')}
  const byPeak=new Map(next.map(item=>[item.peak,item]))
  const affected=new Set([...Object.keys(clearedNames),...assignments.filter(item=>item.provenance.source_run_ref.id===result?.runId).map(item=>item.provenance.source_peak_label),...panelAssignments.map(item=>String(item.peak))])
  setClearedNames(Object.fromEntries([...affected].filter(label=>!byPeak.has(Number(label))||byPeak.get(Number(label))?.state==='unidentified').map(label=>[label,true])))
  setDraftNames(()=>{
   const rebuilt:Record<string,DraftName>={}
   for(const peak of measuredPeaks){
    const item=byPeak.get(peak.peak)
    if(!item||item.state==='unidentified')continue
    const prior=currentDraft(String(peak.peak)),stored=assignments.find(a=>a.provenance.source_run_ref.id===result?.runId&&a.provenance.source_peak_label===String(peak.peak)),savedGroup=(stored as GcAssignment&{group?:{id:string;basis:GcDraftGroup['basis'];members:Array<{compound_ref:OntologyRef;declared_fraction?:number}>}}|undefined)?.group
    const group=prior?.group??(savedGroup?{...savedGroup,label:stored!.label,members:savedGroup.members.map(m=>({compoundRef:m.compound_ref,...(m.declared_fraction!==undefined?{declaredFraction:m.declared_fraction}:{})}))}:undefined)
    if(group?.id===item.compoundId){rebuilt[String(peak.peak)]={...(result?{sourceRunId:result.runId}:{}),peak:peak.peak,group,state:item.state,evidence:item.evidence,rtWindowMin:item.rtWindowMin};continue}
    rebuilt[String(peak.peak)]={...(result?{sourceRunId:result.runId}:{}),peak:peak.peak,compoundRef:{kind:'ontology',id:item.compoundId,namespace:String(item.compoundId).split(':')[0]!,label:item.label},state:item.state,evidence:item.evidence,rtWindowMin:item.rtWindowMin>0?item.rtWindowMin:0.15,...(Number.isFinite(peak.rtMin)?{measuredRtMin:peak.rtMin}:{})}
   }
   return rebuilt
  })
 }
 useEffect(()=>{
  if(!onStatus)return
  const latest=result?.runId??[...(data?.runs??[])].reverse()[0]?.recordId??null
  const latestRun=(data?.runs??[]).find(run=>run.recordId===latest)??null
  const namedForRun=result?assignments.filter(a=>a.provenance.source_run_ref.id===result.runId).length:0
  onStatus({runId:latest,runStatus:latestRun?.status??(result?'succeeded':null),detected:result?.rows.length??0,named:namedForRun,pendingNames:Object.keys(draftNames).length})
 },[onStatus,result,data?.runs,data?.method,assignments,draftNames])

 const displayRows=result?.rows.map(row=>({...row,displayLabel:`${row[fields?.id??'']} ${draftFor(row)?.group?.label??draftFor(row)?.compoundRef?.label??saved(row)?.label??''}`}))??[]
 return <section ref={mapContainer} className="gc-review" aria-label="GC chromatogram review">
  <GcProposalReview parameters={parameters??{}} parameterSchema={data?.policy.parameterSchema??{}} fieldScope={fieldScope} areaRejectField={data?.policy.areaRejectField} areaReject={areaReject} assignmentChanges={gcAssignmentChanges({saved:assignments,drafts:draftNames,cleared:clearedNames,runId:result?.runId})} onEdit={()=>{
   revealGcProposalBoard(mapContainer.current?.querySelector<HTMLElement>(formProposal?.operation==='integrate-gc'?'[data-journey-board="gc-integrate"]':'[data-journey-board="gc-identify"]')??null,mapContainer.current)
  }}/>
  {!samplePreparation&&<NativeJourneyMap definition="gc-review" context={{...context,...(selectedRunId?{selectedRunId}: {})}} revision={JSON.stringify(data?.runs)+':'+JSON.stringify(data?.method.payload.analysis?.compound_assignments)} pendingChanges={pendingCount}/>}

  <header><div><h3>{data?.entry.payload.sampleName??'Chromatogram review'}</h3><p>{data?.package.payload.title}</p></div>
   <div className="gc-review__header-actions">
    {!samplePreparation&&namedPeaks.length>0&&<a href="#gc-sample-comparison" className="gc-review__jump" data-testid="gc-compare-jump">Single-sample preview →</a>}
    <button type="button" onClick={onClose}>Close review</button>
   </div>
  </header>
  {error&&(error.includes('SPLIT_OUTSIDE_PEAK')||error.includes('analysis script exited')?<GcIntegrationFailure error={error} onAdjust={()=>{const board=mapContainer.current?.querySelector<HTMLDetailsElement>('[data-journey-board="gc-integrate"]');if(board){board.open=true;board.scrollIntoView?.({block:'start'});board.focus()}}} {...(Array.isArray(parameters?.manual_splits)&&integrationFailure(error).times.length?{onRemove:()=>{const refused=integrationFailure(error).times,next={...parameters,manual_splits:(parameters!.manual_splits as Array<{at_min:number}>).filter(s=>!refused.includes(s.at_min))};setParameters(next);void integrate(next)}}:{})} {...([...data?.runs??[]].reverse().find(r=>r.status==='succeeded')?{onPrevious:()=>{const previous=[...data!.runs].reverse().find(r=>r.status==='succeeded')!;setSelectedRunId(previous.recordId);setError('');void showRun(previous.recordId,data!.policy)}}:{})}/>:<p role="alert">{error}</p>)}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">{busy}</p>}
  {/* The plot is NEVER hidden behind the settings: before the first successful
      integration the live preview trace is shown; after it, the measured one. */}
  {!result&&liveTrace&&liveTrace.timeMin.length>0&&<div className="gc-review__live">
   <p className="gc-review__hint">{liveTrace.onAddSolventExclusion?'Live preview — not yet integrated.':'Live preview — not yet integrated. The solvent region was declared at the attachment step; close this review to change it.'}</p>
   <ChromatogramCanvas timeMin={liveTrace.timeMin} signalPa={liveTrace.signalPa} peaks={liveTrace.peaks} selectedPeak={null} onSelectPeak={()=>{}} solventExclusions={liveTrace.solventExclusions} {...(liveTrace.onAddSolventExclusion?{onAddSolventExclusion:liveTrace.onAddSolventExclusion}:{})} t0Min={liveTrace.t0Min} tEndMin={liveTrace.tEndMin}/>
  </div>}
  {data&&parameters&&<>
   <p>Integration is uncalibrated. Saved identities retain their reviewed states; they do not establish calibrated quantities.</p>
   {(()=>{const events=Array.isArray((parameters as Record<string,unknown>).timed_events)?(parameters as Record<string,unknown>).timed_events as Array<Record<string,unknown>>:[];const offs=events.filter(e=>e.integration==='off');return offs.length===0?<p className="gc-review__warn" data-testid="gc-no-solvent-carried">No solvent region is excluded in this integration — the solvent front will be integrated.</p>:<p className="gc-review__hint" data-testid="gc-solvent-carried">Solvent exclusions carried into this integration: {offs.map(e=>String(e.at_min)).join(', ')} min.</p>})()}
   <details data-journey-board="gc-integrate" tabIndex={-1}><summary>Integration settings</summary><p>{data.policy.methodNotes}</p>{data.policy.areaUnits&&data.policy.areaRejectField&&<FormProposalField path={fieldScope+".areaReject"} value={areaReject}><fieldset><legend>Area reject threshold</legend><label>Value<input aria-label="Area reject value" type="number" min="0" value={areaReject?.value??Number(parameters[data.policy.areaRejectField]??0)} onChange={event=>setAreaReject({value:Number(event.target.value),unit:areaReject?.unit??'pA*min'})}/></label><label>Unit<select aria-label="Area reject unit" value={areaReject?.unit??'pA*min'} onChange={event=>setAreaReject({value:areaReject?.value??Number(parameters[data.policy.areaRejectField!]??0),unit:event.target.value})}>{Object.keys(data.policy.areaUnits).map(unit=><option key={unit}>{unit}</option>)}</select></label><p>Changing the unit declares how this value is interpreted. Old saved thresholds remain pA*min.</p></fieldset></FormProposalField>}<ParameterForm schema={{...data.policy.parameterSchema,...(data.policy.areaRejectField?{properties:Object.fromEntries(Object.entries(object(data.policy.parameterSchema.properties)).filter(([key])=>key!==data.policy.areaRejectField))}:{})}} value={parameters} onChange={setParameters} disabled={!!busy||!!formProposal?.saving} testIdPrefix="gc-params" proposalPath={fieldScope+".parameters"}/></details>
   {!result&&!busy&&(
    <p className="gc-review__hint" data-testid="gc-integration-state">
     {(()=>{const latest=[...data.runs].reverse()[0];if(!latest)return 'No integration has been run for this acquisition yet. Integrate it to get measured peaks, then match and save them.';return `Latest integration ${latest.recordId} — ${latest.status}. ${latest.status==='failed'?'It produced no peak table; run it again or check the integration settings.':latest.status==='queued'?'Accepting the settings queued it; it has not run yet.':''}`})()}
    </p>
   )}
   {!proposalPending&&<button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void integrate()}>{controller?(samplePreparation?(result?'Re-integrate sample — runs the peak integrator':'Integrate sample — runs the peak integrator'):(result?'Re-integrate this standard — runs the peak integrator':'Integrate this standard — runs the peak integrator')):(result?'Re-integrate trace — runs the peak integrator':'Integrate trace — runs the peak integrator')}</button>}
   {controller&&data.runs.find(run=>run.recordId===selectedRunId)?.status==='queued'&&<button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>{setBusy('Running the reviewed integration…');setError('');void controller.execute(selectedRunId).then(()=>load()).then(next=>showRun(selectedRunId,next.policy,true)).then(()=>onUpdated()).catch(cause=>setError((cause as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}>Resume queued integration</button>}
   {data.runs.length>0&&<label>Saved integrations<select aria-label="Saved integrations" value={selectedRunId||result?.runId||''} disabled={!!busy||!!formProposal?.saving} onChange={event=>{const id=event.target.value;if(!id)return;setSelectedRunId(id);if(data.runs.find(run=>run.recordId===id)?.status!=='succeeded'){setResult(null);return}setBusy('Loading saved integration…');setError('');void showRun(id,data.policy).catch(e=>setError((e as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}><option value="">Choose an integration…</option>{data.runs.map((run,index)=><option key={run.recordId} value={run.recordId}>{index+1}. {run.title} · {run.status}</option>)}</select></label>}
  </>}
  {result&&fields&&<>
   <p>{result.rows.length} detected peaks · {assignments.filter(a=>a.provenance.source_run_ref.id===result.runId).length} saved names · {pendingCount} name(s) pending in this review</p>
   <ChromatogramView artifact={result.signal} markerArtifact={{...result.peaks,inlineValue:{rows:displayRows}}} bindings={{markerRtField:fields.rt,markerLabelField:'displayLabel',markerSaturatedField:fields.saturated,markerFlagsField:fields.flags}} selectedPeakId={selected} onSelectPeak={select} showMarkerTable={false}/>
   {!samplePreparation&&<>
   <div data-journey-board="gc-identify" tabIndex={-1}><CompoundAssignmentPanel
    library={library}
    libraries={libraries}
    onSelectLibrary={id=>onSelectLibrary?.(id)}
    peaks={measuredPeaks}
    selectedPeak={peak?Number(peak[fields.id!]):null}
    onSelectPeak={peakNumber=>{
     if(peakNumber===null){setSelected(null);return}
     const index=result.rows.findIndex(row=>Number(row[fields.id!])===peakNumber)
     if(index>=0)select(String(index))
    }}
    proposalPath={fieldScope}
    previousNames={Object.fromEntries(assignments.filter(item=>item.provenance.source_run_ref.id===result.runId).map(item=>[item.provenance.source_peak_label,item.label]))}
    assignments={panelAssignments}
    onAssignmentsChange={applyPanelAssignments}
    unavailable={unavailable}
    disabled={!!busy||!!formProposal?.saving}
   /></div>
   {peak&&<section ref={editor} className="gc-review__identity" aria-label="Selected peak identity"><h4>Peak {String(peak[fields.id!])} · {String(peak[fields.rt!])} min</h4>
    <p>{compound?`${compound.label} · ${compound.id}`:'Choose the identity supported by your reference material.'}</p>
    {picking&&<RefCombobox value={identityQuery} onQueryChange={setIdentityQuery} refKind="material" suggestionPlan={data?.policy.identitySearch} onCancel={()=>setPicking(false)} onSelect={(value,_source,term)=>{const id=term?.oboId??value;setCompound({kind:'ontology',id,namespace:id.split(':')[0]!,label:term?.label??value,...(term?.iri?{uri:term.iri}:{})});setPicking(false)}}/>}
    <label>Retention matching window (min)<input type="number" step="any" min="0" value={windowMin??''} disabled={!!busy||!!formProposal?.saving} onChange={event=>setWindowMin(Number(event.target.value))}/></label>
    <button type="button" disabled={!!busy||!compound} onClick={addName}>Add this name to the review</button>
    <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>clearName(peak)}>Leave this peak unnamed</button>
    <GcGroupEditor library={library} peak={Number(peak[fields.id!])} disabled={!!busy||!!formProposal?.saving} onAdd={group=>{const id=Number(peak[fields.id!]);setDraftNames(current=>({...current,[id]:{sourceRunId:result.runId,peak:id,group,state:'suggested',rtWindowMin:Number(windowMin??.15),measuredRtMin:Number(peak[fields.rt!])}}));setClearedNames(current=>{const next={...current};delete next[String(id)];return next});setNotice('Group staged for review; save explicitly.')}}/>

   </section>}
   </>}
   {samplePreparation&&<p>Sample peak names are optional. Select the successful integration through a saved collection revision before using its measured peaks in the matrix.</p>}
   <div className="gc-review__table"><table><thead><tr>{data?.policy.peakColumns.map(column=><th key={column.field}>{column.label}{result.columns.find(c=>c.name===column.field)?.units?` (${result.columns.find(c=>c.name===column.field)!.units})`:''}</th>)}<th>Reviewed identity</th></tr></thead><tbody>{result.rows.map((row,index)=>{const draft=draftFor(row);return <tr key={index} className={selected===String(index)?'is-selected':''}>{data?.policy.peakColumns.map((column,i)=><td key={column.field}>{i===0?<button type="button" aria-label={`Select peak ${row[fields.id!]}`} onClick={()=>select(String(index))}>{String(row[column.field]??'—')}</button>:Array.isArray(row[column.field])?(row[column.field] as unknown[]).join(', '):String(row[column.field]??'—')}</td>)}<td>{draft?`${draft.group?.label??draft.compoundRef?.label??'Unassigned'} (not saved)`:(saved(row)?.label??'Unassigned')}</td></tr>})}</tbody></table></div>
   {savedReceipt&&pendingCount===0&&(
    <section className="gc-review__receipt" aria-label="Saved review" data-testid="gc-save-receipt">
     <strong>Saved.</strong>{' '}
     {savedReceipt.names} named peak(s){savedReceipt.finished?' · standard marked reviewed':''}
     {savedReceipt.methodRevisionId?` · method revision ${savedReceipt.methodRevisionId}`:''}.
    </section>
   )}
   {!samplePreparation&&<section className="gc-review__finish" aria-label="Save this standard review">
    {!proposalPending&&pendingCount>0&&<GcAssignmentChanges changes={gcAssignmentChanges({saved:assignments,drafts:draftNames,cleared:clearedNames,runId:result?.runId})}/>}
    <label>Unassigned peaks explanation<input aria-label="Unassigned peaks explanation" value={unassignedReason} disabled={!!busy||!!formProposal?.saving} placeholder="Which peaks remain unassigned, and why" onChange={event=>setUnassignedReason(event.target.value)}/></label>
    <button type="button" disabled={!!busy||proposalPending||!!formProposal?.saving} onClick={()=>void saveNamesAndFinish(false)}>Save name changes</button>
    <button type="button" disabled={!!busy||proposalPending} onClick={()=>void saveNamesAndFinish()}>Save names &amp; finish standard — one save</button>
   </section>}
  </>}
  {/* The next board of the journey is ALWAYS reachable once the standard has
      named peaks — it is derived from recorded state, not from a save receipt
      that a reload would forget. */}
  {!samplePreparation&&namedPeaks.length>0&&comparisonDeviceId?(
   <div data-journey-board="gc-compare" tabIndex={-1}><GcSampleComparison
    deviceId={comparisonDeviceId}
    {...(data?.package.payload.storageDeviceId&&data.package.payload.directoryKey?{standardAcquisition:{deviceId:String(data.package.payload.storageDeviceId),directoryKey:String(data.package.payload.directoryKey)}}:{})}
    timedEvents={comparisonTimedEvents}
    {...(comparisonAreaRejectPaMin!==undefined?{areaRejectPaMin:comparisonAreaRejectPaMin}:{})}
    assignments={namedPeaks.filter(a=>!!a.compound_ref)}
    {...(library?{library}:{})}
    disabled={!!busy||!!formProposal?.saving}
   /></div>
  ):null}
 </section>
}
