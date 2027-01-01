import { SavedProductChoice } from './SavedProductChoice'
import type { ProductReview } from '../../types/vendorProductIntake'
import {CatalogPicker,categoryPath} from './CatalogPicker'
import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { apiClient } from '../../shared/api/client'
import { useCreationField } from '../../collections/useCreationField'
import { materialJourneyCheckpoint, materialReturnBinding, materialReturnHref } from '../../agent/materialCreation'
import { ensureOntologyMaterial, rememberMaterialSpelling } from './materialCreation'
import { MaterialSearch } from '../../shared/taptab/slashMenu/MaterialSearch'
import type { SlashSuggestion } from '../../shared/taptab/slashMenu/types'
import { useSurfaceRegistry } from '../../shared/surfaces/registry'
import type { RecordRef } from '../../shared/ref'
import type { VendorExaHit } from '../../shared/api/client'
import { VendorProductReview } from './VendorProductReview'
import {useAgentTask} from '../../agent/AgentTaskProvider'
import {TaskSurfaceContext} from '../../agent/TaskSurfaceContext'

/** A focused material-identity task. Vendor selection authorizes journey intake;
 * other selections use confirmation and the existing committed return spine. */
export interface AcquiredMaterial {
  material: RecordRef
  product?: RecordRef
}
export function MaterialAcquisition({initialQuery,onResolved}:{initialQuery?:string;onResolved?:(result:AcquiredMaterial)=>void|Promise<void>}={}) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const checkpoint = materialJourneyCheckpoint(params)
  const task=useAgentTask(),taskMode=params.has('agentConversation')||params.has('taskAdapter')
  const interaction=taskMode?task?.interaction:undefined
  const action=task?.view?.state.tasks.find(item=>item.taskId===interaction?.taskId)?.actions.find(item=>item.actionId===interaction?.actionId)
  const registry = useSurfaceRegistry()
  const allowedKinds = registry?.find(surface => surface.id === 'material-acquisition')?.selectableKinds ?? []
  const [selected, setSelected] = useState<SlashSuggestion | null>(null)
  const [savedSelection, setSavedSelection] = useCreationField<{ key: string; label: string } | null>(checkpoint?.checkpointId, 'search-selection', null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [restoredCategory,setRestoredCategory]=useState('')
  const [vendorReview, setVendorReview] = useState<VendorExaHit | null>(null)
  const [query,setQuery]=useState(initialQuery??params.get('prefillName')??'')
  const queryEdited=useRef(false)
  const restored=useRef('')
  useEffect(()=>{
    if(!interaction||restored.current===interaction.actionId)return
    restored.current=interaction.actionId
    const values=interaction.workingValues
    const item=values.selection as SlashSuggestion|undefined
    setSelected(item&&!item.key.startsWith('mint:')?item:null)
    if(!item)setSavedSelection(null)
    queryEdited.current=false
    setError('')
    setVendorReview(values.vendorCandidate as VendorExaHit|null??null)
    setQuery(String(values.query??params.get('prefillName')??''))
  },[interaction,params])
  useEffect(() => {if(!taskMode){setVendorReview(null);setSelected(null)}}, [checkpoint?.checkpointId,taskMode])
  async function finish(ref: RecordRef) {
    if(onResolved){
      const saved=await apiClient.getRecord(ref.id)
      if(saved.payload.kind!=='material'&&saved.payload.kind!=='vendor-product')throw new Error('Choose a material concept or catalog product.')
      const materialId=saved.payload.kind==='material'?saved.recordId:(saved.payload.material_ref as RecordRef|undefined)?.id
      if(!materialId)throw new Error('The selected product has no saved material concept.')
      const material=materialId===saved.recordId?saved:await apiClient.getRecord(materialId)
      if(material.payload.kind!=='material')throw new Error('The selected product has no saved material concept.')
      await onResolved({material:{kind:'record',type:'material',id:material.recordId,label:String(material.payload.name??material.recordId)},...(saved.recordId!==material.recordId?{product:ref}:{})})
      return
    }
    if(taskMode){if(!task||!interaction)throw new Error('The original conversation task is unavailable.');await task.select(ref.id);return}
    if (!checkpoint) { navigate(`/record/${encodeURIComponent(ref.id)}`); return }
    const saved = await apiClient.getRecord(ref.id)
    if (saved.payload.kind !== 'material' && saved.payload.kind !== 'vendor-product')
      throw new Error('This question needs a material identity. Choose its material concept or catalog product rather than a preparation or aliquot.')
    const materialId = saved.payload.kind === 'material' ? ref.id : (saved.payload.material_ref as RecordRef | undefined)?.id
    if (!materialId) throw new Error('The selected product has no material concept. Review its record before continuing.')
    await rememberMaterialSpelling(ref.id, params.get('prefillName') ?? '')
    const binding = await materialReturnBinding(checkpoint, materialId, saved.payload.kind === 'vendor-product' ? ref.id : undefined)
    navigate(materialReturnHref(params.get('returnTo') ?? '', binding, params.get('clarificationRequest') ?? undefined))
  }
  async function choose(item:SlashSuggestion){
    if(busy)return
    setError('')
    queryEdited.current=false
    try{
      if(interaction){setBusy(true);task!.beginEdit();await task!.update({query,selection:JSON.parse(JSON.stringify(item)),vendorCandidate:item.vendorCandidate??null,nativeReview:null})}
      setSelected(item);setSavedSelection({key:item.key,label:item.label});if(item.vendorCandidate)setVendorReview(item.vendorCandidate)
    }catch(cause){setError((cause as Error).message)}finally{setBusy(false)}
  }
  const view=task?.view
  if(view&&!interaction&&!task?.loading&&!task?.error&&!params.has('agentInspect')&&
      params.get('agentConversation')===view.state.conversationId&&params.get('agentTask')===view.projection.taskId){
    const owner=view.state.tasks.find(item=>item.taskId===view.projection.taskId)
    if(owner&&!owner.currentActionId&&owner.actions.some(item=>item.status==='consumed')){
      const target=new URL(view.projection.route,window.location.origin)
      if(target.origin===window.location.origin&&target.pathname!==location.pathname)
        return <Navigate replace to={view.projection.route}/>
      return <section className="material-acquisition"><p role="status">Material review finished. Continue in the conversation.</p></section>
    }
  }
  if(taskMode&&(!interaction||task?.loading))return <section className="material-acquisition"><div className="material-acquisition__content"><p role="status">{task?.error?'The original request needs attention.':'Restoring your material task…'}</p>{task?.error&&<p>{task.error}</p>}</div></section>
  async function accept() {
    if (!selected || busy) return
    setBusy(true); setError('')
    try {
      let ref: RecordRef
      if (selected.key.startsWith('ontology:') && selected.mention.type === 'material') {
        const id = selected.mention.id
        const namespace = selected.detail?.ontology ?? id.split(':')[0]
        ref = await ensureOntologyMaterial({ kind: 'ontology', namespace, id, label: selected.label })
      } else {
        const mention = selected.resolveMention ? await selected.resolveMention() : selected.mention
        if (!mention || mention.type !== 'material' || !mention.id) throw new Error('Choose a material result before continuing.')
        ref = { kind: 'record', type: mention.entityKind, id: mention.id, label: mention.label }
      }
      await finish(ref)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  const backToSearch=() => {setRestoredCategory('');setVendorReview(null);if(interaction)void task!.update({vendorCandidate:null,nativeReview:null,extractionId:null}).catch(()=>{})}
  const category=vendorReview&&categoryPath(vendorReview.url)
  if(vendorReview&&category&&restoredCategory!==vendorReview.url)return <CatalogPicker onRestore={interaction?.workingValues.nativeReview?()=>setRestoredCategory(vendorReview.url):undefined} candidate={vendorReview} path={category} onBack={backToSearch} onPick={async next=>{
    if(interaction)await task!.update({vendorCandidate:next,nativeReview:null,extractionId:null,mappings:[],ontologyLinks:[],pastedSource:null,pastedDocumentKind:null,paused:false})
    setVendorReview(next)
  }}/>
  if (vendorReview) {
    const review = (allowAutomaticSave: boolean) => <VendorProductReview key={`${interaction?.actionId??checkpoint?.checkpointId??''}:${vendorReview.url}`} candidate={vendorReview} autoComplete={allowAutomaticSave && !category && Boolean(interaction||checkpoint)} returnToConversation={Boolean(interaction||checkpoint)} onBack={backToSearch}
    onAccepted={result => finish({kind:'record',type:result.productId?'vendor-product':'material',id:result.productId??result.materialId,label:result.label})}/>
    return interaction && selected?.vendorCandidate
      ? <SavedProductChoice key={interaction.actionId+vendorReview.url} candidate={vendorReview}
          mappings={(interaction.workingValues.mappings ?? []) as ProductReview['mappings']}
          choose={finish} back={backToSearch}>{review}</SavedProductChoice>
      : review(true)
  }
  return <section className="material-acquisition" aria-label="Choose a material" data-journey-board="material-acquisition" tabIndex={-1}>
    <TaskSurfaceContext standaloneRoute="/ingestion/materials" summary={interaction ? "Choose the material for the original request" : "Choose a material"} fields={{query,selection:selected?.mention}}/>
    <div className="material-acquisition__content">
      <h2>{action?.parent?'Material sidequest':'Add a material'}</h2>
      {action?.parent&&<p>Complete this intake to return to the pending form with this ingredient filled in.</p>}
      <p>Find the material you meant. Vendor selections start ingestion automatically.</p>
      <MaterialSearch key={interaction?.actionId??'library'} disabled={busy} initialQuery={String(interaction?.workingValues.query??initialQuery??params.get('prefillName') ?? '')}
        onQueryChange={value => {queryEdited.current=true;setQuery(value);setSelected(null);setSavedSelection(null);setError('');if(interaction){task!.beginEdit();void task!.update({query:value,selection:null}).catch(()=>{})}}} {...(checkpoint||interaction||onResolved ? { allowedKinds } : {})}
        onSelect={item => {void choose(item)}} />
      {!selected && savedSelection && <p>Previously selected: {savedSelection.label}. Select it in the search results to review it again.</p>}
      {selected && <section className="material-acquisition__review" aria-label="Review selected material">
        <h3>{selected.label}</h3>
        <p>{selected.badge} · {selected.subtitle ?? ('id' in selected.mention ? selected.mention.id : '')}</p>
        {selected.detail?.definition && <p>{selected.detail.definition}</p>}
        <p>Confirms this material identity. Inventory and physical additions still require their own confirmation.</p>
        {selected.mention.type==='material'&&selected.mention.entityKind==='vendor-product'&&selected.mention.id&&<button type="button" disabled={busy} onClick={()=>{
          if(selected.mention.type!=='material')return
          setBusy(true);void apiClient.getRecord(selected.mention.id).then(record=>{
            const url=record.payload.product_url
            if(typeof url!=='string')throw new Error('This product has no source URL. Open its record to add one.')
            const candidate:VendorExaHit={id:record.recordId,title:selected.label,url,category:'catalog',source:'exa'}
            if(interaction)return task!.update({vendorCandidate:candidate}).then(()=>setVendorReview(candidate))
            setVendorReview(candidate)
          }).catch(error=>setError(error instanceof Error?error.message:String(error))).finally(()=>setBusy(false))
        }}>Ingest source details</button>}
        {checkpoint && params.get('prefillName')?.trim() && <p>Remember “{params.get('prefillName')}” as a name for this material in your lab.</p>}
      </section>}
      {error && <p role="alert">{error}</p>}
    </div>
    <footer className="material-acquisition__actions" aria-label="Material confirmation">
      <p className="material-acquisition__selection" title={selected?.label}>{selected ? selected.label : 'Select a search result to continue.'}</p>
      <button className="material-acquisition__confirm" type="button" disabled={!selected || busy} onClick={() => void accept()}>{busy ? 'Saving…' : checkpoint||interaction||onResolved ? 'Use material and return' : 'Use material'}</button>
    </footer>
  </section>
}
