import {useState} from 'react'
import type {GcCompoundClass} from '../../shared/api/client'
import type {OntologyRef} from '../../shared/ref'
export interface GcDraftGroup {id:string;basis:'unresolved'|'declared-fraction';members:Array<{compoundRef:OntologyRef;declaredFraction?:number}>;label:string}
export function GcGroupEditor({library,peak,disabled,onAdd}:{library?:GcCompoundClass|null;peak:number;disabled:boolean;onAdd:(group:GcDraftGroup)=>void}){
 const [open,setOpen]=useState(false),[selected,setSelected]=useState<string[]>([]),[basis,setBasis]=useState<GcDraftGroup['basis']>('unresolved'),[fractions,setFractions]=useState<Record<string,string>>({}),[error,setError]=useState('')
 const add=()=>{
  const candidates=library?.candidates.filter(c=>selected.includes(c.compoundId))??[]
  if(candidates.length<2){setError('Choose at least two declared compounds.');return}
  const members=candidates.map(c=>({compoundRef:{kind:'ontology' as const,id:c.compoundId,namespace:c.compoundId.split(':')[0]!,label:c.name},...(basis==='declared-fraction'?{declaredFraction:Number(fractions[c.compoundId])}:{})}))
  if(basis==='declared-fraction'&&(members.some(m=>!Number.isFinite(m.declaredFraction)||m.declaredFraction!<=0||m.declaredFraction!>1)||Math.abs(members.reduce((sum,m)=>sum+m.declaredFraction!,0)-1)>1e-6)){setError('Each declared fraction must be positive and the fractions must sum to 1.');return}
  onAdd({id:'GRP-'+peak+'-'+selected.slice().sort().join('|'),basis,members,label:candidates.map(c=>c.name).join(' + ')+' (co-eluting)'});setOpen(false);setSelected([]);setFractions({});setError('')
 }
 return <section aria-label="Declare co-eluting group" data-testid="gc-group-editor"><p>A group is one measured peak. Sample comparisons use its combined measured area. A ratio declared here belongs to this standard; sample member amounts remain undetermined.</p>{!open?<button type="button" disabled={disabled} onClick={()=>setOpen(true)}>Declare a co-eluting group…</button>:<>
  <fieldset disabled={disabled}><legend>Declared group members</legend>{library?.candidates.map(c=><label key={c.compoundId} style={{display:'block'}}><input type="checkbox" checked={selected.includes(c.compoundId)} onChange={e=>setSelected(current=>e.target.checked?[...current,c.compoundId]:current.filter(id=>id!==c.compoundId))}/>{c.name}</label>)}{!library&&<p>Select a standard library first.</p>}</fieldset>
  <label>Allocation basis<select value={basis} disabled={disabled} onChange={e=>setBasis(e.target.value as GcDraftGroup['basis'])}><option value="unresolved">Unresolved — no individual amounts</option><option value="declared-fraction">Scientist-declared fractions</option></select></label>
  {basis==='declared-fraction'&&selected.map(id=><label key={id}>{library?.candidates.find(c=>c.compoundId===id)?.name} fraction<input aria-label={id+' fraction'} type="number" min="0" max="1" step="any" disabled={disabled} value={fractions[id]??''} onChange={e=>setFractions({...fractions,[id]:e.target.value})}/></label>)}
  {error&&<p role="alert">{error}</p>}<button type="button" disabled={disabled||selected.length<2} onClick={add}>Add group to the review</button><button type="button" disabled={disabled} onClick={()=>{setOpen(false);setError('')}}>Cancel group</button>
 </>}</section>
}
