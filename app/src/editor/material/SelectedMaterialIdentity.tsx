import {useEffect,useState} from 'react'
import {apiClient} from '../../shared/api/client'
import type {OntologyRef} from '../../shared/ref'

/** Show the saved identity behind a filled ingredient slot. Ontology identities
 * and classifications are read from that record, rather than inferred by name. */
export function SelectedMaterialIdentity({label,recordId,name,onChange,revision}:{label:string;recordId:string;name:string;onChange:()=>void;revision?:string}){
  const [terms,setTerms]=useState<Array<{role:string;ref:OntologyRef}>>([]),[error,setError]=useState('')
  useEffect(()=>{
    let active=true;setTerms(previous=>previous.length?[]:previous);setError('')
    void apiClient.getRecord(recordId).then(async record=>{
      const material=record.payload.kind==='vendor-product'&&record.payload.material_ref
        ? await apiClient.getRecord(String((record.payload.material_ref as {id:string}).id)) : record
      const links=(Array.isArray(material.payload.ontology_links)?material.payload.ontology_links:[]) as Array<{role:string;ref:OntologyRef}>
      const identities=links.filter(link=>link.role==='identity'&&link.ref.kind==='ontology')
      const classes=(Array.isArray(material.payload.class)?material.payload.class:[]) as OntologyRef[]
      const other=classes.filter(ref=>ref.kind==='ontology'&&!identities.some(link=>link.ref.id===ref.id)).map(ref=>({role:'classification',ref}))
      if(active)setTerms(previous=>previous.length||identities.length||other.length?[...identities,...other]:previous)
    }).catch(()=>{if(active)setError('The saved ontology links could not be loaded.')})
    return()=>{active=false}
  },[recordId,revision])
  return <section className="preparation-selection" aria-label={`Selected ${label.toLowerCase()}`}>
    <strong>{label}: {name}</strong><span>{recordId}</span>
    {terms.map(({role,ref})=><span className="preparation-selection__ontology" key={`${role}:${ref.id}`}>
      {role==='identity'?'Ontology identity':'Classification'}: {ref.uri?<a href={ref.uri} target="_blank" rel="noreferrer">{ref.id}</a>:<span>{ref.id}</span>}{ref.label?` · ${ref.label}`:''}
    </span>)}
    {error&&<span role="status">{error}</span>}
    <button type="button" onClick={onChange}>Change {label.toLowerCase()}</button>
  </section>
}
