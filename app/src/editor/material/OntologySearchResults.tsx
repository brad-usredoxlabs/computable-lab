import './ProductOntologyLinks.css'

export function OntologySearchResults<
  T extends { id: string; label: string; namespace?: string; description?: string },
>({
  id,
  results,
  disabled,
  highlight,
  onHighlight,
  onSelect,
}: {
  id?: string
  results: T[]
  disabled: boolean
  highlight: number
  onHighlight: (index: number) => void
  onSelect: (result: T) => void
}) {
  if (!results.length) return null
  return (
    <ul id={id} className="product-ontology-links__results" aria-label="Ontology search results">
      {results.map((result, index) => (
        <li key={result.id}>
          <button
            type="button"
            disabled={disabled}
            className={'product-ontology-links__result' + (highlight === index ? ' is-highlighted' : '')}
            onMouseEnter={() => onHighlight(index)}
            onClick={() => onSelect(result)}
          >
            <span className="product-ontology-links__result-label">{result.label}</span>
            <span className="product-ontology-links__result-meta">
              <code>{result.id}</code>
              <span>{result.namespace}</span>
            </span>
            {result.description && (
              <span className="product-ontology-links__description">{result.description}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
