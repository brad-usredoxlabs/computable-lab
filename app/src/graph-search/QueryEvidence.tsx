import { useEffect, useRef, useState } from 'react'
import type { BindingRow, BindingProof, ComposableGraphResult, QueryCapabilities, QuerySourceVersion } from '../../../server/src/graph-query/composableTypes'
import { graphQuery } from '../shared/api/graphSearchClient'
import { HistoryAndSources } from '../shared/provenance/HistoryAndSources'
import { PaperFindingProof } from '../literature/paper/PaperKnowledge'
import { QueryDialog } from './QueryDialog'
import { sourceIdentity, sourceVersion, cellText } from './queryPresentation'
export function QueryEvidence({ row, result, capabilities, onClose }: { row: BindingRow; result: ComposableGraphResult; capabilities: QueryCapabilities | null; onClose: () => void }) {
  const [opened, setOpened] = useState<ComposableGraphResult | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false), generation = useRef(0), controller = useRef<AbortController>()
  useEffect(() => () => { generation.current++; controller.current?.abort() }, [])
  async function open(source: QuerySourceVersion, kind?: string) {
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort; const current = ++generation.current; setError(''); setOpened(null); setLoading(true)
    const node = capabilities?.catalog.nodes.find(n => source.kind === 'record-commit' ? n.schemaId === source.schemaId : n.id === (kind ?? (source.kind === 'record' ? source.ref.type : '')))
    if (!node) { setLoading(false); setError('This source has no admitted structured view. Its recorded version and evidence remain shown below.'); return }
    try { const value = await graphQuery({ queryVersion: 2, op: 'match', match: { nodes: [{ as: 'source', kind: node.id, selector: { mode: 'exact', source: { kind: 'param', name: 'source' } } }], edges: [] }, parameters: { source: { type: 'source', value: source } }, return: [{ as: 'source', expression: { kind: 'reference', node: 'source', equality: 'version' } }, ...node.fields.filter(f => f.type !== 'reference' && f.type !== 'citations' && f.type !== 'identity').slice(0, 20).map(f => ({ as: f.id, label: f.id, expression: { kind: 'field' as const, node: 'source', field: f.id } }))] }, abort.signal); if (current === generation.current) { if (value.coverage.state === 'unavailable' || !value.rows.length) throw new Error('Unavailable'); setOpened(value) } } catch { if (current === generation.current) setError('The cited version is unavailable. No current version was substituted.') } finally { if (current === generation.current) setLoading(false) }
  }
  const proofs = result.proofs.filter(proof => row.proofIds.includes(proof.id)), meanings = capabilities?.catalog.experience.proofMeanings as Record<string, string> | undefined
  const showProof = (proof: BindingProof) => {
const source = proof.source; return <article key={proof.id}>
      <h3>{meanings?.[proof.meaning] ?? proof.meaning}</h3>
      <p>{proof.relation}</p>
      <code>{proof.fieldPath}</code>{source.kind === 'historical-capture' ? <HistoryAndSources target={{ kind: 'record', id: source.sourceId }} focusLocator={source} label="Open retained passage" /> : <>
        <p>{sourceIdentity(source)}</p>
        <p className="query-version">{sourceVersion(source)}</p>
        <button type="button" onClick={() => void open(source)}>Open cited version</button>
      </>}</article>
}
  return <QueryDialog title="Result evidence" closeLabel="Close evidence" onClose={onClose}>
    {Object.entries(row.values).filter(([k,v])=>/^(?:binding_|fraction_)/.test(k)&&v.type==='text').map(([k,v])=><p key={k}>{k.replace(/_/g,' ')} · {cellText(v)}</p>)}
    <p>Recorded connections and exact sources for this row. Matching text and recovered observations do not establish scientific use or approval.</p>{proofs.length ? proofs.map(showProof) : <p>No connection proof is available for this row.</p>}{Object.entries(row.values).map(([name, cell]) => cell.type === 'reference' ? <article key={name}>
      <h3>{name}</h3>
      <p>{cell.value.id}</p>
      <small>{cell.value.kind}</small>
      {cell.value.kind==='claim'&&!Object.values(row.values).some(v=>v.type==='reference'&&v.value.kind==='evidence')&&<PaperFindingProof claimId={cell.value.id}/>}
      {cell.value.kind==='evidence'&&<PaperFindingProof source={cell.value.source}/>}
      <p className="query-version">{sourceVersion(cell.value.source)}</p>{cell.value.projectedPath && <code>{cell.value.projectedPath}</code>}<button type="button" onClick={() => void open(cell.value.source, cell.value.kind)}>Inspect {name} version</button>
    </article> : cell.type === 'citations' ? cell.value.map(citation =>
      <article key={citation.id}>
        <blockquote>{citation.excerpt}</blockquote>
        <HistoryAndSources target={{ kind: 'record', id: citation.locator.kind === 'record' ? citation.locator.ref.id : citation.locator.kind === 'historical-capture' ? citation.locator.sourceId : citation.locator.recordId }} focusLocator={citation.locator} label="Open cited passage" />
      </article>) : null)}{loading && <p role="status">Opening cited version…</p>}{error && <p role="alert">{error}</p>}{opened && <section aria-label="Cited record version">
        <h3>Cited record version</h3>{opened.coverage.gaps.map((gap, i) =>
          <p key={i}>{gap.message}</p>)}<dl>{opened.columns.map(column =>
            <div key={column.id}>
              <dt>{column.label}</dt>
              <dd>{cellText(opened.rows[0]?.values[column.id])}</dd>
            </div>)}</dl>
      </section>}</QueryDialog>
}
