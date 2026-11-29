import {useState} from 'react'
import {GcFolderPicker,type GcFolder} from './GcFolderPicker'
export type GcSampleInput={label?:string;measurementId?:string;analysisRunId?:string;folder?:{deviceId:string;directoryKey:string}}
export type GcSampleSource={measurementId:string;label:string;sourceRunId?:string;runs:Array<{analysisRunId:string;status:string}>}
export type GcCollectionRow={id:string;label:string;state:'ready'|'awaiting-integration';measurementRef:{id:string};integrationRef?:{id:string;revisionRef?:{id:string}};available:boolean;diagnostic?:string;attempts:Array<{analysisRunId:string;status:string;error?:unknown}>}
export type GcCollectionView={recordId:string;ref:Record<string,unknown>;payload:{title:string;createdAt:string;annotatedStandardRef:Record<string,unknown>;samples:GcCollectionRow[]}}
interface Props {
 runId:string;standardRef:Record<string,unknown>|null;collections:GcCollectionView[];sources:GcSampleSource[];collectionRef:Record<string,unknown>|null;draft:GcSampleInput[];title:string;selectedSampleId:string;disabled:boolean;runnableRunIds:string[];
 onSelect:(ref:Record<string,unknown>|null)=>void;onDraft:(samples:GcSampleInput[])=>void;onTitle:(title:string)=>void;onPrepare:(sampleId:string)=>void;onReview:(intent:Record<string,unknown>)=>Promise<void>;onRun:(runId:string)=>Promise<void>;
}
/** The catalogue and folder browser read metadata. All writes and computation
 * start only from named buttons through the existing native controller. */
