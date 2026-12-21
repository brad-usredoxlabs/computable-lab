import { useEffect, useRef, useState } from 'react'
import { useSelection } from '../../context/SelectionContext'
import { resolveMaterial, resolveLabwareProduct } from './resolvers'
import { SlashSuggestionList, type SlashSuggestionListHandle } from './SlashSuggestionList'
import type { SlashResolverContext, SlashSuggestion, VendorSearchStatus } from './types'
import './MaterialSearch.css'

type ResultSource = 'all' | 'local' | 'ontology' | 'vendor'
const sourceLabels: Record<ResultSource, string> = { all: 'All results', local: 'Saved locally', ontology: 'Ontology terms', vendor: 'Vendor products' }
function resultSource(item: SlashSuggestion): Exclude<ResultSource, 'all'> | null {
  if (item.vendorCandidate) return 'vendor'
  if (item.key.startsWith('ontology:')) return 'ontology'
  return item.pinBottom ? null : 'local'
}

const vendorStatusText: Record<VendorSearchStatus, string> = {
  searching: 'Searching vendors…',
  ready: '',
  disabled: 'Vendor search is disabled. Local and ontology matches are available.',
  not_configured: 'Vendor search is unavailable: its API key is not configured. Local and ontology matches are available.',
  key_rejected: 'Vendor search is unavailable: its API key was rejected. Local and ontology matches are available.',
  request_failed: 'Vendor search could not finish. Try searching again; local and ontology matches are available.',
}

/** The /m resolver and list, presented as a search surface. Selecting a row
 * only stages it; the caller owns explicit acceptance and any writes. */
export function MaterialSearch({ labwareProduct = false, initialQuery = '', materialLayer, allowedKinds, disabled = false, onQueryChange, onSelect }: {
  labwareProduct?: boolean
  initialQuery?: string
  materialLayer?: SlashResolverContext['materialLayer']
  allowedKinds?: readonly string[]
  disabled?: boolean
  onQueryChange?: (query:string) => void
  onSelect: (item: SlashSuggestion) => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const [items, setItems] = useState<SlashSuggestion[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [vendorStatus, setVendorStatus] = useState<VendorSearchStatus>('ready')
  const [supplier, setSupplier] = useState('')
  const [source, setSource] = useState<ResultSource>('all')
  const selection = useSelection()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<SlashSuggestionListHandle>(null)
  useEffect(() => {
    const controller = new AbortController()
    setSupplier(''); setItems([]); setError(''); setLoading(true); setVendorStatus('ready')
    const merge = (more: SlashSuggestion[]) => {
      if (controller.signal.aborted) return
      setItems(current => {
        const seen = new Set(current.map(item => item.key))
        const added = more.filter(item => !seen.has(item.key) && (seen.add(item.key), true))
        const all = [...current.filter(item => !item.pinBottom), ...added.filter(item => !item.pinBottom), ...current.filter(item => item.pinBottom), ...added.filter(item => item.pinBottom)]
        return all
      })
    }
    const timer = window.setTimeout(() => {
      const resolve = labwareProduct ? resolveLabwareProduct : resolveMaterial
      resolve(query, {
        selection, signal: controller.signal, onUpdate: merge,
        onVendorStatus: status => { if (!controller.signal.aborted) setVendorStatus(status) },
        ...(materialLayer ? { materialLayer } : {}),
      })
        .then(merge)
        .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, labwareProduct ? 450 : 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query, selection, materialLayer, labwareProduct])
  const permitted = allowedKinds ? items.filter(item => item.mention.type === 'material' && allowedKinds.includes(item.mention.entityKind)) : items
  const suppliers = new Map<string, SlashSuggestion[]>()
  if (labwareProduct) {
    for (const item of permitted) {
      const name = item.catalogProduct?.vendor
      if (!name) continue
      if (!suppliers.has(name)) suppliers.set(name, [])
      suppliers.get(name)!.push(item)
    }
  }
  let visible = source === 'all' ? permitted : permitted.filter(item => resultSource(item) === source)
  if (suppliers.size > 1) {
    // Show one match per supplier before showing any supplier's second match.
    const groups = [...suppliers.values()]
    visible = suppliers.get(supplier) ?? Array.from(
      { length: Math.max(...groups.map(group => group.length)) },
      (_, index) => groups.flatMap(group => group[index] ? [group[index]] : [])
    ).flat()
  }
  return <div className="material-search-page">
    <label>{labwareProduct ? 'Search labware products' : 'Search materials'}<input ref={input} autoFocus disabled={disabled} value={query} placeholder={labwareProduct ? 'Product name, catalog number or URL' : 'Material name or catalog number'}
      onChange={event => { setQuery(event.target.value); onQueryChange?.(event.target.value) }} onKeyDown={event => { if (list.current?.onKeyDown(event.nativeEvent)) event.preventDefault() }} /></label>
    {suppliers.size > 1 && <div className="material-search-sources" role="group" aria-label="Filter by supplier">
      {['', ...suppliers.keys()].map(name => <button type="button" key={name} aria-pressed={supplier === name}
        disabled={disabled} onClick={() => setSupplier(name)}>
        {name || 'All suppliers'} ({suppliers.get(name)?.length ?? permitted.length})
      </button>)}
    </div>}
    {!labwareProduct && <div className="material-search-sources" role="group" aria-label="Result sources">
      {(Object.keys(sourceLabels) as ResultSource[]).map(value => <button type="button" key={value} aria-pressed={source === value} disabled={disabled} onClick={() => setSource(value)}>
        {sourceLabels[value]} ({value === 'all' ? permitted.length : permitted.filter(item => resultSource(item) === value).length})
      </button>)}
    </div>}
    {error && <p role="alert">{error}</p>}
    {vendorStatusText[vendorStatus] && <p role="status">{labwareProduct ? vendorStatus === 'searching' ? 'Searching supplier catalogs…' : 'Catalog search unavailable. Paste a product link to continue.' : vendorStatusText[vendorStatus]}</p>}
    <SlashSuggestionList ref={list} items={visible.map(item => disabled ? { ...item, disabled: true } : item)} loading={loading || (labwareProduct || source === 'vendor') && vendorStatus === 'searching'} command={item => { input.current?.blur(); onSelect(item) }} emptyLabel={labwareProduct || source === 'vendor' ? 'No vendor products found for this search. Try a supplier name or catalog number.' : source === 'local' ? 'No saved materials match this search.' : 'No matches. Try a material name, synonym or catalog number.'} />
  </div>
}
