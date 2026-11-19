import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { parse } from 'yaml'
import preparationPolicyRaw from '../../../../config/drafting/formulation-preparation.yaml?raw'
import preparationSchemaRaw from '../../../../schema/workflow/formulation-preparation-intent.schema.yaml?raw'
import entrySchemaRaw from '../../../../schema/core/datatypes/composition-entry.schema.yaml?raw'
import { AppShell } from '../../shared/shell'
import { useMaterialSearch } from '../../event-editor/material/useMaterialSearch'
import { ontologyRefFromCandidate, type Ref } from '../../shared/ref'
import { SolventPicker, type PickedSolvent } from '../../event-editor/material/SolventPicker'
import { useCreationField } from '../../collections/useCreationField'
import { useWorkstateProposalFlow } from '../../shared/ai/useWorkstateProposalFlow'
import { materialJourneyCheckpoint, materialReturnBinding, materialReturnHref } from '../../agent/materialCreation'
import { withInferredConcentrationBasis, CONCENTRATION_UNITS } from '../../types/material'
import { apiClient } from '../../shared/api/client'
import { getCurrentUserId } from '../../shared/api/base'

const preparationPolicy = parse(preparationPolicyRaw) as {mixture:{units:string[];defaultRole:string};biological:{densityOriginLabels:Record<string,string>}}
const mixturePolicy = preparationPolicy.mixture
const cellFields = (parse(preparationSchemaRaw) as {properties:{cellCulture:{properties:{density:{allOf:Array<{properties?:{unit?:{enum:string[]}}}>};densityOrigin:{enum:string[]};growthMode:{enum:string[]}}}}}).properties.cellCulture.properties
const densityUnits = cellFields.density.allOf.flatMap(part=>part.properties?.unit?.enum ?? [])
const roles = (parse(entrySchemaRaw) as {properties:{role:{enum:string[]}}}).properties.role.enum
interface ComponentRow { id:string; picked:PickedSolvent|null; value:string; unit:string; role:string }
const emptyRow = (): ComponentRow => ({id:crypto.randomUUID(),picked:null,value:'',unit:'',role:mixturePolicy.defaultRole})
const pickedRef = (picked:PickedSolvent) => picked.kind === 'record'
  ? {kind:'record' as const,id:picked.recordId,label:picked.label} : picked

