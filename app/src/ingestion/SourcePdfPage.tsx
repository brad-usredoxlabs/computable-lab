import { useEffect, useRef, useState } from 'react'
import { getCurrentUserId, getSessionToken } from '../shared/api/base'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// Keep one authenticated PDF open while turning pages. Each page gets a
// fresh canvas, so late results cannot paint over a newer selection.
export function SourcePdfPage({
  url,
  page,
  title,
  onPageCount,
}: {
  url: string
  page: number
  title: string
  onPageCount?: (n: number) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [pdf, setPdf] = useState<import('pdfjs-dist').PDFDocumentProxy>()
  useEffect(() => {
    let disposed = false
    let destroy: (() => Promise<void>) | undefined
    setPdf(undefined)
    setStatus('loading')
    async function load() {
      const pdfjs = await import('pdfjs-dist')
      if (disposed) return
      pdfjs.GlobalWorkerOptions.workerSrc ||= workerUrl
      const httpHeaders: Record<string, string> = {}
      if (!url.startsWith('blob:')) {
        const user = getCurrentUserId(),
          token = getSessionToken()
        if (user) httpHeaders['x-user-id'] = user
        if (token) httpHeaders['x-cl-session'] = token
      }
      const task = pdfjs.getDocument({ url, httpHeaders, isEvalSupported: false })
      destroy = () => task.destroy()
      const document = await task.promise
      if (disposed) return
      setPdf(document)
      onPageCount?.(document.numPages)
    }
    void load().catch(() => {
      if (!disposed) setStatus('failed')
    })
    return () => {
      disposed = true
      void destroy?.().catch(() => {})
    }
  }, [url, onPageCount])
  useEffect(() => {
    if (!pdf) return
    const document = pdf
    let disposed = false
    let cancel: (() => void) | undefined
    setStatus('loading')
    async function render() {
      const sheet = await document.getPage(page)
      const target = canvas.current
      if (!target || disposed) return
      const size = sheet.getViewport({ scale: 1 })
      const viewport = sheet.getViewport({ scale: Math.min(2, 1600 / size.width, 2400 / size.height) })
      target.width = viewport.width
      target.height = viewport.height
      const rendering = sheet.render({ canvas: target, viewport })
      cancel = () => rendering.cancel()
      await rendering.promise
      if (!disposed) setStatus('ready')
    }
    void render().catch(() => {
      if (!disposed) setStatus('failed')
    })
    return () => {
      disposed = true
      cancel?.()
    }
  }, [pdf, page])
  return (
    <section aria-label={title}>
      <a href={url + '#page=' + page} title={title} target="_blank" rel="noreferrer">
        Open original PDF at page {page}
      </a>
      {status === 'loading' && <p role="status">Opening page {page}…</p>}
      {status === 'failed' && (
        <p role="status">This page could not be displayed. Open the original to check the evidence.</p>
      )}
      <div className="protocol-workbench__sheet" hidden={status !== 'ready'}>
        <canvas key={page} ref={canvas} aria-label={'Original page ' + page} />
      </div>
    </section>
  )
}
