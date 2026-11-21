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
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../../agent/TaskSurfaceContext'
import {CreationFieldsProvider} from '../../collections/CreationFieldsContext'
import intentVocabularyRaw from '../../../../schema/scientist-intent/scientist-intent-vocabulary.yaml?raw'
import {declaredArgumentValue} from '../../../../server/src/compiler/scientistIntent/argumentValue'

const preparationPolicy = parse(preparationPolicyRaw) as {mixture:{units:string[];defaultRole:string;minimumVolumeComponents:number;volumeFields:string[]};biological:{densityOriginLabels:Record<string,string>}}
const intentVocabulary=parse(intentVocabularyRaw) as {verbs:Array<{name:string;args:Array<{name:string;cardinality?:'one'|'many'}>}>}
const mixturePolicy = preparationPolicy.mixture
const cellFields = (parse(preparationSchemaRaw) as {properties:{cellCulture:{properties:{density:{allOf:Array<{properties?:{unit?:{enum:string[]}}}>};densityOrigin:{enum:string[]};growthMode:{enum:string[]}}}}}).properties.cellCulture.properties
const densityUnits = cellFields.density.allOf.flatMap(part=>part.properties?.unit?.enum ?? [])
const roles = (parse(entrySchemaRaw) as {properties:{role:{enum:string[]}}}).properties.role.enum
interface ComponentRow { id:string; picked:PickedSolvent|null; value:string; unit:string; role:string;query?:string }
const emptyRow = (): ComponentRow => ({id:crypto.randomUUID(),picked:null,value:'',unit:'',role:mixturePolicy.defaultRole})
const pickedRef = (picked:PickedSolvent) => picked.kind === 'record'
  ? {kind:'record' as const,id:picked.recordId,label:picked.label} : picked

