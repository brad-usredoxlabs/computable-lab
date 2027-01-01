import {forwardRef,useCallback,useEffect,useImperativeHandle,useMemo,useRef,useState} from 'react'
import {sequenceApi,draftApi,recordRef} from './api'
import {NativeDraftController,type NativeDraftState} from './nativeDraft'
import {parseDnaFasta} from './fasta'
import {useOligoTask} from './useOligoTask'

interface Oligo {recordId:string;kind:string;label:string;residues:string;length?:number;role?:string;revisionRef?:{id:string};modifications:Array<{position:string;label:string;role:string}>}
interface Selection {recordId:string;role:string}
interface Review {alignmentRunId:string;studyId:string;oligos:Oligo[];policy:any;endpoint?:{label:string;version:string}}
interface Options {config:{roles:string[];defaultRole:string;maxOligos:number;policy:any};semantics?:any;candidates:Oligo[];comparisons:Array<{recordId:string;title:string;status:string}>;warnings:string[]}
interface Saved {recordId:string;status:string;alignmentRunId:string;studyId:string;review:Review;comparison:any;constraints?:Array<{recordId:string;status:string;orientations:Array<{orientation:string;status:string;violations:Array<{constraint:string;columns:number[];positions:Array<{oligoPosition:number;base:string|null}>}>}>}>}
const violationText=(violations:Array<{constraint:string;columns:number[];positions:Array<{oligoPosition:number;base:string|null}>}>)=>violations.map(violation=>violation.constraint==='internal-query-gap'?`internal query gap in alignment column${violation.columns.length===1?'':'s'} ${violation.columns.join(', ')}`:`unmapped original base${violation.positions.length===1?'':'s'} at oligo position${violation.positions.length===1?'':'s'} ${violation.positions.map(position=>`${position.oligoPosition}${position.base?` (${position.base})`:''}`).join(', ')}`).join('; ')
export interface OligoComparisonHandle {propose:(intent:Record<string,unknown>,userRequest?:string)=>void}
export interface OligoComparisonResult {comparison:any;referenceId:string}
interface Props {readOnly?:boolean;studyId:string;alignmentRunId:string;comparisonId?:string;endpoints:Array<{recordId:string;payload:{label:string;version:string}}>;referenceLabels:Record<string,string>;onSaved:(id:string)=>void;onContext:(context:Record<string,unknown>)=>void;onResult:(result:OligoComparisonResult|null)=>void}
const emptyDraft=():NativeDraftState=>({active:false,pending:false,saving:false,incomplete:false,error:'',compiled:null,intent:{}})
const orientationLabel=(value:string)=>value==='as-supplied'?'As supplied':value==='reverse-complement'?'Reverse complement':value==='tie'?'Tie':'No placement'
const choiceType=(row:{kind:string})=>row.kind==='oligo-spec'?'oligo specification':'sequence'
const modificationText=(rows:Oligo['modifications'])=>rows.map(row=>`${row.position}: ${row.label} (${row.role})`).join('; ')
function overlayRuns(aligned:string,states:Map<number,string>) {
 const runs:Array<{text:string;state:string;start:number;end:number}>=[]
 for(let i=0;i<aligned.length;i++) {
  const state=states.get(i+1)??'outside';const previous=runs[runs.length-1]
  if(previous?.state===state){previous.text+=aligned[i];previous.end=i+1}
  else runs.push({text:aligned[i]!,state,start:i+1,end:i+1})
 }
 return runs
}

/** Both overlay orientations share the backbone's one horizontal scrolling container.
 * Hard-constraint status comes from the server-evaluated evidence, never from
 * a browser-side guess: a violating placement is visibly inadmissible. */
