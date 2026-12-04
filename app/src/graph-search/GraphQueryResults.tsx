import { useEffect, useRef, useState } from 'react'
import type { BindingCell, BindingRow, ComposableGraphResult, QueryCapabilities } from '../../../server/src/graph-query/composableTypes'
import { HistoryAndSources } from '../shared/provenance/HistoryAndSources'
import { QueryEvidence } from './QueryEvidence'
import { cellText, coverageText, sourceVersion } from './queryPresentation'
function Cell({ cell, column }: { cell: BindingCell | undefined; column: string }) {
  if (cell?.type === 'null') return <span className="query-missing">{cell.reason === 'unbound' ? `No matching ${column.toLowerCase()}` : cellText(cell)}</span>
  if (cell?.type === 'reference') return <>
    <span>{cell.value.id}</span>
    <small>{cell.value.kind}</small>
    <small className="query-version" title={sourceVersion(cell.value.source)}>Version {sourceVersion(cell.value.source)}</small>{cell.value.projectedPath && <small>{cell.value.projectedPath}</small>}</>
  if (cell?.type === 'citations') return <>{cell.value.map(c =>
    <div key={c.id}>
      <blockquote>{c.excerpt}</blockquote>
      <HistoryAndSources target={{ kind: 'record', id: c.locator.kind === 'record' ? c.locator.ref.id : c.locator.kind === 'historical-capture' ? c.locator.sourceId : c.locator.recordId }} focusLocator={c.locator} label="Open cited passage" />
    </div>)}</>
  return <>{cellText(cell)}</>
}
export function GraphQueryResults({ result, capabilities, selected, onSelect, onSelectAll, filter, disabled = false }: { result: ComposableGraphResult; capabilities: QueryCapabilities | null; selected: ReadonlySet<string>; onSelect: (key: string) => void; onSelectAll: (keys: string[], select: boolean) => void; filter: string; disabled?: boolean }) {
  const [evidence, setEvidence] = useState<BindingRow | null>(null), box = useRef<HTMLInputElement>(null), rows = result.rows.filter(row => Object.values(row.values).some(cell => cellText(cell).toLocaleLowerCase().includes(filter.toLocaleLowerCase()))), all = rows.length > 0 && rows.every(row => selected.has(row.key)), some = rows.some(row => selected.has(row.key))
  useEffect(() => { if (box.current) box.current.indeterminate = some && !all }, [all, some])
  useEffect(() => setEvidence(null), [result])
  return <section className="query-results" aria-label="Find results">
    <p role="status">{coverageText(result)}</p>
    <p>{rows.length} displayed rows{filter ? ' on this page after filtering' : ''}. Selection applies only to displayed rows on this page.</p>{result.coverage.gaps.map((gap, index) =>
      <p className="query-gap" key={index} role="status">{gap.message}</p>)}{result.coverage.state === 'unavailable' ? <p>No result can be established from the available sources.</p> : !result.rows.length ? <p>{result.coverage.state === 'complete' ? 'No matches in the accessible sources.' : 'No matches were established; incomplete coverage cannot prove absence.'}</p> : <div className="query-table-scroll" tabIndex={0} role="region" aria-label="Scrollable query results">
        <table aria-label="Query results">
          <thead>
            <tr>
              <th>
                <input ref={box} type="checkbox" aria-label="Select all displayed rows" checked={all} disabled={disabled || !rows.length} onChange={() => onSelectAll(rows.map(row => row.key), !all)} />
              </th>{result.columns.map(column =>
                <th scope="col" key={column.id}>{column.label}{column.unit && <small>{column.unit}</small>}{column.metric && <small>{column.metric}</small>}{column.denominator && <small>Per {column.denominator}</small>}</th>)}<th>
                <details>
                  <summary aria-label="Table actions">⋯</summary>
                  <button type="button" disabled={disabled} onClick={() => onSelectAll(rows.map(row => row.key), true)}>Select displayed rows</button>
                  <button type="button" onClick={() => onSelectAll([...selected], false)}>Deselect all rows</button>
                </details>
              </th>
            </tr>
          </thead>
          <tbody>{rows.map((row, index) =>
            <tr key={row.key} data-row-key={row.key}>
              <td>
                <input type="checkbox" aria-label={`Select result row ${index + 1}`} checked={selected.has(row.key)} disabled={disabled} onChange={() => onSelect(row.key)} />
              </td>{result.columns.map(column =>
                <td key={column.id}>
                  <Cell cell={row.values[column.id]} column={column.label} />
                </td>)}<td>
                {row.values.claim?.type==='reference' && row.values.claim.value.kind==='claim' &&
                  <button type="button" disabled={disabled} onClick={() => setEvidence(row)}>Why this result?</button>}
                <details>
                  <summary aria-label={`Actions for result row ${index + 1}`}>⋯</summary>
                  {!(row.values.claim?.type==='reference' && row.values.claim.value.kind==='claim') &&
                    <button type="button" disabled={disabled} onClick={() => setEvidence(row)}>Why this result?</button>}
                  <button type="button" disabled={disabled} onClick={() => onSelect(row.key)}>{selected.has(row.key) ? 'Deselect row' : 'Select row'}</button>
                </details>
              </td>
            </tr>)}</tbody>
        </table>
      </div>}{evidence && <QueryEvidence row={evidence} result={result} capabilities={capabilities} onClose={() => setEvidence(null)} />}</section>
}