export function FormulationJourneyPage() {
  const [params] = useSearchParams()
  const checkpoint = materialJourneyCheckpoint(params)
  return <AppShell brand="Prepare a local formulation"><PreparationForm key={checkpoint?.checkpointId ?? 'library'} /></AppShell>
}
function PreparationForm() {
  const [params] = useSearchParams(), navigate = useNavigate()
  const checkpoint = materialJourneyCheckpoint(params), attempt = checkpoint?.checkpointId
  const search = useMaterialSearch()
  const [inputError,setInputError] = useState('')
  const [density,setDensity]=useCreationField(attempt,'prep.cellDensity','')
  const [densityUnit,setDensityUnit]=useCreationField(attempt,'prep.cellDensityUnit','')
  const [densityOrigin,setDensityOrigin]=useCreationField(attempt,'prep.densityOrigin','')
  const [growthMode,setGrowthMode]=useCreationField(attempt,'prep.growthMode','')
  const [protocolId,setProtocolId]=useCreationField(attempt,'prep.cellProtocol','')
  const [densityParameter,setDensityParameter]=useCreationField(attempt,'prep.densityParameter','')
  const [protocols,setProtocols]=useState<Array<{id:string;type:string;label:string;parameters:Array<{name:string;unit?:string}>}>>([])
  const runId=checkpoint?.scope ?? params.get('runId') ?? ''
  const [mode,setMode] = useCreationField(attempt,'prep.mode','single')
  const [conceptMode,setConceptMode] = useCreationField(attempt,'prep.conceptMode','local')
  const [reason,setReason] = useCreationField(attempt,'prep.unanchoredReason','')
  const [synonyms,setSynonyms] = useCreationField(attempt,'prep.synonyms','')
  const [components,setComponents] = useCreationField<ComponentRow[]>(attempt,'prep.components',()=>[emptyRow(),emptyRow()])
  const [compound,setCompound] = useCreationField<Ref|null>(attempt,'prep.compound',null)
  const [solvent,setSolvent] = useCreationField<PickedSolvent|null>(attempt,'prep.solvent',null)
  const [name,setName] = useCreationField(attempt,'prep.name',params.get('prefillName')??'')
  const [concentration,setConcentration] = useCreationField(attempt,'prep.concentration','')
  const [unit,setUnit] = useCreationField(attempt,'prep.unit','')
  const [volume,setVolume] = useCreationField(attempt,'prep.volume','')
  const [volumeUnit,setVolumeUnit] = useCreationField(attempt,'prep.volumeUnit','')
  const [preparedOn,setPreparedOn] = useCreationField(attempt,'prep.preparedOn','')
  const [storage,setStorage] = useCreationField(attempt,'prep.storage','')
  const [attested,setAttested] = useCreationField(attempt,'prep.attested',false)
  const flow = useWorkstateProposalFlow({storageKey:`cl.preparation.${getCurrentUserId()}.${attempt??'library'}`,
    onAccepted:async result => {
      if (!result.materialId || !result.materialSpecId || !result.recipeId || !result.instanceRecordId || !result.derivationId) throw new Error('The accepted preparation has no complete stock identity.')
      if (!checkpoint) { navigate(`/record/${encodeURIComponent(result.instanceRecordId)}`); return }
      const binding = await materialReturnBinding(checkpoint,result.materialId,undefined,{specId:result.materialSpecId,recipeId:result.recipeId,instanceId:result.instanceRecordId,derivationId:result.derivationId})
      navigate(materialReturnHref(params.get('returnTo')??'',binding,params.get('clarificationRequest')??undefined))
    }})
  useEffect(()=>{search.setQuery(params.get('prefillName')??'')},[])
  const cell = mode === 'cell'
  const mixture = mode !== 'single'
  const selectedProtocol=protocols.find(protocol=>protocol.id===protocolId)
  useEffect(()=>{
    if(!cell||!runId)return
    let live=true
    void apiClient.getRecord(runId).then(async run=>{
      const refs=Array.isArray(run.payload.localProtocolRefs)?run.payload.localProtocolRefs:[]
      const values=await Promise.all(refs.map(async ref=>{
        const record=await apiClient.getRecord(String((ref as {id:string}).id))
        const parent=(record.payload.inherits_from as {id?:string}|undefined)?.id
        const definition=parent?await apiClient.getRecord(parent):record
        return {id:record.recordId,type:String(record.payload.kind),label:String(record.payload.title??record.recordId),parameters:(definition.payload.parameters??[]) as Array<{name:string;unit?:string}>}
      }))
      if(live)setProtocols(values)
    }).catch(cause=>{if(live)setInputError(cause instanceof Error?cause.message:String(cause))})
    return ()=>{live=false}
  },[cell,runId])
  const review = Boolean(flow.card), busy = flow.card?.phase === 'compiling'
  const componentsValid=components.length>=2&&components.every(row=>row.picked&&Number(row.value)>0&&row.unit)
  const formulaValid = cell ? compound&&Number(density)>0&&densityUnit&&densityOrigin&&growthMode&&selectedProtocol&&densityParameter&&componentsValid : mixture
    ? (conceptMode === 'local' ? reason.trim() : compound) && components.length >= 2 && components.every(row=>row.picked && Number(row.value)>0 && row.unit)
    : compound && solvent && Number(concentration)>0 && unit
  const valid = formulaValid && name.trim() && Number(volume)>0 && volumeUnit && preparedOn && attested
  function updateRow(id:string, patch:Partial<ComponentRow>) { setComponents(rows=>rows.map(row=>row.id===id?{...row,...patch}:row)) }
  async function compile() {
    if (!valid) return
    setInputError('')
    try {
    const formula = mixture ? {
      ...(cell?{compound,cellCulture:{density:{value:Number(density),unit:densityUnit,basis:'count_per_volume'},densityOrigin,growthMode,runId,protocolRef:{kind:'record',type:selectedProtocol!.type,id:protocolId,label:selectedProtocol!.label},densityParameter}}:{mixtureConcept:conceptMode === 'local' ? {kind:'local',label:name.trim(),unanchoredReason:reason.trim()} : compound}),
      components:await Promise.all(components.map(async row=>{
        const picked=row.picked!
        const saved=picked.kind==='record'?await apiClient.getRecord(picked.recordId):null
        const ref=saved?{kind:'record' as const,id:saved.recordId,type:String(saved.payload.kind),label:typeof saved.payload.name==='string'?saved.payload.name:picked.label}:picked
        return {ref,quantity:{value:Number(row.value),unit:row.unit},role:row.role}
      })),
      ...(!cell&&conceptMode==='local'?{synonyms:[...new Set(synonyms.split(',').map(value=>value.trim()).filter(Boolean))]}:{}),
    } : {compound,solvent:{...pickedRef(solvent!),...(solvent!.kind==='record'?{type:'material'}:{})},concentration:withInferredConcentrationBasis({value:Number(concentration),unit})}
    await flow.proposeWorkstate('formulation-preparation',{operation:'compose-formulation-preparation',name:name.trim(),...formula,
      preparation:{attested,preparedOn:new Date(preparedOn).toISOString(),volume:{value:Number(volume),unit:volumeUnit},...(storage.trim()?{storageLocation:storage.trim()}:{})}})
    } catch(cause) { setInputError(cause instanceof Error?cause.message:String(cause)) }
  }
  const conceptPicker = <>
    <label>{cell?'Find cell line':mixture?'Find mixture concept':'Find compound'}<input value={search.query} onChange={e=>search.setQuery(e.target.value)} /></label>
    {search.loadingOntology&&<p>Searching ontologies…</p>}
    {search.error&&<p role="alert">{search.error}</p>}
    <ul>{search.localResults.filter(item=>item.kind==='material').map(item=><li key={item.recordId}><button type="button" onClick={()=>setCompound({kind:'record',id:item.recordId,type:'material',label:item.title})}>{item.title} · saved concept</button></li>)}</ul>
    <ul>{search.ontologyResults.map(candidate=><li key={`${candidate.source}:${candidate.curie}`}><button type="button" title={candidate.definition||candidate.label}
      onClick={()=>setCompound(ontologyRefFromCandidate(candidate))}>{candidate.curie} — {candidate.label}</button></li>)}</ul>
    {compound&&<p>{cell?'Cell line':mixture?'Mixture concept':'Compound'}: {compound.label} · {compound.id}</p>}
  </>
  return <div style={{padding:'1rem',maxWidth:800}}>
    <h1>Prepare a local formulation</h1>
    <p>Record the concept, formulation and prepared stock separately. No material or inventory is saved until you accept the compiled preparation.</p>
    <fieldset disabled={review}>
      <legend>Formulation and ontology links</legend>
      <label>Formulation type<select aria-label="Formulation type" value={mode} onChange={e=>setMode(e.target.value)}><option value="single">Compound in solvent</option><option value="mixture">Mixture of liquid components</option><option value="cell">Cell suspension</option></select></label>
      <label>Stock name<input value={name} onChange={e=>setName(e.target.value)} /></label>
      {mixture ? <>
        {cell ? <>
          {conceptPicker}
          <p>The cell line and this prepared suspension are separate records. Enter the source density and its origin explicitly.</p>
          <label>Source cell density<input type="number" min="0" step="any" value={density} onChange={e=>setDensity(e.target.value)} /></label>
          <label>Source density unit<select aria-label="Source density unit" value={densityUnit} onChange={e=>setDensityUnit(e.target.value)}><option value="">Choose unit</option>{densityUnits.map(unit=><option key={unit}>{unit}</option>)}</select></label>
          <label>Density origin<select aria-label="Density origin" value={densityOrigin} onChange={e=>setDensityOrigin(e.target.value)}><option value="">Choose origin</option>{cellFields.densityOrigin.enum.map(origin=><option key={origin} value={origin}>{preparationPolicy.biological.densityOriginLabels[origin] ?? origin}</option>)}</select></label>
          <label>Growth mode<select aria-label="Growth mode" value={growthMode} onChange={e=>setGrowthMode(e.target.value)}><option value="">Choose growth mode</option>{cellFields.growthMode.enum.map(mode=><option key={mode} value={mode}>{mode[0]!.toUpperCase()+mode.slice(1)}</option>)}</select></label>
          <label>Preparation protocol<select aria-label="Preparation protocol" value={protocolId} onChange={e=>{setProtocolId(e.target.value);setDensityParameter('')}}><option value="">Choose an attached protocol</option>{protocols.map(protocol=><option key={protocol.id} value={protocol.id}>{protocol.label}</option>)}</select></label>
          <label>Density parameter<select aria-label="Density parameter" value={densityParameter} onChange={e=>setDensityParameter(e.target.value)}><option value="">Choose parameter</option>{selectedProtocol?.parameters.map(parameter=><option key={parameter.name} value={parameter.name}>{parameter.name} · {parameter.unit}</option>)}</select></label>
          {!protocols.length&&<p>Attach the preparation protocol to the run before starting the cell request.</p>}
        </> : <>
        <p>The complete mixture has its own concept. Its component identities and ontology links are preserved.</p>
        <label>Mixture concept link<select aria-label="Mixture concept link" value={conceptMode} onChange={e=>setConceptMode(e.target.value)}><option value="local">New local concept — unanchored</option><option value="linked">Choose an existing concept or ontology term</option></select></label>
        {conceptMode==='local' ? <label>Why this mixture is unanchored<input value={reason} onChange={e=>setReason(e.target.value)} /></label> : conceptPicker}
        {conceptMode==='local'&&<label>Synonyms (comma separated)<input value={synonyms} onChange={e=>setSynonyms(e.target.value)} /></label>}
        </>}
        {components.map((row,index)=><fieldset key={row.id} aria-label={`Component ${index+1}`}>
          <legend>Component {index+1}</legend>
          <SolventPicker label="Component material" placeholder="Search component materials…" picked={row.picked} onChange={picked=>updateRow(row.id,{picked})} />
          <label>Component {index+1} quantity<input type="number" min="0" step="any" value={row.value} onChange={e=>updateRow(row.id,{value:e.target.value})} /></label>
          <label>Component {index+1} unit<select aria-label={`Component ${index+1} unit`} value={row.unit} onChange={e=>updateRow(row.id,{unit:e.target.value})}><option value="">Choose unit</option>{mixturePolicy.units.map(value=><option key={value}>{value}</option>)}</select></label>
          <label>Component {index+1} role<select aria-label={`Component ${index+1} role`} value={row.role} onChange={e=>updateRow(row.id,{role:e.target.value})}>{roles.map(value=><option key={value} value={value}>{value==='other'?'Other / unspecified':value.split('_').join(' ')}</option>)}</select></label>
          <button type="button" disabled={components.length<=2} onClick={()=>setComponents(rows=>rows.filter(item=>item.id!==row.id))}>Remove component {index+1}</button>
        </fieldset>)}
        <button type="button" onClick={()=>setComponents(rows=>[...rows,emptyRow()])}>Add component</button>
      </> : <>
        {conceptPicker}
        <label>Stock concentration<input type="number" min="0" step="any" value={concentration} onChange={e=>setConcentration(e.target.value)} /></label>
        <label>Concentration unit<select aria-label="Concentration unit" value={unit} onChange={e=>setUnit(e.target.value)}><option value="">Choose unit</option>{CONCENTRATION_UNITS.map(value=><option key={value.value} value={value.value}>{value.label}</option>)}</select></label>
        <p>Solvent</p><SolventPicker picked={solvent} onChange={setSolvent} />
      </>}
    </fieldset>
    <fieldset disabled={review}>
      <legend>Prepared stock attestation</legend>
      <p>A saved recipe does not establish that a physical stock exists. Enter the amount actually prepared.{mixture?' All component volumes and percentages must reconcile to this final batch volume.':''}</p>
      <label>Amount prepared<input type="number" min="0" step="any" value={volume} onChange={e=>setVolume(e.target.value)} /></label>
      <label>Prepared volume unit<select aria-label="Prepared volume unit" value={volumeUnit} onChange={e=>setVolumeUnit(e.target.value)}><option value="">Choose unit</option>{['uL','mL','L'].map(value=><option key={value}>{value}</option>)}</select></label>
      <label>Prepared on<input type="datetime-local" value={preparedOn} onChange={e=>setPreparedOn(e.target.value)} /></label>
      <label>Storage location (optional)<input value={storage} onChange={e=>setStorage(e.target.value)} /></label>
      <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)} />I attest that this amount of the reviewed formulation was prepared.</label>
    </fieldset>
    {inputError&&<p role="alert">{inputError}</p>}
    {!review&&<button type="button" disabled={!valid} onClick={()=>void compile()}>Review prepared stock</button>}
    {flow.card&&<section aria-label="Review prepared stock"><h2>Review prepared stock</h2><p>{flow.card.summary}</p>
      {flow.card.diagnostics?.map((diagnostic,index)=><p role="alert" key={index}>{diagnostic.message}</p>)}
      {flow.card.phase==='review'&&<button type="button" onClick={()=>void flow.acceptWorkstate()}>Accept prepared stock</button>}
      {flow.card.phase==='blocked'&&<p>If a save was interrupted, reload this page to retry the same reviewed preparation.</p>}
      <button type="button" disabled={busy} onClick={flow.rejectWorkstate}>Edit or discard preparation</button>
    </section>}
  </div>
}
