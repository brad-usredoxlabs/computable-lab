import { useState } from 'react'
import { vendorProductApi } from '../../shared/api/vendorProductClient'

export function StoredDocumentLink({ sourceId, title, fileName }: { sourceId: string; title: string; fileName?: string }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  return <span><a href={`/api/vendor-product-intake/sources/${encodeURIComponent(sourceId)}/content`} onClick={event => {
    event.preventDefault(); if (busy) return
    setBusy(true); setError('')
    void vendorProductApi.download(sourceId, fileName).catch(error => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false))
  }}>{busy ? 'Downloading…' : `Download ${title}`}</a>{error && <span role="alert"> {error}</span>}</span>
}
export function StoredProductDocuments({ value }: {value: unknown}) {
  const documents = Array.isArray(value) ? value as Array<{id: string; title?: string; document_kind?: string; source_ref?: {id: string}; download_url?: string; extraction?: Record<string, unknown>; file_ref?: {file_name?: string; media_type?: string; source_url?: string; sha256?: string}}> : []
  return <ul className="stored-product-documents">{documents.map(document => <li key={`${document.id}-${document.document_kind}`}>
    <strong>{document.title ?? document.file_ref?.file_name ?? document.id}</strong>
    <p>{document.document_kind?.replace(/_/g, ' ')} · {document.file_ref?.media_type}</p>
    {document.source_ref && document.download_url ? <StoredDocumentLink sourceId={document.source_ref.id} title={document.document_kind?.replace(/_/g, ' ') ?? 'document'} {...(document.file_ref?.file_name ? {fileName:document.file_ref.file_name} : {})}/> : document.file_ref?.source_url && <a href={document.file_ref.source_url} target="_blank" rel="noreferrer">Open source document</a>}
    {document.file_ref?.source_url && <p><a href={document.file_ref.source_url} target="_blank" rel="noreferrer">Vendor source</a></p>}
    {document.extraction && <details><summary>Extraction details</summary><pre>{JSON.stringify(document.extraction,null,2)}</pre></details>}
  </li>)}</ul>
}

interface FieldEvidenceView {
  field: string; source_ref: {id: string}; page: number; quote: string;
  source_value: string | number; source_unit?: string;
  recorded_value: string | number; recorded_unit?: string;
  relationship: 'supports' | 'reviewed_edit';
}
export function StoredProductEvidence({ value }: {value: unknown}) {
  const entries = Array.isArray(value) ? value as FieldEvidenceView[] : []
  if (!entries.length) return <p>No extracted field evidence recorded.</p>
  return <details className="stored-product-evidence">
    <summary>Source evidence for {entries.length} fields</summary>
    {entries.map((entry, index) => <details key={`${entry.field}:${entry.source_ref.id}:${entry.page}:${index}`}>
      <summary>{entry.field === 'provenance.packageSizeOptions' ? 'Available package size' : entry.field}: {entry.recorded_value} {entry.recorded_unit}</summary>
      <p>{entry.relationship === 'reviewed_edit' ? 'Recorded after editing' : 'Supported by source'}</p>
      <p>Source value: {entry.source_value} {entry.source_unit} · page {entry.page}</p>
      <blockquote>{entry.quote}</blockquote>
      <StoredDocumentLink sourceId={entry.source_ref.id} title={`source for ${entry.field}`}/>
    </details>)}
  </details>
}
