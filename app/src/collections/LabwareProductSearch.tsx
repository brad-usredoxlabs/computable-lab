import { useState } from 'react'
import { parse } from 'yaml'
import registry from '../../../config/ingestion/vendor-documents.yaml?raw'
import { catalogIdentity } from '../../../server/src/vendor-products/catalogIdentity'
import type { VendorExaHit } from '../shared/api/client'
import { useVendorExaSearch } from '../shared/vendor-exa/useVendorExaSearch'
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
}

function choice(title: string, url: URL): LabwareChoice {
  const known = catalogIdentity(url.href, vendors)
  return { title, url: url.href, vendor: known?.vendor ?? '', catalog: known?.catalog_number ?? '' }
}

export function LabwareProductSearch({initial, selected, onPick}: {
  initial: string
  selected: LabwareChoice | null
  onPick: (product: LabwareChoice | null) => void
}) {
  const [text, setText] = useState(initial)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<VendorExaHit | null>(null)
  const {exaResults, loading, configured, error} = useVendorExaSearch({category:'labware', controlled:{query}})
  const results = exaResults.filter(item => webLink(item.url))
  const path = category && categoryPath(category.url)
  const link = webLink(text.trim())

  function choose(hit: VendorExaHit) {
    if (categoryPath(hit.url)) { setCategory(hit); return }
    const url = webLink(hit.url)
    if (!url) return
    setCategory(null)
    setQuery('')
    onPick(choice(hit.title, url))
  }

  if (selected) return <div className="labware-choice">
    <a href={selected.url} target="_blank" rel="noreferrer">{selected.title || selected.url} ↗</a>
    <button type="button" onClick={() => onPick(null)}>Change product</button>
    <small>Check the vendor and catalog number against the listing before saving.</small>
  </div>
  if (category && path) return <CatalogPicker labware candidate={category} path={path}
    onPick={async hit => choose(hit)} onBack={() => setCategory(null)} />

  return <section className="catalog-picker labware-search">
    <form onSubmit={event => {
      event.preventDefault()
      if (link) choose({id:link.href, url:link.href, title:'', source:'exa', category:'labware'})
      else setQuery(text.trim())
    }}>
      <label htmlFor="labware-search">Search vendor catalogs or paste a product link</label>
      <input id="labware-search" type="search" value={text} onChange={e => {setText(e.target.value); setQuery('')}} />
      <button disabled={text.trim().length < 2 || loading || (!link && text.includes('://'))}>
        {link ? 'Use product link' : 'Search vendors'}
      </button>
    </form>
    {query && (loading ? <p role="status">Searching vendor catalogs…</p> :
      !configured || error ? <p role="status">Vendor search is unavailable. Paste a product link or enter the details below.</p> :
      !results.length ? <p role="status">No results. Try a manufacturer or catalog number.</p> :
      <ul className="catalog-picker__list">{results.map(hit => {
        const url = new URL(hit.url)
        const product = choice(hit.title, url)
        return <li key={hit.id}>
          <button type="button" onClick={() => choose(hit)}>
            <span>{hit.title}<small>{product.vendor || url.hostname}</small></span>
            <code>{product.catalog}</code><span aria-hidden="true">›</span>
          </button>
        </li>
      })}</ul>)}
    <small>Or enter the vendor and catalog number below.</small>
  </section>
}