export function OligoOverlayRows({comparison,referenceId}:{comparison:any;referenceId:string}) {
 const constraints=new Map<string,any>((comparison?.constraints??[]).map((row:any)=>[row.recordId,row]))
 return <>{(comparison?.oligos??[]).flatMap((oligo:any)=>oligo.orientations.map((orientation:any)=>{
  const match=orientation.perReference.find((row:any)=>row.referenceId===referenceId)
  const states=new Map<number,string>((match?.baseMap??[]).filter((row:any)=>row.alignmentColumn!==null).map((row:any)=>[row.alignmentColumn,row.state]))
  for(const col of match?.queryGapColumns??[])states.set(col,'query-gap')
  const evaluated=constraints.get(oligo.recordId)?.orientations?.find((row:any)=>row.orientation===orientation.orientation)
  const inadmissible=evaluated?.status==='fail'
  return <div className="oligo-overlay-row" key={`${oligo.recordId}:${orientation.orientation}`}><strong>{oligo.label} · {oligo.role} · <span>{orientationLabel(orientation.orientation)}</span></strong>{inadmissible&&<small role="alert" data-constraint="inadmissible">Inadmissible — violates an active hard constraint: {violationText(evaluated.violations)}</small>}<small>{orientation.unmappedBases?`${orientation.unmappedBases} original bases outside fixed alignment columns`:'All original bases accounted for in fixed columns'}</small><pre aria-label={`${oligo.label} ${orientationLabel(orientation.orientation)} overlay`}>{overlayRuns(orientation.aligned,states).map(run=><span key={run.start} data-state={run.state} title={`Alignment ${run.start===run.end?`column ${run.start}`:`columns ${run.start}–${run.end}`} · ${run.state}`}>{run.text}</span>)}</pre></div>
 }))}</>
}
/** Server-declared engine semantics (fixed-backbone fragment placement and its
 * non-claims). Rendered from the semantics contract, never hardcoded prose. */
export function OligoPlacementSemantics({semantics}:{semantics:any}) {
 if(!semantics?.semantics)return null
 return <div className="oligo-placement-semantics" data-testid="oligo-placement-semantics"><p>{semantics.semantics.placement}</p><ul>{(semantics.nonClaims??[]).map((claim:string)=><li key={claim}>{claim}</li>)}</ul></div>
}

