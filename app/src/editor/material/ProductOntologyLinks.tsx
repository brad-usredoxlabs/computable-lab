import { useEffect, useId, useRef, useState } from 'react'
import { vendorProductApi } from '../../shared/api/vendorProductClient'
import type { ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'
import './ProductOntologyLinks.css'

type SearchResult = Awaited<ReturnType<typeof vendorProductApi.ontology>>['results'][number]

export function ProductOntologyLinks({ roles, links, onChange, disabled }: {
  roles: ProductIntakePolicy['ontologyRoles']
  links: ProductReview['ontologyLinks']
  onChange: (links: ProductReview['ontologyLinks']) => void
  disabled: boolean
}) {
  const [roleId, setRoleId] = useState(roles[0]?.id ?? '')
  const [query, setQuery] = useState(''), [error, setError] = useState('')
  const [adding, setAdding] = useState(links.length === 0)
  const [loading, setLoading] = useState(false), [searched, setSearched] = useState(false)
  const [results, setResults] = useState<SearchResult[]>([])
  const [highlight, setHighlight] = useState(0)
  const input = useRef<HTMLInputElement>(null), addButton = useRef<HTMLButtonElement>(null)
  const resultId = useId(), role = roles.find(row => row.id === roleId) ?? roles[0]
  const primaryRole = roles.find(row => row.relationship === 'identity')
  const hasPrimary = links.some(link => link.role === primaryRole?.id)
  const displayedLinks = [...links].sort((a, b) => Number(b.role === primaryRole?.id) - Number(a.role === primaryRole?.id))

  function openPicker(nextRoleId: string) {
    setRoleId(nextRoleId); setQuery(''); setResults([]); setAdding(true)
    queueMicrotask(() => input.current?.focus())
  }

  useEffect(() => {
    let current = true
    setResults([]); setError(''); setSearched(false); setHighlight(0)
    if (!adding || disabled || !role || query.trim().length < 2) { setLoading(false); return }
    setLoading(true)
    const timer = window.setTimeout(() => {
      void vendorProductApi.ontology(query.trim(), role.ontologies).then(data => {
        if (!current) return
        setResults(data.results.filter(result => role.prefixes.some(prefix => result.id.startsWith(`${prefix}:`))))
        setSearched(true)
      }).catch(error => {
        if (current) setError(error instanceof Error ? error.message : String(error))
      }).finally(() => { if (current) setLoading(false) })
    }, 250)
    return () => { current = false; window.clearTimeout(timer) }
  }, [role, query, adding, disabled])

  const available = results.filter(result => !links.some(link => link.role === role?.id && link.ref.id === result.id))
  function select(result: SearchResult) {
    if (disabled || !role) return
    const prefix = role.prefixes.find(prefix => result.id.startsWith(`${prefix}:`))
    if (!prefix) return
    if (!links.some(link => link.role === role.id && link.ref.id === result.id)) {
      const retained = role.relationship === 'identity' ? links.filter(link => link.role !== role.id) : links
      onChange([...retained, {role: role.id, ref: {kind:'ontology', id:result.id, label:result.label, namespace:prefix, ...(result.uri ? {uri:result.uri} : {})}}])
    }
    setQuery(''); setResults([]); setAdding(false)
    queueMicrotask(() => addButton.current?.focus())
  }

  return <section className="product-ontology-links" aria-label="Ontology links">
    <div className="product-ontology-links__heading">
      <h3>Ontology links</h3>
      <span role="status">{links.length} linked {links.length === 1 ? 'term' : 'terms'}</span>
    </div>
    <p>Choose one primary identity (I am this), then add origin or other links by role.</p>
    {links.length > 0 && <ul className="product-ontology-links__selected" aria-label="Linked ontology terms">
      {displayedLinks.map(link => {
        const label = roles.find(row => row.id === link.role)?.label ?? link.role
        const primary = link.role === primaryRole?.id
        return <li key={`${link.role}:${link.ref.id}`} className={`product-ontology-links__selection${primary ? ' is-primary' : ''}`}>
          <label>{label}<input aria-label={`${label} ontology link`} readOnly value={link.ref.label}/></label>
          <div className="product-ontology-links__selection-meta">
            <code>{link.ref.id}</code>
            {primary && <button type="button" disabled={disabled} onClick={() => openPicker(link.role)}>Change primary identity</button>}
            <button type="button" disabled={disabled} aria-label={`Remove ${link.ref.label}`} onClick={() => {
              const remaining = links.filter(row => row.role !== link.role || row.ref.id !== link.ref.id)
              onChange(remaining)
              if (!remaining.length) openPicker(primaryRole?.id ?? roles[0]?.id ?? '')
            }}>Remove</button>
          </div>
        </li>
      })}
    </ul>}
    {adding && role && <div className="product-ontology-links__add">
      <label>Ontology role<select disabled={disabled} value={role.id} onChange={event => {setRoleId(event.target.value); setQuery('')}}>
        {roles.map(row => <option key={row.id} value={row.id}>{row.label} ({row.prefixes.join(', ')})</option>)}
      </select></label>
      <label>Search {role.label} ontology
        <input ref={input} disabled={disabled} value={query} autoComplete="off" placeholder={role.prefixes.join(', ')}
          onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'ArrowDown' && available.length) {event.preventDefault(); setHighlight(index => Math.min(index + 1, available.length - 1))}
            else if (event.key === 'ArrowUp' && available.length) {event.preventDefault(); setHighlight(index => Math.max(index - 1, 0))}
            else if (event.key === 'Enter' && available[highlight]) {event.preventDefault(); select(available[highlight]!)}
            else if (event.key === 'Escape') {setResults([]); setSearched(false)}
          }}/>
      </label>
      {loading && <p role="status">Searching {role.label}…</p>}
      {available.length > 0 && <ul id={resultId} className="product-ontology-links__results" aria-label="Ontology search results">
        {available.map((result, index) => <li key={result.id}>
          <button type="button" disabled={disabled} className={`product-ontology-links__result${highlight === index ? ' is-highlighted' : ''}`}
            onMouseEnter={() => setHighlight(index)} onClick={() => select(result)}>
            <span className="product-ontology-links__result-label">{result.label}</span>
            <span className="product-ontology-links__result-meta"><code>{result.id}</code><span>{result.namespace}</span></span>
            {result.description && <span className="product-ontology-links__description">{result.description}</span>}
          </button>
        </li>)}
      </ul>}
      {searched && !loading && !available.length && <p role="status">No additional matching terms.</p>}
    </div>}
    {!adding && <button ref={addButton} type="button" className="product-ontology-links__add-button" disabled={disabled} onClick={() => {
      openPicker((hasPrimary ? roles.find(row => row.relationship !== 'identity') : primaryRole)?.id ?? roles[0]?.id ?? '')
    }}>Add another ontology link</button>}
    {error && <p role="alert">{error}</p>}
  </section>
}
