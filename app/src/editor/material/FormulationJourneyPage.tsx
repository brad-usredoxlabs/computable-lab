import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '../../shared/shell'
import { useMaterialSearch } from '../../event-editor/material/useMaterialSearch'
import { ontologyRefFromCandidate, type Ref } from '../../shared/ref'
import { SolventPicker, type PickedSolvent } from '../../event-editor/material/SolventPicker'
import { useCreationField } from '../../collections/useCreationField'
import { useWorkstateProposalFlow } from '../../shared/ai/useWorkstateProposalFlow'
import { materialJourneyCheckpoint, materialReturnBinding, materialReturnHref } from '../../agent/materialCreation'
import { withInferredConcentrationBasis, CONCENTRATION_UNITS } from '../../types/material'
import { getCurrentUserId } from '../../shared/api/base'

export function FormulationJourneyPage() {
  const [params]=useSearchParams()
  const checkpoint=materialJourneyCheckpoint(params)
  return <AppShell brand="Prepare a local formulation"><PreparationForm key={checkpoint?.checkpointId ?? 'library'} /></AppShell>
}
function PreparationForm() {
  const [params]=useSearchParams(), navigate=useNavigate()
  const checkpoint=materialJourneyCheckpoint(params), attempt=checkpoint?.checkpointId
  const search=useMaterialSearch()
  const [compound,setCompound]=useCreationField<Ref|null>(attempt,'prep.compound',null)
  const [solvent,setSolvent]=useCreationField<PickedSolvent|null>(attempt,'prep.solvent',null)
  const [name,setName]=useCreationField(attempt,'prep.name',params.get('prefillName')??'')
  const [concentration,setConcentration]=useCreationField(attempt,'prep.concentration','')
  const [unit,setUnit]=useCreationField(attempt,'prep.unit','')
  const [volume,setVolume]=useCreationField(attempt,'prep.volume','')
  const [volumeUnit,setVolumeUnit]=useCreationField(attempt,'prep.volumeUnit','')
  const [preparedOn,setPreparedOn]=useCreationField(attempt,'prep.preparedOn','')
  const [storage,setStorage]=useCreationField(attempt,'prep.storage','')
  const [attested,setAttested]=useCreationField(attempt,'prep.attested',false)
  const flow=useWorkstateProposalFlow({storageKey:`cl.preparation.${getCurrentUserId()}.${attempt??'library'}`,
    onAccepted:async result=>{
      if(!result.materialId||!result.materialSpecId||!result.recipeId||!result.instanceRecordId||!result.derivationId)throw new Error('The accepted preparation has no complete stock identity.')
      if(!checkpoint){navigate(`/record/${encodeURIComponent(result.instanceRecordId)}`);return}
      const binding=await materialReturnBinding(checkpoint,result.materialId,undefined,{specId:result.materialSpecId,recipeId:result.recipeId,instanceId:result.instanceRecordId,derivationId:result.derivationId})
      navigate(materialReturnHref(params.get('returnTo')??'',binding))
    }})
  useEffect(()=>{search.setQuery(params.get('prefillName')??'')},[])
  const review=Boolean(flow.card), busy=flow.card?.phase==='compiling'
  const valid=compound && solvent && name.trim() && Number(concentration)>0 && unit && Number(volume)>0 && volumeUnit && preparedOn && attested
  async function compile() {
    if(!valid||!compound||!solvent)return
    const solventRef=solvent.kind==='record'?{kind:'record',id:solvent.recordId,type:'material',label:solvent.label}:solvent
    await flow.proposeWorkstate('formulation-preparation',{operation:'compose-formulation-preparation',compound,solvent:solventRef,name:name.trim(),
      concentration:withInferredConcentrationBasis({value:Number(concentration),unit}),
      preparation:{attested,preparedOn:new Date(preparedOn).toISOString(),volume:{value:Number(volume),unit:volumeUnit},...(storage.trim()?{storageLocation:storage.trim()}:{})}})
  }
  return <div style={{padding:'1rem',maxWidth:800}}>
    <h1>Prepare a local formulation</h1>
    <p>Record the compound, formulation and prepared stock separately. No material or inventory is saved until you accept the compiled preparation.</p>
    <fieldset disabled={review}>
      <legend>Formulation and ontology links</legend>
      <label>Find compound<input value={search.query} onChange={e=>search.setQuery(e.target.value)} /></label>
      {search.loadingOntology&&<p>Searching ontologies…</p>}
      {search.error&&<p role="alert">{search.error}</p>}
      <ul>{search.localResults.filter(item=>item.kind==='material').map(item=><li key={item.recordId}><button type="button" onClick={()=>setCompound({kind:'record',id:item.recordId,type:'material',label:item.title})}>{item.title} · saved concept</button></li>)}</ul>
      <ul>{search.ontologyResults.map(candidate=><li key={`${candidate.source}:${candidate.curie}`}><button type="button" title={candidate.definition||candidate.label}
        onClick={()=>setCompound(ontologyRefFromCandidate(candidate))}>{candidate.curie} — {candidate.label}</button></li>)}</ul>
      {compound&&<p>Compound: {compound.label} · {compound.id}</p>}
      <label>Stock name<input value={name} onChange={e=>setName(e.target.value)} /></label>
      <label>Stock concentration<input type="number" min="0" step="any" value={concentration} onChange={e=>setConcentration(e.target.value)} /></label>
      <label>Concentration unit<select value={unit} onChange={e=>setUnit(e.target.value)}><option value="">Choose unit</option>{CONCENTRATION_UNITS.map(value=><option key={value.value} value={value.value}>{value.label}</option>)}</select></label>
      <p>Solvent</p><SolventPicker picked={solvent} onChange={setSolvent} />
    </fieldset>
    <fieldset disabled={review}>
      <legend>Prepared stock attestation</legend>
      <p>A saved recipe does not establish that a physical stock exists. Enter the amount actually prepared.</p>
      <label>Amount prepared<input type="number" min="0" step="any" value={volume} onChange={e=>setVolume(e.target.value)} /></label>
      <label>Prepared volume unit<select value={volumeUnit} onChange={e=>setVolumeUnit(e.target.value)}><option value="">Choose unit</option>{['uL','mL','L'].map(value=><option key={value}>{value}</option>)}</select></label>
      <label>Prepared on<input type="datetime-local" value={preparedOn} onChange={e=>setPreparedOn(e.target.value)} /></label>
      <label>Storage location (optional)<input value={storage} onChange={e=>setStorage(e.target.value)} /></label>
      <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)} />I attest that this amount of the reviewed formulation was prepared.</label>
    </fieldset>
    {!review&&<button type="button" disabled={!valid} onClick={()=>void compile()}>Review prepared stock</button>}
    {flow.card&&<section aria-label="Review prepared stock"><h2>Review prepared stock</h2><p>{flow.card.summary}</p>
      {flow.card.diagnostics?.map((diagnostic,index)=><p role="alert" key={index}>{diagnostic.message}</p>)}
      {flow.card.phase==='review'&&<button type="button" onClick={()=>void flow.acceptWorkstate()}>Accept prepared stock</button>}
      {flow.card.phase==='blocked'&&<p>If a save was interrupted, reload this page to retry the same reviewed preparation.</p>}
      <button type="button" disabled={busy} onClick={flow.rejectWorkstate}>Edit or discard preparation</button>
    </section>}
  </div>
}
