import {useEffect,useState} from 'react'
import {request,type VendorExaHit} from '../../shared/api/client'

export function categoryPath(url:string){
  return /^https:\/\/(?:www\.)?thermofisher\.com\/search\/browse\/category\/([a-z]{2})\/([a-z]{2})\/(\d{1,20})\/?(?:[?#].*)?$/iu.exec(url)?.slice(1).join('-').toLowerCase()
}
type Choice={title:string;url:string;catalog:string}
export function CatalogPicker({candidate,path,onPick,onBack,onRestore}:{
  candidate:VendorExaHit;path:string;onPick:(next:VendorExaHit)=>Promise<void>;onBack:()=>void;onRestore?:(()=>void)|undefined
}){
  const [choices,setChoices]=useState<Choice[]|null>(null)
  const [query,setQuery]=useState(''),[manual,setManual]=useState('')
  const [busy,setBusy]=useState(false),[error,setError]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    request<{choices:Choice[]}>('/vendor-product-intake/catalog/'+path,{signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted)setChoices(result.choices)})
      .catch(()=>{if(!controller.signal.aborted)setChoices([])})
    return ()=>controller.abort()
  },[path])
  async function choose(choice:Choice){
    setBusy(true);setError('')
    try{
      await onPick({id:choice.url,title:choice.title+' · '+choice.catalog,url:choice.url,category:'catalog',source:candidate.source})
    }catch(e){setError((e as Error).message);setBusy(false)}
  }
  const filtered=choices?.filter(c=>(c.title+' '+c.catalog).toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="material-acquisition" data-journey-board="material-acquisition">
    <div className="material-acquisition__content">
      <button type="button" disabled={busy} onClick={onBack}>Back to search</button>
      <h2>Choose a catalog product</h2>
      <p>{candidate.title}</p>
      {onRestore&&<p><button type="button" disabled={busy} onClick={onRestore}>Open saved review</button> Selecting a different product will start a new review.</p>}
      <p>Select a product to start finding its documents in the background.</p>
      {choices===null?<p role="status">Reading the catalog…</p>:choices.length===0?
        <p>Couldn’t read the product list. Open the vendor page and enter a product link below.</p>:
        <><label>Filter by name or catalog number <input value={query} onChange={e=>setQuery(e.target.value)}/></label>
        {!filtered?.length&&<p>No matching products on this page.</p>}
        <ul>{filtered?.map(c=><li key={c.url}><button type="button" disabled={busy} onClick={()=>void choose(c)}>{c.title} · {c.catalog}</button></li>)}</ul></>}
      <a href={candidate.url} target="_blank" rel="noreferrer">Open vendor page</a>
      <form onSubmit={e=>{
        e.preventDefault()
        const match=/^https:\/\/(?:www\.)?thermofisher\.com\/order\/catalog\/product\/(?:[a-z]{2}\/[a-z]{2}\/)?([a-z0-9][\w.-]*)\/?(?:[?#].*)?$/iu.exec(manual.trim())
        if(!match){setError('Enter a Thermo Fisher catalog product URL.');return}
        void choose({url:match[0].split(/[?#]/)[0]!,title:'Thermo Fisher',catalog:match[1]!})
      }}>
        <label>Product URL <input type="url" required value={manual} onChange={e=>setManual(e.target.value)}/></label>
        <button disabled={busy}>Use product link</button>
      </form>
      {error&&<p role="alert">{error}</p>}
    </div>
  </section>
}
