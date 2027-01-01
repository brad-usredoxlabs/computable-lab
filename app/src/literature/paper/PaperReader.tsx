import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { API_BASE, getCurrentUserId, getSessionToken } from '../../shared/api/base'
import { useOptionalCurrentUser } from '../../shared/identity/CurrentUserProvider'
import { PdfPage } from '../../event-editor/viewer/pdf/PdfPage'
import { usePdfDocument } from '../../event-editor/viewer/pdf/usePdfDocument'
import { viewRetention } from '../../shared/shell/viewRetention/viewRetention'
import '../../event-editor/viewer/pdf/pdf.css'
import './paper.css'

interface Pin {
  revisionRef: { id: string }
}
interface Passage {
  page: number
  label: string
  firstLine: number
  lastLine: number
  startColumn: number
  endColumn: number
}
interface Rect {
  x: number
  y: number
  width: number
  height: number
}
interface Selection {
  id: string
  source: Pin
  quote: string
  text: Passage
  figure?: Rect & { page: number; label: string }
}
interface Review {
  id: string
  selection: { method: string; value: string }
  title?: string
  status: string
  message?: string
  versions: Pin[]
  selections: Selection[]
}
interface Paper {
  title: string
  pdfSha256: string
  extractedText: { pageNumber: number; text: string }[]
  extractionDiagnostics: { message: string }[]
  pageMethods: { page: number; method: string }[]
}
const base = API_BASE + '/paper-intake/reviews'
type HeadersMap = Record<string, string>
async function json<T>(path: string, headers: HeadersMap, init: RequestInit = {}): Promise<T> {
  const res = await fetch(base + path, {
    ...init,
    cache: 'no-store',
    headers: { ...headers, ...init.headers },
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? 'The paper request failed.')
  return data
}
const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})
function reason(err: unknown) {
  return err instanceof Error ? err.message : 'Unable to read this paper.'
}

type FindingAttachment = {finding:string; disabled:boolean; reviewForSave:()=>void; link:(id:string)=>Promise<boolean>}
type OnSource=(id:string,revision:string|undefined,count:number)=>void
export default function PaperReader({onSource,attach}:{onSource?:OnSource;attach?:FindingAttachment|undefined}={}) {
  const identity = useOptionalCurrentUser()
  const actor = identity?.currentUserId ?? getCurrentUserId()
  const session = getSessionToken()
  const headers = useMemo(() => {
    const value: HeadersMap = {}
    if (actor) value['x-user-id'] = actor
    if (session) value['x-cl-session'] = session
    return value
  }, [actor, session])
  return <SourceReader key={actor + '/' + session} headers={headers} onSource={onSource} attach={attach} />
}