export function GcSampleCollection(props:Props){
 const {runId,standardRef,collections,sources,collectionRef,draft,title,disabled,onDraft}=props,selected=collections.find(c=>c.recordId===collectionRef?.id)
 const [pickerOpen,setPickerOpen]=useState(false),[error,setError]=useState(''),[measurement,setMeasurement]=useState(''),[integration,setIntegration]=useState('')
 const source=sources.find(s=>s.measurementId===measurement)
 const act=async(work:()=>Promise<void>)=>{setError('');try{await work()}catch(e){setError((e as Error).message)}}
 const addFolders=(folders:GcFolder[])=>onDraft([...draft,...folders.map(folder=>({folder,label:folder.directoryKey.split('/').at(-1)||folder.directoryKey}))])
 const useResult=(row:GcCollectionRow,analysisRunId:string)=>{
  const input={measurementId:row.measurementRef.id,analysisRunId,label:row.label},index=draft.findIndex(s=>s.measurementId===row.measurementRef.id)
  onDraft(index<0?[...draft,input]:draft.map((item,i)=>i===index?input:item))
 }
 return <section className="gc-analysis__collection" aria-label="GC sample collection" data-journey-board="gc-analysis-collection" tabIndex={-1}>
  <h2>Sample collection</h2><p>Name your collection and choose the GC acquisition folders to include.</p>
  {error&&<p role="alert">{error}</p>}
  <label>Saved collection<select aria-label="Saved GC collection" disabled={disabled} value={String(collectionRef?.id??'')} onChange={e=>props.onSelect(collections.find(c=>c.recordId===e.target.value)?.ref??null)}><option value="">New collection</option>{collections.map(c=><option key={c.recordId} value={c.recordId}>{c.payload.title} · {c.payload.createdAt}</option>)}</select></label>
  {collectionRef&&!selected&&<p role="alert">The selected collection is unavailable. Choose a readable saved version.</p>}
  <fieldset disabled={disabled}><legend>Review membership</legend>
   <label>Collection name<input aria-label="GC collection name" value={title} onChange={e=>props.onTitle(e.target.value)}/></label>
   <div className="gc-analysis__folder-intake"><h3>Add original GC folders</h3><p>Choose one or more .D acquisition folders from storage. You can prepare their integrations after saving the collection.</p><button type="button" onClick={()=>setPickerOpen(true)}>Choose GC folders…</button></div>
   {pickerOpen&&<GcFolderPicker existing={draft.flatMap(item=>item.folder?[item.folder]:[])} onAdd={addFolders} onClose={()=>setPickerOpen(false)}/>}
   <details className="gc-analysis__saved-intake"><summary>Reuse saved samples (optional)</summary><p>Add an acquisition already attached to the lab. If it has a successful integration, you can reuse that result too.</p>
   <label>Saved acquisition<select aria-label="Saved acquisition to add" value={measurement} onChange={e=>{setMeasurement(e.target.value);setIntegration('')}}><option value="">Choose an acquisition</option>{sources.map(s=><option key={s.measurementId} value={s.measurementId}>{s.label}</option>)}</select></label>
   {source&&<label>Saved integration<select aria-label="Saved integration to add" value={integration} onChange={e=>setIntegration(e.target.value)}><option value="">Prepare an integration later</option>{source.runs.filter(r=>r.status==='succeeded').map(r=><option key={r.analysisRunId} value={r.analysisRunId}>{r.analysisRunId} · succeeded</option>)}</select></label>}
   <button type="button" disabled={!source} onClick={()=>source&&onDraft([...draft,{measurementId:source.measurementId,...(integration?{analysisRunId:integration}:{}),label:source.label}])}>Add saved sample</button>
   </details>
   <h3>Samples to include · {draft.length}</h3>
   {!draft.length&&<p>No samples added yet. Choose GC folders to get started.</p>}
   <ul aria-label="Draft GC samples">{draft.map((item,index)=><li key={index}><label>Sample {index+1}<input aria-label={'GC sample label '+(index+1)} value={item.label??''} onChange={e=>onDraft(draft.map((row,i)=>i===index?{...row,label:e.target.value}:row))}/></label> {item.folder?`${item.folder.deviceId} · ${item.folder.directoryKey}`:item.measurementId} · {item.analysisRunId?'selected integration '+item.analysisRunId:'needs integration'} <button type="button" aria-label={'Remove GC sample '+(index+1)} onClick={()=>onDraft(draft.filter((_,i)=>i!==index))}>Remove</button></li>)}</ul>
   {!standardRef&&<p>Choose an accepted annotated standard before saving this collection.</p>}
   <button type="button" disabled={!standardRef||!title.trim()} onClick={()=>void act(()=>props.onReview({operation:'save-gc-sample-collection',runId,annotatedStandardRef:standardRef,title:title.trim(),samples:draft,...(collectionRef?{previousRef:collectionRef}:{})}))}>Review sample collection</button>
  </fieldset>
  {selected&&<><h3>Saved samples and attempts</h3><div className="gc-analysis__collection-table"><table><thead><tr><th>Sample</th><th>Selected evidence</th><th>Integration attempts</th><th>Actions</th></tr></thead><tbody>{selected.payload.samples.map(row=><tr key={row.id} aria-current={props.selectedSampleId===row.id?'true':undefined}><th scope="row">{row.label}</th><td>{row.state==='ready'?'Ready: selected successful integration':'Needs integration'}{row.integrationRef&&<small> {row.integrationRef.id}</small>}{row.diagnostic&&<p role="alert">{row.diagnostic}</p>}</td><td>{row.attempts.map(attempt=><div key={attempt.analysisRunId}>{attempt.analysisRunId}: {attempt.status}{attempt.status==='succeeded'&&attempt.analysisRunId!==row.integrationRef?.id?' (not selected)':''}{!!attempt.error&&<p>{String(attempt.error)}</p>}{attempt.status==='queued'&&props.runnableRunIds.includes(attempt.analysisRunId)&&<button type="button" disabled={disabled||!row.available} onClick={()=>void act(()=>props.onRun(attempt.analysisRunId))}>Run reviewed integration for {row.label}</button>}{attempt.status==='succeeded'&&attempt.analysisRunId!==row.integrationRef?.id&&<button type="button" disabled={disabled||!row.available} onClick={()=>useResult(row,attempt.analysisRunId)}>Select result for {row.label}</button>}</div>)}</td><td><button type="button" disabled={disabled||!row.available} onClick={()=>props.onPrepare(row.id)}>Prepare {row.label}</button></td></tr>)}</tbody></table></div><p>Selecting a result updates the membership draft above. Review and save it to pin that result as collection evidence. A failed attempt keeps the earlier selected result.</p></>}
 </section>
}
