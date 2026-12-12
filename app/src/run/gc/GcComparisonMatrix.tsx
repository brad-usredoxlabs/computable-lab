import {GcReportPublication} from './GcAnalysisReports'
import {useEffect,useState} from 'react'
import {request} from '../../shared/api/client'
import './GcComparisonMatrix.css'

type Pin=Record<string,any>
export type MatrixMatch={sampleId:string;standardPeak:number;samplePeak:number|null;reason?:string}
export type MatrixDraft={title:string;notes:string;evidenceHash:string;selectedPeaks:number[];matches:MatrixMatch[]}
export type SavedComparison={ref:Pin;title:string;collectionRef:Pin;available:boolean}
type Cell={peak:number|null;state:string;diagnostic:string;selected_area_percent:number|null;area_pa_min:number|null;rt_min:number|null;height_pa:number|null;area_percent:number|null}
type Inspection={sources?:{annotatedStandardRef:Pin;standardPeaks:Pin;samples:Array<{sampleId:string;measurementRef:Pin;integrationRef:Pin|null;peakArtifactRef:Pin|null}>};matrixDiagnostic:string;collectionRef:Pin;evidenceHash:string;compounds:Array<{standardPeak:number;label:string;rtMin:number|null;rtWindowMin:number;group?:{id:string;basis:string;members:Array<{compound_ref:{id:string;label?:string};declared_fraction?:number}>};supported:boolean;diagnostic:string}>;samples:Array<{id:string;label:string;state:string;diagnostic:string;rows:Array<{peak:number;rt_min:number;area_pa_min:number|null;saturated?:boolean}>}>;selectedPeaks:number[];matches:MatrixMatch[];matrix:{columns:Array<{id:string;label:string;role:string;denominator:number|null;diagnostic:string}>;rows:Array<{standardPeak:number;label:string;group?:{id:string};cells:Record<string,Cell>}>}|null;policy:{defaultMetric:string;interpretation:string;metrics:Array<{id:string;label:string;unit:string;definition:string}>};saved:{ref:Pin;title:string;notes:string;selectedPeaks:number[];matches:MatrixMatch[]}|null}
type Props={readOnly?:boolean;reportTitle?:string;reportNotes?:string;onReportTitle?:(value:string)=>void;onReportNotes?:(value:string)=>void;runId:string;collectionRef:Pin;comparisonRef:Pin|null;comparisons:SavedComparison[];draft:MatrixDraft|null;metric:string;showStandard:boolean;disabled:boolean;onDraft:(draft:MatrixDraft|null)=>void;onSelect:(ref:Pin|null)=>void;onMetric:(metric:string)=>void;onShowStandard:(show:boolean)=>void;onReview:(intent:Record<string,unknown>)=>Promise<void>}

