import { DocumentScan } from './DocumentScan'
import { recordRevision } from '../types/kernel'
import { SourceChat } from './sourceDiscovery'
import { useEffect, useState } from 'react'
import { apiClient } from '../shared/api/client'
import { SourcePdfPage } from './SourcePdfPage'

type Source = {
  title: string
  file?: { media_type: string; stored_path?: string; page_count?: number }
  source?: { url?: string; pageCount?: number }
  extractedText?: { pageNumber: number; text: string }[]
  extractionDiagnostics?: { code?: string; message: string; severity: string }[]
}
export function DocumentReader({ id, close, draft }: { id: string; close: () => void; draft: () => void }) {
  const [revision, setRevision] = useState<string>()
  const [record, setRecord] = useState<Source>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  useEffect(() => {
    let live = true
    void apiClient
      .getRecord(id)
      .then((result) => {
        if (live) {
          setRevision(recordRevision(result))
          setRecord(result.payload as Source)
        }
      })
      .catch(() => {
        if (live) setError('Could not load this document. Check access and try again.')
      })
    return () => {
      live = false
    }
  }, [id])
  const pages = record?.extractedText ?? []
  const [originalPages, setOriginalPages] = useState<number>()
  const count =
    originalPages ??
    Math.max(record?.source?.pageCount ?? 0, record?.file?.page_count ?? 0, pages.at(-1)?.pageNumber ?? 1)
  const text = pages.find((p) => p.pageNumber === page)?.text
  const needle = query.trim().toLowerCase()
  const matches = needle ? pages.filter((p) => p.text.toLowerCase().includes(needle)) : []
  const url = record?.file?.stored_path ? apiClient.vendorPdfBlobUrl(id) : undefined
  const excerptOnly = record?.extractionDiagnostics?.some((d) => d.code === 'EXA_TEXT_FALLBACK')
  const pdf = url && record?.file?.media_type === 'application/pdf'
  return (
    <article className="document-reader">
      <SourceChat purpose="general" query="" info={undefined} titles={[]} />
      <button type="button" onClick={close}>
        ← Saved documents
      </button>
      {error ? (
        <p role="alert">{error}</p>
      ) : !record ? (
        <p role="status">Opening document…</p>
      ) : (
        <>
          <h2>{record.title}</h2>
          <DocumentScan source={id} revision={revision} />
          {record.extractionDiagnostics
            ?.filter((d) => d.severity !== 'info')
            .map((d, i) => (
              <p key={i}>{d.message}</p>
            ))}
          {originalPages && originalPages > pages.length ? (
            <p>
              Text available for {pages.length} of {originalPages} pages. Check the original for the remaining
              pages.
            </p>
          ) : null}
          <div className="document-reader__controls">
            {count > 1 && (
              <>
                <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </button>
                Page {page} of {count}
                <button disabled={page >= count} onClick={() => setPage(page + 1)}>
                  Next
                </button>
                <input
                  type="search"
                  aria-label="Find in document"
                  placeholder="Find in document"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {needle && <span>{matches.length} matching pages</span>}
                {matches.length > 0 && (
                  <select
                    aria-label="Matching pages"
                    value={matches.some((p) => p.pageNumber === page) ? page : ''}
                    onChange={(e) => setPage(Number(e.target.value))}
                  >
                    <option disabled value="">
                      Jump to match
                    </option>
                    {matches.map((p) => (
                      <option key={p.pageNumber} value={p.pageNumber}>
                        Page {p.pageNumber}
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>
          <div className="document-reader__links">
            {pdf ? (
              <SourcePdfPage url={url} title={record.title} onPageCount={setOriginalPages} page={page} />
            ) : url ? (
              <a href={url} target="_blank" rel="noreferrer">
                {excerptOnly ? 'Open saved excerpt' : 'Open original file'}
              </a>
            ) : null}
            {record.source?.url && /^https?:\/\//i.test(record.source.url) ? (
              <a href={record.source.url} target="_blank" rel="noreferrer">
                Visit publisher
              </a>
            ) : null}
            <button onClick={draft}>Advanced protocol review</button>
          </div>
          {text?.trim() ? (
            <details open={!pdf}>
              <summary>Extracted text</summary>
              <pre>{text}</pre>
            </details>
          ) : (
            <p>No readable text was extracted for this page.</p>
          )}
        </>
      )}
    </article>
  )
}
