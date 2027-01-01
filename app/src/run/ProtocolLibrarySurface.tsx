import {useEffect,useRef,useState,type ReactNode} from 'react'
import {apiClient,type MaterialSearchItem} from '../shared/api/client'
import {useOptionalOpenTabs} from '../shared/shell/OpenTabsContext'
import {useOptionalAiPanel} from '../shared/context/AiPanelContext'
import {useProtocolSelection} from '../event-editor/protocol/ProtocolSelectionContext'
import {useEventEditor} from '../event-editor/EventEditorContext'
import {WorkstateProposalCard} from '../event-editor/right-pane/ai/WorkstateProposalCard'
import {deepEqual} from '../../../server/src/protocol/ProtocolEditCore'
import type {ProtocolLibraryContext,ProtocolLibraryState} from '../types/protocolLibrary'
import './ProtocolLibrarySurface.css'
const obj=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{}
type Role={roleId:string;description?:string}
type Parameter={name:string;type:string;default?:unknown;unit?:string}
/** Native fields and the universal chat share one compile/review/Accept flow.
 * Only the controller/session owns restoration; this surface never navigates. */
export function ProtocolLibrarySurface({children}:{children:ReactNode}){
 const tabs=useOptionalOpenTabs(),ai=useOptionalAiPanel(),selection=useProtocolSelection(),{state}=useEventEditor(),runId=state.runId,flow=ai?.proposalFlow
 const entry=tabs?.state.tabs.find(e=>e.tab.kind==='run'&&e.tab.runId===runId),saved=entry?.tab.kind==='run'?entry.tab.protocolLibrary:undefined
 const data:ProtocolLibraryState=saved??{open:false,working:{}},working=data.working,mode=working.operation==='instantiate-method'?'instantiate-method':'publish-method'
 const [view,setView]=useState<ProtocolLibraryContext|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[version,setVersion]=useState<Record<string,unknown>|null>(null)
 const adopted=useRef(''),restored=useRef(''),refreshSequence=useRef(0)
 const sourceId=mode==='publish-method'&&typeof working.sourceId==='string'?working.sourceId:selection?.protocol?.recordId
 const save=(next:ProtocolLibraryState)=>{if(tabs&&entry)tabs.setProtocolLibrary(entry.tab.id,next)}
 const update=(patch:Record<string,unknown>)=>{flow?.invalidateWorkstate();save({...data,working:{...working,...patch},dirty:true})}
 const replace=(next:Record<string,unknown>)=>{flow?.rejectWorkstate();save({open:data.open,working:next,dirty:true})}
 const refresh=async()=>{if(!runId)return;const sequence=++refreshSequence.current;setBusy(true);try{const next=await apiClient.getProtocolLibrary(runId,sourceId,typeof (working.sourceRevisionRef as {id?:string}|undefined)?.id==='string'?(working.sourceRevisionRef as {id:string}).id:undefined);if(sequence===refreshSequence.current){setView(next);setError('')}}catch(cause){if(sequence===refreshSequence.current)setError((cause as Error).message)}finally{if(sequence===refreshSequence.current)setBusy(false)}}
 useEffect(()=>{if(data.open)void refresh()},[runId,data.open,sourceId])
 useEffect(()=>{const reload=()=>{if(data.open)void refresh()};window.addEventListener('cl:protocol-method-saved',reload);return()=>window.removeEventListener('cl:protocol-method-saved',reload)},[runId,data.open,sourceId])
 const source=view?.source,methodId=typeof working.methodId==='string'?working.methodId:''
 useEffect(()=>{if(!methodId||!view)return;let active=true;const method=view.methods.find(m=>m.methodId===methodId);if(method)void apiClient.getPublishedMethod(method.methodId,method.revisionRef.id).then(value=>{if(active)setVersion(value.protocol)}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[methodId,view?.methods])
 useEffect(()=>{
  if(!data.open||Object.keys(working).length||!source||!runId)return
  save({...data,working:{operation:'publish-method',runId,sourceId:source.sourceId,...(source.sourceRevisionRef?{sourceRevisionRef:source.sourceRevisionRef}:{}),title:source.title,rationale:'',roleAssignments:[],parameterBindings:source.parameterBindings??[]},dirty:false})
 },[data.open,source?.sourceId,runId])
 useEffect(()=>{
  if(!flow||!data.draftId||restored.current===data.draftId)return
  restored.current=data.draftId;if(!data.dirty)void flow.restoreNativeDraft(data.draftId).catch(cause=>setError((cause as Error).message))
 },[data.draftId,flow])
 useEffect(()=>{
  const card=flow?.card;if(!flow||!card||!['protocol-publication','protocol-instantiation'].includes(card.adapter)||!card.draftId||card.phase==='compiling')return
  const key=card.draftId+':'+card.revision;if(adopted.current===key)return;adopted.current=key
  if(data.dirty&&data.draftId===card.draftId){flow.invalidateWorkstate();return}
  void apiClient.getNativeDraft(card.draftId).then(native=>{if(native.input.intent.runId===runId)save({open:data.draftId===card.draftId?data.open:card.phase!=='applied',working:native.input.intent,draftId:card.draftId,dirty:false})}).catch(cause=>setError((cause as Error).message))
 },[flow?.card?.draftId,flow?.card?.revision,flow?.card?.phase,runId])
 if(!runId||!tabs||!entry)return <>{children}</>
 if(!data.open)return <><button className="protocol-library-launch" type="button" onClick={()=>save({...data,open:true})}>Reusable methods</button>{children}</>
 const roles=obj(version?.roles),parameters=(version?.parameters??[]) as Parameter[],bindings=obj(working.bindings),values=obj(working.parameters),assignments=(working.roleAssignments??[]) as Array<Record<string,unknown>>
 const card=flow?.card,isLibraryCard=card&&['protocol-publication','protocol-instantiation'].includes(card.adapter)
 const unsaved=!!view?.graph&&!deepEqual(state.events,view.graph.events)
 const review=async()=>{
  if(!flow)return;setError('');if(mode==='instantiate-method'&&unsaved){setError('Save or reload the working plan before adding this method.');return}
  save({...data,dirty:false});await flow.proposeWorkstate(mode==='publish-method'?'protocol-publication':'protocol-instantiation',{...working,operation:mode,runId})
 }
 return <section className="protocol-library" aria-label="Reusable methods" data-testid="protocol-library-surface">
  <header><h2>Reusable methods</h2><button type="button" onClick={()=>save({...data,open:false})}>Back to deck</button></header>
  <label>Method action<select aria-label="Method action" disabled={flow?.card?.phase==='incomplete'} value={mode} onChange={e=>replace(e.target.value==='publish-method'?{operation:'publish-method',runId,sourceId:source?.sourceId,sourceRevisionRef:source?.sourceRevisionRef,title:source?.title??'',rationale:'',roleAssignments:[],parameterBindings:source?.parameterBindings??[]}:{operation:'instantiate-method',runId,methodId:'',bindings:{},parameters:{}})}><option value="publish-method">Publish the reviewed local method</option><option value="instantiate-method">Use a published method in this run</option></select></label>
  {busy&&<p role="status">Loading saved methods…</p>}{error&&<p role="alert">{error}</p>}
  <div className={isLibraryCard?'proposed-fields':''}>
  {mode==='publish-method'?<>
   {!source?<p>Select a saved local method on this run before publishing.</p>:<>
    <p>Source: {source.title}. Physical resources become reusable roles. Source instructions and previous runs stay unchanged.</p>
    <label>Library method name<input value={String(working.title??'')} onChange={e=>update({title:e.target.value})}/></label>
    <label>Publication rationale<textarea value={String(working.rationale??'')} onChange={e=>update({rationale:e.target.value})}/></label>
    {/* M2 spine seam (reviewed, never automatic): steps without a pinned subGraphRef
        are classified documentation-only at publication, and the auto-classified
        list rides the review recordFields. Unchecked = the pre-existing behavior. */}
    <label><input type="checkbox" aria-label="Treat unrealized steps as documentation-only" checked={working.defaultUnrealizedToDocumentationOnly===true} onChange={e=>update({defaultUnrealizedToDocumentationOnly:e.target.checked})}/>Treat steps without a pinned graph as documentation-only</label>
    {source.inputs.map(input=><label key={input.category+input.sourceId}>Role for {input.sourceId}{input.required?' (required)':' (optional; leave blank to keep its pinned identity)'}<input list={'roles-'+input.category} value={String(assignments.find(a=>a.category===input.category&&a.sourceId===input.sourceId)?.roleId??'')} onChange={e=>update({roleAssignments:[...assignments.filter(a=>a.category!==input.category||a.sourceId!==input.sourceId),...(e.target.value?[{category:input.category,sourceId:input.sourceId,roleId:e.target.value}]:[])]})}/><datalist id={'roles-'+input.category}>{view?.resources.filter(resource=>resource.category===input.category).flatMap(resource=>source.roles[resource.roleField]??[]).map(role=><option key={role.roleId} value={role.roleId}>{role.description??role.roleId}</option>)}</datalist></label>)}
    {source.parameters.length>0&&<details><summary>Parameter mappings</summary>{source.parameterTargets.map(target=>{const bindings=(working.parameterBindings??[]) as Array<Record<string,unknown>>,match=(row:Record<string,unknown>)=>row.stepId===target.stepId&&row.eventId===target.eventId&&row.path===target.path;return <label key={target.stepId+target.eventId+target.path}>{target.stepId} · {target.path} ({JSON.stringify(target.value)})<select aria-label={'Parameter for '+target.stepId+' '+target.path+' · '+target.eventId} value={String(bindings.find(match)?.parameter??'')} onChange={e=>update({parameterBindings:[...bindings.filter(row=>!match(row)),...(e.target.value?[{stepId:target.stepId,eventId:target.eventId,path:target.path,parameter:e.target.value}]:[])]})}><option value="">Keep this fixed value</option>{source.parameters.map(parameter=><option key={parameter.name} value={parameter.name}>{parameter.name}{parameter.unit?' · '+parameter.unit:''}</option>)}</select></label>})}</details>}
   </>}
  </>:<>
   <label>Published method<select aria-label="Published method" value={methodId} onChange={e=>{const chosen=view?.methods.find(method=>method.methodId===e.target.value);update({methodId:e.target.value,...(chosen?{methodRevisionRef:chosen.revisionRef}:{}),bindings:{},parameters:{}})}}><option value="">Choose a reviewed version</option>{view?.methods.map(method=><option key={method.methodId} value={method.methodId}>{method.title}</option>)}</select></label>
   {methodId&&<><p>Attachment selects the saved version. Building its events is a separate review.</p><p>Roles you leave unbound keep the material this method pins. Only a resource this run must supply is demanded, and the review below names it before anything is applied.</p><button type="button" onClick={()=>void flow?.proposeWorkstate('workstate',{operation:'compose-workstate',tabs:[{surface:'run-plan',target:{recordId:runId},protocol:{recordId:methodId,attach:true}}],activeTab:{index:0}})}>Review attachment</button>
   {/* M2 spine seam (reviewed, never automatic): one gesture attaches the exact
       published revision, initializes a fresh run event-graph when the run has
       none, and binds roles + parameters — all in the same reviewed proposal. */}
   <label><input type="checkbox" aria-label="Attach this revision and initialize a fresh run plan in one review" checked={working.autoAttachAndInitPlan===true} onChange={e=>update({autoAttachAndInitPlan:e.target.checked})}/>Attach this revision and initialize a fresh run plan in one review</label></>}
   {view?.resources.map(resource=>(roles[resource.roleField] as Role[]|undefined)?.map(role=>{
    const rows=(bindings[resource.category]??[]) as Array<Record<string,unknown>>,row=rows.find(row=>row.roleId===role.roleId),change=(value:unknown)=>update({bindings:{...bindings,[resource.category]:[...rows.filter(row=>row.roleId!==role.roleId),{roleId:role.roleId,[resource.field]:value}]}})
    const definitions=resource.definitionField==='labwares'?view.graph?.labwares??[]:Object.values(view.graph?.equipments??{}).map(obj)
    return resource.definitionField?<label key={role.roleId}>{role.description??role.roleId}<select aria-label={'Bind '+role.roleId} value={String(row?.[resource.field]??'')} onChange={e=>change(e.target.value)}><option value="">Choose this run’s resource</option>{definitions.map(def=><option key={String(obj(def)[resource.field])} value={String(obj(def)[resource.field])}>{String(obj(def).name??obj(def)[resource.field])}</option>)}</select></label>:resource.category==='instruments'?<EquipmentBinding key={role.roleId} label={role.description??role.roleId} value={obj(row?.[resource.field])} onChange={change}/>:<MaterialBinding key={role.roleId} label={role.description??role.roleId} value={obj(row?.[resource.field])} onChange={change}/>
   }))}
   {parameters.map(parameter=><label key={parameter.name}>{parameter.name}{parameter.unit?' ('+parameter.unit+')':''}<input aria-label={'Value for '+parameter.name} type={parameter.type==='number'||parameter.type==='integer'?'number':'text'} value={String(values[parameter.name]??parameter.default??'')} onChange={e=>update({parameters:{...values,[parameter.name]:parameter.type==='number'||parameter.type==='integer'?(e.target.value.trim()===''?'':Number(e.target.value)):parameter.type==='boolean'?(e.target.value==='true'?true:e.target.value==='false'?false:e.target.value):parameter.type==='object'||parameter.type==='array'?parseParameter(e.target.value):e.target.value}})}/></label>)}
   {unsaved&&<p role="alert">The working deck differs from its saved plan. Save or reload it before building.</p>}
  </>}
  </div>
  {card&&<WorkstateProposalCard {...card} onAccept={()=>void flow?.acceptWorkstate()} onReject={()=>flow?.rejectWorkstate()}/>}
  <footer>{isLibraryCard&&(card.phase==='review'||card.phase==='incomplete')?<><button type="button" onClick={()=>void flow?.acceptWorkstate()}>{card.phase==='incomplete'?'Retry save':card.adapter==='protocol-publication'?'Accept publication':'Accept plan'}</button>{card.phase==='review'&&<button type="button" onClick={()=>flow?.rejectWorkstate()}>Reject</button>}</>:<button type="button" disabled={!flow||card?.phase==='compiling'||card?.phase==='incomplete'||(mode==='publish-method'?!source:!methodId||unsaved)} onClick={()=>void review()}>{mode==='publish-method'?'Review publication':'Review plan'}</button>}</footer>
 </section>
}
function MaterialBinding({label,value,onChange}:{label:string;value:Record<string,unknown>;onChange:(ref:unknown)=>void}){
 const [query,setQuery]=useState(''),[hits,setHits]=useState<MaterialSearchItem[]>([]),[error,setError]=useState('')
 return <fieldset><legend>{label}</legend>{typeof value.id==='string'&&<p>Selected: {String(value.label??value.id)}</p>}<label>Find actual material<input value={query} onChange={e=>setQuery(e.target.value)}/></label><button type="button" onClick={()=>void apiClient.searchMaterials({q:query,limit:20}).then(result=>setHits(result.items)).catch(cause=>setError((cause as Error).message))}>Search saved materials</button>{error&&<p role="alert">{error}</p>}<ul>{hits.map(hit=><li key={hit.recordId}><button type="button" onClick={()=>{onChange({kind:'record',type:hit.kind,id:hit.recordId,label:hit.title});setHits([])}}>Use {hit.title}</button></li>)}</ul></fieldset>
}

function parseParameter(value:string):unknown {try{return JSON.parse(value)}catch{return value}}
function EquipmentBinding({label,value,onChange}:{label:string;value:Record<string,unknown>;onChange:(ref:unknown)=>void}){
 const [records,setRecords]=useState<Array<{recordId:string;payload:unknown}>>([]),[error,setError]=useState('')
 useEffect(()=>{let active=true;void apiClient.getRecords('https://computable-lab.com/schema/computable-lab/equipment.schema.yaml').then(records=>{if(active)setRecords(records)}).catch(cause=>{if(active)setError((cause as Error).message)});return()=>{active=false}},[])
 return <label>{label}<select aria-label={'Bind '+label} value={String(value.id??'')} onChange={event=>onChange({kind:'record',type:'equipment',id:event.target.value})}><option value="">Choose saved equipment</option>{records.map(record=><option key={record.recordId} value={record.recordId}>{String(obj(record.payload).name??record.recordId)}</option>)}</select>{error&&<span role="alert">{error}</span>}</label>
}
