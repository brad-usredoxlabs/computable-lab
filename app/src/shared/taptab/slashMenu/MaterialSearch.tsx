import { useEffect, useRef, useState } from 'react'
import { useSelection } from '../../context/SelectionContext'
import { resolveMaterial } from './resolvers'
import { SlashSuggestionList, type SlashSuggestionListHandle } from './SlashSuggestionList'
import type { SlashResolverContext, SlashSuggestion, VendorSearchStatus } from './types'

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
export function MaterialSearch({ initialQuery = '', materialLayer, allowedKinds, disabled = false, onQueryChange, onSelect }: {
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
  const selection = useSelection()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<SlashSuggestionListHandle>(null)
  useEffect(() => {
    const controller = new AbortController()
    setItems([]); setError(''); setLoading(true); setVendorStatus('ready')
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
      resolveMaterial(query, {
        selection, signal: controller.signal, onUpdate: merge,
        onVendorStatus: status => { if (!controller.signal.aborted) setVendorStatus(status) },
        ...(materialLayer ? { materialLayer } : {}),
      })
        .then(merge)
        .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query, selection, materialLayer])
  return <div className="material-search-page">
    <label>Search materials<input ref={input} autoFocus disabled={disabled} value={query} placeholder="Material name or catalog number"
      onChange={event => { setQuery(event.target.value); onQueryChange?.(event.target.value) }} onKeyDown={event => { if (list.current?.onKeyDown(event.nativeEvent)) event.preventDefault() }} /></label>
    {error && <p role="alert">{error}</p>}
    {vendorStatusText[vendorStatus] && <p role="status">{vendorStatusText[vendorStatus]}</p>}
    <SlashSuggestionList ref={list} items={(allowedKinds ? items.filter(item => item.mention.type === 'material' && allowedKinds.includes(item.mention.entityKind)) : items).map(item => disabled ? { ...item, disabled: true } : item)} loading={loading} command={item => { input.current?.blur(); onSelect(item) }} emptyLabel="No matches. Try a material name, synonym or catalog number." />
  </div>
}