export function FormulationJourneyPage() {
  const [params] = useSearchParams()
  const controller=useAgentTask(),interaction=controller?.interaction
  if(params.has('agentConversation')){
    if(!controller||!interaction)return <AppShell brand="Formulation review"><p role="status">{controller?.error||'Restoring the formulation review…'}</p></AppShell>
    return <><TaskSurfaceContext summary="Formulation and preparation review" fields={{workingValues:interaction.workingValues}}/><CreationFieldsProvider values={(interaction.workingValues.fields??{}) as Record<string,unknown>} change={(key,value)=>{controller.beginEdit();return controller.update(working=>({fields:{...((working.fields??{}) as Record<string,unknown>),[key]:value}}))}}><AppShell brand="Formulation review"><PreparationForm key={interaction.actionId}/></AppShell></CreationFieldsProvider></>
  }
  const checkpoint = materialJourneyCheckpoint(params)
  return <AppShell brand="Prepare a local formulation"><PreparationForm key={checkpoint?.checkpointId ?? 'library'} /></AppShell>
}
function PreparationForm() {
  const [params] = useSearchParams(), navigate = useNavigate()
  const controller=useAgentTask(),interaction=params.has('agentConversation')?controller?.interaction:undefined
  const task=controller?.view?.state.tasks.find(t=>t.taskId===interaction?.taskId),action=task?.actions.find(a=>a.actionId===interaction?.actionId)
  const checkpoint = materialJourneyCheckpoint(params), attempt = interaction?.actionId??checkpoint?.checkpointId
  const rawOrigin=(action?.input.originAction??{}) as Record<string,unknown>
  const compositionContract=intentVocabulary.verbs.find(verb=>verb.name===rawOrigin.action)?.args.find(arg=>arg.name==='composition')
  const origin={...rawOrigin,...(compositionContract?{composition:declaredArgumentValue(rawOrigin,compositionContract)}:{})} as {material?:string;count?:number;composition?:Array<{material?:string;role?:string;volumeUl?:number;volume?:{value:number;unit:string};concentration?:{value:number;unit:string};[key:string]:unknown}>}
  const volumetric=(origin.composition??[]).filter(row=>mixturePolicy.volumeFields.some(field=>row[field]!==undefined)).length>=mixturePolicy.minimumVolumeComponents
  const statedConcentration=origin.composition?.find(c=>c.role==='solute')?.concentration
  const search = useMaterialSearch()
  const [inputError,setInputError] = useState('')
  const [density,setDensity]=useCreationField(attempt,'prep.cellDensity','')
  const [densityUnit,setDensityUnit]=useCreationField(attempt,'prep.cellDensityUnit','')
  const [densityOrigin,setDensityOrigin]=useCreationField(attempt,'prep.densityOrigin','')
  const [growthMode,setGrowthMode]=useCreationField(attempt,'prep.growthMode','')
  const [protocolId,setProtocolId]=useCreationField(attempt,'prep.cellProtocol','')
  const [densityParameter,setDensityParameter]=useCreationField(attempt,'prep.densityParameter','')
  const [protocols,setProtocols]=useState<Array<{id:string;type:string;label:string;parameters:Array<{name:string;unit?:string}>}>>([])
  const runId=controller?.view?.state.binding.scope??checkpoint?.scope ?? params.get('runId') ?? ''
  const [purpose,setPurpose]=useCreationField(attempt,'prep.purpose',interaction?'plan':'prepared')
  const [solventQuery,setSolventQuery]=useCreationField(attempt,'prep.solventQuery','')
  const [mode,setMode] = useCreationField(attempt,'prep.mode',origin.count||origin.composition?.some(row=>row.role==='cells')?'cell':volumetric?'mixture':'single')
  const [passage,setPassage]=useCreationField(attempt,'prep.passage','')
  const [cellNote,setCellNote]=useCreationField(attempt,'prep.cellNote','')
  const [conceptMode,setConceptMode] = useCreationField(attempt,'prep.conceptMode','local')
  const [reason,setReason] = useCreationField(attempt,'prep.unanchoredReason','')
  const [synonyms,setSynonyms] = useCreationField(attempt,'prep.synonyms','')
  const [components,setComponents] = useCreationField<ComponentRow[]>(attempt,'prep.components',()=>volumetric?(origin.composition??[]).map(row=>({...emptyRow(),query:row.material??'',role:row.role??mixturePolicy.defaultRole,value:String(row.volumeUl??row.volume?.value??''),unit:row.volumeUl!==undefined?'uL':row.volume?.unit??''})):[emptyRow(),emptyRow()])
  const [compound,setCompound] = useCreationField<Ref|null>(attempt,'prep.compound',null)
  const [solvent,setSolvent] = useCreationField<PickedSolvent|null>(attempt,'prep.solvent',null)
  const [name,setName] = useCreationField(attempt,'prep.name',origin.material??params.get('prefillName')??'')
  const [concentration,setConcentration] = useCreationField(attempt,'prep.concentration',statedConcentration?String(statedConcentration.value):'')
  const [unit,setUnit] = useCreationField(attempt,'prep.unit',statedConcentration?.unit??'')
  const [volume,setVolume] = useCreationField(attempt,'prep.volume','')
  const [volumeUnit,setVolumeUnit] = useCreationField(attempt,'prep.volumeUnit','')
  const [preparedOn,setPreparedOn] = useCreationField(attempt,'prep.preparedOn','')
  const [storage,setStorage] = useCreationField(attempt,'prep.storage','')
  const [attested,setAttested] = useCreationField(attempt,'prep.attested',false)
  const flow = useWorkstateProposalFlow({...(interaction&&controller?{transport:controller.draftTransport}:{}),storageKey:`cl.preparation.${getCurrentUserId()}.${attempt??'library'}`,
    onAccepted:async result => {
      if(interaction)return // The controller owns the route and original continuation.
      if(purpose==='plan'){
        if(!result.materialId||!result.materialSpecId||!result.recipeId)throw new Error('The saved formulation has no complete identity.')
        if(!checkpoint){navigate(`/record/${encodeURIComponent(result.materialSpecId)}`);return}
        const binding=await materialReturnBinding(checkpoint,result.materialId,undefined,undefined,{specId:result.materialSpecId,recipeId:result.recipeId});navigate(materialReturnHref(params.get('returnTo')??'',binding,params.get('clarificationRequest')??undefined));return
      }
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
        const definition=(await apiClient.getRunProtocolView(runId,record.recordId)).protocol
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
  const valid = formulaValid && name.trim() && Number(volume)>0 && volumeUnit && (purpose==='plan'||preparedOn&&attested)
  function updateRow(id:string, patch:Partial<ComponentRow>) { setComponents(rows=>rows.map(row=>row.id===id?{...row,...patch}:row)) }
  async function compile() {
    if (!valid) return
    setInputError('')
    try {
    const formula = mixture ? {
      ...(cell?{compound,cellCulture:{density:{value:Number(density),unit:densityUnit,basis:'count_per_volume'},densityOrigin,growthMode,runId,protocolRef:{kind:'record',type:selectedProtocol!.type,id:protocolId,label:selectedProtocol!.label},densityParameter,...(passage||cellNote?{biologicalState:{...(passage?{passage_number:Number(passage)}:{}),...(cellNote?{qc_note:cellNote}:{})}}:{})}}:{mixtureConcept:conceptMode === 'local' ? {kind:'local',label:name.trim(),unanchoredReason:reason.trim()} : compound}),
      components:await Promise.all(components.map(async row=>{
        const picked=row.picked!
        const saved=picked.kind==='record'?await apiClient.getRecord(picked.recordId):null
        const ref=saved?{kind:'record' as const,id:saved.recordId,type:String(saved.payload.kind),label:typeof saved.payload.name==='string'?saved.payload.name:picked.label}:picked
        return {ref,quantity:{value:Number(row.value),unit:row.unit},role:row.role}
      })),
      ...(!cell&&conceptMode==='local'?{synonyms:[...new Set(synonyms.split(',').map(value=>value.trim()).filter(Boolean))]}:{}),
    } : {compound,solvent:{...pickedRef(solvent!),...(solvent!.kind==='record'?{type:'material'}:{})},concentration:withInferredConcentrationBasis({value:Number(concentration),unit})}
    await flow.proposeWorkstate('formulation-preparation',{operation:'compose-formulation-preparation',purpose,name:name.trim(),...formula,
      preparation:{...(purpose==='prepared'?{attested,preparedOn:new Date(preparedOn).toISOString(),...(storage.trim()?{storageLocation:storage.trim()}:{})}:{}),volume:{value:Number(volume),unit:volumeUnit}}})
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
    {interaction&&<button type="button" disabled={!search.query.trim()} onClick={()=>void controller!.dependency('compound',search.query.trim()).catch(error=>setInputError(String(error)))}>Acquire {cell?'cell line':'compound'}</button>}
  </>
  return <div className="preparation-page" style={{padding:'1rem',maxWidth:800}}>
    <h1>Prepare a local formulation</h1>
    <p>Review the formulation and recipe. Physical stock requires a separate preparation attestation.</p>
    <label>Save as<select aria-label="Save as" value={purpose} disabled={review} onChange={event=>setPurpose(event.target.value)}><option value="plan">Planned formulation and recipe</option><option value="prepared">Attested prepared stock</option></select></label>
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
          <label>Passage number (if known)<input type="number" step="1" value={passage} onChange={event=>setPassage(event.target.value)}/></label>
          <label>Biological source state (if known)<input value={cellNote} onChange={event=>setCellNote(event.target.value)}/></label>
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
          {interaction&&<><label>Missing component {index+1}<input value={row.query??''} onChange={event=>updateRow(row.id,{query:event.target.value})}/></label><button type="button" disabled={!row.query?.trim()} onClick={()=>{setComponents(rows=>[...rows]);void controller!.dependency('component.'+row.id,row.query!.trim()).catch(error=>setInputError(String(error)))}}>Acquire component {index+1}</button></>}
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
        {interaction&&<><label>Missing solvent<input value={solventQuery} onChange={event=>setSolventQuery(event.target.value)}/></label><button type="button" disabled={!solventQuery.trim()} onClick={()=>void controller!.dependency('solvent',solventQuery.trim()).catch(error=>setInputError(String(error)))}>Acquire solvent</button></>}
      </>}
    </fieldset>
    <fieldset disabled={review}>
      <legend>{purpose==='plan'?'Planned batch':'Prepared stock attestation'}</legend>
      <p>{purpose==='plan'?'Saves a specification and recipe. No physical stock or inventory is created.':'Enter the amount actually prepared.'}{mixture?' All component volumes and percentages must reconcile to this final batch volume.':''}</p>
      <label>{purpose==='plan'?'Planned batch volume':'Amount prepared'}<input type="number" min="0" step="any" value={volume} onChange={e=>setVolume(e.target.value)} /></label>
      <label>Prepared volume unit<select aria-label="Prepared volume unit" value={volumeUnit} onChange={e=>setVolumeUnit(e.target.value)}><option value="">Choose unit</option>{['uL','mL','L'].map(value=><option key={value}>{value}</option>)}</select></label>
      {purpose==='prepared'&&<><label>Prepared on<input type="datetime-local" value={preparedOn} onChange={e=>setPreparedOn(e.target.value)} /></label>
      <label>Storage location (optional)<input value={storage} onChange={e=>setStorage(e.target.value)} /></label>
      <label><input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)} />I attest that this amount of the reviewed formulation was prepared.</label></>}
    </fieldset>
    {inputError&&<p role="alert">{inputError}</p>}
    <footer className="preparation-actions">{!review&&<button type="button" disabled={!valid} onClick={()=>void compile()}>{purpose==='plan'?'Review formulation':'Review prepared stock'}</button>}
    {flow.card&&<section aria-label="Review prepared stock"><h2>{purpose==='plan'?'Review formulation':'Review prepared stock'}</h2><p>{flow.card.summary}</p>
      {flow.card.diagnostics?.map((diagnostic,index)=><p role="alert" key={index}>{diagnostic.message}</p>)}
      {flow.card.phase==='review'&&<button type="button" disabled={controller?.loading||Boolean(interaction&&interaction.status!=='pending')} onClick={()=>void flow.acceptWorkstate()}>{purpose==='plan'?'Save formulation and return':'Accept prepared stock'}</button>}
      {flow.card.phase==='blocked'&&<p>If a save was interrupted, reload this page to retry the same reviewed preparation.</p>}
      <button type="button" disabled={busy} onClick={flow.rejectWorkstate}>Edit or discard preparation</button>
    </section>}</footer>
    <style>{`.preparation-page input,.preparation-page select,.preparation-page textarea {color:var(--cl-text,#1f2328);background:var(--cl-bg-elev,#fff);opacity:1;box-sizing:border-box;min-width:0;max-width:100%}.preparation-page label {display:grid;gap:.3rem;margin:.7rem 0}.preparation-page label:has(input[type=checkbox]) {display:flex;align-items:flex-start}.preparation-page input:not([type=checkbox]),.preparation-page select,.preparation-page textarea {width:100%;padding:.45rem .55rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:5px}.preparation-page input[type=checkbox] {margin-top:.2rem;flex-shrink:0}.preparation-page fieldset {min-width:0;margin-bottom:.75rem;padding:.7rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:6px}.preparation-page button {min-height:42px;padding:.4rem .65rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:6px;background:var(--cl-bg-elev,#fff);color:var(--cl-text,#111827)}.preparation-page button:disabled {opacity:.5}.preparation-page ul {padding-left:1.2rem}.preparation-actions {display:flex;flex-wrap:wrap;gap:.4rem}.preparation-actions p {flex-basis:100%;margin:.3rem 0;overflow-wrap:anywhere}.preparation-actions {position:sticky;bottom:0;background:var(--cl-bg,#fff);padding:.6rem 0;z-index:2}`}</style>
  </div>
}
