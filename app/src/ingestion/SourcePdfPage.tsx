import { useEffect, useRef, useState } from 'react'
import { getCurrentUserId, getSessionToken } from '../shared/api/base'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

// Render one bounded page. The caller keys this view by source and page so
// an old render cannot paint over the next selection.
export function SourcePdfPage({url, page, title}: {url:string; page:number; title:string}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading'|'ready'|'failed'>('loading')
  useEffect(() => {
    let disposed = false
    let destroy: (()=>Promise<void>) | undefined
    async function render() {
      const pdfjs = await import('pdfjs-dist')
      if (disposed) return
      pdfjs.GlobalWorkerOptions.workerSrc ||= workerUrl
      const httpHeaders: Record<string,string> = {}
      if (!url.startsWith('blob:')) {
        const user = getCurrentUserId(), token = getSessionToken()
        if (user) httpHeaders['x-user-id'] = user
        if (token) httpHeaders['x-cl-session'] = token
      }
      const task = pdfjs.getDocument({url,httpHeaders,isEvalSupported:false})
      destroy = () => task.destroy()
      const document = await task.promise
      if (disposed) return
      const sheet = await document.getPage(page)
      const target = canvas.current
      if (!target || disposed) return
      const size = sheet.getViewport({scale:1})
      const viewport = sheet.getViewport({scale:Math.min(2,1600/size.width,2400/size.height)})
      target.width = viewport.width
      target.height = viewport.height
      await sheet.render({canvas:target,viewport}).promise
      if (!disposed) setStatus('ready')
    }
    void render().catch(()=>{if (!disposed) setStatus('failed')})
    return () => { disposed = true; void destroy?.().catch(()=>{}) }
  },[url,page])
  return <section aria-label={title}>
    <a href={url+'#page='+page} title={title} target="_blank" rel="noreferrer">Open original PDF at page {page}</a>
    {status === 'loading' && <p role="status">Opening page {page}…</p>}
    {status === 'failed' && <p role="status">This page could not be displayed. Open the original to check the evidence.</p>}
    <div className="protocol-workbench__sheet" hidden={status!=='ready'}>
      <canvas ref={canvas} aria-label={'Original page '+page} />
    </div>
  </section>
}
