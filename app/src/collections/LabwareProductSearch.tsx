import { useState, useRef, useEffect } from 'react'
import { parse } from 'yaml'
import registry from '../../../config/ingestion/vendor-documents.yaml?raw'
import { catalogIdentity } from '../../../server/src/vendor-products/catalogIdentity'
import type { VendorExaHit } from '../shared/api/client'
import { labwareCatalogQuery } from '../shared/taptab/slashMenu/resolvers'
import { MaterialSearch } from '../shared/taptab/slashMenu/MaterialSearch'
import { vendorProductApi } from '../shared/api/vendorProductClient'
import { pendingProductJob } from '../shared/api/productJobs'
import { CatalogPicker, categoryPath } from '../editor/material/CatalogPicker'
import './LabwareProductSearch.css'

const vendors = parse(registry).vendors

function webLink(value: string) {
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return
    return url
  } catch { return }
}

export interface LabwareChoice {
  title: string
  url: string
  vendor: string
  catalog: string
  extractionId?: string
  sources?: Array<{id:string; title:string}>
  warnings?: string[]
}

function choice(title: string, url: URL): LabwareChoice {
  const known = catalogIdentity(url.href, vendors)
  return { title, url: url.href, vendor: known?.vendor ?? '', catalog: known?.catalog_number ?? '' }
}

export function LabwareProductSearch({initial, selected, onPick, onDraft}: {
  initial: string
  selected: LabwareChoice | null
  onPick: (product: LabwareChoice | null) => void
  onDraft: (product: LabwareChoice) => void
}) {
  const [text, setText] = useState(initial)
  const [category, setCategory] = useState<VendorExaHit | null>(null)
  const [error, setError] = useState('')
  const path = category && categoryPath(category.url)
  const link = webLink(text.trim())
  const {q,suppliers} = labwareCatalogQuery(text)
  const [running,setRunning] = useState(false)
  const active = useRef<AbortController | null>(null)
  const draftCallback = useRef(onDraft)
  draftCallback.current = onDraft

  function ingest(product: LabwareChoice, snippet?: string) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setRunning(true)
    setError('')
    void vendorProductApi.extract({
      labwareDraft:true, url:product.url, title:product.catalog ? [product.title, product.vendor, product.catalog].join(" · ") : product.title || product.url,
      ...(snippet ? {snippet} : {}),
    }, controller.signal).then(result => {
      if (controller.signal.aborted) return
      const field = (name: string) => {
        const values = new Set(result.suggestedMappings?.filter(m => m.field === name).map(m => String(m.value).trim()).filter(Boolean))
        return values.size === 1 ? [...values][0]! : ''
      }
      draftCallback.current({...product, extractionId:result.extractionId,
        vendor:product.vendor || field('vendor'), catalog:product.catalog || field('catalog_number'),
        sources:result.sources.map(({id,title}) => ({id,title})),
        warnings:[...result.warnings,...result.candidate.warnings]})
    }).catch(() => {
      if (!controller.signal.aborted) setError('Document intake failed. Retry or confirm the product details manually.')
    })
  }

  useEffect(() => {
    if (selected && !selected.extractionId && pendingProductJob({labwareDraft:true,url:selected.url})) ingest(selected)
    return () => active.current?.abort()
  }, [])

  function choose(hit: VendorExaHit) {
    if (categoryPath(hit.url)) { setCategory(hit); return }
    const url = webLink(hit.url)
    if (!url) return
    const product = choice(hit.title, url)
    setCategory(null)
    onPick(product)
    ingest(product,hit.snippet)
  }

  if (selected) return <div className="labware-choice">
    <a href={selected.url} target="_blank" rel="noreferrer">{selected.title || selected.url} ↗</a>
    <button type="button" onClick={() => {active.current?.abort();onPick(null)}}>Change product</button>
    {selected.extractionId ? <>
      <a href={'/record/'+encodeURIComponent(selected.extractionId)} target="_blank" rel="noreferrer">Review document draft ↗</a>
      {selected.sources?.map(source => <a key={source.id} href={'/record/'+encodeURIComponent(source.id)} target="_blank" rel="noreferrer">{source.title}</a>)}
      {selected.warnings?.map((warning,i) => <small key={i}>{warning}</small>)}
    </> : error || !running ? <>
      {error && <p role="alert">{error}</p>}
      <button type="button" onClick={()=>ingest(selected)}>{error ? 'Retry document intake' : 'Ingest documents'}</button>
    </> : <small role="status">Ingesting documents in the background. You can save the product separately.</small>}
    <small>Check the vendor and catalog number against the listing before saving.</small>
  </div>
  if (category && path) return <CatalogPicker labware candidate={category} path={path}
    onPick={async hit => choose(hit)} onBack={() => setCategory(null)} />

  return <section className="labware-search">
    <MaterialSearch labwareProduct initialQuery={text} onQueryChange={setText}
      onSelect={item=>{
        const product=item.catalogProduct
        if (!product || !webLink(product.url)) return
        onPick(product)
        ingest(product)
      }} />
    {!link && q.length >= 2 && suppliers.includes('thermo') && <a href={'https://www.thermofisher.com/search/results?query='+encodeURIComponent(q)}
      target="_blank" rel="noreferrer">See all results on Thermo Fisher ↗</a>}
    {link && <button type="button" onClick={()=>choose({id:link.href, url:link.href, title:'', source:'exa', category:'labware'})}>Use product link</button>}
    <small>Select a catalog item to fill both fields and start document intake. You can also paste a product URL.</small>
  </section>
}
