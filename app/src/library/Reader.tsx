import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { API_BASE } from '../shared/api/base'
import { StoredDocumentLink } from '../editor/material/StoredProductDocuments'
import { PdfPage } from '../event-editor/viewer/pdf/PdfPage'
import { usePdfDocument } from '../event-editor/viewer/pdf/usePdfDocument'
import '../event-editor/viewer/pdf/pdf.css'
import { all, headers, query, type Entry } from './client'
type Part = {
  id: string
  label: string
  number: number
  kind: 'table' | 'figure' | 'section'
  caption: string
  method: string
  page: number
  line: number
  rows?: string[][]
  footnotes?: string[]
  references?: { text: string; page: number }[]
}
type Detail = Entry & {
  pageCount: number
  text: string
  summary?: string
  abstractSource?: string
  journal?: string
  year?: string
  doi?: string
  pmid?: string
  supplements?: { name: string; url: string; sha256?: string; size?: number }[]
  referenceCount?: number
  url?: string
  sha256?: string
  sourceId?: string
  provenance?: unknown
  edition?: string
}
function Supplements({ id, files }: { id: string; files: NonNullable<Detail['supplements']> }) {
  const [error, setError] = useState('')
  async function download(file: (typeof files)[number]) {
    setError('')
    try {
      const r = await fetch(
        API_BASE + '/paper-intake/reviews/' + encodeURIComponent(id) + '/supplements/' + file.sha256,
        { headers: headers() },
      )
      if (!r.ok) throw Error()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(await r.blob())
      a.download = file.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    } catch {
      setError('Could not read ' + file.name)
    }
  }
  return (
    <details>
      <summary>
        Supplementary files ({files.filter((f) => f.sha256).length} of {files.length} saved)
      </summary>
      {files.map((f) => (
        <p key={f.sha256 || f.url}>
          {f.sha256 ? (
            <button onClick={() => void download(f)}>Download {f.name}</button>
          ) : (
            f.name + ' · Unavailable'
          )}{' '}
          {/^https?:\/\//i.test(f.url) && (
            <a target="_blank" rel="noreferrer" href={f.url}>
              Source
            </a>
          )}
        </p>
      ))}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
function Original({ doc, page }: { doc: Detail; page: number }) {
  const auth = useMemo(headers, [])
  const [zoom, scale] = useState(1)
  const { state } = usePdfDocument(
    API_BASE +
      '/paper-intake/reviews/' +
      encodeURIComponent(doc.id) +
      '/versions/' +
      encodeURIComponent(doc.version) +
      '/pdf',
    auth,
  )
  if (state.kind === 'error') return <p role="alert">{state.message}</p>
  if (state.kind !== 'ready') return <p>Loading PDF…</p>
  return (
    <>
      <label>
        Zoom{' '}
        <input
          type="range"
          min=".5"
          max="2"
          step=".1"
          value={zoom}
          onChange={(e) => scale(+e.target.value)}
        />
      </label>
      <div className="lib-original">
        <PdfPage key={page} doc={state.doc} pageNumber={page} zoom={zoom} />
      </div>
    </>
  )
}
export default function Reader() {
  const [params, set] = useSearchParams()
  const id = params.get('doc')!,
    version = params.get('version'),
    page = Number(params.get('page') || 1)
  const [state, update] = useState<{
    references: { text: string; doi?: string }[]
    doc: Detail
    parts: Part[]
    part?: Part
    versions: { version: string }[]
    citations: { recordId: string }[]
  }>()
  const [error, fail] = useState('')
  const [original, toggle] = useState(params.get('mode') === 'pdf')
  const back = new URLSearchParams(params)
  for (const k of ['doc', 'version', 'page', 'part', 'mode']) back.delete(k)
  useEffect(() => {
    const ctl = new AbortController()
    const ref = '@' + JSON.stringify(id)
    const source =
      'DESCRIBE DOCUMENT ' + ref + (version ? ' VERSION ' + JSON.stringify(version) : '') + ' PAGE ' + page
    async function load() {
      const [first, versions, citations, parts] = await Promise.all([
        query<Detail>(source, ctl.signal),
        all<{ version: string }>('SHOW VERSIONS OF ' + ref, ctl.signal),
        all<{ recordId: string }>('SHOW CITATIONS OF ' + ref, ctl.signal),
        all<Part>(
          'SHOW PARTS OF ' + ref + (version ? ' VERSION ' + JSON.stringify(version) : ''),
          ctl.signal,
        ),
      ])
      const doc = first.rows[0]
      if (!doc || (version && doc.version !== version)) throw Error('Document or selected version unavailable')
      const references = doc.referenceCount
        ? await all<{ text: string; doi?: string }>(
            'SHOW REFERENCES OF ' + ref + (version ? ' VERSION ' + JSON.stringify(version) : ''),
            ctl.signal,
          )
        : []
      let offset = first.hint?.nextOffset
      while (offset) {
        const next = await query<Detail>(source + ' OFFSET ' + offset, ctl.signal)
        if (next.rows[0]?.version !== doc.version)
          throw Error('Document changed. Reopen it from the library.')
        doc.text += next.rows[0].text
        offset = next.hint?.nextOffset
      }
      let part = parts.find((p) => p.id === params.get('part') && p.page === page)
      if (params.get('part') && !part) throw Error('Selection unavailable for this version.')
      if (part && part.kind !== 'section')
        part = (
          await query<Part>(
            'DESCRIBE ' +
              part.kind.toUpperCase() +
              ' ' +
              ref +
              ' NUMBER ' +
              part.number +
              ' VERSION ' +
              JSON.stringify(doc.version),
            ctl.signal,
          )
        ).rows[0]
      if (!ctl.signal.aborted)
        update({ doc, versions, citations, references, parts, ...(part ? { part } : {}) })
    }
    load().catch((e) => {
      if (!ctl.signal.aborted) fail(e.message)
    })
    return () => ctl.abort()
  }, [id, page, version])
  function navigate(n: number, v = version, part?: string) {
    const next = new URLSearchParams(params)
    next.set('page', String(n))
    if (v) next.set('version', v)
    if (part) next.set('part', part)
    else next.delete('part')
    if ((original || state?.parts.some((p) => p.id === part && p.kind === 'figure')) && pdf)
      next.set('mode', 'pdf')
    else next.delete('mode')
    set(next)
  }
  const d = state?.doc,
    paper = d?.kind === 'paper-source-review',
    pdf = paper && !!d?.sha256,
    abstractOnly = paper && d?.status === 'abstract-only'
  return (
    <>
      <header>
        <Link to={'/library?' + back}>← Library</Link>
        {d && (
          <span>
            {d.documentType.replaceAll('_', ' ')} · {abstractOnly ? 'Abstract only' : d.status || 'Saved'}
          </span>
        )}
      </header>
      {error ? (
        <p role="alert">{error}</p>
      ) : !d ? (
        <p>Opening document…</p>
      ) : (
        <>
          <h1>{d.title}</h1>
          <p>
            {[
              d.author,
              d.journal,
              d.year,
              d.edition,
              d.doi || d.identifier,
              d.pmid && d.pmid !== d.identifier ? 'PMID ' + d.pmid : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="lib-tools">
            {!abstractOnly && (
              <>
                <select aria-label="Version" value={d.version} onChange={(e) => navigate(1, e.target.value)}>
                  {state.versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      {v.version.slice(0, 15)}…
                    </option>
                  ))}
                </select>
                <button disabled={page <= 1} onClick={() => navigate(page - 1)}>
                  Previous
                </button>
                <label>
                  Page{' '}
                  <select value={page} onChange={(e) => navigate(+e.target.value)}>
                    {Array.from({ length: d.pageCount }, (_, i) => (
                      <option key={i}>{i + 1}</option>
                    ))}
                  </select>{' '}
                  of {d.pageCount}
                </label>
                <button disabled={page >= d.pageCount} onClick={() => navigate(page + 1)}>
                  Next
                </button>
              </>
            )}
            {pdf && (
              <button aria-pressed={original} onClick={() => toggle(!original)}>
                {original ? 'Read text' : 'Original PDF'}
              </button>
            )}
            {paper && (
              <Link
                to={
                  pdf
                    ? '/library?' + new URLSearchParams({
                        view: 'claims', paper: id, paperVersion: d.version, page: String(page),
                        ...(state?.part ? { part: state.part.id } : {}),
                      })
                    : '/gather?' + new URLSearchParams({ doc: id, source: d.doi || d.pmid || d.url || '' })
                }
              >
                {pdf ? 'Select evidence' : 'Open in Gather'}
              </Link>
            )}
            {d.kind === 'vendor-pdf' && (
              <Link to={'/ingestion/vendor-pdf/' + encodeURIComponent(id)}>Review current upload</Link>
            )}
            {d.sourceId && <StoredDocumentLink sourceId={d.sourceId} title={d.title} />}
            {d.url && /^https?:\/\//i.test(d.url) && (
              <a href={d.url} target="_blank" rel="noreferrer">
                Source
              </a>
            )}
          </div>
          {!!d.supplements?.length && <Supplements id={id} files={d.supplements} />}
          <details>
            <summary>Source and citations ({state.citations.length})</summary>
            <p>{typeof d.provenance === 'string' ? d.provenance : JSON.stringify(d.provenance)}</p>
            <code>
              {d.id} · {d.version}
            </code>
            {d.sha256 && <p>SHA-256 {d.sha256}</p>}
            {state.citations.map((c) => (
              <p key={c.recordId}>{c.recordId}</p>
            ))}
          </details>
          {paper && d.summary && (
            <details open={abstractOnly}>
              <summary>Abstract · {d.abstractSource === 'crossref' ? 'Crossref' : 'Europe PMC'}</summary>
              {abstractOnly && <p>Full text pending. This abstract is the only text retrieved.</p>}
              <p>{d.summary}</p>
            </details>
          )}
          {state.references.length > 0 && (
            <details>
              <summary>References from Crossref ({state.references.length})</summary>
              <ol>
                {state.references.map((r, i) => (
                  <li key={i}>
                    {r.text}
                    {r.doi && (
                      <>
                        {' '}
                        <a href={'https://doi.org/' + r.doi} target="_blank" rel="noreferrer">
                          DOI ↗
                        </a>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {state.parts.length > 0 && (
            <nav className="lib-parts" aria-label="Document contents">
              {state.parts.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={state.part?.id === p.id}
                  title={p.caption}
                  onClick={() => navigate(p.page, d.version, p.id)}
                >
                  {p.label} · {p.page}
                </button>
              ))}
            </nav>
          )}
          {state.part && (
            <section className="lib-extract">
              <small>
                {state.part.method === 'selection'
                  ? 'Saved selection'
                  : 'Layout candidate · check the original'}{' '}
                · line {state.part.line}
              </small>
              <p>{state.part.caption}</p>
              {state.part.rows && (
                <table>
                  <tbody>
                    {state.part.rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((cell, j) => (
                          <td key={j}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {state.part.footnotes?.map((s, i) => (
                <small key={i}>{s}</small>
              ))}
              {state.part.references?.map((r, i) => (
                <p key={i}>
                  <button onClick={() => navigate(r.page)}>p. {r.page}</button> {r.text}
                </p>
              ))}
            </section>
          )}
          {!abstractOnly && (
            <section className="lib-reading">
              {original && pdf ? (
                <Original doc={d} page={page} />
              ) : (
                <pre>{d.text || 'No page text available.'}</pre>
              )}
            </section>
          )}
        </>
      )}
    </>
  )
}