export function GcComparisonMatrix({readOnly=false,reportTitle,reportNotes,onReportTitle,onReportNotes,runId,collectionRef,comparisonRef,comparisons,draft,metric,showStandard,disabled,onDraft,onSelect,onMetric,onShowStandard,onReview}:Props){
 const [inspection,setInspection]=useState<Inspection|null>(null),[loading,setLoading]=useState(false),[error,setError]=useState(''),[submitting,setSubmitting]=useState(false)
 const body=JSON.stringify({collectionRef,...(comparisonRef?{comparisonRef}:{}),...(draft?{selectedPeaks:draft.selectedPeaks,matches:draft.matches}:{})})
 useEffect(()=>{
  let current=true;setLoading(true);setError('')
  const timer=setTimeout(()=>{void request<Inspection>(`/runs/${encodeURIComponent(runId)}/gc-comparison/inspect`,{method:'POST',body}).then(value=>{if(current)setInspection(value)}).catch(cause=>{if(current){setInspection(null);setError((cause as Error).message)}}).finally(()=>{if(current)setLoading(false)})},120)
  return()=>{current=false;clearTimeout(timer)}
 },[runId,body])
 const effective:MatrixDraft|null=inspection?{title:draft?.title??inspection.saved?.title??'GC sample comparison',notes:draft?.notes??inspection.saved?.notes??'',evidenceHash:draft?.evidenceHash??inspection.evidenceHash,selectedPeaks:draft?.selectedPeaks??inspection.selectedPeaks,matches:draft?.matches??inspection.matches}:null
 const stale=!!effective&&!!inspection&&effective.evidenceHash!==inspection.evidenceHash
 const change=(patch:Partial<MatrixDraft>)=>{if(effective&&!readOnly)onDraft({...effective,...patch})}
 const selectedMetric=inspection?.policy.metrics.find(m=>m.id===metric)??inspection?.policy.metrics.find(m=>m.id===inspection.policy.defaultMetric)
 const saved=inspection?.saved,isSaved=!!saved&&!!effective&&effective.title===saved.title&&effective.notes===saved.notes&&JSON.stringify(effective.selectedPeaks)===JSON.stringify(saved.selectedPeaks)&&JSON.stringify(effective.matches)===JSON.stringify(saved.matches)
 const chooseMatch=(sampleId:string,standardPeak:number,samplePeak:number|null)=>change({matches:effective!.matches.map(m=>m.sampleId===sampleId&&m.standardPeak===standardPeak?{sampleId,standardPeak,samplePeak}:m)})
 const review=async()=>{
  if(!effective||!inspection||stale)return
  setError('');setSubmitting(true)
  try{await onReview({operation:'save-gc-comparison',runId,collectionRef,evidenceHash:inspection.evidenceHash,title:effective.title,notes:effective.notes,selectedPeaks:effective.selectedPeaks,matches:effective.matches,...(comparisonRef?{previousRef:comparisonRef}:{})})}catch(cause){setError((cause as Error).message)}finally{setSubmitting(false)}
 }
 return <section className="gc-matrix" aria-label="Multi-sample GC comparison" data-journey-board="gc-analysis-integrate-compare" tabIndex={-1}>
  <h2>{readOnly ? saved?.title ?? "Saved comparison" : "Compare sample compounds"}</h2>
  {readOnly ? saved?.notes && <p>{saved.notes}</p> : <>
  <p>Match measured peaks to the annotated standard, then review and save the comparison. RT suggestions are provisional identities.</p>
  <label>Saved comparison<select aria-label="Saved GC comparison" disabled={disabled||loading} value={comparisonRef?.id??''} onChange={e=>onSelect(comparisons.find(c=>c.ref.id===e.target.value)?.ref??null)}><option value="">New comparison</option>{comparisons.filter(c=>c.collectionRef.id===collectionRef.id&&c.available).map(c=><option key={c.ref.id} value={c.ref.id}>{c.title}</option>)}</select></label>
  </>}
  {loading&&<p role="status">Reading selected integration peak tables…</p>}
  {error&&<p role="alert">{error}</p>}
  {stale&&<p role="alert">The inspected source evidence changed. Reload matching suggestions before reviewing a new comparison.</p>}
  {!readOnly&&<button type="button" disabled={disabled||loading} onClick={()=>{if(comparisonRef)onSelect(null);else onDraft(null)}}>Reload matching suggestions</button>}
  {inspection&&effective&&<>
   {!readOnly&&<fieldset disabled={disabled||submitting||stale}>
    <legend>Selected compound and group areas</legend>
    <p>Each percentage is the compound or combined group area divided by the sum of the selected areas in that same sample, × 100. Every selected area must be usable. Missing peaks are not zeros.</p>
    {inspection.compounds.map(c=><label key={c.standardPeak} title={c.diagnostic}><input type="checkbox" checked={effective.selectedPeaks.includes(c.standardPeak)} disabled={!c.supported||effective.selectedPeaks.length===1&&effective.selectedPeaks.includes(c.standardPeak)} onChange={e=>{const selectedPeaks=e.target.checked?[...effective.selectedPeaks,c.standardPeak]:effective.selectedPeaks.filter(p=>p!==c.standardPeak);const matches=inspection.samples.flatMap(s=>selectedPeaks.map(p=>effective.matches.find(m=>m.sampleId===s.id&&m.standardPeak===p)??{sampleId:s.id,standardPeak:p,samplePeak:null}));change({selectedPeaks,matches})}}/>{c.label}{c.group&&' · co-eluting group (combined area)'}{!c.supported&&' · unresolved identity'}</label>)}
   </fieldset>}
   {inspection.compounds.filter(c=>c.group&&effective.selectedPeaks.includes(c.standardPeak)).map(c=><p key={'group-'+c.standardPeak}>Co-eluting group: {c.label}. One measured peak; member amounts are not determined. Standard basis: {c.group!.basis}. Members: {c.group!.members.map(m=>(m.compound_ref.label??m.compound_ref.id)+(m.declared_fraction!==undefined?` (standard declared fraction ${m.declared_fraction})`:'')).join('; ')}.</p>)}
   {inspection.samples.map((sample,index)=><details key={sample.id} open={!readOnly && index===0}>
    <summary>Peak matches · {sample.label}</summary>
    {sample.diagnostic&&<p role="alert">{sample.diagnostic}</p>}
    {sample.state==='awaiting-integration'&&<p>No successful integration is selected. Prepare this sample and save a collection revision before matching.</p>}
    {readOnly ? <ul>{inspection.compounds.filter(c=>effective.selectedPeaks.includes(c.standardPeak)).map(c=>{
      const match=effective.matches.find(m=>m.sampleId===sample.id&&m.standardPeak===c.standardPeak);
      return <li key={c.standardPeak}>{c.label} · {match?.samplePeak == null ? "Unresolved" : "Peak "+match.samplePeak}{match?.reason && " · "+match.reason}</li>;
    })}</ul> : <fieldset disabled={disabled||submitting||stale||!!sample.diagnostic||sample.state!=='ready'}><legend>Measured peak choices</legend>
     {inspection.compounds.filter(c=>effective.selectedPeaks.includes(c.standardPeak)).map(c=>{
      const match=effective.matches.find(m=>m.sampleId===sample.id&&m.standardPeak===c.standardPeak),chosen=sample.rows.find(r=>r.peak===match?.samplePeak),outside=chosen&&c.rtMin!==null&&Math.abs(chosen.rt_min-c.rtMin)>c.rtWindowMin+1e-9
      return <div key={c.standardPeak} className="gc-matrix__match"><label>{c.label} · {c.rtMin?.toFixed(4)} ± {c.rtWindowMin} min<select aria-label={`${sample.label}: peak for ${c.label}`} value={match?.samplePeak??''} onChange={e=>chooseMatch(sample.id,c.standardPeak,e.target.value?Number(e.target.value):null)}><option value="">Unresolved / no peak selected</option>{sample.rows.map(r=><option key={r.peak} value={r.peak}>Peak {r.peak} · {r.rt_min?.toFixed(4)} min · {r.area_pa_min??'unknown'} pA·min{r.saturated?' · saturated':''}</option>)}</select></label>{outside&&<label>Reason for RT override<input aria-label={`${sample.label}: RT override for ${c.label}`} value={match?.reason??''} onChange={e=>change({matches:effective.matches.map(m=>m===match?{sampleId:m.sampleId,standardPeak:m.standardPeak,samplePeak:m.samplePeak,...(e.target.value?{reason:e.target.value}:{})}:m)})}/></label>}</div>
     })}
    </fieldset>}
   </details>)}
   <div className="gc-matrix__controls" tabIndex={-1}><h3>Comparison matrix</h3><label>Displayed field<select aria-label="GC comparison field" disabled={disabled} value={selectedMetric?.id??''} onChange={e=>onMetric(e.target.value)}>{inspection.policy.metrics.map(m=><option key={m.id} value={m.id}>{m.label} ({m.unit})</option>)}</select></label><label><input type="checkbox" checked={showStandard} onChange={e=>onShowStandard(e.target.checked)}/>Show standard reference column</label></div>
   {inspection.matrixDiagnostic&&<p role="alert">{inspection.matrixDiagnostic}</p>}
   <p>{selectedMetric?.definition}</p>
   {!loading&&inspection.matrix&&<div className="gc-matrix__scroll" tabIndex={0} role="region" aria-label="GC comparison matrix"><table>
    <caption>{isSaved?'Saved':'Proposed'} comparison · {selectedMetric?.label} ({selectedMetric?.unit})</caption>
    <thead><tr><th scope="col">Compound</th>{inspection.matrix.columns.filter(c=>showStandard||c.role!=='standard-reference').map(c=><th scope="col" key={c.id} title={c.diagnostic}>{c.label}{selectedMetric?.id==='selected_area_percent'&&<small>{c.denominator===null?'Denominator unresolved':`Selected area: ${c.denominator.toPrecision(5)} pA·min`}</small>}</th>)}</tr></thead>
    <tbody>{inspection.matrix.rows.map(row=><tr key={row.standardPeak}><th scope="row">{row.label}{row.group&&<small>Co-eluting group · combined measured peak</small>}</th>{inspection.matrix!.columns.filter(c=>showStandard||c.role!=='standard-reference').map(c=>{const cell=row.cells[c.id],value=cell?.[selectedMetric?.id as keyof Cell],numeric=typeof value==='number'&&Number.isFinite(value);return <td key={c.id} title={cell?.diagnostic||c.diagnostic} aria-label={`${row.label}, ${c.label}: ${numeric?value.toFixed(3)+' '+selectedMetric?.unit:'unresolved'}`}>{numeric?value.toFixed(3):'—'}{!numeric&&<small>{cell?.state==='matched'?(selectedMetric?.id==='selected_area_percent'||selectedMetric?.id==='area_percent'?'Denominator unresolved':'Value unavailable'):cell?.state==='awaiting-integration'?'Awaiting integration':'Unresolved'}</small>}</td>})}</tr>)}</tbody>
   </table></div>}
   {!effective.selectedPeaks.length&&<p>No standard compounds or co-eluting groups with a unique measured peak are available to compare.</p>}
   <p>{inspection.policy.interpretation}</p>
   {!readOnly&&<fieldset disabled={disabled||submitting||stale}><legend>Save comparison</legend><label>Comparison name<input aria-label="GC comparison name" value={effective.title} onChange={e=>change({title:e.target.value})}/></label><label>Review notes and unresolved content<textarea aria-label="GC comparison review notes" value={effective.notes} onChange={e=>change({notes:e.target.value})}/></label><button type="button" disabled={loading||!!error||!!inspection.matrixDiagnostic||!inspection.matrix||!inspection.samples.length||!effective.selectedPeaks.length||!effective.title.trim()||!effective.notes.trim()} onClick={()=>void review()}>Review comparison</button></fieldset>}
   {!readOnly&&comparisonRef&&isSaved&&selectedMetric&&onReportTitle&&onReportNotes&&<GcReportPublication runId={runId} comparisonRef={comparisonRef} metricId={selectedMetric.id} includeStandard={showStandard} title={reportTitle??'GC Analysis report'} notes={reportNotes??''} disabled={disabled||loading||stale||!!inspection.matrixDiagnostic} onTitle={onReportTitle} onNotes={onReportNotes} onReview={onReview}/>}
   {!readOnly&&comparisonRef&&!isSaved&&<p>Save or discard comparison edits before publishing a report.</p>}
   <details><summary>Source evidence</summary><p>Collection: {collectionRef.id} · {collectionRef.revisionRef?.id}</p><p>Evidence: {inspection.evidenceHash}</p>{inspection.sources&&<><p>Annotated standard: {inspection.sources.annotatedStandardRef.id} · {inspection.sources.annotatedStandardRef.revisionRef?.id}</p><p>Standard peak table: {inspection.sources.standardPeaks.id}</p>{inspection.sources.samples.map(s=><p key={s.sampleId}>{inspection.samples.find(row=>row.id===s.sampleId)?.label}: {s.measurementRef.id} · {s.integrationRef?.id??'no selected integration'} · {s.peakArtifactRef?.id??'no selected peak table'}</p>)}</>}{saved&&<p>Saved comparison: {saved.ref.id}</p>}</details>
  </>}
 </section>
}
