import {HistoryAndSources} from '../../../shared/provenance/HistoryAndSources';
import {useState} from 'react';
import {GcDialog} from './GcWorkingAnalyzer';
import {computeGcSampleSummary} from '../../../../../server/src/analysis/GcSampleSummary';
import {numberText} from './types';
import type {AnalysisScientificReview} from './useGcAnalysisSave';
export function FrozenAnalysisValues({review}:{review:AnalysisScientificReview}){
 const columns=review.matrix.columns.filter(c=>review.includeStandard||c.role!=='standard-reference');
 // Same derived summary the saved report exports; the standard never contributes.
 const summary=computeGcSampleSummary({columns:review.matrix.columns,rows:review.matrix.rows.map(row=>({standardPeak:row.standardPeak,label:row.label,cells:Object.fromEntries(review.matrix.columns.map(c=>{const cell=row.cells[c.id]!;return [c.id,{value:(cell[review.metric.id as keyof typeof cell] as number)??null,state:cell.state??'unmatched'}]}))})),metric:review.metric});
 const statFor=(peak:number)=>summary.rows.find(r=>r.standardPeak===peak)!;
 const matchedPercent = review.metric.id === 'matched_area_percent';
 const meanText=(v:number|null)=>numberText(v);
 return <><p><strong>{review.metric.label} ({review.metric.unit})</strong> · {review.metric.definition}</p>
  <div className="gc-visual__scroll"><table aria-label="Exact analysis values to save"><thead><tr><th>Reference peak</th>{columns.map(c=><th key={c.id}>{c.label}<small>{matchedPercent ? "Matched" : "Selected"} area denominator: {(matchedPercent ? c.matchedAreaTotal : c.denominator)??"unresolved"} pA·min</small></th>)}<th>Contributing</th><th>Mean ({review.metric.unit})</th><th>CV (%)</th></tr></thead><tbody>{review.matrix.rows.map(row=>{const stat=statFor(row.standardPeak);return <tr key={row.standardPeak}><th>{row.label}</th>{columns.map(c=>{const cell=row.cells[c.id]!,value=cell[review.metric.id as keyof typeof cell];return <td key={c.id} title={cell.diagnostic}>{typeof value==='number'?String(value):'—'}{cell.state!=='matched'&&<small> · {cell.state}</small>}{cell.matchBasis==='aligned-rt'&&<small>aligned basis · expected {cell.alignedExpectedRtMin??'—'} min · measured {cell.rt_min??'—'} min</small>}{cell.matchBasis==='standard-rt'&&<small>native basis · measured {cell.rt_min??'—'} min</small>}</td>})}<td title={`Sample acquisitions contributing, of ${stat.total} selected samples.`}>{stat.contributing}/{stat.total}</td><td title={stat.meanUnavailableReason??'Arithmetic mean of contributing sample acquisitions.'}>{meanText(stat.mean)}{stat.mean===null&&<small>Unavailable</small>}</td><td title={stat.cvUnavailableReason??'100 × sample standard deviation (n−1) ÷ mean.'}>{stat.cvPercent===null?'—':numberText(stat.cvPercent,2)}{stat.cvPercent===null&&<small>Unavailable</small>}</td></tr>})}</tbody></table></div>
 </>;
}
export function GcAnalysisSaveReview({review,busy,error,stale,retry,onBack,onSave}:{review:AnalysisScientificReview;busy:boolean;error:string;stale:boolean;retry:boolean;onBack:()=>void;onSave:(password:string)=>void}){
 const [password,setPassword]=useState('');
 const signatures=review.policy.signatureRequirements;
 return <GcDialog consentScope="scientific-commitment" className="gc-visual__analysis-save" label="Save this GC analysis" onClose={onBack}>
  <header><h2>Save this GC analysis</h2><button type="button" disabled={busy} onClick={onBack}>Back to analysis</button></header>
  <p><strong>{review.title}</strong> · {review.samples.length} samples · {review.completeness} results</p>
  <p>This Save records the numbers and scope below. You can continue exploring after saving.</p>
  {review.issues.length>0&&<ul>{review.issues.map((issue,i)=><li key={i}>{issue}</li>)}</ul>}
  {!!review.unresolvedCells&&<p>{review.unresolvedCells} unresolved cells remain explicit. Missing or failed results are not zero.</p>}
  <FrozenAnalysisValues review={review}/><HistoryAndSources target={{kind:"record",id:review.decisionRef.id}}/>
  <p>{review.interpretation}</p>
  <details><summary>Sources, settings, and exclusions</summary>
   <p>Standard: {review.standard.source.label} · {review.standard.status}{review.standard.annotatedStandardRef&&' · '+review.standard.annotatedStandardRef.id}</p>
   {[review.standard.source,...review.samples].map(s=><section key={s.id}><h3>{s.label} · {s.state}</h3><p>{s.diagnostic||s.jobStatus}</p>{s.attempt&&<p>Requested trial: {s.attempt.analysisRunId??s.attempt.jobId} · {s.attempt.status}</p>}<dl>{Object.entries(s.bindings).map(([label,ref])=><div key={label}><dt>{label}</dt><dd>{ref.id} · {ref.revisionRef.id}</dd></div>)}</dl><p>Parameters used</p><pre>{JSON.stringify(s.parameters??{},null,2)}</pre>{s.requestedParameters&&<><p>Requested parameters</p><pre>{JSON.stringify(s.requestedParameters,null,2)}</pre></>}</section>)}
   <p>Excluded reference peaks: {review.configuration.excludedStandardPeaks?.join(', ')||'None'}</p>
   {review.configuration.samples.filter(s=>s.excludedPeaks?.length).map(s=><p key={s.id}>{s.label} excluded peaks: {s.excludedPeaks!.join(', ')}</p>)}
   <p>Analysis notes: {review.notes||'None supplied'}</p><p>Unavailable reference components</p><pre>{JSON.stringify(review.unavailable,null,2)}</pre>
  </details>
  {signatures.length>0&&<section aria-label="Required scientific signature"><h3>Required signature</h3>{signatures.map((r,i)=><p key={i}>{r.statement} <small>{r.reason}</small></p>)}<label>Password to sign this exact analysis<input autoComplete="current-password" type="password" value={password} disabled={busy||retry} onChange={e=>setPassword(e.target.value)}/></label></section>}
  {stale&&<p role="alert">Analysis inputs changed. Return to the viewer and review its current values. Your work is retained.</p>}
  {error&&<p role="alert">{error}</p>}
  <footer className="gc-visual__actions"><button type="button" disabled={busy} onClick={onBack}>Back to analysis</button><button className="gc-visual__primary" type="button" disabled={busy||stale||(!retry&&signatures.length>0&&!password)} onClick={()=>{const value=password;setPassword('');onSave(value)}}>{busy?'Saving analysis…':retry?'Retry original Save':signatures.length?'Sign and save analysis':'Save analysis'}</button></footer>
 </GcDialog>;
}
