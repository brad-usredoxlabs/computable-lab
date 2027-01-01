import { useEffect, useState } from 'react'
import type { ChatCitation, Citation } from '../../../../server/src/retrieval/types'
import { request } from '../api/client'
import './ChatPassages.css'

function Passage({ citation, number, cited }: { citation: ChatCitation; number: number; cited: boolean }) {
  const { locator, libraryPassage } = citation
  const { pageNumber } = locator.anchor
  const fallback = locator.kind === 'record-commit' ? locator.path.split('/').pop()
    : locator.kind === 'record' ? locator.ref.id : locator.sourceId
  const [source, setSource] = useState<Citation | null>()
  const [retry, setRetry] = useState(0)
  const length = libraryPassage?.length

  useEffect(() => {
    const controller = new AbortController()
    setSource(undefined)
    request<Citation>('/sources/read', {
      method: 'POST',
      body: JSON.stringify({ locator, length }),
      signal: controller.signal,
    }).then(result => {
      if (controller.signal.aborted) return
      setSource(typeof result.excerpt === 'string' && (length === undefined || result.excerpt.length === length)
        ? result : null)
    }).catch(() => {
      if (!controller.signal.aborted) setSource(null)
    })
    return () => controller.abort()
  }, [locator, length, retry])

  return <article>
    <div className="chat-passages__title">
      Source {number} · {libraryPassage?.title || fallback}{pageNumber != null && <> · p. {pageNumber}</>}
    </div>
    <small>
      {cited ? 'Cited in this reply' : 'No explicit citation'}
      {' · '}{libraryPassage ? 'Supplied to the model' : 'Retrieved source · prompt length unknown'}
      {source?.sourceState === 'historical' && ' · Historical version'}
    </small>
    {source === undefined ? <p role="status">Loading passage…</p>
      : source === null ? <p>Saved passage unavailable. <button type="button" onClick={() => setRetry(n => n + 1)}>Retry</button></p>
      : <blockquote>{source.excerpt}</blockquote>}
  </article>
}

export function ChatPassages({ citations, text }: { citations: ChatCitation[]; text: string }) {
  const [open, setOpen] = useState(false)
  const cited = new Set(Array.from(text.matchAll(/\[source:([A-Za-z0-9_-]+)\]/g), match => match[1]))
  const count = citations.filter(c => cited.has(c.citationId)).length
  return <details className="chat-passages" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Inspect passages ({citations.length}){count > 0 && <> · {count} cited</>}</summary>
    {open && <div className="chat-passages__list">
      <p>Only explicit source links count as citations. Retrieval alone cannot tell us which passages influenced the answer.</p>
      {citations.map((citation, index) => <Passage key={citation.citationId} citation={citation}
        number={index + 1} cited={cited.has(citation.citationId)} />)}
    </div>}
  </details>
}
