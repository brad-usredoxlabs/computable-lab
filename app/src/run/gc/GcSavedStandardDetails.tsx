import {useEffect,useState} from 'react'
import {apiClient} from '../../shared/api/client'
/** Read the exact version selected by the native continuation inspector. */
export function GcSavedStandardDetails({revisionId}:{revisionId:string}){
 const [saved,setSaved]=useState<Record<string,any>|null>(null),[error,setError]=useState('')
 useEffect(()=>{let active=true;setSaved(null);setError('');void apiClient.getRecord(revisionId).then(record=>{const payload=record.payload as Record<string,any>,snapshot=payload.snapshot;if(payload.kind!=='record-revision'||snapshot?.kind!=='gc-annotated-standard')throw new Error('The saved standard revision is unavailable.');if(active)setSaved(snapshot)}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[revisionId])
 if(error)return <p role="alert">{error}</p>
 if(!saved)return <p role="status">Reading the saved standard version…</p>
 return <section aria-label="Saved standard identities"><h3>{saved.title??'Saved standard identities'}</h3><p>{saved.orderingAssumption}</p>
  <div style={{overflowX:'auto'}}><table><thead><tr><th>Peak</th><th>Identity</th><th>Measured RT (min)</th><th>Review state</th><th>Window (min)</th></tr></thead><tbody>{(saved.assignments??[]).map((a:any,i:number)=><tr key={i}><td>{a.provenance?.source_peak_label}</td><td>{a.label}{a.group?' · co-eluting group':''}</td><td>{a.expected_rt_min}</td><td>{a.assignment_state==='verified'?'Confirmed by scientist':a.assignment_state}</td><td>{a.rt_window_min}</td></tr>)}</tbody></table></div>
  {saved.unavailable?.map((c:any,i:number)=><p key={i}>{c.label}: {c.reason}</p>)}{saved.unassignedPeaks?.length>0&&<p>Unassigned peaks: {saved.unassignedPeaks.join(', ')}. {saved.unassignedReason}</p>}{saved.limitations?.map((text:string)=><p key={text}>{text}</p>)}
 </section>
}
