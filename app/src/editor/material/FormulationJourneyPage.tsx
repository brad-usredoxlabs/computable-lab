import { useEffect, useRef, useState } from 'react'
import {createPortal} from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {v4 as uuidv4} from 'uuid'
import { parse } from 'yaml'
import preparationPolicyRaw from '../../../../config/drafting/formulation-preparation.yaml?raw'
import preparationSchemaRaw from '../../../../schema/workflow/formulation-preparation-intent.schema.yaml?raw'
import entrySchemaRaw from '../../../../schema/core/datatypes/composition-entry.schema.yaml?raw'
import { AppShell } from '../../shared/shell'
import { useMaterialSearch } from '../../event-editor/material/useMaterialSearch'
import { ontologyRefFromCandidate, type Ref, type OntologyRef } from '../../shared/ref'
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
import {MaterialAcquisition,type AcquiredMaterial} from './MaterialAcquisition'
import {findSavedMaterial} from './materialCreation'
import {SelectedMaterialIdentity} from './SelectedMaterialIdentity'
import './FormulationJourneyPage.css'

const preparationPolicy = parse(preparationPolicyRaw) as {mixture:{units:string[];defaultRole:string;minimumVolumeComponents:number;volumeFields:string[]};biological:{densityOriginLabels:Record<string,string>}}
const intentVocabulary=parse(intentVocabularyRaw) as {verbs:Array<{name:string;args:Array<{name:string;cardinality?:'one'|'many'}>}>}
const mixturePolicy = preparationPolicy.mixture
const cellFields = (parse(preparationSchemaRaw) as {properties:{cellCulture:{properties:{density:{allOf:Array<{properties?:{unit?:{enum:string[]}}}>};densityOrigin:{enum:string[]};growthMode:{enum:string[]}}}}}).properties.cellCulture.properties
const densityUnits = cellFields.density.allOf.flatMap(part=>part.properties?.unit?.enum ?? [])
const roles = (parse(entrySchemaRaw) as {properties:{role:{enum:string[]}}}).properties.role.enum
interface ComponentRow { id:string; picked:PickedSolvent|null; value:string; unit:string; role:string;query?:string }
const emptyRow = (): ComponentRow => ({id:uuidv4(),picked:null,value:'',unit:'',role:mixturePolicy.defaultRole})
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
  const recipe=action?.input.sourceFormulation as {name:string;quote:string;components:Array<{material:string;volume:{value:number;unit:string}}> }|undefined
  if(recipe)origin.composition=recipe.components
  const volumetric=(origin.composition??[]).filter(row=>mixturePolicy.volumeFields.some(field=>row[field]!==undefined)).length>=mixturePolicy.minimumVolumeComponents
  const statedConcentration=origin.composition?.find(c=>c.role==='solute')?.concentration
  const search = useMaterialSearch()
  const [inputError,setInputError] = useState('')
  const editor=useRef<HTMLDivElement>(null),sidequestOpener=useRef<HTMLElement|null>(null)
  const [sidequest,setSidequest]=useState<{bindingId:string;query:string}|null>(null)
  const [openingSidequest,setOpeningSidequest]=useState(false)
  useEffect(()=>{if(!sidequest)return;return()=>{const opener=sidequestOpener.current;if(opener?.isConnected)opener.focus({preventScroll:true});else editor.current?.focus({preventScroll:true})}},[sidequest])
  const [density,setDensity]=useCreationField(attempt,'prep.cellDensity','')
  const [densityUnit,setDensityUnit]=useCreationField(attempt,'prep.cellDensityUnit','')
  const [densityOrigin,setDensityOrigin]=useCreationField(attempt,'prep.densityOrigin','')
  const [growthMode,setGrowthMode]=useCreationField(attempt,'prep.growthMode','')
  const [protocolId,setProtocolId]=useCreationField(attempt,'prep.cellProtocol','')
  const [densityParameter,setDensityParameter]=useCreationField(attempt,'prep.densityParameter','')
  const [protocols,setProtocols]=useState<Array<{id:string;type:string;label:string;parameters:Array<{name:string;unit?:string}>}>>([])
  const runId=controller?.view?.state.binding.scope??checkpoint?.scope ?? params.get('runId') ?? ''
  const [purpose,setPurpose]=useCreationField(attempt,'prep.purpose',interaction?'plan':'prepared')
  const [solventQuery,setSolventQuery]=useCreationField(attempt,'prep.solventQuery',origin.composition?.find(row=>row.role==='solvent')?.material??'')
  const [mode,setMode] = useCreationField(attempt,'prep.mode',origin.count||origin.composition?.some(row=>row.role==='cells')?'cell':volumetric?'mixture':'single')
  const [passage,setPassage]=useCreationField(attempt,'prep.passage','')
  const [cellNote,setCellNote]=useCreationField(attempt,'prep.cellNote','')
  const [conceptMode,setConceptMode] = useCreationField(attempt,'prep.conceptMode','local')
  const [reason,setReason] = useCreationField(attempt,'prep.unanchoredReason',recipe?'Local mixture defined by the attached protocol recipe for '+recipe.name+'.':'')
  const [synonyms,setSynonyms] = useCreationField(attempt,'prep.synonyms','')
  const [components,setComponents] = useCreationField<ComponentRow[]>(attempt,'prep.components',()=>volumetric?(origin.composition??[]).map(row=>({...emptyRow(),query:row.material??'',role:row.role??mixturePolicy.defaultRole,value:String(row.volumeUl??row.volume?.value??''),unit:row.volumeUl!==undefined?'uL':row.volume?.unit??''})):[emptyRow(),emptyRow()])
  const [compound,setCompound] = useCreationField<Ref|null>(attempt,'prep.compound',null)
  const [solvent,setSolvent] = useCreationField<PickedSolvent|null>(attempt,'prep.solvent',null)
  const [name,setName] = useCreationField(attempt,'prep.name',recipe?.name??origin.material??params.get('prefillName')??'')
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
  useEffect(()=>{if(!recipe)search.setQuery(params.get('prefillName')??'')},[])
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
  const missing:string[]=[]
  const needsConcept=mode==='mixture'&&conceptMode==='linked'&&compound?.kind!=='record'
  if(!name.trim())missing.push('Enter a name.')
  if(needsConcept)missing.push('Select a saved record for the whole mixture or use a new local mixture. Selecting the ingredients alone does not link the mixture.')
  if(mode==='mixture'&&conceptMode==='local'&&!reason.trim())missing.push('Explain why the mixture is local under Mixture concept link.')
  if(cell){
    if(compound?.kind!=='record')missing.push('Select a saved cell line.')
    if(!(Number(density)>0&&densityUnit&&densityOrigin))missing.push('Enter the density, unit and origin.')
    if(!growthMode)missing.push('Select a growth mode.')
    if(!selectedProtocol||!densityParameter)missing.push('Choose a preparation protocol and density parameter.')
  }
  if(mixture){
    if(components.length<2)missing.push('Add at least two components.')
    components.forEach((row,index)=>{
      if(row.picked?.kind!=='record')missing.push('Select a saved material for component '+(index+1)+'.')
      if(!(Number(row.value)>0&&row.unit))missing.push('Enter a positive quantity and unit for component '+(index+1)+'.')
    })
  }else{
    if(compound?.kind!=='record')missing.push('Select a saved compound.')
    if(solvent?.kind!=='record')missing.push('Select a saved solvent.')
    if(!(Number(concentration)>0&&unit))missing.push('Enter a positive concentration and unit.')
  }
  if(!(Number(volume)>0&&volumeUnit))missing.push('Enter a positive batch volume and unit.')
  if(purpose!=='plan'&&(!preparedOn||!attested))missing.push('Enter the preparation date and confirm the attestation.')
  const valid=missing.length===0
  function updateRow(id:string, patch:Partial<ComponentRow>) { setComponents(rows=>rows.map(row=>row.id===id?{...row,...patch}:row)) }
  async function acquireIngredient(bindingId:string,query:string,ontology?:OntologyRef){
    if(openingSidequest)return
    setInputError('')
    setOpeningSidequest(true)
    try{
      const saved=await findSavedMaterial(query,ontology)
      if(saved){bindIngredient(bindingId,{material:saved});return}
      if(interaction){
        // Defaults include stable row identities and must be durable before
        // the controller suspends this form for the ingredient sidequest.
        if(bindingId.startsWith('component.')){
          const key=interaction.actionId+'.prep.components'
          await controller!.update(working=>({fields:{...((working.fields??{}) as Record<string,unknown>),[key]:components}}))
        }
        await controller!.dependency(bindingId,query)
      }else {sidequestOpener.current=document.activeElement as HTMLElement;setSidequest({bindingId,query})}
    }catch(cause){setInputError(cause instanceof Error?cause.message:String(cause))}
    finally{setOpeningSidequest(false)}
  }
  function chooseCompound(ref:Ref){
    if(ref.kind==='record')setCompound(ref)
    else void acquireIngredient('compound',String(ref.label??ref.id),ref)
  }
  function chooseIngredient(bindingId:string,picked:PickedSolvent|null){
    if(picked&&picked.kind!=='record'){void acquireIngredient(bindingId,picked.label,picked);return}
    if(bindingId==='solvent')setSolvent(picked)
    else updateRow(bindingId.slice('component.'.length),{picked})
  }
  function bindIngredient(bindingId:string,result:AcquiredMaterial){
    if(bindingId==='compound')setCompound(result.material)
    else {
      const ref=bindingId==='solvent'?result.material:result.product??result.material
      chooseIngredient(bindingId,{kind:'record',recordId:ref.id,label:ref.label??ref.id})
    }
  }
  function returnSidequest(result:AcquiredMaterial){
    if(!sidequest)return
    bindIngredient(sidequest.bindingId,result)
    setSidequest(null)
  }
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
    {compound?.kind==='record'?<SelectedMaterialIdentity key={compound.id} label={cell?'Cell line':mixture?'Mixture concept':'Compound'} recordId={compound.id} name={String(compound.label??compound.id)} revision={action?.boundInputs?.compound?.references.material?.revision} onChange={()=>setCompound(null)}/>:compound?<section className="preparation-selection" aria-label="Compound awaiting intake">
      <strong>{cell?'Cell line':mixture?'Mixture concept':'Compound'}: {compound.label}</strong><span>{compound.id}</span>
      <p>This term needs a saved material identity.</p><button type="button" onClick={()=>void acquireIngredient('compound',String(compound.label??compound.id))}>Start material sidequest</button>
      <button type="button" onClick={()=>setCompound(null)}>Change {cell?'cell line':mixture?'mixture concept':'compound'}</button>
    </section>:<>
    <label>{cell?'Find cell line':mixture?'Find mixture concept':'Find compound'}<input value={search.query} onChange={e=>search.setQuery(e.target.value)} /></label>
    {search.loadingOntology&&<p>Searching ontologies…</p>}
    {search.error&&<p role="alert">{search.error}</p>}
    <div className="preparation-search-results"><ul>{search.localResults.filter(item=>item.kind==='material').map(item=><li key={item.recordId}><button type="button" onClick={()=>chooseCompound({kind:'record',id:item.recordId,type:'material',label:item.title})}>{item.title} · saved concept</button></li>)}</ul>
    <ul>{search.ontologyResults.map(candidate=><li key={`${candidate.source}:${candidate.curie}`}><button type="button" title={candidate.definition||candidate.label}
      onClick={()=>chooseCompound(ontologyRefFromCandidate(candidate))}>{candidate.curie} — {candidate.label}</button></li>)}</ul></div>
    <p>Saved materials bind here. New terms open a material intake sidequest.</p>
    <button type="button" disabled={!search.query.trim()} onClick={()=>void acquireIngredient('compound',search.query.trim())}>Acquire {cell?'cell line':mixture?'mixture concept':'compound'}</button>
    </>}
  </>
  return <div ref={editor} className="preparation-page" data-journey-board="formulation-preparation" role="region" aria-label="Formulation editor" tabIndex={0}>
    <h1>Prepare a local formulation</h1>
    <p>Review the formulation and recipe. Physical stock requires a separate preparation attestation.</p>
    {recipe&&<section aria-label="Attached protocol formulation">
      <h2>Recipe from the attached protocol</h2>
      <pre style={{whiteSpace:'pre-wrap'}}>{recipe.quote}</pre>
      <p>Check the component identities and amounts against the name before saving. The amounts are copied as written.</p>
    </section>}
    {openingSidequest&&<p role="status">Checking saved materials…</p>}
    {inputError&&<p role="alert">{inputError}</p>}
    <label>Save as<select aria-label="Save as" value={purpose} disabled={review} onChange={event=>setPurpose(event.target.value)}><option value="plan">Planned formulation and recipe</option><option value="prepared">Attested prepared stock</option></select></label>
    <fieldset disabled={review||openingSidequest}>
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
        <p>Choose how to identify the whole mixture. A new local mixture uses the name above and keeps both the ingredient records and their ontology links.</p>
        <label>Mixture concept link<select aria-label="Mixture concept link" value={conceptMode} onChange={e=>setConceptMode(e.target.value)}><option value="local">New local mixture (no external link)</option><option value="linked">Choose an existing concept or ontology term</option></select></label>
        {conceptMode==='local' ? <label>Why this mixture is unanchored<input value={reason} onChange={e=>setReason(e.target.value)} /></label> : conceptPicker}
        {conceptMode==='local'&&<label>Synonyms (comma separated)<input value={synonyms} onChange={e=>setSynonyms(e.target.value)} /></label>}
        </>}
        {components.map((row,index)=><fieldset key={row.id} aria-label={`Component ${index+1}`}>
          <legend>Component {index+1}</legend>
          <SolventPicker label="Component material" placeholder="Search component materials…" picked={row.picked?.kind==='record'?row.picked:null} onChange={picked=>chooseIngredient('component.'+row.id,picked)} />
          {row.picked?.kind!=='record'&&<><label>Missing component {index+1}<input value={row.query??''} onChange={event=>updateRow(row.id,{query:event.target.value})}/></label><button type="button" disabled={!row.query?.trim()} onClick={()=>void acquireIngredient('component.'+row.id,row.query!.trim())}>Acquire component {index+1}</button></>}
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
        {solvent?.kind==='record'?<SelectedMaterialIdentity key={solvent.recordId} label="Solvent" recordId={solvent.recordId} name={solvent.label} revision={action?.boundInputs?.solvent?.references.material?.revision} onChange={()=>chooseIngredient('solvent',null)}/>:<>
          <SolventPicker picked={null} onChange={picked=>chooseIngredient('solvent',picked)} />
          <label>Missing solvent<input value={solventQuery} onChange={event=>setSolventQuery(event.target.value)}/></label><button type="button" disabled={!solventQuery.trim()} onClick={()=>void acquireIngredient('solvent',solventQuery.trim())}>Acquire solvent</button>
        </>}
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
    <footer className="preparation-actions">
    {!review&&!valid&&<p role="status" id="preparation-missing">{missing[0]}{missing.length>1?' ('+missing.length+' items remaining)':''}</p>}
    {!review&&needsConcept&&<button type="button" onClick={()=>setConceptMode('local')}>{recipe?'Use protocol recipe as a local mixture':'Use a new local mixture'}</button>}
    {!review&&<button type="button" aria-describedby={valid?undefined:'preparation-missing'} disabled={!valid} onClick={()=>void compile()}>{purpose==='plan'?'Review formulation':'Review prepared stock'}</button>}
    {flow.card&&<section aria-label="Review prepared stock"><h2>{purpose==='plan'?'Review formulation':'Review prepared stock'}</h2><p>{flow.card.summary}</p>
      {flow.card.diagnostics?.map((diagnostic,index)=><p role="alert" key={index}>{diagnostic.message}</p>)}
      {flow.card.phase==='review'&&<button type="button" disabled={controller?.loading||Boolean(interaction&&interaction.status!=='pending')} onClick={()=>void flow.acceptWorkstate()}>{purpose==='plan'?'Save formulation and return':'Accept prepared stock'}</button>}
      {flow.card.phase==='blocked'&&<p>If a save was interrupted, reload this page to retry the same reviewed preparation.</p>}
      <button type="button" disabled={busy} onClick={flow.rejectWorkstate}>Edit or discard preparation</button>
    </section>}</footer>
    {sidequest&&createPortal(<div className="cl-app cl-app--bare preparation-sidequest-backdrop" data-theme={editor.current?.closest('[data-theme]')?.getAttribute('data-theme')??undefined} onKeyDown={event=>{
      if(event.key==='Escape')setSidequest(null)
      if(event.key==='Tab'){
        const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]')).filter(control=>control.getClientRects().length)
        const first=controls[0],last=controls.at(-1)
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
      }
    }}>
      <section className="preparation-sidequest" role="dialog" aria-modal="true" aria-label="Material sidequest">
        <header><h2>Material sidequest</h2><button type="button" autoFocus onClick={()=>setSidequest(null)}>Back to formulation</button></header>
        <MaterialAcquisition initialQuery={sidequest.query} onResolved={returnSidequest}/>
      </section>
    </div>,document.body)}
    <style>{`.preparation-page input,.preparation-page select,.preparation-page textarea {color:var(--cl-text,#1f2328);background:var(--cl-bg-elev,#fff);opacity:1;box-sizing:border-box;min-width:0;max-width:100%}.preparation-page label {display:grid;gap:.3rem;margin:.7rem 0}.preparation-page label:has(input[type=checkbox]) {display:flex;align-items:flex-start}.preparation-page input:not([type=checkbox]),.preparation-page select,.preparation-page textarea {width:100%;padding:.45rem .55rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:5px}.preparation-page input[type=checkbox] {margin-top:.2rem;flex-shrink:0}.preparation-page fieldset {min-width:0;margin-bottom:.75rem;padding:.7rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:6px}.preparation-page button {min-height:42px;padding:.4rem .65rem;border:1px solid var(--cl-border,#c5cbd4);border-radius:6px;background:var(--cl-bg-elev,#fff);color:var(--cl-text,#111827)}.preparation-page button:disabled {opacity:.5}.preparation-page ul {padding-left:1.2rem}.preparation-actions {display:flex;flex-wrap:wrap;gap:.4rem}.preparation-actions p {flex-basis:100%;margin:.3rem 0;overflow-wrap:anywhere}.preparation-actions {position:sticky;bottom:0;background:var(--cl-bg,#fff);padding:.6rem 0;z-index:2}`}</style>
  </div>
}
