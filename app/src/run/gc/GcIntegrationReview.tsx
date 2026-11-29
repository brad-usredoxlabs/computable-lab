import {useFormProposal,FormProposalField} from '../../shared/ai/FormProposal'
import {GcIntegrationFailure,integrationFailure} from './GcIntegrationFailure'
import {useEffect,useMemo,useRef,useState} from 'react'
import {gcReviewApi,type GcReviewState,type GcAssignment} from './gcReviewClient'
import {apiClient} from '../../shared/api/client'
import type {OntologyRef} from '../../shared/ref'
import {ParameterForm,collectDefaults} from '../../analysis/ParameterForm'
import {ChromatogramView} from '../../analysis/ChromatogramView'
import {parseTraceValue} from '../../analysis/traceModel'
import type {RenderableArtifact} from '../../analysis/ViewRenderer'
import {RefCombobox} from '../../editor/taptab/RefCombobox'
import {ChromatogramCanvas,type ChromatogramPeak,type SolventExclusion} from './ChromatogramCanvas'
import {CompoundAssignmentPanel,type DraftAssignment,type UnavailableComponent} from './CompoundAssignmentPanel'
import type {GcCompoundClass} from '../../shared/api/client'
import {GcSampleComparison} from './GcSampleComparison'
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
interface DraftGroupMember {compoundRef:OntologyRef;declaredFraction?:number}
interface DraftGroup {id:string;basis:'unresolved'|'declared-fraction';members:DraftGroupMember[];label:string}
interface DraftName {sourceRunId?:string;peak:number;compoundRef?:OntologyRef;group?:DraftGroup;rtWindowMin:number;measuredRtMin?:number;state?:DraftAssignment['state'];evidence?:string;carried?:boolean}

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
 async function showRun(runId:string,policy:GcReviewState['policy'],restoring=false):Promise<Peak[]|null>{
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
  if(!mounted.current||request!==resultRequest.current)return null
  setParameters(current=>controller&&restoring&&current?current:{...collectDefaults(policy.parameterSchema),...object(payload.parameters)})
  const rows=table.rows.map(object)
  setResult({runId,signal,peaks,rows,columns:Array.isArray(table.columns)?table.columns:[]})
  if(!restoring){setSelected(null);setCompound(null);setPicking(false);setDraftNames({});setClearedNames({})}
  return rows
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
 async function integrate(override?:Record<string,unknown>){
  const effective=override??parameters
  if(!data||!effective||busy)return
  operationActive.current=true;setBusy('Integrating the attached signal…');setError('');setNotice('')
  try{
   const normalized={...effective};if(areaReject&&data.policy.areaRejectField)delete normalized[data.policy.areaRejectField];
   // Captured BEFORE the new run replaces the current one.
   const previousRunId=result?.runId??null
   const previousAssignments=data?.method.payload.analysis?.compound_assignments??[]
   const previousCount=result?.rows.length??0
   const accepted=await acceptIntent({operation:'integrate-gc',...context,parameters:normalized,...(areaReject?{areaReject}:{})})
   if(!accepted?.analysisRunId)return
   // The deliberate Integrate gesture remains authorized while the board
   // rehydrates its accepted receipt. Its native owner rechecks task/run scope.
   if(controller)await controller.execute(String(accepted.analysisRunId))
   else if(mounted.current)await apiClient.executeAnalysisRun(String(accepted.analysisRunId))
   else return
   if(!mounted.current)return
   const next=await load()
   const rows=await showRun(String(accepted.analysisRunId),next.policy)
   // Names SURVIVE a re-integration: matched onto the new peaks by measured RT,
   // carried as unsaved drafts so nothing is silently dropped or re-saved.
   const carried=previousRunId&&previousRunId!==String(accepted.analysisRunId)&&rows
    ?carryNamesFrom(previousRunId,previousAssignments,rows,next.policy,0.2)
    :0
   const splits=(normalized as Record<string,unknown>).manual_splits
   const splitRequested=Array.isArray(splits)&&splits.length>0
   if(splitRequested&&rows&&previousCount>0&&rows.length===previousCount){
    setNotice(`The declared split did not land inside a detected peak window, so the peak count is unchanged (${rows.length}). Choose a time inside a peak.`)
   }else if(carried>0){
    setNotice(`Re-integrated. ${carried} saved name(s) were matched onto the new peaks by retention time — review them, then save.`)
   }else{
    setNotice('Integration complete. Name the peaks you can support, then save once.')
   }
   onUpdated()
  }catch(e){if(mounted.current){setError((e as Error).message);await load().catch(()=>{});onUpdated()}}
  finally{operationActive.current=false;if(mounted.current)setBusy('')}
 }
 // Declared timed events (solvent windows AND regional settings).
 const timedEvents = useMemo<Array<Record<string,unknown>>>(()=>{
  const raw=(parameters as Record<string,unknown>|null)?.timed_events
  return Array.isArray(raw)?(raw as Array<Record<string,unknown>>):[]
 },[parameters])
 const writeTimedEvents = async (next:Array<Record<string,unknown>>) => {
  const params={...(parameters??{}),timed_events:next}
  setParameters(params)
  await integrate(params)
 }
 const addTimedEvent = async () => {
  const last=timedEvents.length?Number(timedEvents[timedEvents.length-1]!.at_min):0
  await writeTimedEvents([...timedEvents,{at_min:Number((last+5).toFixed(3)),integration:'on'}].sort((a,b)=>Number(a.at_min)-Number(b.at_min)))
 }
 // Editing a row stages the change (no engine run): running is an explicit act.
 const updateTimedEvent = (index:number,patch:Record<string,unknown>) => {
  const next=timedEvents.map((event,position)=>position===index?{...event,...patch}:event).sort((a,b)=>Number(a.at_min)-Number(b.at_min))
  setParameters({...(parameters??{}),timed_events:next})
 }
 const applyTimedEvents = async () => { await writeTimedEvents(timedEvents) }
 const removeTimedEvent = async (index:number) => {
  await writeTimedEvents(timedEvents.filter((_,position)=>position!==index))
 }

 // What the standard was actually integrated with, read from the run's stored
 // parameters (not from the attachment board, which a reload unmounts).
 const comparisonTimedEvents=(()=>{
  const stored=(parameters as Record<string,unknown>|null)?.timed_events
  const fromRun=Array.isArray(stored)?stored as Array<Record<string,unknown>>:[]
  const fromBoard=liveTrace?.comparison?.timedEvents??[]
  const events=fromRun.length>0
   ?fromRun.map(event=>({
     at_min:Number(event.at_min),
     integration:(String(event.integration)==='off'?'off':'on') as 'on'|'off',
     // Regional overrides travel WITH the event: the sample is compared under
     // the same declared regime as the standard, not with a stripped copy.
     ...(event.slope_sensitivity!==undefined?{slope_sensitivity:Number(event.slope_sensitivity)}:{}),
     ...(event.peak_width_s!==undefined?{peak_width_s:Number(event.peak_width_s)}:{}),
     ...(event.area_reject_pa_min!==undefined?{area_reject_pa_min:Number(event.area_reject_pa_min)}:{}),
     ...(event.height_reject_pa!==undefined?{height_reject_pa:Number(event.height_reject_pa)}:{}),
    }))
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
 // Names recorded on the method (ANY integration) — what the edit table shows.
 const recordedNames=(data?.method.payload.analysis?.compound_assignments??[]).filter(assignment=>Number.isFinite(assignment.expected_rt_min))
 // The comparison only mixes assignments from the integration it compares.
 const namedPeaks=(data?.method.payload.analysis?.compound_assignments??[]).filter(assignment=>Number.isFinite(assignment.expected_rt_min)&&assignment.provenance.source_run_ref.id===result?.runId)
 const fields=data?.policy.peakFields
 // The names table must be re-openable after a save — and even when the run's
 // artifact could not be re-loaded. Fall back to the recorded assignments.
 const editingRows=useMemo<Peak[]>(()=>{
  if(result?.rows?.length)return result.rows
  if(!fields)return []
  return recordedNames.map(assignment=>({
   [fields.id!]:Number(assignment.provenance.source_peak_label),
   [fields.rt!]:assignment.expected_rt_min,
   [fields.saturated!]:false,
   [fields.flags!]:[],
  }))
 },[result?.rows,fields,namedPeaks])
 const [showNames,setShowNames]=useState(true)
 // Group editor: one measured peak, several declared compounds.
 const [groupMembers,setGroupMembers]=useState<string[]>([])
 const [groupBasis,setGroupBasis]=useState<'unresolved'|'declared-fraction'>('unresolved')
 const [groupFractions,setGroupFractions]=useState<Record<string,string>>({})
 const [groupOpen,setGroupOpen]=useState(false)
 const peak=selected!==null?editingRows[Number(selected)]:undefined
 const assignments=data?.method.payload.analysis?.compound_assignments??[]
 function saved(row:Peak):GcAssignment|undefined{
  const label=String(row[fields!.id!])
  if(clearedNames[label])return undefined
  return assignments.find(a=>a.provenance.source_peak_label===label&&(result?a.provenance.source_run_ref.id===result.runId:true))
 }
 function currentDraft(label:string):DraftName|undefined{const draft=draftNames[label];return !draft?.sourceRunId||draft.sourceRunId===result?.runId?draft:undefined}
 function draftFor(row:Peak):DraftName|undefined{return currentDraft(String(row[fields!.id!]))}
 function select(index:string|null){
  setSelected(index);const row=index!==null?editingRows[Number(index)]:undefined
  setCompound(row?draftFor(row)?.compoundRef??saved(row)?.compound_ref??null:null);setPicking(!!row)
  setNotice('');setError('')
  if(row)setWindowMin(saved(row)?.rt_window_min??draftFor(row)?.rtWindowMin??data!.policy.assignmentSchema.properties.rtWindowMin.default)
  if(index!==null)requestAnimationFrame(()=>editor.current?.scrollIntoView?.({block:'nearest'}))
 }
 /**
  * A re-integration (split, threshold change, solvent change) produces a NEW run
  * with new peak identities. The scientist's names are matched onto the new
  * peaks by MEASURED RT — they are carried as unsaved drafts, never silently
  * dropped and never silently re-saved.
  */
 function carryNamesFrom(previousRunId:string,previousAssignments:GcAssignment[],rows:Peak[],policy:GcReviewState['policy'],windowMin:number){
  const f=policy.peakFields
  const carried:Record<string,DraftName>={}
  for(const assignment of previousAssignments){
   if(assignment.provenance.source_run_ref.id!==previousRunId)continue
   const target=rows
    .map(row=>({row,delta:Math.abs(Number(row[f.rt!])-assignment.expected_rt_min)}))
    .filter(entry=>Number.isFinite(entry.delta)&&entry.delta<=windowMin)
    .sort((a,b)=>a.delta-b.delta)[0]
   if(!target)continue
   const peakNumber=Number(target.row[f.id!])
   if(!Number.isFinite(peakNumber))continue
   carried[String(peakNumber)]=assignment.group
    ?{peak:peakNumber,group:{id:assignment.group.id,basis:assignment.group.basis,label:assignment.label,members:assignment.group.members.map(member=>({compoundRef:member.compound_ref,...(member.declared_fraction!==undefined?{declaredFraction:member.declared_fraction}:{})}))},rtWindowMin:assignment.rt_window_min>0?assignment.rt_window_min:0.15,measuredRtMin:Number(target.row[f.rt!]),carried:true}
    :{peak:peakNumber,...(assignment.compound_ref?{compoundRef:assignment.compound_ref}:{}),rtWindowMin:assignment.rt_window_min>0?assignment.rt_window_min:0.15,measuredRtMin:Number(target.row[f.rt!]),carried:true}
  }
  setDraftNames(carried)
  return Object.keys(carried).length
 }
 /** Collect (do not save) the identity for the selected peak. */
 function addName(){
  if(!peak||!compound||!fields)return
  const peakNumber=Number(peak[fields.id!])
  const rt=Number(peak[fields.rt!])
  setClearedNames(current=>{const next={...current};delete next[String(peakNumber)];return next})
  setDraftNames(current=>({...current,[String(peakNumber)]:{...(result?{sourceRunId:result.runId}:{}),peak:peakNumber,compoundRef:compound,rtWindowMin:Number(windowMin??data!.policy.assignmentSchema.properties.rtWindowMin.default),...(Number.isFinite(rt)?{measuredRtMin:rt}:{})}}))
  setPicking(false);setNotice(`Peak ${peakNumber} will be saved as ${compound.label} when you save this review.`)
 }
 /** Declare the selected peak as a co-eluting GROUP (several compounds, one RT). */
 function addGroup(){
  if(!peak||!fields)return
  const candidates=(library?.candidates??[]).filter(candidate=>groupMembers.includes(candidate.compoundId))
  if(candidates.length<2){setError('Choose at least two declared components for a co-eluting group.');return}
  const members=candidates.map(candidate=>{
   const raw=groupFractions[candidate.compoundId]
   const fraction=groupBasis==='declared-fraction'&&raw!==undefined&&raw!==''?Number(raw):undefined
   return {compoundRef:{kind:'ontology' as const,id:candidate.compoundId,namespace:String(candidate.compoundId).split(':')[0]!,label:candidate.name},...(fraction!==undefined?{declaredFraction:fraction}:{})}
  })
  if(groupBasis==='declared-fraction'){
   if(members.some(member=>member.declaredFraction===undefined||!(member.declaredFraction>0))){setError('Every group member needs a declared fraction between 0 and 1.');return}
   const total=members.reduce((sum,member)=>sum+(member.declaredFraction??0),0)
   if(Math.abs(total-1)>1e-6){setError(`Declared fractions must sum to 1 (currently ${total.toFixed(3)}).`);return}
  }
  const label=`${candidates.map(candidate=>candidate.structuralNomenclature??candidate.name).join(' + ')} (co-eluting)`
  const groupId=`GRP-${candidates.map(candidate=>candidate.compoundId).sort().join('|')}-${Number(peak[fields.id!])}`
  const peakNumber=Number(peak[fields.id!])
  const rt=Number(peak[fields.rt!])
  setClearedNames(current=>{const next={...current};delete next[String(peakNumber)];return next})
  setDraftNames(current=>({...current,[String(peakNumber)]:{peak:peakNumber,group:{id:groupId,basis:groupBasis,members,label},rtWindowMin:Number(windowMin??0.15),...(Number.isFinite(rt)?{measuredRtMin:rt}:{})}}))
  setGroupOpen(false);setGroupMembers([]);setGroupFractions({})
  setNotice(`Peak ${peakNumber} will be saved as a co-eluting group of ${members.length} compounds (${groupBasis}).`)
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
  if(!data||!fields||busy)return
  const collected:Array<Record<string,unknown>>=[]
  for(const row of editingRows){
   const label=String(row[fields.id!])
   const draft=currentDraft(label),existing=saved(row)
   if(draft?.group){
    // A declared co-eluting GROUP rides the same save: one measured peak,
    // several compounds, the basis stated, nothing apportioned unless declared.
    collected.push({
     peak:Number(label),
     group:{id:draft.group.id,basis:draft.group.basis,members:draft.group.members.map(member=>({compoundRef:{kind:'ontology',id:member.compoundRef.id,namespace:String(member.compoundRef.id).split(':')[0],label:member.compoundRef.label,...(member.compoundRef.uri?{uri:member.compoundRef.uri}:{})},...(member.declaredFraction!==undefined?{declaredFraction:member.declaredFraction}:{})}))},
     assignmentState:draft.state==='confirmed'?'verified':'provisional',
     ...(Number.isFinite(draft.measuredRtMin)?{measuredRtMin:draft.measuredRtMin}:{}),
     ...(draft.rtWindowMin>0?{rtWindowMin:draft.rtWindowMin}:{}),
    })
   }else if(draft?.compoundRef){
    if(String(draft.compoundRef.id).startsWith('GRP-')){
     const declared=groupById(String(draft.compoundRef.id))
     if(!declared){setError(`Peak ${label} references group ${String(draft.compoundRef.id)} which is no longer declared — re-declare the group.`);return}
     collected.push({
      peak:Number(label),
      group:{id:declared.id,basis:declared.basis,members:declared.members.map(member=>({compoundRef:{kind:'ontology',id:member.compoundRef.id,namespace:String(member.compoundRef.id).split(':')[0],label:member.compoundRef.label,...(member.compoundRef.uri?{uri:member.compoundRef.uri}:{})},...(member.declaredFraction!==undefined?{declaredFraction:member.declaredFraction}:{})}))},
      assignmentState:draft.state==='confirmed'?'verified':'provisional',
      ...(Number.isFinite(draft.measuredRtMin)?{measuredRtMin:draft.measuredRtMin}:{}),
      ...(draft.rtWindowMin>0?{rtWindowMin:draft.rtWindowMin}:{}),
     })
     continue
    }
    collected.push({peak:Number(label),compoundRef:{kind:'ontology',id:draft.compoundRef.id,namespace:String(draft.compoundRef.id).split(':')[0],label:draft.compoundRef.label,...(draft.compoundRef!.uri?{uri:draft.compoundRef!.uri}:{})},assignmentState:draft.state==='confirmed'?'verified':'provisional',...(draft.evidence?{evidence:draft.evidence}:{}),...(Number.isFinite(draft.measuredRtMin)?{measuredRtMin:draft.measuredRtMin}:{}),...(draft.rtWindowMin>0?{rtWindowMin:draft.rtWindowMin}:{})})
   }else if(existing?.group){
    collected.push({
     peak:Number(label),
     group:{id:existing.group.id,basis:existing.group.basis,members:existing.group.members.map(member=>({compoundRef:{kind:'ontology',id:member.compound_ref.id,namespace:String(member.compound_ref.id).split(':')[0],label:member.compound_ref.label,...(member.compound_ref.uri?{uri:member.compound_ref.uri}:{})},...(member.declared_fraction!==undefined?{declaredFraction:member.declared_fraction}:{})}))},
     assignmentState:existing.assignment_state==='verified'?'verified':'provisional',
     measuredRtMin:existing.expected_rt_min,
     ...(existing.rt_window_min>0?{rtWindowMin:existing.rt_window_min}:{}),
    })
   }else if(existing){
    collected.push({peak:Number(label),compoundRef:{kind:'ontology',id:existing.compound_ref!.id,namespace:String(existing.compound_ref!.id).split(':')[0],label:existing.compound_ref!.label,...(existing.compound_ref!.uri?{uri:existing.compound_ref!.uri}:{})},assignmentState:existing.assignment_state==='verified'?'verified':'provisional',measuredRtMin:existing.expected_rt_min,...(existing.rt_window_min>0?{rtWindowMin:existing.rt_window_min}:{})})
   }
  }
  if(collected.length===0&&Object.keys(clearedNames).length===0){setError('Assign or clear at least one peak before saving this review.');return}
  operationActive.current=true;setBusy(finish?'Saving the named peaks and finishing the standard…':'Saving the name changes…');setError('');setNotice('')
  try{
   const accepted=await acceptIntent({
    operation:'identify-gc-standard',
    ...context,
    methodId:data.method.recordId,
    ...(result?.runId?{analysisRunId:result.runId}:{}),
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
    setNotice(receipt.completion?'Named peaks saved and the standard is marked reviewed.':'Name changes saved.')
    onUpdated()
   }

  }catch(e){if(mounted.current)setError((e as Error).message)}finally{operationActive.current=false;if(mounted.current)setBusy('')}
 }
 // The measured peaks, in the shape the matching table uses.
 // The matching table lists the rows the review can edit: the measured rows when
 // a run is loaded, otherwise the recorded assignments (a reload-safe view).
 const measuredPeaks:ChromatogramPeak[]=editingRows.map(row=>{
  const rt=Number(row[fields?.rt??'rt_min']??0)
  const num=(value:unknown)=>value===undefined||value===null?null:Number(value)
  // The artifact's area is pA*min; ChemStation (and this board) also speaks pA*s.
  const areaPaMin=num(row[fields?.area??'area_pa_min'])
  return {
   peak:Number(row[fields?.id??'peak']??0),
   rtMin:rt,
   startMin:num(row.start_min)??rt,
   endMin:num(row.end_min)??rt,
   heightPa:num(row[fields?.height??'height_pa']),
   areaPaMin,
   areaPaS:areaPaMin===null?null:areaPaMin*60,
   areaPercent:num(row.area_percent),
   widthMin:num(row.width_min),
   symmetry:num(row.symmetry),
   saturated:Boolean(row[fields?.saturated??'saturated']),
   flags:Array.isArray(row[fields?.flags??'flags'])?(row[fields?.flags??'flags'] as string[]):[],
  }
 })
 // The matching table's draft list IS the collected name set: changing a row
 // here changes what the single save will write.
 const panelAssignments:DraftAssignment[]=measuredPeaks.flatMap(peak=>{
  const savedName=saved(editingRows.find(row=>Number(row[fields!.id!])===peak.peak)??{})
  const draft=currentDraft(String(peak.peak))
  const state=draft?.state??(savedName?.assignment_state==='verified'?'confirmed':'suggested')
  // A declared co-eluting GROUP is ONE row: one measured peak, one RT, its members stated.
  if(draft?.group)return [{peak:peak.peak,compoundId:draft.group.id,label:draft.group.label,state:draft.state??'suggested',evidence:draft.evidence??`Co-eluting group · ${draft.group.basis}`,rtWindowMin:draft.rtWindowMin}]
  if(savedName?.group)return [{peak:peak.peak,compoundId:savedName.group.id,label:savedName.label,state:savedName.assignment_state==='verified'?'confirmed':'suggested',evidence:String(object((savedName as unknown as Record<string,unknown>).reporting_basis_ref).label??`Co-eluting group · ${savedName.group.basis}`),rtWindowMin:savedName.rt_window_min??0.15}]
  const ref=draft?.compoundRef??savedName?.compound_ref
  if(!ref)return []
  return [{peak:peak.peak,compoundId:ref.id,label:ref.label,state,evidence:draft?.evidence??(draft?'Selected identity':'Saved in this method'),rtWindowMin:draft?.rtWindowMin??savedName?.rt_window_min??0.15}]
 })
 /** Find a group declaration by id, whether it is staged or already saved. */
 const groupById=(id:string):DraftGroup|undefined=>{
  for(const draft of Object.values(draftNames)){
   if(draft.group?.id===id)return draft.group
  }
  for(const savedAssignment of assignments){
   if(savedAssignment.group?.id!==id)continue
   return {id:savedAssignment.group.id,basis:savedAssignment.group.basis,label:savedAssignment.label,members:savedAssignment.group.members.map(member=>({compoundRef:member.compound_ref,...(member.declared_fraction!==undefined?{declaredFraction:member.declared_fraction}:{})}))}
  }
  return undefined
 }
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
    // A declared GROUP must survive a table edit. The row's identity value IS
    // the group id; converting that into a compound ref would invent a
    // namespace ("GRP-...") and silently destroy the declaration.
    if(item.compoundId.startsWith('GRP-')){
     const declared=groupById(item.compoundId)
     if(declared){
      rebuilt[String(peak.peak)]={...(draftNames[String(peak.peak)]??{peak:peak.peak}),group:declared,state:item.state,evidence:item.evidence,rtWindowMin:item.rtWindowMin>0?item.rtWindowMin:0.15,...(Number.isFinite(peak.rtMin)?{measuredRtMin:peak.rtMin}:{})}
     }
     // An unresolvable group id is DROPPED here; the save reports it clearly.
     continue
    }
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

 // ---- Manual splits (conjoined peaks) ----
 const manualSplits = useMemo<number[]>(()=>{
  const raw=(parameters as Record<string,unknown>|null)?.manual_splits
  return Array.isArray(raw)?raw.map(entry=>Number((entry as Record<string,unknown>).at_min)).filter(value=>Number.isFinite(value)):[]
 },[parameters])
 // The trace bytes may live in storage (dref-backed artifact), not inline.
 const [fetchedSignal,setFetchedSignal]=useState<unknown>(undefined)
 const [signalError,setSignalError]=useState('')
 useEffect(()=>{
  const artifact=result?.signal
  if(!artifact||artifact.inlineValue!==undefined){setFetchedSignal(undefined);setSignalError('');return}
  let on=true
  apiClient.getAnalysisArtifactContent(artifact.id!)
   .then(value=>{if(on)setFetchedSignal(value)})
   .catch(cause=>{if(on)setSignalError((cause as Error).message)})
  return()=>{on=false}
 },[result?.signal?.id,result?.signal?.inlineValue])
 const traceArrays=useMemo(()=>{
  const value=result?.signal.inlineValue??fetchedSignal
  if(value===undefined)return null
  const parsed=parseTraceValue(value)
  return parsed.ok?{axis:parsed.trace.axis,values:parsed.trace.values}:null
 },[result?.signal?.inlineValue,fetchedSignal])
 /**
  * The deepest INTERNAL valley of the selected peak: a local minimum strictly
  * between the window's start and end (a conjoined peak has one; a clean
  * unimodal peak does not). Returns null when there is nothing to split, so the
  * board never proposes a boundary the engine must refuse.
  */
 const suggestedSplit = useMemo<number | null>(()=>{
  if(!traceArrays||!peak||!result||!fields)return null
  const startMin=Number(peak.start_min ?? NaN)
  const endMin=Number(peak.end_min ?? NaN)
  const apex=Number(peak[fields.rt!])
  const lo=Number.isFinite(startMin)?startMin:apex-0.15
  const hi=Number.isFinite(endMin)?endMin:apex+0.15
  let bestIndex=-1,bestValue=Infinity
  for(let i=0;i<traceArrays.axis.length;i++){
   const t=traceArrays.axis[i]!
   if(t<=lo||t>=hi)continue
   // Strictly inside the window and not the apex sample itself.
   if(Math.abs(t-apex)<1e-9)continue
   // A valley is a local minimum (both neighbours higher).
   const prev=traceArrays.values[i-1]
   const next=traceArrays.values[i+1]
   if(prev===undefined||next===undefined)continue
   if(!(traceArrays.values[i]!<=prev&&traceArrays.values[i]!<=next))continue
   if(traceArrays.values[i]!<bestValue){bestValue=traceArrays.values[i]!;bestIndex=i}
  }
  return bestIndex>=0?Number(traceArrays.axis[bestIndex]!.toFixed(3)):null
 },[traceArrays,peak,result?.rows,fields])
 const applySplit = async (atMin: number) => {
  if(!data||busy)return
  // Pre-flight the split against the engine itself (cheap, no records): a
  // boundary outside every peak window is refused HERE, before any run.
  try{
   const probe=await apiClient.previewGcIntegration({
    deviceId:comparisonDeviceId,
    directoryKey:String(data.package.payload.directoryKey??''),
    solventExclusions:comparisonTimedEvents.filter(event=>event.integration==='off').map(event=>{const on=comparisonTimedEvents.find(other=>other.integration==='on'&&other.at_min>event.at_min);return {startMin:event.at_min,endMin:on?.at_min??event.at_min}}),
    ...(comparisonAreaRejectPaMin!==undefined?{areaRejectPaMin:comparisonAreaRejectPaMin}:{}),
    manualSplits:[{atMin}],
   })
   if(!probe.success){
    setError(`The engine refuses this split at ${atMin.toFixed(3)} min: ${String((probe as {error?:string}).error??'it falls outside every detected peak')}`)
    return
   }
  }catch(cause){
   setError((cause as Error).message)
   return
  }
  const startMin=Number(peak?.start_min ?? NaN)
  const endMin=Number(peak?.end_min ?? NaN)
  if(Number.isFinite(startMin)&&Number.isFinite(endMin)&&(atMin<=startMin||atMin>=endMin)){
   setError(`A split must fall inside the peak's measured window (${startMin.toFixed(3)}–${endMin.toFixed(3)} min). ${atMin.toFixed(3)} min is outside it — this peak is unimodal, or you meant a different peak.`)
   return
  }
  const next=[...manualSplits,Number(atMin.toFixed(3))].sort((a,b)=>a-b)
  const params={...(parameters??{}),manual_splits:next.map(value=>({at_min:value}))}
  setParameters(params)
  // setParameters is async: the integration MUST receive this parameter set
  // directly, or the split would silently never reach the engine.
  await integrate(params)
 }
 const removeSplit = async (atMin: number) => {
  if(!data||busy)return
  const next=manualSplits.filter(value=>value!==atMin)
  const params={...(parameters??{}),manual_splits:next.map(value=>({at_min:value}))}
  setParameters(params)
  await integrate(params)
 }
 const displayRows=result?.rows.map(row=>({...row,displayLabel:`${row[fields?.id??'']} ${draftFor(row)?.group?.label??draftFor(row)?.compoundRef?.label??saved(row)?.label??''}`}))??[]
 return <section ref={mapContainer} className="gc-review" aria-label="GC chromatogram review">
  <GcProposalReview parameters={parameters??{}} parameterSchema={data?.policy.parameterSchema??{}} fieldScope={fieldScope} areaRejectField={data?.policy.areaRejectField} areaReject={areaReject} assignmentChanges={gcAssignmentChanges({saved:assignments,drafts:draftNames,cleared:clearedNames,runId:result?.runId})} onEdit={()=>{
   revealGcProposalBoard(mapContainer.current?.querySelector<HTMLElement>(formProposal?.operation==='integrate-gc'?'[data-journey-board="gc-integrate"]':'[data-journey-board="gc-identify"]')??null,mapContainer.current)
  }}/>
  {!samplePreparation&&<NativeJourneyMap definition="gc-review" context={{...context,...(selectedRunId?{selectedRunId}: {})}} revision={JSON.stringify(data?.runs)+':'+JSON.stringify(data?.method.payload.analysis?.compound_assignments)} pendingChanges={pendingCount}/>}

  <header><div><h3>{data?.entry.payload.sampleName??'Chromatogram review'}</h3><p>{data?.package.payload.title}</p></div>
   <div className="gc-review__header-actions">
    {!samplePreparation&&recordedNames.length>0&&(
     <button type="button" className="gc-review__jump" data-testid="gc-edit-names" onClick={()=>{
      setShowNames(true)
      requestAnimationFrame(()=>{
       const board=mapContainer.current?.querySelector<HTMLElement>('[data-journey-board="gc-identify"]')
       board?.scrollIntoView?.({block:'start',behavior:'smooth'});board?.focus({preventScroll:true})
      })
     }}>Edit assigned names ({recordedNames.length})</button>
    )}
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
   <details className="gc-review__regional" data-testid="gc-regional-settings">
    <summary>Regional settings (per-window threshold &amp; width)</summary>
    <p className="gc-review__hint" style={{margin:'4px 0'}}>
     A long run drifts and broadens. Each declared event applies its settings FROM that time until the next event,
     so a later region can use a larger minimum area and a wider expected peak width. Blank = the run-level value.
    </p>
    <table className="gc-peak-table" style={{fontSize:'0.78rem'}}>
     <thead><tr><th>At (min)</th><th>Integration</th><th>Sensitivity</th><th>Peak width (s)</th><th>Min area (pA·min)</th><th /></tr></thead>
     <tbody>
      {timedEvents.map((event,index)=>(
       <tr key={index} data-testid={`gc-regional-row-${index}`}>
        <td><input type="number" step="any" min={0} defaultValue={Number(event.at_min)} style={{maxWidth:'6rem'}} onBlur={change=>updateTimedEvent(index,{at_min:Number((change.target as HTMLInputElement).value)})}/></td>
        <td>
         <select aria-label={`Integration at row ${index}`} value={String(event.integration)} onChange={change=>updateTimedEvent(index,{integration:change.target.value})}>
          <option value="on">on</option>
          <option value="off">off</option>
         </select>
        </td>
        <td><input aria-label={`Sensitivity at row ${index}`} type="number" step="0.0001" min={0} max={1} defaultValue={event.slope_sensitivity===undefined?'':Number(event.slope_sensitivity)} style={{maxWidth:'6rem'}} onBlur={change=>{const raw=(change.target as HTMLInputElement).value;updateTimedEvent(index,{slope_sensitivity:raw===''?undefined:Number(raw)})}}/></td>
        <td><input aria-label={`Peak width at row ${index}`} type="number" step="1" min={0} defaultValue={event.peak_width_s===undefined?'':Number(event.peak_width_s)} style={{maxWidth:'6rem'}} onBlur={change=>{const raw=(change.target as HTMLInputElement).value;updateTimedEvent(index,{peak_width_s:raw===''?undefined:Number(raw)})}}/></td>
        <td><input aria-label={`Minimum area at row ${index}`} type="number" step="0.01" min={0} defaultValue={event.area_reject_pa_min===undefined?'':Number(event.area_reject_pa_min)} style={{maxWidth:'7rem'}} onBlur={change=>{const raw=(change.target as HTMLInputElement).value;updateTimedEvent(index,{area_reject_pa_min:raw===''?undefined:Number(raw)})}}/></td>
        <td><button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void removeTimedEvent(index)}>Remove</button></td>
       </tr>
      ))}
     </tbody>
    </table>
    <div className="gc-review__regional-actions">
     <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void addTimedEvent()}>Add region setting</button>
     <button type="button" className="gc-workflow__primary" disabled={!!busy||!!formProposal?.saving} onClick={()=>void applyTimedEvents()}>Apply regional settings &amp; re-integrate</button>
    </div>
   </details>
   <details data-journey-board="gc-integrate" tabIndex={-1}><summary>Integration settings</summary><p>{data.policy.methodNotes}</p>{data.policy.areaUnits&&data.policy.areaRejectField&&<FormProposalField path={fieldScope+".areaReject"} value={areaReject}><fieldset><legend>Area reject threshold</legend><label>Value<input aria-label="Area reject value" type="number" min="0" value={areaReject?.value??Number(parameters[data.policy.areaRejectField]??0)} onChange={event=>setAreaReject({value:Number(event.target.value),unit:areaReject?.unit??'pA*min'})}/></label><label>Unit<select aria-label="Area reject unit" value={areaReject?.unit??'pA*min'} onChange={event=>setAreaReject({value:areaReject?.value??Number(parameters[data.policy.areaRejectField!]??0),unit:event.target.value})}>{Object.keys(data.policy.areaUnits).map(unit=><option key={unit}>{unit}</option>)}</select></label><p>Changing the unit declares how this value is interpreted. Old saved thresholds remain pA*min.</p></fieldset></FormProposalField>}<ParameterForm schema={{...data.policy.parameterSchema,...(data.policy.areaRejectField?{properties:Object.fromEntries(Object.entries(object(data.policy.parameterSchema.properties)).filter(([key])=>key!==data.policy.areaRejectField))}:{})}} value={parameters} onChange={setParameters} disabled={!!busy||!!formProposal?.saving} testIdPrefix="gc-params" proposalPath={fieldScope+".parameters"}/></details>
   {manualSplits.length>0&&(
    <div className="gc-review__split-summary" data-testid="gc-declared-splits">
     <strong>Declared peak splits:</strong>{' '}
     {manualSplits.map(value=><span key={value} className="gc-review__split-chip">{value.toFixed(3)} min
      <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void removeSplit(value)}>Remove</button></span>)}
     <button type="button" className="gc-review__split-clear" disabled={!!busy||!!formProposal?.saving} onClick={()=>{const params={...(parameters??{}),manual_splits:[]};setParameters(params);void integrate(params)}}>
      Clear all splits &amp; re-integrate
     </button>
    </div>
   )}
   {!result&&!busy&&(
    <p className="gc-review__hint" data-testid="gc-integration-state">
     {(()=>{const latest=[...data.runs].reverse()[0];if(!latest)return 'No integration has been run for this acquisition yet. Integrate it to get measured peaks, then match and save them.';return `Latest integration ${latest.recordId} — ${latest.status}. ${latest.status==='failed'?'It produced no peak table; run it again or check the integration settings.':latest.status==='queued'?'Accepting the settings queued it; it has not run yet.':''}`})()}
    </p>
   )}
   {!proposalPending&&<button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void integrate()}>{controller?(samplePreparation?(result?'Re-integrate sample — runs the peak integrator':'Integrate sample — runs the peak integrator'):(result?'Re-integrate this standard — runs the peak integrator':'Integrate this standard — runs the peak integrator')):(result?'Re-integrate trace — runs the peak integrator':'Integrate trace — runs the peak integrator')}</button>}
   {controller&&data.runs.find(run=>run.recordId===selectedRunId)?.status==='queued'&&<button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>{setBusy('Running the reviewed integration…');setError('');void controller.execute(selectedRunId).then(()=>load()).then(next=>showRun(selectedRunId,next.policy,true)).then(()=>onUpdated()).catch(cause=>setError((cause as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}>Resume queued integration</button>}
   {data.runs.length>0&&<label>Saved integrations<select aria-label="Saved integrations" value={selectedRunId||result?.runId||''} disabled={!!busy||!!formProposal?.saving} onChange={event=>{const id=event.target.value;if(!id)return;setSelectedRunId(id);if(data.runs.find(run=>run.recordId===id)?.status!=='succeeded'){setResult(null);return}setBusy('Loading saved integration…');setError('');void showRun(id,data.policy).catch(e=>setError((e as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}><option value="">Choose an integration…</option>{data.runs.map((run,index)=><option key={run.recordId} value={run.recordId}>{index+1}. {run.title} · {run.status}</option>)}</select></label>}
  </>}
  {(result||recordedNames.length>0)&&fields&&<>
   {samplePreparation&&<p>Sample peak names are optional. Select the successful integration through a saved collection revision before using its measured peaks in the matrix.</p>}
   {result&&<ChromatogramView artifact={result.signal} markerArtifact={{...result.peaks,inlineValue:{columns:result.columns,rows:displayRows}}} bindings={{markerRtField:fields.rt,markerLabelField:'displayLabel',markerSaturatedField:fields.saturated,markerFlagsField:fields.flags}} selectedPeakId={selected} onSelectPeak={select} showMarkerTable={false} excludeRegions={comparisonTimedEvents.filter((event)=>event.integration==='off').map((event)=>{const on=comparisonTimedEvents.find((other)=>other.integration==='on'&&other.at_min>event.at_min);return {startMin:event.at_min,endMin:on?.at_min??event.at_min}})}/>}
   {!samplePreparation&&<div data-journey-board="gc-identify" tabIndex={-1}>
    <div className="gc-review__names-bar" data-testid="gc-names-bar">
     <p style={{margin:0}}>{editingRows.length} peaks · {recordedNames.length} saved names · {pendingCount} change(s) pending</p>
     <button type="button" data-testid="gc-toggle-names" onClick={()=>setShowNames(value=>!value)}>
      {showNames?'Hide names table':'Edit assigned names'}
     </button>
    </div>
   {!samplePreparation&&showNames&&<CompoundAssignmentPanel
    library={library}
    libraries={libraries}
    onSelectLibrary={id=>onSelectLibrary?.(id)}
    peaks={measuredPeaks}
    selectedPeak={peak?Number(peak[fields.id!]):null}
    onSelectPeak={peakNumber=>{
     if(peakNumber===null){setSelected(null);return}
     const index=editingRows.findIndex(row=>Number(row[fields.id!])===peakNumber)
     if(index>=0)select(String(index))
    }}
    proposalPath={fieldScope}
    previousNames={Object.fromEntries(assignments.filter(item=>item.provenance.source_run_ref.id===result?.runId).map(item=>[item.provenance.source_peak_label,item.label]))}
    assignments={panelAssignments}
    onAssignmentsChange={applyPanelAssignments}
    notes={Object.fromEntries(Object.entries(draftNames).map(([label,draft])=>[Number(label),draft.carried?'carried — not saved':'not saved']))}
    unavailable={unavailable}
    disabled={!!busy||!!formProposal?.saving}
   />}
   </div>}
   {!samplePreparation&&peak&&<section ref={editor} className="gc-review__identity" aria-label="Selected peak identity"><h4>Peak {String(peak[fields.id!])} · {Number(peak[fields.rt!]).toFixed(3)} min</h4>
    <p>{compound?`${compound.label} · ${compound.id}`:'Choose the identity supported by your reference material.'}</p>
    {picking&&<RefCombobox value={identityQuery} onQueryChange={setIdentityQuery} refKind="material" suggestionPlan={data?.policy.identitySearch} onCancel={()=>setPicking(false)} onSelect={(value,_source,term)=>{const id=term?.oboId??value;setCompound({kind:'ontology',id,namespace:id.split(':')[0]!,label:term?.label??value,...(term?.iri?{uri:term.iri}:{})});setPicking(false)}}/>}
    <label>Retention matching window (min)<input type="number" step="any" min="0" value={windowMin??''} disabled={!!busy||!!formProposal?.saving} onChange={event=>setWindowMin(Number(event.target.value))}/></label>
    <p className="gc-review__hint" style={{margin:'0 0 8px'}}>
     How close a sample peak must elute to this standard peak to be accepted as the same component. It is stored with the assignment.
    </p>
    <button type="button" disabled={!!busy||!compound} onClick={addName}>Add this name to the review</button>
    <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>clearName(peak)}>Leave this peak unnamed</button>
    <div className="gc-review__group" data-testid="gc-group-editor">
     <h5>More than one compound under this peak?</h5>
     <p className="gc-review__hint" style={{margin:'0 0 6px'}}>
      Declare a co-eluting GROUP: the peak stays ONE measured peak with ONE retention time, and the group records
      which compounds it contains. A declared ratio belongs to this standard; sample comparisons use the combined measured area and leave member amounts undetermined.
     </p>
     {!groupOpen
      ? <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>setGroupOpen(true)}>Declare a co-eluting group…</button>
      : <>
         <fieldset className="gc-review__group-members">
          <legend>Members (from the declared library)</legend>
          {(library?.candidates??[]).map(candidate=>(
           <label key={candidate.compoundId} className="gc-review__group-member">
            <input
             type="checkbox"
             checked={groupMembers.includes(candidate.compoundId)}
             disabled={!!busy||!!formProposal?.saving}
             onChange={event=>setGroupMembers(current=>event.target.checked?[...current,candidate.compoundId]:current.filter(id=>id!==candidate.compoundId))}
            />
            <span>{candidate.name}</span>
           </label>
          ))}
          {!library&&<p className="gc-workflow__hint" style={{margin:0}}>Choose a declared library above to list its components.</p>}
         </fieldset>
         <label>
          Allocation basis
          <select value={groupBasis} disabled={!!busy||!!formProposal?.saving} onChange={event=>setGroupBasis(event.target.value as 'unresolved'|'declared-fraction')}>
           <option value="unresolved">unresolved — no per-compound amounts</option>
           <option value="declared-fraction">declared fraction — standard declaration only</option>
          </select>
         </label>
         {groupBasis==='declared-fraction'&&groupMembers.map(compoundId=>(
          <label key={compoundId}>
           {library?.candidates.find(candidate=>candidate.compoundId===compoundId)?.name ?? compoundId} fraction
           <input type="number" min={0} max={1} step="0.01" value={groupFractions[compoundId]??''} disabled={!!busy||!!formProposal?.saving} onChange={event=>setGroupFractions(current=>({...current,[compoundId]:event.target.value}))}/>
          </label>
         ))}
         <div className="gc-review__group-actions">
          <button type="button" className="gc-workflow__primary" disabled={!!busy||groupMembers.length<2} onClick={addGroup}>Add group to the review</button>
          <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>{setGroupOpen(false);setGroupMembers([]);setGroupFractions({})}}>Cancel</button>
         </div>
        </>}
    </div>
    <div className="gc-review__split" data-testid="gc-split-controls">
     <h5>Conjoined peak? Split it at a declared boundary</h5>
     {(()=>{const startMin=Number(peak.start_min ?? NaN);const endMin=Number(peak.end_min ?? NaN);return Number.isFinite(startMin)&&Number.isFinite(endMin)?<p className="gc-review__hint" style={{margin:'0 0 4px'}} data-testid="gc-split-window">Measured window: <strong>{startMin.toFixed(3)}–{endMin.toFixed(3)} min</strong>. A split must fall inside it.</p>:null})()}
     <p className="gc-review__hint" style={{margin:'0 0 6px'}}>
      A split is a DECLARED boundary inside this peak's window. The window is re-measured as two peaks over the same
      baseline, so their areas add up to the original area — nothing is invented, nothing is discarded.
     </p>
     <div className="gc-review__split-actions">
      <button
       type="button"
       title={traceArrays?(suggestedSplit!==null?'Split this peak at its deepest internal valley':'This peak has no internal valley — its measured window holds a single maximum'):'Waiting for the trace bytes to load…'}
       disabled={!!busy||!traceArrays||suggestedSplit===null}
       onClick={()=>{
        if(suggestedSplit===null){setNotice('No valley was found between this peak and its neighbours — type a split time instead.');return}
        void applySplit(suggestedSplit)
       }}
      >
       {suggestedSplit!==null?`Split at the valley (${suggestedSplit.toFixed(3)} min)`:'No internal valley to split'}
      </button>
      <label style={{margin:0}}>
       or at (min)
       <input
        type="number"
        step="any"
        min={0}
        defaultValue=""
        disabled={!!busy||!!formProposal?.saving}
        placeholder="e.g. 29.144"
        onKeyDown={event=>{if(event.key==='Enter'){const value=Number((event.target as HTMLInputElement).value);if(Number.isFinite(value)&&value>0)void applySplit(value)}}}
       />
      </label>
     </div>
     {!traceArrays&&!signalError&&<p className="gc-review__hint" style={{margin:'6px 0 0'}}>Loading the measured trace…</p>}
     {signalError&&<p role="alert">Could not load the measured trace: {signalError}</p>}
     {manualSplits.length>0&&(
      <ul className="gc-review__split-list">
       {manualSplits.map(value=>(
        <li key={value}>
         Declared split at <strong>{value.toFixed(3)} min</strong>
         <button type="button" disabled={!!busy||!!formProposal?.saving} onClick={()=>void removeSplit(value)}>Remove</button>
        </li>
       ))}
      </ul>
     )}
    </div>
    <p className="gc-review__hint" style={{margin:'8px 0 0'}}>
     Neither button writes anything: <em>Add</em> stages this identity for the single save, and <em>Leave unnamed</em> records the peak as intentionally unassigned in that same save.
    </p>
   </section>}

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
    <div className="gc-review__finish-actions">
     {/* Editing is a first-class action: save the changes WITHOUT re-finishing. */}
     <button type="button" data-testid="gc-save-name-changes" disabled={!!busy||proposalPending||!!formProposal?.saving} onClick={()=>void saveNamesAndFinish(false)}>Save name changes</button>
     <button type="button" className="gc-workflow__primary" disabled={!!busy||proposalPending||!!formProposal?.saving} onClick={()=>void saveNamesAndFinish(true)}>{savedReceipt?.finished?'Save & re-finish review':'Save names & finish standard — one save'}</button>
    </div>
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