export const OligoComparison=forwardRef<OligoComparisonHandle,Props>(function OligoComparison({readOnly=false,studyId,alignmentRunId,comparisonId,endpoints,referenceLabels,onSaved,onContext,onResult},handle) {
 const task=useOligoTask(alignmentRunId,readOnly)
 const [options,setOptions]=useState<Options|null>(null);const [selected,setSelected]=useState<Selection[]>([])
 const [endpointId,setEndpointId]=useState('');const [label,setLabel]=useState('Primer / probe comparison');const [fasta,setFasta]=useState('')
 const [saved,setSaved]=useState<Saved|null>(null);const [draft,setDraft]=useState(emptyDraft);const [adapter,setAdapter]=useState('oligo-placement')
 const [error,setError]=useState('');const [notice,setNotice]=useState('');const [busy,setBusy]=useState(false);const [referenceId,setReferenceId]=useState(()=>Object.keys(referenceLabels)[0]??'')
 const controller=useRef<NativeDraftController|null>(null);const generation=useRef(0);const mounted=useRef(true)
 const checkpointKey=`cl.oligo-review:${alignmentRunId}`
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++}},[])
 const refreshOptions=useCallback(async()=>{const data=await sequenceApi<Options>(`/oligo-placement/options?alignment=${encodeURIComponent(alignmentRunId)}`);if(mounted.current)setOptions(data);return data},[alignmentRunId])
 useEffect(()=>{void refreshOptions().catch(e=>{if(mounted.current)setError(e.message)})},[refreshOptions])
 useEffect(()=>{if(!endpointId&&endpoints[0]&&(!task.owned||task.ready&&task.fields.endpoint===undefined)){setEndpointId(endpoints[0].recordId);task.patch({endpoint:endpoints[0].recordId})}},[endpoints,endpointId,task.owned,task.ready,task.fields.endpoint,task.patch])
 const newController=useCallback((kind:string)=>{
  const next=new NativeDraftController(body=>task.owned?task.compile(body):draftApi('/compile',body),body=>task.owned?task.accept(body):draftApi('/accept',body),state=>{
   if(!mounted.current)return;setDraft(state)
   if(task.owned)return
   try{if(state.active&&state.compiled)sessionStorage.setItem(checkpointKey,JSON.stringify({adapter:kind,...next.checkpoint()}));if(!state.active)sessionStorage.removeItem(checkpointKey)}catch{setError('The browser cannot retain this review. Keep the page open until acceptance completes.')}
  },kind)
  controller.current=next;setAdapter(kind);return next
 },[checkpointKey,task.owned,task.compile,task.accept])
 const loadSaved=useCallback(async(id:string)=>{
  const current=++generation.current;const data=await sequenceApi<Saved>(`/oligo-placement/${encodeURIComponent(id)}`)
  if(!mounted.current||current!==generation.current)return
  if(data.alignmentRunId!==alignmentRunId||data.studyId!==studyId)throw new Error('This comparison belongs to a different reference alignment or project.')
  setSaved(data);if(data.status==='succeeded')setError('')
  if(!task.owned&&!controller.current?.state.active)setSelected(data.review.oligos.map(row=>({recordId:row.recordId,role:row.role!})))
 },[alignmentRunId,studyId,task.owned])
 const currentComparisonId=task.owned?task.execution?.runId:comparisonId
 useEffect(()=>{
  if(currentComparisonId)void loadSaved(currentComparisonId).catch(e=>{if(mounted.current)setError(e.message)})
  else setSaved(null)
 },[currentComparisonId,loadSaved,task.execution?.phase])
 useEffect(()=>{
  if(task.owned||readOnly)return
  try {
   const raw=JSON.parse(sessionStorage.getItem(checkpointKey)??'null')
   if(!raw?.compiled||!raw.intent)return
   newController(raw.adapter).restore(raw.compiled,raw.intent,raw.baseline??{},raw.incomplete===true)
   if(raw.intent.oligos){setSelected(raw.intent.oligos.map((row:any)=>({recordId:row.ref.id,role:row.role})));setLabel(raw.intent.label);setEndpointId(raw.intent.endpointRef.id)}
   if(raw.intent.sequences)setFasta(raw.intent.sequences.map((row:any)=>`>${row.label}\n${row.residues}`).join('\n'))
  }catch{sessionStorage.removeItem(checkpointKey)}
 },[checkpointKey,newController,task.owned,readOnly])
 const restoreKey=useRef('')
 useEffect(()=>{
  const snapshot=task.snapshot
  if(!task.owned||!snapshot||restoreKey.current===snapshot.key)return
  restoreKey.current=snapshot.key
  if(Array.isArray(snapshot.fields.selection))setSelected(snapshot.fields.selection)
  if(typeof snapshot.fields.label==='string')setLabel(snapshot.fields.label)
  if(typeof snapshot.fields.endpoint==='string')setEndpointId(snapshot.fields.endpoint)
  if(snapshot.review&&controller.current?.state.compiled?.reviewHash!==snapshot.review.reviewHash)newController('oligo-placement').restore(snapshot.review,snapshot.review.normalizedIntent?.payload??snapshot.review.projection,{},task.status==='saving')
  else if(!snapshot.review&&controller.current?.state.active&&!controller.current.state.pending&&!controller.current.state.saving){controller.current=null;setDraft(emptyDraft())}
 },[task.owned,task.snapshot,newController])
 const propose=useCallback((kind:string,intent:Record<string,any>,userRequest?:string)=>{
  setError('');let active=controller.current;if(!active||adapter!==kind||!active.state.active)active=newController(kind)
  active.propose({selected,label,endpointId,fasta},intent,undefined,userRequest)
 },[adapter,newController,selected,label,endpointId,fasta])
 const candidates=useMemo(()=>options?.candidates??[],[options])
 const reviewComparison=useCallback((selection=selected,name=label,endpoint=endpointId)=>{
  propose('oligo-placement',{operation:'prepare_oligo_placement',label:name,alignmentRef:recordRef(alignmentRunId,'analysis-run'),endpointRef:recordRef(endpoint,'sequence-endpoint'),oligos:selection.map(row=>({ref:recordRef(row.recordId,candidates.find(c=>c.recordId===row.recordId)?.kind??saved?.review.oligos.find(c=>c.recordId===row.recordId)?.kind??'sequence'),role:row.role}))})
 },[selected,label,endpointId,propose,alignmentRunId,candidates,saved])
 useImperativeHandle(handle,()=>({propose(intent,userRequest){
  if(readOnly){setError('Use Revise saved comparison to change this decision.');return}
  if(intent.operation==='prepare_oligo_placement') {
   if((intent.alignmentRef as {id?:string})?.id!==alignmentRunId){setError('Keep this reference alignment fixed; open the other alignment to compare against it.');return}
   propose('oligo-placement',intent,userRequest);setSelected((intent.oligos as any[]).map(row=>({recordId:row.ref.id,role:row.role})));setLabel(String(intent.label));setEndpointId(String((intent.endpointRef as {id:string}).id));return
  }
  if(intent.operation==='import_sequences'){propose('sequence-ingestion',{...intent,studyId},userRequest);setFasta((intent.sequences as any[]).map(row=>`>${row.label}\n${row.residues}`).join('\n'));return}
  if(intent.operation==='create_oligo'||intent.operation==='save_sequence'){propose('sequence-authoring',{...intent,sequence:{...(intent.sequence as Record<string,unknown>),links:{studyId}}},userRequest);return}
  setError('Choose or import oligos, then review their comparison against this saved alignment.')
 }}),[alignmentRunId,propose,studyId,readOnly])
 function updateSelection(next:Selection[]){setSelected(next);task.patch({selection:next,label,endpoint:endpointId});if(draft.active&&adapter==='oligo-placement')reviewComparison(next)}
 function reject() {
  if(task.owned){void task.reject().catch(e=>setError(e.message));return}
  const before=controller.current?.reject();if(!before)return
  if(before.selected)setSelected(before.selected);if(before.label)setLabel(before.label);if(before.endpointId)setEndpointId(before.endpointId);if(typeof before.fasta==='string')setFasta(before.fasta)
 }
 async function execute(id:string) {
  setBusy(true);setError('')
  try{await sequenceApi(`/oligo-placement/${encodeURIComponent(id)}/execute`,{});await loadSaved(id);await refreshOptions()}
  catch(e){setError((e as Error).message);try{await loadSaved(id)}catch{/* Retain the execution failure. */}}
  finally{if(mounted.current)setBusy(false)}
 }
 async function accept(kind=adapter) {
  setError('')
  try {
   const result=await controller.current!.accept()
   if(task.owned)return
   if(kind==='oligo-placement'){onSaved(result.recordId);await execute(result.recordId)}
   else {
    const data=await refreshOptions();const ids=kind==='sequence-ingestion'?result.sequences.map((row:any)=>row.recordId):[result.recordId]
    setSelected(previous=>[...previous.filter(row=>!ids.includes(row.recordId)),...ids.map((id:string)=>({recordId:id,role:data.config.defaultRole}))]);setFasta('');setNotice(`Imported ${ids.length} sequence${ids.length===1?'':'s'} for comparison.`)
   }
  }catch(e){setError((e as Error).message)}
 }
 async function runComparison(newAttempt=false){
  setBusy(true);setError('')
  try{
   if(task.owned){task.patch({selection:selected,label,endpoint:endpointId});await task.run(newAttempt)}
   else{reviewComparison();await controller.current!.idle();await accept('oligo-placement')}
  }catch(e){setError((e as Error).message)}finally{if(mounted.current)setBusy(false)}
 }
 const workingReview=draft.compiled?.result?.review as Review|undefined
 const locked=busy||draft.saving||draft.incomplete||task.status==='saving'||!task.ready||task.owned&&['queued','running','uncertain'].includes(task.execution?.phase)
 const result=saved?.status==='succeeded'?saved.comparison:null
 useEffect(()=>{onResult(result?{comparison:{...result,constraints:saved?.constraints??[]},referenceId}:null)},[result,referenceId,onResult,saved?.constraints])
 useEffect(()=>{onContext({sourceAlignmentId:alignmentRunId,comparisonRunId:saved?.recordId,status:saved?.status,selection:selected,candidates:candidates.map(({recordId,kind,label,length})=>({id:recordId,kind,label,length})),...(draft.active?{draft:draft.intent,diagnostics:draft.compiled?.diagnostics}:{})})},[alignmentRunId,saved?.recordId,saved?.status,selected,candidates,draft,onContext])
 const displayedRows=workingReview?.oligos??saved?.review.oligos??[]
 const displayedPolicy=workingReview?.policy??saved?.review.policy??options?.config.policy
 const authoritativeCandidates=candidates.map(row=>displayedRows.find(saved=>saved.recordId===row.recordId)??row)
 return <section data-journey-board="oligo-comparison" tabIndex={-1} className="oligo-comparison" aria-label="Primer and probe comparison">
  <h2>Primers and probes</h2><p>Compare both orientations while keeping the saved reference alignment fixed.</p>
  {!options&&!error&&<p role="status">Loading eligible oligos…</p>}
  {saved&&<p role="status">Saved comparison · {saved.status}</p>}
  {result&&<>
   <label>Inspect reference<select aria-label="Inspect reference" value={referenceId} onChange={e=>setReferenceId(e.target.value)}>{result.backbone.map((row:any)=><option key={row.sequenceId} value={row.sequenceId}>{referenceLabels[row.sequenceId]??row.sequenceId}</option>)}</select></label>
   <p className="sequence-hint">Overlay colors compare against this reference: exact match, compatible ambiguity, mismatch, or gap. Scores sum across all reference rows.</p>
   <OligoComparisonSummary comparison={result} labels={referenceLabels} constraints={saved?.constraints}/>
   <OligoPlacementSemantics semantics={options?.semantics}/>
  </>}
  {task.owned&&task.execution&&<p role="status">Comparison attempt: {task.execution.phase}. {task.execution.phase==='queued'?'The saved run is ready; resume it explicitly.':task.execution.phase==='uncertain'?'Inspect the existing run before starting another.':''}</p>}
  {task.owned&&task.execution?.phase==='queued'&&<button disabled={busy} onClick={()=>void task.run().catch(e=>setError(e.message))}>Resume saved comparison</button>}
  {task.owned&&task.execution?.error&&<p role="alert">{task.execution.error}</p>}
  {!readOnly&&!task.owned&&saved?.status==='queued'&&<button disabled={busy} onClick={()=>void execute(saved.recordId)}>Run saved comparison</button>}
  {saved?.status==='running'&&<><p>The saved comparison is running.</p><button disabled={busy} onClick={()=>void loadSaved(saved.recordId)}>Refresh comparison status</button></>}
  {saved?.status==='failed'&&<p role="alert">Comparison failed. The reference alignment is unchanged. Review a new comparison to try again.</p>}
  {!readOnly&&draft.active&&<div className="sequence-review-bar" aria-label="Review oligo comparison">
   <strong>{draft.pending?'Compiling review…':adapter==='oligo-placement'?'Review both orientations against the fixed alignment':'Review new DNA for comparison'}</strong>
   {workingReview?.oligos.map(row=><div key={row.recordId}><span>{row.label} · {row.role}</span><pre className="oligo-reviewed-bases">{row.residues}</pre>{row.modifications?.length>0&&<small>{modificationText(row.modifications)}</small>}</div>)}
   {adapter==='sequence-authoring'&&draft.compiled?.projection.sequence&&<div><strong>{draft.compiled.projection.sequence.label}</strong><pre className="oligo-reviewed-bases">{draft.compiled.projection.sequence.residues}</pre><small>{modificationText(draft.compiled.projection.modifications??[])}</small></div>}
   {adapter==='oligo-placement'&&<p>MAFFT compares as supplied and reverse complement. The saved backbone stays fixed; unmapped bases count against the score.</p>}
   {adapter==='oligo-placement'&&<OligoPlacementSemantics semantics={options?.semantics}/>}
   {workingReview?.endpoint&&<p>Engine: {workingReview.endpoint.label} · {workingReview.endpoint.version}</p>}
   <button disabled={busy||draft.saving||draft.pending||!draft.compiled?.canAccept} onClick={()=>void accept()}>{draft.incomplete?'Retry original action':adapter==='oligo-placement'?'Run comparison':'Accept and import DNA'}</button>
   <button disabled={locked} onClick={reject}>Reject</button>
   {draft.compiled?.diagnostics.map((row,i)=><p role="alert" key={i}>{row.message}</p>)}
  </div>}
  {!readOnly&&<details open={!saved||draft.active||task.owned&&task.execution?.phase==='failed'}><summary>{saved?'Compare another selection':'Choose primers and probes'}</summary>
  <fieldset disabled={locked} className={draft.active?'sequence-native-fields sequence-proposed':''}>
   <legend>Choose sequences and their role in this comparison</legend>
   {authoritativeCandidates.map(row=><div className="oligo-choice" key={row.recordId}><label><input type="checkbox" aria-label={`Compare ${row.label} (${choiceType(row)})`} checked={selected.some(s=>s.recordId===row.recordId)} onChange={e=>updateSelection(e.target.checked?[...selected,{recordId:row.recordId,role:options!.config.defaultRole}]:selected.filter(s=>s.recordId!==row.recordId))}/><span>{row.label}<small>{choiceType(row)} · {row.residues.length} bases{row.modifications?.length?` · ${modificationText(row.modifications)}`:''}</small></span></label><label className="oligo-role">Role<select aria-label={`Role for ${row.label} (${choiceType(row)})`} value={selected.find(s=>s.recordId===row.recordId)?.role??options?.config.defaultRole??''} disabled={!selected.some(s=>s.recordId===row.recordId)} onChange={e=>updateSelection(selected.map(s=>s.recordId===row.recordId?{...s,role:e.target.value}:s))}>{options?.config.roles.map(role=><option key={role} value={role}>{role}</option>)}</select></label></div>)}
   {options&&!candidates.length&&<p>No eligible oligos are available yet. Add their DNA below.</p>}
   <label>Comparison name<input aria-label="Comparison name" value={label} onChange={e=>{setLabel(e.target.value);task.patch({label:e.target.value});if(draft.active&&adapter==='oligo-placement')reviewComparison(selected,e.target.value)}}/></label>
   <details><summary>Advanced comparison settings</summary><label>Comparison MAFFT endpoint<select aria-label="Comparison MAFFT endpoint" value={endpointId} onChange={e=>{setEndpointId(e.target.value);task.patch({endpoint:e.target.value});if(draft.active&&adapter==='oligo-placement')reviewComparison(selected,label,e.target.value)}}><option value="">Choose MAFFT…</option>{endpoints.map(row=><option key={row.recordId} value={row.recordId}>{row.payload.label} · {row.payload.version}</option>)}</select></label></details>
   {!draft.active&&<button disabled={!selected.length||!label.trim()||!endpointId||!options} onClick={()=>void runComparison(task.execution?.phase==='failed')}>{task.owned&&task.execution?.phase==='failed'?'Start a new comparison':'Run comparison'}</button>}
   {task.owned&&<><p>Add a missing primer or probe, then return to this selection.</p><button onClick={()=>void task.add('primer').catch(e=>setError(e.message))}>Add primer</button><button onClick={()=>void task.add('probe').catch(e=>setError(e.message))}>Add probe</button></>}
  </fieldset>
  {!task.owned&&<details open={options?.candidates.length===0}><summary>Add DNA for comparison</summary><fieldset disabled={locked||draft.active&&adapter==='sequence-authoring'}><label>Primer / probe FASTA file<input aria-label="Primer / probe FASTA file" type="file" accept=".fa,.fasta,.fna,.txt" onChange={e=>{const file=e.target.files?.[0];if(file)void file.text().then(value=>{setFasta(value);if(draft.active)controller.current?.reject()}).catch(e=>setError(e.message))}}/></label><label>Primer / probe FASTA<textarea aria-label="Primer / probe FASTA" spellCheck={false} rows={5} value={fasta} onChange={e=>{setFasta(e.target.value);if(draft.active)controller.current?.reject()}}/></label><button disabled={!fasta.trim()||!options} onClick={()=>{try{propose('sequence-ingestion',{operation:'import_sequences',studyId,sequences:parseDnaFasta(fasta)})}catch(e){setError((e as Error).message)}}}>Review DNA import</button></fieldset></details>}
  </details>}
  <details><summary>Scoring policy</summary><p>Computational comparison; a higher score does not establish experimental binding. MAFFT places fragments against the reference profile, then both orientations are scored at those positions.</p><p>Exact {displayedPolicy?.scores.exact}; compatible ambiguity {displayedPolicy?.scores.compatible}; mismatch {displayedPolicy?.scores.mismatch}; reference gap {displayedPolicy?.scores.referenceGap}; query gap {displayedPolicy?.scores.queryGap}; unmapped base {displayedPolicy?.scores.unmapped}.</p><OligoPlacementSemantics semantics={options?.semantics}/></details>
  {(options?.comparisons??[]).filter(row=>row.recordId!==comparisonId).map(row=><p key={row.recordId}><button disabled={locked} onClick={()=>onSaved(row.recordId)}>Reopen {row.title} · {row.status}</button></p>)}
  {options?.warnings.map((warning,i)=><p key={i}>{warning}</p>)}
  {busy&&<p role="status">Comparing both orientations…</p>}{notice&&<p role="status">{notice}</p>}{(error||draft.error||task.error)&&<p role="alert">{error||draft.error||task.error}</p>}
 </section>
})

