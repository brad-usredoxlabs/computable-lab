import { useEffect, useState } from 'react'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import type { ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'

export function ProductOntologyLinks({ roles, links, onChange, disabled }: { roles: ProductIntakePolicy['ontologyRoles']; links: ProductReview['ontologyLinks']; onChange:(links:ProductReview['ontologyLinks'])=>void; disabled:boolean }) {
  const [roleId, setRoleId] = useState(roles[0]?.id ?? ''), [query,setQuery] = useState(''), [error,setError] = useState('')
  const [results,setResults] = useState<Awaited<ReturnType<typeof vendorProductApi.ontology>>['results']>([])
  const role = roles.find(role=>role.id===roleId)
  useEffect(()=>{
    let current=true;setResults([]);setError('')
    if(!role || query.trim().length<2)return
    const timer=window.setTimeout(()=>{void vendorProductApi.ontology(query,role.ontologies).then(data=>{
      if(current)setResults(data.results.filter(result=>role.prefixes.some(prefix=>result.id.startsWith(`${prefix}:`))))
    }).catch(error=>{if(current)setError(error instanceof Error?error.message:String(error))})},250)
    return()=>{current=false;window.clearTimeout(timer)}
  },[role,query])
  return <section aria-label="Ontology links"><h3>Ontology links</h3>
    <p>Link the material by biological role or classification.</p>
    {links.length>0 && <ul>{links.map((link,index)=><li key={`${link.role}:${link.ref.id}`}>{roles.find(role=>role.id===link.role)?.label}: {link.ref.label} · {link.ref.id} <button type="button" disabled={disabled} aria-label={`Remove ${link.ref.label}`} onClick={()=>onChange(links.filter((_,i)=>i!==index))}>Remove</button></li>)}</ul>}
    <label>Ontology role<select disabled={disabled} value={roleId} onChange={event=>{setRoleId(event.target.value);setQuery('')}}>{roles.map(role=><option key={role.id} value={role.id}>{role.label} ({role.prefixes.join(', ')})</option>)}</select></label>
    <label>Search {role?.label} ontology<input disabled={disabled} value={query} onChange={event=>setQuery(event.target.value)} placeholder={role?.prefixes.join(', ')}/></label>
    {results.length>0&&<ul>{results.map(result=><li key={result.id}><button disabled={disabled} type="button" onClick={()=>{
      const prefix=role!.prefixes.find(prefix=>result.id.startsWith(`${prefix}:`))!
      if(!links.some(link=>link.role===roleId&&link.ref.id===result.id))onChange([...links,{role:roleId,ref:{kind:'ontology',id:result.id,label:result.label,namespace:prefix,...(result.uri?{uri:result.uri}:{})}}])
      setQuery('');setResults([])
    }}>{result.label} · {result.id}</button></li>)}</ul>}
    {error&&<p role="alert">{error}</p>}
  </section>
}
