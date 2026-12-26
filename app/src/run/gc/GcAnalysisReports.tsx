import { ScientificMarkdown } from '../../shared/ai/ScientificMarkdown'
import './GcComparisonMatrix.css'
import {useEffect,useState} from 'react'
import {request} from '../../shared/api/client'
import {downloadGcReport} from './gcReportDownload'

export type GcReportSummary={ref:Record<string,any>;title:string;createdAt?:string;completeness?:'complete'|'partial';metric?:{label:string;unit:string};summary?:string;alignedCells?:number;available:boolean;diagnostic?:string}
type Preview={comparisonRef:Record<string,any>;comparisonTitle:string;completeness:'complete'|'partial';unresolvedCells:number;summary:string;metric:{id:string;label:string;unit:string;definition:string}}

export function GcReportPublication({runId,comparisonRef,metricId,includeStandard,title,notes,disabled,onTitle,onNotes,onReview}:{runId:string;comparisonRef:Record<string,any>;metricId:string;includeStandard:boolean;title:string;notes:string;disabled:boolean;onTitle:(value:string)=>void;onNotes:(value:string)=>void;onReview:(intent:Record<string,unknown>)=>Promise<void>}){
 const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const body=JSON.stringify({comparisonRef,metricId,includeStandard})
 useEffect(()=>{let current=true;setPreview(null);setError('');void request<Preview>(`/runs/${encodeURIComponent(runId)}/gc-report/inspect`,{method:'POST',body}).then(value=>{if(current)setPreview(value)}).catch(cause=>{if(current)setError((cause as Error).message)});return()=>{current=false}},[runId,body])
 const finish=async()=>{
  if(!preview)return
  setError('');setBusy(true)
  try{await onReview({operation:'finish-gc-comparison',runId,comparisonRef,metricId,includeStandard,title,notes,completeness:preview.completeness})}catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
 }
 return <section aria-label="Finish GC Analysis report" data-journey-board="gc-analysis-publish" tabIndex={-1}>
  <h3>Finish and publish report</h3>
  <p>This publishes the accepted comparison and completes this GC Analysis task. Downloads remain available from this run afterward.</p>
  {error&&<p role="alert">{error}</p>}
  {!preview&&!error&&<p role="status">Checking the saved report scope…</p>}
  {preview&&<><p role="status">{preview.summary}</p><p>{preview.metric.definition}</p>{preview.completeness==='partial'&&<p>This report will be marked partial. Unresolved values stay blank, with diagnostics.</p>}</>}
  <fieldset disabled={disabled||busy}><legend>Report review</legend><label>Report title<input aria-label="GC report title" value={title} onChange={e=>onTitle(e.target.value)}/></label><label>Report notes<textarea aria-label="GC report notes" value={notes} onChange={e=>onNotes(e.target.value)}/></label><button type="button" disabled={!preview||!!error||!title.trim()||!notes.trim()} onClick={()=>void finish()}>Review report and finish</button></fieldset>
 </section>
}

export function GcAnalysisReports({runId,reports}:{runId:string;reports:GcReportSummary[]}){
 const [error,setError]=useState(''),[busy,setBusy]=useState('')
 const download=async(id:string,format:'csv'|'json'|'html'|'md')=>{setError('');setBusy(id);try{await downloadGcReport(runId,id,format)}catch(cause){setError((cause as Error).message)}finally{setBusy('')}}
 return <section className="gc-matrix" aria-label="Saved GC Analysis reports" data-journey-board="gc-analysis-publish" tabIndex={-1}><h2>Saved analysis reports</h2>
  {!reports.length&&<p>No report has been published for this run.</p>}
  {error&&<p role="alert">{error}</p>}
  {reports.map(report=><article key={report.ref?.id??report.title}><h3>{report.title}</h3>{report.available?<><ScientificMarkdown text={report.summary ?? ""}/>{!!report.alignedCells&&<p role="status">{report.alignedCells} cell(s) matched on an alignment-expected retention-time basis; measured retention times are unchanged.</p>}<p>Accepted {report.createdAt} · {report.metric?.label} ({report.metric?.unit})</p>{(['csv','json','html','md'] as const).map(format=><button type="button" key={format} disabled={!!busy} onClick={()=>void download(String(report.ref.id),format)}>{format==='html'?'Download printable HTML':format==='md'?'Download Markdown':'Download '+format.toUpperCase()}</button>)}</>:<p role="alert">{report.diagnostic??'Report source evidence is unavailable.'}</p>}</article>)}
 </section>
}
