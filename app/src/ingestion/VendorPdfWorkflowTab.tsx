import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { request } from '../shared/api/client'
import { useOptionalOpenTabs } from '../shared/shell/OpenTabsContext'
import { openProtocolReview } from '../shared/lib/openContent'
import { JourneyBoard } from '../journeys/JourneyBoard'
import { discovery, type LibraryJob } from './sourceDiscovery'
import { useSearchParams } from 'react-router-dom'
import { VendorPdfSearchSection } from '../event-editor/right-pane/search/VendorPdfSearchSection'
import { DocumentReader } from './DocumentReader'
import { useTransfers } from './documentTransfers'
import './VendorPdfWorkflowTab.css'

const labels = {
  ready: 'Searchable',
  indexing: 'Indexing…',
  unavailable: 'Search unavailable',
  failed: 'Indexing failed',
}
type VendorPdfRecord = { recordId: string; title: string; state: keyof typeof labels; issue?: string }
export function VendorPdfWorkflowTab() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const transfers = useTransfers()
  const [recent, setRecent] = useState<VendorPdfRecord[]>([])
  const [jobs, setJobs] = useState<LibraryJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const loadRecent = useCallback(async () => {
    const ticket = ++generation.current
    try {
      const result = await request<{ records: VendorPdfRecord[]; jobs: LibraryJob[] }>('/documents/library')
      if (ticket === generation.current) {
        setRecent(result.records)
        setJobs(result.jobs)
        setError('')
      }
    } catch (err) {
      if (ticket === generation.current) {
        setRecent([])
        setJobs([])
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (ticket === generation.current) setLoading(false)
    }
  }, [])
  const pending = jobs.filter((j) => j.state !== 'saved')
  const working = pending.some((j) => j.state !== 'failed') || recent.some((r) => r.state === 'indexing')
  useEffect(() => {
    void loadRecent()
    window.addEventListener('focus', loadRecent)
    return () => {
      generation.current++
      window.removeEventListener('focus', loadRecent)
    }
  }, [loadRecent, transfers])
  useEffect(() => {
    const timer = setTimeout(loadRecent, working ? 2000 : 30000)
    return () => clearTimeout(timer)
  }, [loadRecent, working, recent])
  const openTabs = useOptionalOpenTabs()
  const documentId = params.get('document')
  function openDocument(id?: string) {
    const next = new URLSearchParams(params)
    if (id) next.set('document', id)
    else next.delete('document')
    setParams(next)
  }
  async function updateJob(id: string, discard = false) {
    try {
      await request('/documents/uploads/' + encodeURIComponent(id) + (discard ? '' : '/retry'), {
        method: discard ? 'DELETE' : 'POST',
      })
      await loadRecent()
    } catch {
      setError('Could not update the queue. Refresh and try again.')
    }
  }
  if (documentId)
    return (
      <DocumentReader
        key={documentId}
        id={documentId}
        close={() => openDocument()}
        draft={() => openProtocolReview(openTabs, navigate, documentId)}
      />
    )
  return (
    <div className="vendor-pdf-workflow" data-testid="vendor-pdf-workflow">
      <JourneyBoard id={discovery.board}>
        <VendorPdfSearchSection
          key={params.toString()}
          context={{
            studyId: params.get('studyId') || undefined,
            questionId: params.get('questionId') || undefined,
            jobs,
            refresh: loadRecent,
            recent,
            loading,
            unavailable: !!error,
            open: openDocument,
            purpose: params.get('purpose') ?? 'general',
            query: params.get('q') ?? '',
          }}
          onIngested={() => {
            void loadRecent()
          }}
        />
      </JourneyBoard>

      {!!pending.length && (
        <div className="document-queue" aria-live="polite">
          <strong>Background processing {transfers.length === 0 ? '· You can close this tab' : ''}</strong>
          {pending.map((j) => (
            <div key={j.id}>
              <span>{j.name}</span>
              <span>
                {j.state === 'waiting'
                  ? 'Queued'
                  : j.state === 'reading'
                    ? j.url
                      ? 'Downloading and reading…'
                      : 'Reading text…'
                    : 'Failed'}
              </span>
              {j.issue && <small>{j.issue}</small>}
              {j.state === 'failed' && (
                <>
                  {j.url && (
                    <a href={j.url} target="_blank" rel="noreferrer">
                      Open original
                    </a>
                  )}
                  <button onClick={() => void updateJob(j.id)}>Retry</button>
                  <button onClick={() => void updateJob(j.id, true)}>Discard failed upload</button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      <section className="vendor-pdf-workflow__recent" data-testid="vendor-pdf-recent">
        <h3 className="vendor-pdf-workflow__heading">Saved documents</h3>
        {error ? (
          <p className="vendor-pdf-workflow__error" data-testid="vendor-pdf-recent-error">
            {error}
          </p>
        ) : loading ? (
          <p className="vendor-pdf-workflow__hint">Loading…</p>
        ) : recent.length === 0 ? (
          <p className="vendor-pdf-workflow__hint">No saved documents yet.</p>
        ) : (
          <div className="vendor-pdf-workflow__list">
            {recent.map((r) => (
              <div
                key={r.recordId}
                className="vendor-pdf-workflow__item"
                data-testid={`recent-vendor-pdf-${r.recordId}`}
              >
                <div className="vendor-pdf-workflow__item-info">
                  <span className="vendor-pdf-workflow__item-title">{r.title}</span>
                  <span className="vendor-pdf-workflow__item-meta">
                    {labels[r.state]} {r.issue}
                    {jobs.find((j) => j.recordId === r.recordId && j.issue)?.issue}
                  </span>
                </div>
                <div className="vendor-pdf-workflow__item-actions">
                  <button
                    type="button"
                    className="vendor-pdf-workflow__item-btn vendor-pdf-workflow__item-btn--primary"
                    data-testid={`recent-extract-${r.recordId}`}
                    onClick={() => openDocument(r.recordId)}
                  >
                    Open
                  </button>
                  <button type="button" className="vendor-pdf-workflow__item-btn" onClick={()=>navigate('/workspace?view=Mine&source='+encodeURIComponent(r.recordId))}>Mine</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
