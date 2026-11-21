import {useEffect,useRef,useState} from 'react'
import {gcReviewApi,type GcReviewState,type GcAssignment} from './gcReviewClient'
import {apiClient} from '../../shared/api/client'
import type {OntologyRef} from '../../shared/ref'
import {ParameterForm,collectDefaults} from '../../analysis/ParameterForm'
import {ChromatogramView} from '../../analysis/ChromatogramView'
import type {RenderableArtifact} from '../../analysis/ViewRenderer'
import {RefCombobox} from '../../editor/taptab/RefCombobox'
import './GcIntegrationReview.css'
import {useCreationField} from '../../collections/useCreationField'

type Peak=Record<string,unknown>
interface Result {runId:string;signal:RenderableArtifact;peaks:RenderableArtifact;rows:Peak[];columns:Array<{name:string;units?:string}>}
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
export interface GcReviewController {actionId:string;changed:string;review:(intent:Record<string,unknown>)=>Promise<void>;execute:(runId:string)=>Promise<void>}
export function GcIntegrationReview({entryId='',measurementId,onClose,onUpdated,controller,fieldScope="gc"}:{entryId?:string;measurementId?:string;onClose:()=>void;onUpdated:()=>void;controller?:GcReviewController;fieldScope?:string}){
 const [data,setData]=useState<GcReviewState|null>(null),[parameters,setParameters]=useCreationField<Record<string,unknown>|null>(controller?fieldScope:undefined,'parameters',null)
 const [result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState('Loading chromatogram review…'),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const [selected,setSelected]=useCreationField<string|null>(controller?fieldScope:undefined,'selected',null),[compound,setCompound]=useCreationField<OntologyRef|null>(controller?fieldScope:undefined,'compound',null),[picking,setPicking]=useCreationField(controller?fieldScope:undefined,'picking',false),[windowMin,setWindowMin]=useCreationField<number|null>(controller?fieldScope:undefined,'windowMin',null)
 const [selectedRunId,setSelectedRunId]=useCreationField(controller?fieldScope:undefined,'selectedRunId',''),[identityQuery,setIdentityQuery]=useCreationField(controller?fieldScope:undefined,'identityQuery','')
 const [areaReject,setAreaReject]=useCreationField<{value:number;unit:string}|null>(controller?fieldScope:undefined,'areaReject',null)
 const context=measurementId?{measurementId}:{entryId}
 const mounted=useRef(true),editor=useRef<HTMLElement>(null),resultRequest=useRef(0)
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
  setResult({runId,signal,peaks,rows:table.rows.map(object),columns:Array.isArray(table.columns)?table.columns:[]});if(!restoring){setSelected(null);setCompound(null);setPicking(false)}
 }
 async function load(){
  const next=await gcReviewApi.load(entryId,measurementId);if(!mounted.current)return next
  setData(next);setParameters(current=>current??collectDefaults(next.policy.parameterSchema))
  return next
 }
 useEffect(()=>{
  mounted.current=true;let current=true
  void (async()=>{
   try{const next=await gcReviewApi.load(entryId,measurementId);if(!current)return;setData(next);setParameters(current=>controller&&current?current:collectDefaults(next.policy.parameterSchema));if(windowMin===null)setWindowMin(next.policy.assignmentSchema.properties.rtWindowMin.default)
    const prior=controller&&selectedRunId?next.runs.find(run=>run.recordId===selectedRunId):[...next.runs].reverse().find(run=>run.status==='succeeded');if(prior?.status==='succeeded'){await showRun(prior.recordId,next.policy,!!controller);if(selectedRunId!==prior.recordId)setSelectedRunId(prior.recordId)}else setResult(null)
   }catch(e){if(current)setError((e as Error).message)}finally{if(current)setBusy('')}
  })()
  return()=>{current=false;mounted.current=false;resultRequest.current++}
 },[entryId,measurementId,controller?.changed])
 async function acceptIntent(intent:Record<string,unknown>){
  if(controller){await controller.review(intent);return null}
  const draft=await gcReviewApi.compile(intent)
  if(!draft.canAccept)throw new Error(draft.diagnostics.map(d=>d.message).join('\n')||'Review the integration settings.')
  if(!mounted.current)return null
  return gcReviewApi.accept(draft)
 }
 async function integrate(){
  if(!data||!parameters||busy)return
  setBusy('Integrating the attached signal…');setError('');setNotice('')
  try{
   const normalized={...parameters};if(areaReject&&data.policy.areaRejectField)delete normalized[data.policy.areaRejectField];
   const accepted=await acceptIntent({operation:'integrate-gc',...context,parameters:normalized,...(areaReject?{areaReject}:{})});if(!accepted?.analysisRunId||!mounted.current)return
   await apiClient.executeAnalysisRun(accepted.analysisRunId)
   if(!mounted.current)return
   const next=await load();await showRun(accepted.analysisRunId,next.policy);setNotice('Integration saved. Review the peaks; no calibration has been applied.');onUpdated()
  }catch(e){if(mounted.current){setError((e as Error).message);await load().catch(()=>{});onUpdated()}}
  finally{if(mounted.current)setBusy('')}
 }
 const fields=data?.policy.peakFields
 const peak=selected!==null?result?.rows[Number(selected)]:undefined
 const assignments=data?.method.payload.analysis?.compound_assignments??[]
 function saved(row:Peak):GcAssignment|undefined{return assignments.find(a=>a.provenance.source_run_ref.id===result?.runId&&a.provenance.source_peak_label===String(row[fields!.id!]))}
 function select(index:string|null){
  setSelected(index);const row=index!==null?result?.rows[Number(index)]:undefined
  setCompound(row?saved(row)?.compound_ref??null:null);setPicking(!!row&&!saved(row));setNotice('');setError('')
  if(row)setWindowMin(saved(row)?.rt_window_min??data!.policy.assignmentSchema.properties.rtWindowMin.default)
  if(index!==null)requestAnimationFrame(()=>editor.current?.scrollIntoView?.({block:'nearest'}))
 }
 async function saveName(){
  if(!peak||!compound||!result||!fields||busy)return
  setBusy('Saving provisional peak identity…');setError('');setNotice('')
  try{const accepted=await acceptIntent({operation:'assign-gc-peak',...context,analysisRunId:result.runId,peak:peak[fields.id!],compoundRef:compound,rtWindowMin:windowMin});if(accepted&&mounted.current){await load();setNotice('Provisional peak identity saved.');setPicking(false);onUpdated()}}
  catch(e){if(mounted.current)setError((e as Error).message)}finally{if(mounted.current)setBusy('')}
 }
 const displayRows=result?.rows.map(row=>({...row,displayLabel:`${row[fields?.id??'']} ${saved(row)?.label??''}`}))??[]
 return <section className="gc-review" aria-label="GC chromatogram review">
  <header><div><h3>{data?.entry.payload.sampleName??'Chromatogram review'}</h3><p>{data?.package.payload.title}</p></div><button type="button" onClick={onClose}>Close review</button></header>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">{busy}</p>}
  {data&&parameters&&<>
   <p>Integration is uncalibrated. Saved peak names are provisional identities.</p>
   <details><summary>Integration settings</summary><p>{data.policy.methodNotes}</p>{data.policy.areaUnits&&data.policy.areaRejectField&&<fieldset><legend>Area reject threshold</legend><label>Value<input aria-label="Area reject value" type="number" min="0" value={areaReject?.value??Number(parameters[data.policy.areaRejectField]??0)} onChange={event=>setAreaReject({value:Number(event.target.value),unit:areaReject?.unit??'pA*min'})}/></label><label>Unit<select aria-label="Area reject unit" value={areaReject?.unit??'pA*min'} onChange={event=>setAreaReject({value:areaReject?.value??Number(parameters[data.policy.areaRejectField!]??0),unit:event.target.value})}>{Object.keys(data.policy.areaUnits).map(unit=><option key={unit}>{unit}</option>)}</select></label><p>Changing the unit declares how this value is interpreted. Old saved thresholds remain pA*min.</p></fieldset>}<ParameterForm schema={{...data.policy.parameterSchema,...(data.policy.areaRejectField?{properties:Object.fromEntries(Object.entries(object(data.policy.parameterSchema.properties)).filter(([key])=>key!==data.policy.areaRejectField))}:{})}} value={parameters} onChange={setParameters} disabled={!!busy} testIdPrefix="gc-params"/></details>
   <button type="button" disabled={!!busy} onClick={()=>void integrate()}>{controller?'Review integration':'Integrate trace'}</button>
   {controller&&data.runs.find(run=>run.recordId===selectedRunId)?.status==='queued'&&<button type="button" disabled={!!busy} onClick={()=>{setBusy('Running the reviewed integration…');setError('');void controller.execute(selectedRunId).then(()=>load()).then(next=>showRun(selectedRunId,next.policy,true)).then(()=>onUpdated()).catch(cause=>setError((cause as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}>Run reviewed integration</button>}
   {data.runs.length>0&&<label>Saved integrations<select aria-label="Saved integrations" value={selectedRunId||result?.runId||''} disabled={!!busy} onChange={event=>{const id=event.target.value;if(!id)return;setSelectedRunId(id);if(data.runs.find(run=>run.recordId===id)?.status!=='succeeded'){setResult(null);return}setBusy('Loading saved integration…');setError('');void showRun(id,data.policy).catch(e=>setError((e as Error).message)).finally(()=>{if(mounted.current)setBusy('')})}}><option value="">Choose an integration…</option>{data.runs.map((run,index)=><option key={run.recordId} value={run.recordId}>{index+1}. {run.title} · {run.status}</option>)}</select></label>}
  </>}
  {result&&fields&&<>
   <p>{result.rows.length} detected peaks · {assignments.filter(a=>a.provenance.source_run_ref.id===result.runId).length} provisionally named</p>
   <ChromatogramView artifact={result.signal} markerArtifact={{...result.peaks,inlineValue:{rows:displayRows}}} bindings={{markerRtField:fields.rt,markerLabelField:'displayLabel',markerSaturatedField:fields.saturated,markerFlagsField:fields.flags}} selectedPeakId={selected} onSelectPeak={select} showMarkerTable={false}/>
   {peak&&<section ref={editor} className="gc-review__identity" aria-label="Selected peak identity"><h4>Peak {String(peak[fields.id!])} · {String(peak[fields.rt!])} min</h4>
    <p>{compound?`${compound.label} · ${compound.id}`:'Choose the identity supported by your reference material.'}</p>
    {!picking&&<button type="button" disabled={!!busy} onClick={()=>setPicking(true)}>Change identity</button>}
    {picking&&<RefCombobox value={identityQuery} onQueryChange={setIdentityQuery} refKind="material" suggestionPlan={data?.policy.identitySearch} onCancel={()=>setPicking(false)} onSelect={(value,_source,term)=>{const id=term?.oboId??value;setCompound({kind:'ontology',id,namespace:id.split(':')[0]!,label:term?.label??value,...(term?.iri?{uri:term.iri}:{})});setPicking(false)}}/>}
    <label>Retention matching window (min)<input type="number" step="any" min="0" value={windowMin??''} disabled={!!busy} onChange={event=>setWindowMin(Number(event.target.value))}/></label>
    <button type="button" disabled={!!busy||!compound} onClick={()=>void saveName()}>{controller?'Review provisional name':'Save provisional name'}</button>
   </section>}
   <div className="gc-review__table"><table><thead><tr>{data?.policy.peakColumns.map(column=><th key={column.field}>{column.label}{result.columns.find(c=>c.name===column.field)?.units?` (${result.columns.find(c=>c.name===column.field)!.units})`:''}</th>)}<th>Provisional identity</th></tr></thead><tbody>{result.rows.map((row,index)=><tr key={index} className={selected===String(index)?'is-selected':''}>{data?.policy.peakColumns.map((column,i)=><td key={column.field}>{i===0?<button type="button" aria-label={`Select peak ${row[fields.id!]}`} onClick={()=>select(String(index))}>{String(row[column.field]??'—')}</button>:Array.isArray(row[column.field])?(row[column.field] as unknown[]).join(', '):String(row[column.field]??'—')}</td>)}<td>{saved(row)?.label??'Unassigned'}</td></tr>)}</tbody></table></div>
  </>}
 </section>
}
