import { useId } from 'react'
import type { ProductExtraction, ProductIntakePolicy, ProductReview } from '../../types/vendorProductIntake'

export function ProductFieldChoices({ data, policy, mappings, onChange, disabled }: {
  data: ProductExtraction
  policy: ProductIntakePolicy
  mappings: ProductReview['mappings']
  onChange: (mappings: ProductReview['mappings']) => void
  disabled: boolean
}) {
  const id = useId()
  const facts = new Map(data.candidate.facts.map(fact => [fact.id, fact]))
  const groups = new Map<string, ProductReview['mappings']>()
  for (const mapping of mappings) {
    // Excluded alternatives stay available so the reviewer can change a choice.
    const field = mapping.field ?? facts.get(mapping.factId)?.field
    if (!field || !policy.fields[field] || mapping.value === '') continue
    const group = groups.get(field) ?? []
    group.push(mapping); groups.set(field, group)
  }
  const choices = [...groups].filter(([field, rows]) => field !== 'package_size' && rows.length > 1)
  const sizes = [...new Set((groups.get('package_size') ?? []).filter(row => row.field === 'package_size').map(row => row.value))]
  if (!choices.length && sizes.length < 2) return null

  function choose(field: string, rows: ProductReview['mappings'], factId: string | null) {
    const members = new Set(rows.map(row => row.factId))
    onChange(mappings.map(row => members.has(row.factId) ? { ...row, field: row.factId === factId ? field : null } : row))
  }

  return <section className="product-field-choices" aria-label="Choose source values">
    {sizes.length > 1 && <section aria-label="Available package sizes"><h3>Available package sizes</h3><p>{sizes.join(' · ')}</p><p>These sizes are saved as available options. No package is selected or received. Catalog products can share the same material and ontology identity.</p></section>}
    {choices.length > 0 && <><h3>Choose source values</h3><p>Choose the value for this product. The other values remain in the extraction evidence.</p></>}
    {choices.map(([field, rows]) => {
      const selected = rows.filter(row => row.field === field)
      const label = policy.fields[field]!.label
      return <fieldset key={field} disabled={disabled}>
        <legend>{label}</legend>
        {selected.length > 1 && <p role="status">Choose one value for {label}.</p>}
        {rows.map(row => {
          const fact = facts.get(row.factId)
          const source = data.sources.find(source => source.id === fact?.evidence.sourceId)
          return <div className="product-field-choices__candidate" key={row.factId}>
            <label className="product-field-choices__option">
              <input type="radio" name={`${id}-${field}`} checked={selected.length === 1 && selected[0]!.factId === row.factId}
                onChange={() => choose(field, rows, row.factId)}/>
              <span><strong>{row.value} {policy.fields[field]!.unit}</strong>
                {fact && <small>{source?.title ?? fact.evidence.sourceId} · page {fact.evidence.page}</small>}
              </span>
            </label>
            {fact && <details><summary>Source quotation</summary><blockquote>{fact.evidence.quote}</blockquote></details>}
          </div>
        })}
        <label className="product-field-choices__option">
          <input type="radio" name={`${id}-${field}`} checked={selected.length === 0} onChange={() => choose(field, rows, null)}/>
          <span>Do not use these values</span>
        </label>
      </fieldset>
    })}
  </section>
}
