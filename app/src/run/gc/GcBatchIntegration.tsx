import {Fragment,useEffect,useMemo,useState} from 'react'
import {gcReviewApi,type GcReviewState} from './gcReviewClient'
import {collectDefaults} from '../../analysis/ParameterForm'
import {apiClient} from '../../shared/api/client'
import type {GcReviewController} from './GcIntegrationReview'
import type {GcCollectionView,GcCollectionRow,GcSampleInput} from './GcSampleCollection'
import './GcBatchIntegration.css'

interface Props {
  collection:GcCollectionView;
  draft:GcSampleInput[];
  disabled:boolean;
  controller:GcReviewController;
  onUpdated:()=>void;
  onDraft:(samples:GcSampleInput[])=>void;
  onPrepareSample:(sampleId:string)=>void;
}

export function GcBatchIntegration({collection,draft,disabled,controller,onUpdated,onDraft,onPrepareSample}:Props){
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [expanded,setExpanded]=useState<Set<string>>(new Set());
  const [states,setStates]=useState<Record<string,GcReviewState>>({});
  const [peaks,setPeaks]=useState<Record<string,Record<string,unknown>[]>>({});
  const [busy,setBusy]=useState<Record<string,boolean>>({});
  const [menuOpen,setMenuOpen]=useState<string|null>(null);
  const [error,setError]=useState('');

  const samples=collection.payload.samples;
  const sampleIds=useMemo(()=>new Set(samples.map(s=>s.id)),[samples]);

  // Drop stale selections when the collection changes.
  useEffect(()=>{setSelected(prev=>new Set([...prev].filter(id=>sampleIds.has(id))))},[sampleIds]);

  const toggle=(id:string)=>{
    const next=new Set(selected);
    if(next.has(id))next.delete(id);else next.add(id);
    setSelected(next);
  };
  const allSelected=samples.length>0&&selected.size===samples.length;
  const toggleAll=()=>setSelected(allSelected?new Set():new Set(samples.map(s=>s.id)));

  const loadReviewState=async(row:GcCollectionRow)=>{
    if(states[row.measurementRef.id])return states[row.measurementRef.id];
    try{
      const state=await gcReviewApi.load('',row.measurementRef.id);
      setStates(current=>({...current,[row.measurementRef.id]:state}));
      return state;
    }catch(e){setError((e as Error).message);return null}
  };

  const loadPeaks=async(row:GcCollectionRow,runId:string)=>{
    try{
      const {record}=await apiClient.getAnalysisRun(runId);
      const refs=(record.payload.outputManifest as Record<string,any>)?.artifactRefs as Record<string,any>|undefined;
      const peakId=refs?.peaks?.artifactRecordId as string|undefined;
      if(!peakId)return;
      const artifact=await apiClient.getRecord(peakId);
      const table=(artifact.payload.inlineValue??await apiClient.getAnalysisArtifactContent(peakId)) as Record<string,any>;
      setPeaks(current=>({...current,[row.id]:Array.isArray(table.rows)?table.rows:[]}));
      setExpanded(current=>new Set([...current,row.id]));
    }catch(e){setError((e as Error).message)}
  };

  const integrate=async(row:GcCollectionRow)=>{
    if(disabled||busy[row.id])return;
    setBusy(current=>({...current,[row.id]:true}));setError('');
    try{
      const state=await loadReviewState(row);
      if(!state)throw new Error('Could not load integration settings for this sample.');
      const parameters=collectDefaults(state.policy.parameterSchema);
      const compiled=await gcReviewApi.compile({operation:'integrate-gc',measurementId:row.measurementRef.id,parameters});
      if(!compiled.canAccept)throw new Error(compiled.diagnostics.map(d=>d.message).join('\n')||'Integration settings are not acceptable.');
      const accepted=await gcReviewApi.accept(compiled);
      if(!accepted.analysisRunId)throw new Error('Integration was accepted but produced no run.');
      await controller.execute(accepted.analysisRunId);
      await loadPeaks(row,accepted.analysisRunId);
      onUpdated();
    }catch(e){setError((e as Error).message)}finally{setBusy(current=>({...current,[row.id]:false}))}
  };

  const integrateSelected=async()=>{
    for(const row of samples)if(selected.has(row.id)&&row.state!=='ready')await integrate(row);
  };

  const selectResult=(row:GcCollectionRow,analysisRunId:string)=>{
    const input={measurementId:row.measurementRef.id,analysisRunId,label:row.label};
    const index=draft.findIndex(s=>s.measurementId===row.measurementRef.id);
    onDraft(index<0?[...draft,input]:draft.map((item,i)=>i===index?input:item));
  };

  const togglePeaks=async(row:GcCollectionRow)=>{
    if(expanded.has(row.id)){setExpanded(current=>{const next=new Set(current);next.delete(row.id);return next});return}
    const runId=row.integrationRef?.id??row.attempts.find(a=>a.status==='succeeded')?.analysisRunId;
    if(runId)await loadPeaks(row,runId);
  };

  return <div className="gc-batch-integration">
   {error&&<p role="alert">{error}</p>}
   <div className="gc-batch-integration__toolbar">
    <label className="gc-batch-integration__select-all"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all samples"/> Select all</label>
    {selected.size>0&&<button type="button" className="gc-batch-integration__bulk" disabled={disabled||[...selected].every(id=>samples.find(s=>s.id===id)?.state==='ready')} onClick={()=>void integrateSelected()}>Integrate selected</button>}
   </div>
   <table className="gc-batch-integration__table">
    <thead><tr><th scope="col"><span className="sr-only">Select</span></th><th scope="col">Sample</th><th scope="col">Status</th><th scope="col">Selected integration</th><th scope="col">Actions</th></tr></thead>
    <tbody>
     {samples.map(row=>{
      const succeeded=row.attempts.filter(a=>a.status==='succeeded');
      const failed=row.attempts.some(a=>a.status==='failed');
      const isBusy=busy[row.id];
      const isExpanded=expanded.has(row.id);
      const peakRows=peaks[row.id]??[];
      const draftIndex=draft.findIndex(s=>s.measurementId===row.measurementRef.id);
      const draftRunId=draftIndex>=0?draft[draftIndex]!.analysisRunId:undefined;
      return <Fragment key={row.id}>
       <tr aria-current={row.available?undefined:'true'}>
        <td><input type="checkbox" checked={selected.has(row.id)} onChange={()=>toggle(row.id)} aria-label={`Select ${row.label}`}/></td>
        <th scope="row">{row.label}</th>
        <td>
         {row.state==='ready'?<span className="gc-batch-integration__status gc-batch-integration__status--ready">Ready</span>:<span className="gc-batch-integration__status gc-batch-integration__status--pending">Needs integration</span>}
         {failed&&<span className="gc-batch-integration__status gc-batch-integration__status--failed">Failed attempt</span>}
         {row.diagnostic&&<p role="alert" className="gc-batch-integration__diagnostic">{row.diagnostic}</p>}
        </td>
        <td>{draftRunId??row.integrationRef?.id??'—'}{succeeded.length>1&&<small>{succeeded.length} successful attempts</small>}</td>
        <td className="gc-batch-integration__actions">
         {row.state!=='ready'&&row.available&&<button type="button" disabled={disabled||isBusy} onClick={()=>void integrate(row)}>{isBusy?'Integrating…':'Integrate'}</button>}
         <div className="gc-batch-integration__menu">
          <button type="button" aria-haspopup="menu" aria-expanded={menuOpen===row.id} aria-label={`Options for ${row.label}`} onClick={(e)=>{e.stopPropagation();setMenuOpen(menuOpen===row.id?null:row.id)}}>⋯</button>
          {menuOpen===row.id&&<div className="gc-batch-integration__menu-popover" role="menu">
           {row.state==='ready'&&<button type="button" role="menuitem" onClick={()=>{setMenuOpen(null);void togglePeaks(row)}}>{isExpanded?'Hide peaks':'Show peaks'}</button>}
           {succeeded.length>1&&<div className="gc-batch-integration__submenu" role="menu">
            <span role="menuitem">Re-select integration</span>
            {succeeded.map(a=><button key={a.analysisRunId} type="button" role="menuitem" className={draftRunId===a.analysisRunId||row.integrationRef?.id===a.analysisRunId?'gc-batch-integration__current':''} onClick={()=>{setMenuOpen(null);selectResult(row,a.analysisRunId)}}>{a.analysisRunId}</button>)}
           </div>}
           <button type="button" role="menuitem" onClick={()=>{setMenuOpen(null);onPrepareSample(row.id)}}>Advanced integration settings…</button>
          </div>}
         </div>
        </td>
       </tr>
       {isExpanded&&peakRows.length>0&&<tr className="gc-batch-integration__peak-row"><td colSpan={5}>
        <table>
         <thead><tr><th>Peak</th><th>RT (min)</th><th>Area (pA·min)</th><th>Area %</th><th>Flags</th></tr></thead>
         <tbody>{peakRows.map((p,i)=>{const peak=Number(p.peak),rt=Number(p.rt_min),area=Number(p.area_pa_min),percent=Number(p.area_percent),flags=Array.isArray(p.flags)?p.flags as string[]:[],saturated=Boolean(p.saturated);return <tr key={i}><td>{peak}</td><td>{Number.isFinite(rt)?rt.toFixed(3):'—'}</td><td>{Number.isFinite(area)?area.toFixed(2):'—'}</td><td>{Number.isFinite(percent)?percent.toFixed(2):'—'}</td><td>{flags.length?flags.join(', '):saturated?'SATURATED':'—'}</td></tr>})}</tbody>
        </table>
       </td></tr>}
      </Fragment>;
     })}
    </tbody>
   </table>
   {samples.length===0&&<p>No samples in this collection yet.</p>}
  </div>;
}