function SourceReader({ headers,onSource,attach }: { headers: HeadersMap;onSource?:OnSource|undefined;attach?:FindingAttachment|undefined }) {
  const [params, setParams] = useSearchParams()
  const inLibrary = useLocation().pathname === '/library'
  const id = params.get('paper') ?? ''
  const [review, setReview] = useState<Review | null>(null)
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const file = useRef<HTMLInputElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // ── Workspace tab continuity: retained read result ────────────────────
  // The review + version list is a reusable read result. Paint it on
  // activation (the reader + cached PDF render before any network lands),
  // then let the fetch below revalidate. Keyed by {identity, review, revision}
  // so a revision change or deep link beats the stale snapshot.
  const reviewKey = useMemo(
    () => ({
      surface: 'paper-intake' as const,
      identity: getCurrentUserId() ?? '',
      draftId: 'review:' + id,
      pinnedRevision: params.get('paperVersion'),
    }),
    [id, params],
  )
  const reviewRef = useRef(review)
  reviewRef.current = review
  const paintedReview = useRef(false)
  useEffect(() => {
    if (inLibrary || paintedReview.current || !id) return
    paintedReview.current = true
    const snap = viewRetention.read(reviewKey) as
      | { review?: Review | null }
      | undefined
    if (snap?.review && snap.review.id === id) setReview(snap.review)
  }, [reviewKey, id])
  useEffect(() => {
    return () => {
      viewRetention.retain(reviewKey, { review: reviewRef.current })
    }
  }, [reviewKey])
  useEffect(() => {
    let active = true
    const start = generation.current
    if (!id) {
      setReview(null)
      return
    }
    json<Review>('/' + encodeURIComponent(id), headers)
      .then((r) => {
        if (active && generation.current === start) setReview(r)
      })
      .catch((err) => {
        if (active && generation.current === start) { setReview(null); setError(reason(err)) }
      })
    return () => {
      active = false
    }
  }, [id, headers])

  function locate(r: Review, revision?: string, selection?: string) {
    generation.current++
    setReview(r)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('paper', r.id)
        if (revision) next.set('paperVersion', revision)
        else next.delete('paperVersion')
        if (selection) next.set('evidence', selection)
        else next.delete('evidence')
        return next
      },
      { replace: true },
    )
  }
  async function acquire(upload?: File, existing = false) {
    setBusy(true)
    setError('')
    let target = existing && review?.id === id ? id : ''
    try {
      if (!upload && !target) {
        const value = address.trim()
        const method =
          /^https?:\/\//i.test(value) && !/^https?:\/\/(?:dx\.)?doi\.org\//i.test(value) ? 'url' : 'doi'
        const selected = await json<Review>('', headers, post({ method, value }))
        if (!mounted.current) return
        target = selected.id
        locate(selected)
      }
      const path = target ? '/' + target + '/acquire' : '/upload'
      const acquired = await json<Review>(
        path + (upload ? '?fileName=' + encodeURIComponent(upload.name) : ''),
        headers,
        upload
          ? { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: upload }
          : { method: 'POST' },
      )
      if (mounted.current) locate(acquired)
    } catch (err) {
      if (mounted.current) {
        setError(reason(err))
        if (target)
          try {
            const latest = await json<Review>('/' + target, headers)
            if (mounted.current) locate(latest)
          } catch {
            /* keep the original diagnostic */
          }
      }
    } finally {
      if (mounted.current) setBusy(false)
      if (file.current) file.current.value = ''
    }
  }
  const pin = params.get('paperVersion')
  const unavailable = inLibrary && review?.id === id && !review?.versions.some(v => v.revisionRef.id === pin)
  const visible = !unavailable && review?.id === id ? review : null
  const revision = params.get('paperVersion') ?? visible?.versions.at(-1)?.revisionRef.id
  useEffect(()=>onSource?.(visible?.id??'',revision,visible?.selections.length??0),[visible?.id,revision,visible?.selections.length,onSource])
  return (
    <section className="paper-reader paper-source" aria-label="Paper PDF">
      <h2>Paper PDF</h2>
      {unavailable && <p role="alert">This edition is unavailable. <Link to="/library">Return to Library</Link></p>}
      {!inLibrary && !visible && <p>Choose a PDF or retrieve one by DOI or URL to start collecting findings and evidence.</p>}
      {!inLibrary && <form
        className="paper-acquire"
        onSubmit={(e) => {
          e.preventDefault()
          void acquire()
        }}
      >
        <label className="paper-upload">
          {visible && visible.selection.method !== 'upload' ? 'Upload PDF for this source' : 'Upload PDF'}
          <input
            ref={file}
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(e) => {
              const picked = e.target.files?.[0]
              if (picked) void acquire(picked, !!visible && visible.selection.method !== 'upload')
            }}
          />
        </label>
        <div className="paper-retrieve">
          <label>
            DOI or PDF URL <input placeholder="10.… or https://…" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          <button disabled={busy || !address.trim()}>Retrieve PDF</button>
        </div>
        {visible && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setError('')
              setAddress('')
              setParams((prev) => {
                const next = new URLSearchParams(prev)
                for (const key of ['paper', 'paperVersion', 'evidence']) next.delete(key)
                return next
              })
            }}
          >
            New source
          </button>
        )}
      </form>}
      {busy && <p role="status">Retrieving and extracting the PDF…</p>}
      {error && <p role="alert">{error}</p>}
      {visible && (
        <>
          <h3>{visible.title ?? visible.selection.value}</h3>
          <Link to={'/library?doc=' + encodeURIComponent(id) + (revision ? '&version=' + encodeURIComponent(revision) : '') +
            (inLibrary ? '&mode=pdf&page=' + encodeURIComponent(params.get('page') || '1') +
              (params.get('part') ? '&part=' + encodeURIComponent(params.get('part')!) : '') : '')}>Open in Library</Link>
          {visible.message && <p role="status">{visible.message}</p>}
          {!inLibrary && !busy && visible.status === 'acquiring' && (
            <p>Acquisition started. Retry to resume if it was interrupted.</p>
          )}
          {!inLibrary && visible.selection.method !== 'upload' && (
            <button disabled={busy} onClick={() => void acquire(undefined, true)}>
              Retry download
            </button>
          )}
          {!inLibrary && visible.versions.length > 1 && (
            <label>
              PDF version{' '}
              <select value={revision} onChange={(e) => locate(visible, e.target.value)}>
                {visible.versions.map((p, i) => (
                  <option key={p.revisionRef.id} value={p.revisionRef.id}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
          )}
          {revision && (
            <VersionReader
              key={id + revision}
              id={id}
              revision={revision}
              review={visible}
              headers={headers}
              selected={params.get('evidence')}
              attach={attach}
              locate={locate}
            />
          )}
        </>
      )}
    </section>
  )
}

function offsets(text: string, page: number, start: number, end: number): Passage {
  const point = (i: number) => {
    const lines = text.slice(0, i).split('\n')
    return { line: lines.length, col: lines.at(-1)!.length }
  }
  const a = point(start),
    b = point(end)
  return { label: 'Passage', page, firstLine: a.line, lastLine: b.line, startColumn: a.col, endColumn: b.col }
}
function VersionReader({
  id,
  revision,
  review,
  headers,
  selected, attach,
  locate,
}: {
  id: string
  revision: string
  review: Review
  headers: HeadersMap
  attach?: FindingAttachment | undefined
  selected: string | null
  locate: (r: Review, v?: string, s?: string) => void
}) {
  const path = '/' + id + '/versions/' + revision
  // Workspace tab continuity: retain the downloaded PDF bytes per
  // {identity, artifact, revision} so a warm return re-downloads nothing.
  const pdfCacheKey = useMemo(
    () => ({ identity: getCurrentUserId() ?? '', artifactId: id, revision }),
    [id, revision],
  )
  const { state } = usePdfDocument(base + path + '/pdf', headers, pdfCacheKey)
  // Workspace tab continuity: retain reader position (page/zoom/scroll) per
  // {identity, draft, revision} so a warm return repaints the same place.
  const readerKey = useMemo(
    () => ({
      surface: 'paper-intake' as const,
      identity: getCurrentUserId() ?? '',
      draftId: 'reader:' + id,
      pinnedRevision: revision,
    }),
    [id, revision],
  )
  const retainedReader = useRef(
    viewRetention.read(readerKey) as
      | { page: number; zoom: number; scroll: number }
      | undefined,
  )
  const scrollPane = useRef<HTMLDivElement>(null)
  // Scroll position tracked via event + apply, NOT read from the DOM node at
  // cleanup: React detaches refs before passive-effect cleanups run on
  // unmount, so scrollPane.current is null there.
  const scrollRef = useRef(retainedReader.current?.scroll ?? 0)
  const [paper, setPaper] = useState<Paper | null>(null)
  const saved = review.selections.filter((s) => s.source.revisionRef.id === revision)
  const chosen = saved.find((s) => s.id === selected)
  const [route, setRoute] = useSearchParams()
  const inLibrary = useLocation().pathname === '/library'
  const requested = Number(route.get('page'))
  const [page, setPage] = useState(
    () => inLibrary
      ? chosen?.figure?.page ?? chosen?.text.page ?? (Number.isSafeInteger(requested) && requested > 0 ? requested : 1)
      : retainedReader.current?.page ?? chosen?.figure?.page ?? chosen?.text.page ?? 1,
  )
  useEffect(() => {
    if (!inLibrary || page === requested) return
    setRoute(prev => {
      const next = new URLSearchParams(prev)
      next.set('page', String(page))
      next.delete('part')
      if (page !== (chosen?.figure?.page ?? chosen?.text.page)) next.delete('evidence')
      return next
    }, { replace: true })
  }, [page, requested, inLibrary, chosen, setRoute])
  const [zoom, setZoom] = useState(() => retainedReader.current?.zoom ?? 1)
  const pageRef = useRef(page)
  pageRef.current = page
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const [range, setRange] = useState<{ text: Passage; quote: string } | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const [drawing, setDrawing] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [label, setLabel] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [receipt,setReceipt] = useState<'linked'|'saved'|null>(null)
  useEffect(()=>setReceipt(null),[attach?.finding,page])
  const area = useRef<HTMLTextAreaElement>(null)
  const gutter = useRef<HTMLPreElement>(null)
  const [find, setFind] = useState('')
  const [matchStart, setMatchStart] = useState(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // Reapply the retained scroll once the PDF is ready. The canvas lays out
  // after `ready` (scrollHeight grows), so an early set gets clamped; retry
  // briefly until the target is reachable. Re-runs on page change.
  useEffect(() => {
    const target = retainedReader.current?.scroll
    if (target == null) return
    let attempts = 0
    let timer = 0
    const apply = () => {
      const el = scrollPane.current
      if (!el) return
      el.scrollTop = target
      scrollRef.current = target
      if (el.scrollTop !== target && attempts < 20) {
        attempts++
        timer = window.setTimeout(apply, 100)
      }
    }
    const raf = requestAnimationFrame(apply)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
    }
  }, [state.kind, page])
  useEffect(() => {
    return () => {
      viewRetention.retain(readerKey, {
        page: pageRef.current,
        zoom: zoomRef.current,
        scroll: scrollRef.current,
      })
    }
  }, [readerKey])
  useEffect(() => {
    const ctrl = new AbortController()
    json<Paper>(path, headers, { signal: ctrl.signal })
      .then(setPaper)
      .catch((err) => {
        if (!ctrl.signal.aborted) setError(reason(err))
      })
    return () => ctrl.abort()
  }, [path, headers])
  useEffect(() => {
    if (!chosen) return
    setPage(chosen.figure?.page ?? chosen.text.page)
    setRect(chosen.figure ?? null)
    setRange({ text: chosen.text, quote: chosen.quote })
    setLabel(chosen.figure?.label ?? chosen.text.label)
    setDrawing(false)
  }, [chosen?.id])
  const text = (paper?.extractedText.find((p) => p.pageNumber === page)?.text ?? '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  useEffect(() => {
    const field = area.current
    if (!chosen || !field || page !== chosen.text.page || !text) return
    const lines = text.split('\n')
    const offset = (line: number, column: number) =>
      lines.slice(0, line - 1).reduce((sum, value) => sum + value.length + 1, 0) + column
    field.setSelectionRange(
      offset(chosen.text.firstLine, chosen.text.startColumn),
      offset(chosen.text.lastLine, chosen.text.endColumn),
    )
    field.scrollTop = Math.max(
      0,
      (chosen.text.firstLine - 2) * parseFloat(getComputedStyle(field).lineHeight),
    )
    const gutterElement = gutter.current
    if (gutterElement) gutterElement.scrollTop = field.scrollTop
  }, [chosen, page, text])
  const matches = useMemo(() => {
    const found: number[] = []
    if (find.trim())
      for (let pos = text.indexOf(find); pos >= 0; pos = text.indexOf(find, pos + find.length))
        found.push(pos)
    return found
  }, [text, find])
  function select(a: number, b: number) {
    if (b > a && text.slice(a, b).trim()) {
      setRange({ text: offsets(text, page, a, b), quote: text.slice(a, b) })
      setError('')
    }
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)),
      y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)),
    }
  }
  function rectangle(e: PointerEvent<HTMLDivElement>) {
    if (!start.current) return
    const a = start.current,
      b = point(e)
    setRect({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    })
  }
  async function save() {
    if (!range || !label.trim()) return
    setSaving(true)
    setError('')
    try {
      const out = await json<Review>(
        path + '/selections',
        headers,
        post({
          text: { ...range.text, label: label.trim() },
          quote: range.quote,
          ...(rect ? { figure: { ...rect, page, label: label.trim() } } : {}),
        }),
      )
      const entry = out.selections.find(
        (s) =>
          s.source.revisionRef.id === revision &&
          s.text.label === label.trim() &&
          s.quote === range.quote &&
          s.text.page === range.text.page &&
          s.text.firstLine === range.text.firstLine &&
          s.text.startColumn === range.text.startColumn &&
          (rect
            ? s.figure?.page === page &&
              s.figure.x === rect.x &&
              s.figure.y === rect.y &&
              s.figure.width === rect.width &&
              s.figure.height === rect.height
            : !s.figure),
      )
      if (mounted.current) {
        locate(out, revision, entry?.id)
        if(attach && entry) {
          const linked=await attach.link(entry.id)
          if(mounted.current)setReceipt(linked ? 'linked' : 'saved')
        }
      }
    } catch (err) {
      setError(reason(err))
    } finally {
      setSaving(false)
    }
  }
  const count = state.kind === 'ready' ? state.doc.numPages : (paper?.extractedText.length ?? 1)
  return (
    <div>
      {error && <p role="alert">{error}</p>}
      {state.kind === 'error' && <p role="alert">{state.message}</p>}
      {paper?.extractionDiagnostics.map((d, i) => (
        <p key={i} role="status">
          {d.message}
        </p>
      ))}
      <div className="paper-tools">
        <label>
          Page{' '}
          <select
            aria-label="Page"
            value={page}
            onChange={(e) => {
              setPage(Number(e.target.value))
              setRect(null)
              setDrawing(false)
              setMatchStart(0)
            }}
          >
            {Array.from({ length: count }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>{' '}
          of {count}
        </label>
        <label>
          Zoom{' '}
          <select value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => (
              <option key={z} value={z}>
                {z * 100}%
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            setDrawing(!drawing)
            setRect(null)
          }}
          aria-pressed={drawing}
          disabled={state.kind !== 'ready'}
        >
          {drawing ? 'Cancel panel selection' : 'Select figure panel'}
        </button>
        {rect && (
          <button
            onClick={() => {
              setRect(null)
              setDrawing(false)
            }}
          >
            Clear panel
          </button>
        )}
      </div>
      {(drawing || rect) && (
        <fieldset className="paper-panel-fields">
          <legend>Figure panel on page {page}</legend>
          {drawing && <p>Drag on the PDF, or enter the panel bounds as percentages of the page.</p>}
          {(
            [
              ['x', 'Left'],
              ['y', 'Top'],
              ['width', 'Width'],
              ['height', 'Height'],
            ] as const
          ).map(([key, name]) => (
            <label key={key}>
              {name} (%){' '}
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                value={rect ? Number((rect[key] * 100).toFixed(5)) : ''}
                onChange={(e) => {
                  const value = e.currentTarget.valueAsNumber
                  if (!Number.isFinite(value) || value < 0 || value > 100) return
                  setRect((current) => ({
                    ...{ x: 0, y: 0, width: 0, height: 0 },
                    ...current,
                    [key]: value / 100,
                  }))
                  setDrawing(false)
                }}
              />
            </label>
          ))}
        </fieldset>
      )}
      <div className="paper-columns">
        <div
          className="paper-scroll"
          ref={scrollPane}
          onScroll={(e) => {
            scrollRef.current = e.currentTarget.scrollTop
          }}
        >
          {state.kind === 'ready' && (
            <div className="paper-sheet">
              <PdfPage key={page} doc={state.doc} pageNumber={page} zoom={zoom} />
              <div
                className={'paper-overlay' + (drawing ? ' drawing' : '')}
                data-testid="paper-overlay"
                onPointerDown={(e) => {
                  if (!drawing) return
                  start.current = point(e)
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setRect(null)
                }}
                onPointerMove={rectangle}
                onPointerUp={(e) => {
                  if (start.current) {
                    rectangle(e)
                    start.current = null
                    setDrawing(false)
                  }
                }}
                onPointerCancel={() => {
                  start.current = null
                  setRect(null)
                  setDrawing(false)
                }}
              >
                {rect && (
                  <span
                    className="paper-rectangle"
                    aria-label="Selected figure panel"
                    style={{
                      left: rect.x * 100 + '%',
                      top: rect.y * 100 + '%',
                      width: rect.width * 100 + '%',
                      height: rect.height * 100 + '%',
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>
        <div className="paper-inspect">
          <h4>Extracted lines · page {page}</h4>
          {attach && <p>Attaching evidence to <strong>{attach.finding}</strong>. Select the supporting text and give it a label.</p>}
          {paper?.pageMethods.find((p) => p.page === page)?.method === 'ocr' && (
            <p>OCR page. Check the transcription against the PDF.</p>
          )}
          {!text && paper && <p>No extracted text on this page.</p>}
          <label>
            Find text on page{' '}
            <input
              value={find}
              onChange={(e) => {
                setFind(e.target.value)
                setMatchStart(0)
              }}
            />
          </label>
          {find && (
            <p>
              {matches.length} matches.{' '}
              {matches.slice(matchStart, matchStart + 25).map((index, i) => (
                <button
                  key={index}
                  onClick={() => {
                    area.current?.focus()
                    area.current?.setSelectionRange(index, index + find.length)
                    select(index, index + find.length)
                  }}
                >
                  Select match {matchStart + i + 1}
                </button>
              ))}
              {matchStart > 0 && (
                <button onClick={() => setMatchStart(matchStart - 25)}>Previous matches</button>
              )}
              {matchStart + 25 < matches.length && (
                <button onClick={() => setMatchStart(matchStart + 25)}>More matches</button>
              )}
            </p>
          )}
          <div className="paper-lines">
            <pre aria-hidden ref={gutter}>
              {lines.map((_, i) => i + 1).join('\n')}
            </pre>
            <textarea
              aria-label="Extracted page text"
              ref={area}
              wrap="off"
              readOnly
              value={text}
              onScroll={(e) => {
                if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop
              }}
              onSelect={(e) => select(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)}
            />
          </div>
          {range && (
            <p>
              Selected on page {range.text.page}, extracted lines {range.text.firstLine}–{range.text.lastLine}
              <br />
              <q>{range.quote}</q>
            </p>
          )}
          <label>
            Evidence label <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <button
            className="paper-primary"
            disabled={
              saving || attach?.disabled ||
              drawing ||
              !range ||
              !label.trim() ||
              (!!rect &&
                (!(rect.width && rect.height) || rect.x + rect.width > 1 || rect.y + rect.height > 1))
            }
            onClick={() => void save()}
          >
            {attach ? (rect ? 'Attach panel and caption to finding' : 'Attach passage to finding') : (rect ? 'Save panel and caption' : 'Save passage')}
          </button>
          {receipt && <p role="status">{receipt==='linked' ? 'Evidence attached to the finding.' : 'Passage saved. Reopen the finding to attach this saved evidence.'}</p>}
          {receipt==='linked' && attach && <button onClick={attach.reviewForSave}>Review attached finding for Save</button>}
          {!!saved.length && (
            <>
              <h4>Saved evidence</h4>
              <ul>
                {saved.map((s) => (
                  <li key={s.id}>
                    <button
                      onClick={() => {
                        setDrawing(false)
                        setPage(s.figure?.page ?? s.text.page)
                        setRange({ text: s.text, quote: s.quote })
                        setRect(s.figure ?? null)
                        setLabel(s.text.label)
                        locate(review, revision, s.id)
                      }}
                    >
                      {s.figure?.label ?? s.text.label}
                    </button>{' '}
                    · page {s.figure?.page ?? s.text.page}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
