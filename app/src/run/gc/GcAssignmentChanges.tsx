type Fields=Record<string,unknown>
const object=(value:unknown):Fields=>value&&typeof value==='object'&&!Array.isArray(value)?value as Fields:{}
interface Identity {label:string;id:string;status:string;window:number|null;group:string}
export interface AssignmentChange {peak:number;label:string;fields:Array<{label:string;before:string;after:string}>}
export interface AssignmentChangeInputs {
 saved:readonly unknown[];drafts:Fields;cleared:Fields;runId?:string
}
const status=(value:unknown)=>value==='verified'||value==='confirmed'?'confirmed':value==='ambiguous'?'ambiguous':value==='unidentified'?'unidentified':'suggested'
function identity(value:Fields,draft=false,prior?:Identity):Identity {
 const ref=object(draft?value.compoundRef:value.compound_ref),group=object(value.group)
 const members=(Array.isArray(group.members)?group.members:[]).map(item=>{
  const member=object(item),ref=object(member.compoundRef??member.compound_ref)
  return {id:String(ref.id??''),label:String(ref.label??''),fraction:member.declaredFraction??member.declared_fraction}
 })
 const window=Number(draft?value.rtWindowMin:value.rt_window_min)
 return {
  label:String(group.label??(draft?ref.label:value.label??ref.label)??(members.length?members.map(m=>m.label).join(' + '):'Unassigned')),
  id:String(group.id??ref.id??''),status:status(draft?value.state:value.assignment_state),
  window:Number.isFinite(window)?window:prior?.window??null,
  group:members.length?`${String(group.basis)}: ${members.map(m=>`${m.label} (${m.id})${m.fraction===undefined?'':` ${m.fraction}`}`).join('; ')}`:'',
 }
}
/** Compare scientific identities/states against the selected saved integration.
 * Working dictionaries are overlays, never the baseline for a manual save. */
export function gcAssignmentChanges({saved,drafts,cleared,runId}:AssignmentChangeInputs):AssignmentChange[]{
 const stored=new Map<number,Identity>()
 for(const raw of saved){const row=object(raw),provenance=object(row.provenance);if(runId&&object(provenance.source_run_ref).id!==runId)continue;stored.set(Number(provenance.source_peak_label),identity(row))}
 const snapshot=(drafts:Fields,cleared:Fields)=>{
  const values=new Map(stored)
  for(const [key,raw] of Object.entries(drafts)){const row=object(raw);if(runId&&row.sourceRunId&&row.sourceRunId!==runId)continue;values.set(Number(key),identity(row,true,values.get(Number(key))))}
  for(const [key,value] of Object.entries(cleared))if(value)values.delete(Number(key))
  return values
 }
 const before=stored,after=snapshot(drafts,cleared),changes:AssignmentChange[]=[]
 for(const peak of [...new Set([...before.keys(),...after.keys()])].filter(Number.isFinite).sort((a,b)=>a-b)){
  const a=before.get(peak),b=after.get(peak),fields:AssignmentChange['fields']=[]
  if(a?.id!==b?.id||a?.label!==b?.label)fields.push({label:'Identity',before:a?`${a.label} (${a.id})`:'Unassigned',after:b?`${b.label} (${b.id})`:'Unassigned'})
  if(a?.status!==b?.status)fields.push({label:'Status',before:a?.status??'unassigned',after:b?.status??'unassigned'})
  if(a&&b&&a.window!==b.window)fields.push({label:'RT matching window',before:a.window===null?'Not set':`${a.window} min`,after:b.window===null?'Not set':`${b.window} min`})
  if(a&&b&&a.group!==b.group)fields.push({label:'Co-eluting group',before:a.group||'None',after:b.group||'None'})
  if(fields.length)changes.push({peak,label:b?.label??a?.label??'Unassigned',fields})
 }
 return changes
}
export function GcAssignmentChanges({changes}: {changes:AssignmentChange[]}){
 const transitions=new Map<string,number>()
 for(const change of changes)for(const field of change.fields)if(field.label==='Status'){const text=`${field.before} → ${field.after}`;transitions.set(text,(transitions.get(text)??0)+1)}
 return <div className="gc-assignment-changes" aria-label="Assignment changes">
  <p>{changes.length?`${changes.length} peak${changes.length===1?'':'s'} will change.`:'No changes to saved assignments.'}</p>
  {[...transitions].map(([text,count])=><p key={text}>{count} status change{count===1?'':'s'}: {text}.</p>)}
  {changes.length>0&&<details><summary>Inspect changes to {changes.length} peak{changes.length===1?'':'s'}</summary>
   <ul className="gc-proposal-review__changes">{changes.map(change=><li key={change.peak}><strong>Peak {change.peak} · {change.label}</strong><ul>{change.fields.map(field=><li key={field.label}>{field.label}: {field.before} → {field.after}</li>)}</ul></li>)}</ul>
  </details>}
 </div>
}
