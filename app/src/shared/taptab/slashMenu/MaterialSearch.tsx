import { useEffect, useRef, useState } from 'react'
import { useSelection } from '../../context/SelectionContext'
import { resolveMaterial } from './resolvers'
import { SlashSuggestionList, type SlashSuggestionListHandle } from './SlashSuggestionList'
import type { SlashResolverContext, SlashSuggestion } from './types'

/** The /m resolver and list, presented as a search surface. Selecting a row
 * only stages it; the caller owns explicit acceptance and any writes. */
export function MaterialSearch({ initialQuery = '', materialLayer, allowedKinds, disabled = false, onQueryChange, onSelect }: {
  initialQuery?: string
  materialLayer?: SlashResolverContext['materialLayer']
  allowedKinds?: readonly string[]
  disabled?: boolean
  onQueryChange?: () => void
  onSelect: (item: SlashSuggestion) => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const [items, setItems] = useState<SlashSuggestion[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const selection = useSelection()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<SlashSuggestionListHandle>(null)
  useEffect(() => {
    const controller = new AbortController()
    setItems([]); setError(''); setLoading(true)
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
      resolveMaterial(query, { selection, signal: controller.signal, onUpdate: merge, ...(materialLayer ? { materialLayer } : {}) })
        .then(merge)
        .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 200)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query, selection, materialLayer])
  return <div className="material-search-page">
    <label>Search materials<input ref={input} autoFocus disabled={disabled} value={query} placeholder="Material name or catalog number"
      onChange={event => { setQuery(event.target.value); onQueryChange?.() }} onKeyDown={event => { if (list.current?.onKeyDown(event.nativeEvent)) event.preventDefault() }} /></label>
    {error && <p role="alert">{error}</p>}
    <SlashSuggestionList ref={list} items={(allowedKinds ? items.filter(item => item.mention.type === 'material' && allowedKinds.includes(item.mention.entityKind)) : items).map(item => disabled ? { ...item, disabled: true } : item)} loading={loading} command={item => { input.current?.blur(); onSelect(item) }} emptyLabel="No matches. Try a material name, synonym or catalog number." />
  </div>
}
