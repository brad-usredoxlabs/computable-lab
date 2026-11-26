import {useEffect,useRef,useState} from 'react'
import {apiClient} from '../../shared/api/client'
import {useCreationField} from '../../collections/useCreationField'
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
 const [devices,setDevices]=useState<Array<{id:string;label:string}>>([]),[entries,setEntries]=useState<Array<{name:string;path:string;isDirectory:boolean}>>([]),[folders,setFolders]=useState<string[]>([]),[busy,setBusy]=useState(false),[devicesLoaded,setDevicesLoaded]=useState(false),[error,setError]=useState(''),[measurement,setMeasurement]=useState(''),[integration,setIntegration]=useState('')
 const [device,setDevice]=useCreationField('analysis','collectionDeviceId',''),[path,setPath]=useCreationField('analysis','collectionBrowsePath','')
 const browseGeneration=useRef(0)
 useEffect(()=>()=>{browseGeneration.current++},[])
 const source=sources.find(s=>s.measurementId===measurement)
 useEffect(()=>{let live=true;void apiClient.listStorageDevices().then(result=>{if(live){setDevices(result.devices);setDevicesLoaded(true)}}).catch(e=>{if(live)setError((e as Error).message)});return()=>{live=false}},[])
 const browse=async(target=path)=>{if(!device)return;const generation=++browseGeneration.current;setBusy(true);setError('');try{const result=await apiClient.browseStorage(device,target);if(generation!==browseGeneration.current)return;setPath(result.path??target);setEntries(result.entries.filter(e=>e.isDirectory));setFolders([])}catch(e){if(generation===browseGeneration.current)setError((e as Error).message)}finally{if(generation===browseGeneration.current)setBusy(false)}}
 const act=async(work:()=>Promise<void>)=>{setError('');try{await work()}catch(e){setError((e as Error).message)}}
 const addFolders=(paths:string[])=>{onDraft([...draft,...paths.map(directoryKey=>({folder:{deviceId:device,directoryKey},label:directoryKey.split('/').at(-1)||directoryKey}))]);setFolders([])}
 const useResult=(row:GcCollectionRow,analysisRunId:string)=>{
  const input={measurementId:row.measurementRef.id,analysisRunId,label:row.label},index=draft.findIndex(s=>s.measurementId===row.measurementRef.id)
  onDraft(index<0?[...draft,input]:draft.map((item,i)=>i===index?input:item))
 }
 return <section className="gc-analysis__collection" aria-label="GC sample collection" data-journey-board="gc-analysis-collection" tabIndex={-1}>
  <h2>Sample collection</h2><p>Collect saved integrations and original GC folders against the selected annotated standard. Each integration needs reviewed settings and an explicit Run action. Successful attempts become selected evidence only when you save that choice.</p>
  {error&&<p role="alert">{error}</p>}
  <label>Saved collection<select aria-label="Saved GC collection" disabled={disabled} value={String(collectionRef?.id??'')} onChange={e=>props.onSelect(collections.find(c=>c.recordId===e.target.value)?.ref??null)}><option value="">New collection</option>{collections.map(c=><option key={c.recordId} value={c.recordId}>{c.payload.title} · {c.payload.createdAt}</option>)}</select></label>
  {collectionRef&&!selected&&<p role="alert">The selected collection is unavailable. Choose a readable saved version.</p>}
  <fieldset disabled={disabled}><legend>Review membership</legend>
   <label>Collection name<input aria-label="GC collection name" value={title} onChange={e=>props.onTitle(e.target.value)}/></label>
   <label>Saved acquisition<select aria-label="Saved acquisition to add" value={measurement} onChange={e=>{setMeasurement(e.target.value);setIntegration('')}}><option value="">Choose an acquisition</option>{sources.map(s=><option key={s.measurementId} value={s.measurementId}>{s.label}</option>)}</select></label>
   {source&&<label>Saved integration<select aria-label="Saved integration to add" value={integration} onChange={e=>setIntegration(e.target.value)}><option value="">Prepare an integration later</option>{source.runs.filter(r=>r.status==='succeeded').map(r=><option key={r.analysisRunId} value={r.analysisRunId}>{r.analysisRunId} · succeeded</option>)}</select></label>}
   <button type="button" disabled={!source} onClick={()=>source&&onDraft([...draft,{measurementId:source.measurementId,...(integration?{analysisRunId:integration}:{}),label:source.label}])}>Add saved sample</button>
   <details><summary>Add original GC folders</summary>
    <label>Storage device<select aria-label="GC collection storage device" value={device} onChange={e=>{browseGeneration.current++;setBusy(false);setDevice(e.target.value);setPath('');setEntries([]);setFolders([])}}><option value="">Choose a configured device</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>
    {devicesLoaded&&!devices.length&&<p>No storage devices are available. Saved acquisitions can still be selected above.</p>}
    <label>Folder path<input aria-label="GC collection folder path" value={path} onChange={e=>{browseGeneration.current++;setBusy(false);setPath(e.target.value);setEntries([]);setFolders([])}}/></label>
    <button type="button" disabled={!device||busy} onClick={()=>void browse()}>{busy?'Reading folders…':'Browse folders'}</button>
    {path&&<button type="button" disabled={busy} onClick={()=>void browse(path.split('/').slice(0,-1).join('/'))}>Up one folder</button>}
    <button type="button" disabled={!device||!path.trim()} onClick={()=>addFolders([path.trim()])}>Add this GC folder</button>
    <ul>{entries.map(e=><li key={e.path}>{/\.d$/i.test(e.name)?<label><input type="checkbox" checked={folders.includes(e.path)} onChange={event=>setFolders(current=>event.target.checked?[...current,e.path]:current.filter(p=>p!==e.path))}/>{e.name}</label>:<button type="button" disabled={busy} onClick={()=>void browse(e.path)}>Open {e.name}</button>}</li>)}</ul>
    <button type="button" disabled={!folders.length} onClick={()=>addFolders(folders)}>Add selected folders</button>
   </details>
   <ul aria-label="Draft GC samples">{draft.map((item,index)=><li key={index}><label>Sample {index+1}<input aria-label={'GC sample label '+(index+1)} value={item.label??''} onChange={e=>onDraft(draft.map((row,i)=>i===index?{...row,label:e.target.value}:row))}/></label> {item.folder?`${item.folder.deviceId} · ${item.folder.directoryKey}`:item.measurementId} · {item.analysisRunId?'selected integration '+item.analysisRunId:'needs integration'} <button type="button" aria-label={'Remove GC sample '+(index+1)} onClick={()=>onDraft(draft.filter((_,i)=>i!==index))}>Remove</button></li>)}</ul>
   {!standardRef&&<p>Choose an accepted annotated standard before saving this collection.</p>}
   <button type="button" disabled={!standardRef||!title.trim()} onClick={()=>void act(()=>props.onReview({operation:'save-gc-sample-collection',runId,annotatedStandardRef:standardRef,title:title.trim(),samples:draft,...(collectionRef?{previousRef:collectionRef}:{})}))}>Review sample collection</button>
  </fieldset>
  {selected&&<><h3>Saved samples and attempts</h3><div className="gc-analysis__collection-table"><table><thead><tr><th>Sample</th><th>Selected evidence</th><th>Integration attempts</th><th>Actions</th></tr></thead><tbody>{selected.payload.samples.map(row=><tr key={row.id} aria-current={props.selectedSampleId===row.id?'true':undefined}><th scope="row">{row.label}</th><td>{row.state==='ready'?'Ready: selected successful integration':'Needs integration'}{row.integrationRef&&<small> {row.integrationRef.id}</small>}{row.diagnostic&&<p role="alert">{row.diagnostic}</p>}</td><td>{row.attempts.map(attempt=><div key={attempt.analysisRunId}>{attempt.analysisRunId}: {attempt.status}{attempt.status==='succeeded'&&attempt.analysisRunId!==row.integrationRef?.id?' (not selected)':''}{!!attempt.error&&<p>{String(attempt.error)}</p>}{attempt.status==='queued'&&props.runnableRunIds.includes(attempt.analysisRunId)&&<button type="button" disabled={disabled||!row.available} onClick={()=>void act(()=>props.onRun(attempt.analysisRunId))}>Run reviewed integration for {row.label}</button>}{attempt.status==='succeeded'&&attempt.analysisRunId!==row.integrationRef?.id&&<button type="button" disabled={disabled||!row.available} onClick={()=>useResult(row,attempt.analysisRunId)}>Select result for {row.label}</button>}</div>)}</td><td><button type="button" disabled={disabled||!row.available} onClick={()=>props.onPrepare(row.id)}>Prepare {row.label}</button></td></tr>)}</tbody></table></div><p>Selecting a result updates the membership draft above. Review and save it to pin that result as collection evidence. A failed attempt keeps the earlier selected result.</p></>}
 </section>
}
