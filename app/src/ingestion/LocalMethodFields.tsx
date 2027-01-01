import {useEffect,useState} from 'react'
import {apiClient,type MaterialSearchItem} from '../shared/api/client'
import type {LocalMethodReview} from '../types/protocolWorkbench'
/** Uses saved material search. Physical lots are bound later on the run. */
export function LocalMethodFields({value,onChange,roles,disabled=false,onLoadLegacy}:{value:LocalMethodReview;onChange:(value:LocalMethodReview)=>void;roles:Array<{id:string;label:string}>;disabled?:boolean;onLoadLegacy?:(id:string)=>Promise<void>}){
 const [query,setQuery]=useState(''),[results,setResults]=useState<MaterialSearchItem[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const [allowedKinds,setAllowedKinds]=useState<string[]>([]),[dimensions,setDimensions]=useState<string[]>([]),[units,setUnits]=useState<Record<string,string[]>>({})
 useEffect(()=>{let active=true;void Promise.all([apiClient.getSchema('https://computable-lab.com/schema/computable-lab/workflow/local-method-review.schema.yaml'),apiClient.getSchema('https://computable-lab.com/schema/computable-lab/datatypes/quantity.schema.yaml')]).then(([review,quantity])=>{
  const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
  const ref=object(object(object(object(review.schema).$defs).Substitution).properties).material_ref;
  const rule=object((object(ref).allOf as unknown[])[1]);const kinds=object(object(rule.properties).type).enum as string[];
  const q=object(quantity.schema),dims=object(object(q.properties).dimension).enum as string[];const declared:Record<string,string[]>={};
  for(const rule of q.allOf as unknown[]){const r=object(rule),dimension=object(object(object(r.if).properties).dimension).const,values=object(object(object(r.then).properties).unit).enum;if(typeof dimension==='string'&&Array.isArray(values))declared[dimension]=values.map(String)}
  if(active){setAllowedKinds(kinds);setDimensions(dims);setUnits(declared)}
 }).catch(reason=>{if(active)setError((reason as Error).message)});return()=>{active=false}},[])
 const edit=(index:number,patch:Partial<LocalMethodReview['substitutions'][number]>)=>onChange({...value,substitutions:value.substitutions.map((row,i)=>i===index?{...row,...patch}:row)})
 return <fieldset disabled={disabled} className="protocol-local-method" data-testid="local-method-fields">
  <legend>Lab-local method</legend>
  <p>Your source stays unchanged. Explain the local changes and choose saved material or formulation identities. Bind actual bottles and lots on the run.</p>
  <label>Reason for the local changes<textarea value={value.rationale} onChange={event=>onChange({...value,rationale:event.target.value})} /></label>
  <label>Find a saved formulation or material<input value={query} onChange={event=>setQuery(event.target.value)} /></label>
  <button type="button" disabled={busy||!query.trim()} onClick={async()=>{setBusy(true);setError('');try{setResults((await apiClient.searchMaterials({q:query,limit:20})).items)}catch(reason){setError((reason as Error).message)}finally{setBusy(false)}}}>Search local materials</button>
  {error&&<p role="alert">{error}</p>}
  <ul>{results.filter(row=>allowedKinds.includes(row.kind)).map(row=><li key={row.recordId}><button type="button" onClick={()=>{onChange({...value,substitutions:[...value.substitutions,{role:roles[0]?.id??'',material_ref:{kind:'record',id:row.recordId,type:row.kind,label:row.title},rationale:'',compatibility:{status:'unresolved',assumptions:['Compatibility and required composition need review.']}}]});setResults([])}}>Use {row.title}</button></li>)}</ul>
  {value.substitutions.map((row,index)=><section key={index} aria-label={`Substitution ${index+1}`}>
   <strong>{row.material_ref.label??row.material_ref.id}</strong>
   <label>Source material or role<select value={row.role} onChange={event=>edit(index,{role:event.target.value})}><option value="">Choose the source role</option>{roles.map(role=><option key={role.id} value={role.id}>{role.label}</option>)}</select></label>
   <label>Reason for substitution<textarea value={row.rationale} onChange={event=>edit(index,{rationale:event.target.value})} /></label>
   <label>Exact quantity (optional)<input type="number" min="0" value={row.quantity?.value??''} onChange={event=>{const text=event.target.value;edit(index,text?{quantity:{value:Number(text),unit:row.quantity?.unit??'',dimension:row.quantity?.dimension??dimensions[0] as NonNullable<typeof row.quantity>['dimension']}}:{quantity:undefined})}} /></label>
   {row.quantity&&<><label>Quantity dimension<select value={row.quantity.dimension} onChange={event=>edit(index,{quantity:{...row.quantity!,dimension:event.target.value as NonNullable<typeof row.quantity>['dimension'],unit:''}})}>{dimensions.map(dimension=><option key={dimension}>{dimension}</option>)}</select></label><label>Quantity unit<select value={row.quantity.unit} onChange={event=>edit(index,{quantity:{...row.quantity!,unit:event.target.value}})}><option value="">Choose a unit</option>{(units[row.quantity.dimension]??[]).map(unit=><option key={unit}>{unit}</option>)}</select></label></>}
   <label>Compatibility review<select value={row.compatibility.status} onChange={event=>edit(index,{compatibility:{...row.compatibility,status:event.target.value as typeof row.compatibility.status}})}><option value="unresolved">Unresolved — retain assumptions</option><option value="scientist-reviewed">Reviewed by the scientist</option></select></label>
   <label>Composition and compatibility assumptions<textarea value={row.compatibility.assumptions.join('\n')} onChange={event=>edit(index,{compatibility:{...row.compatibility,assumptions:event.target.value.split('\n')}})} /></label>
   <button type="button" onClick={()=>onChange({...value,substitutions:value.substitutions.filter((_,i)=>i!==index)})}>Remove substitution</button>
  </section>)}
  <details><summary>Version and provenance</summary><label>Legacy edited protocol ID (optional)<input value={value.legacyAdaptationId??''} onChange={event=>onChange({...value,legacyAdaptationId:event.target.value||undefined})} /></label>{onLoadLegacy&&<button type="button" disabled={!value.legacyAdaptationId||busy} onClick={async()=>{setError('');try{await onLoadLegacy(value.legacyAdaptationId!)}catch(reason){setError((reason as Error).message)}}}>Load legacy adaptation for review</button>}<label>Previous local method ID (optional)<input value={value.supersedesId??''} onChange={event=>onChange({...value,supersedesId:event.target.value||undefined})} /></label><label>Source run or deviation ID (optional)<input value={value.originId??''} onChange={event=>onChange({...value,originId:event.target.value||undefined})} /></label><p>These links are checked and pinned at review. Earlier methods and actual execution history stay unchanged.</p></details>
 </fieldset>
}