function OligoComparisonSummary({comparison,labels,constraints=[]}:{comparison:any;labels:Record<string,string>;constraints?:Array<{recordId:string;status:string;orientations:Array<{orientation:string;status:string;violations:Array<any>}>}>}) {
 const evaluated=new Map(constraints.map(row=>[row.recordId,row]))
 return <>{comparison.oligos.map((oligo:any)=>{const status=evaluated.get(oligo.recordId);return <article key={oligo.recordId} className="oligo-comparison-result" data-constraint-status={status?.status}><h3>{oligo.label} · {oligo.role}</h3>{status&&<p data-testid={`oligo-constraint-${oligo.recordId}`} role={status.status==='fail'?'alert':undefined}>Hard constraints: <strong>{status.status==='fail'?'Inadmissible':status.status==='pass'?'satisfied':'not evaluated'}</strong>{status.status==='fail'&&<span> — {violationText(status.orientations.flatMap((row:any)=>row.violations??[]))}</span>}</p>}<p>Preferred orientation: <strong>{orientationLabel(oligo.preferredOrientation)}</strong></p><p>{oligo.orientations.map((orientation:any)=><span className="oligo-score" key={orientation.orientation}>{orientationLabel(orientation.orientation)}: <strong>{orientation.score}</strong> · {orientation.unmappedBases} unmapped bases</span>)}</p><details><summary>Placements, mismatches and coordinates</summary>{oligo.perReference.map((reference:any)=><div key={reference.referenceId} className="oligo-reference-result"><h4>{labels[reference.referenceId]??reference.referenceId} · {orientationLabel(reference.preferredOrientation)}</h4>{oligo.orientations.map((orientation:any)=>{const row=orientation.perReference.find((r:any)=>r.referenceId===reference.referenceId);if(!row)return null;const mismatches=row.baseMap.filter((b:any)=>b.state==='mismatch').map((b:any)=>b.oligoPosition).sort((a:number,b:number)=>a-b);return <div key={orientation.orientation}><strong>{orientationLabel(orientation.orientation)} · score {row.score}</strong><p>{row.referenceStart===null?'No mapped reference positions':`Reference ${row.referenceStart}–${row.referenceEnd}; alignment columns ${row.alignmentStart}–${row.alignmentEnd}; oligo 5′ at ${row.fivePrimeReference??'no reference base'}, 3′ at ${row.threePrimeReference??'no reference base'}.`}</p><p>{row.exact} exact · {row.compatible} compatible · {row.mismatches} mismatches · {row.referenceGaps} reference gaps · {row.queryGaps} query gaps · {row.unmappedBases} unmapped.</p>{mismatches.length>0&&<p>Mismatch positions in the original oligo: {mismatches.join(', ')}.</p>}{row.unmappedBases>0&&<p>Original bases outside fixed alignment columns: {row.baseMap.filter((base:any)=>base.state==='unmapped').map((base:any)=>`${base.oligoPosition} (${oligo.residues[base.oligoPosition-1]})`).join(', ')}.</p>}</div>})}</div>)}</details></article>;})}</>
}
