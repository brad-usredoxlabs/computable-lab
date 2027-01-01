const extensionOrigin = 'chrome-extension://acnjkjaflobagoibdemdljgcmagckkaj'
export type CaptureItem = {
  acquisition?: 'browser-print'
  source: string
  file?: File
  doi?: string
  link?: string
  supplement?: boolean
}
export type Capture = { items: CaptureItem[]; trip?: { batch: string; item: string } }

// The extension opens an ordinary CL tab. A one-use handshake transfers File
// objects directly without a clipboard, external upload service or lab token.
export function receiveCapture(accept: (data: Capture) => void) {
  const nonce = location.hash.match(/^#capture=([a-f0-9-]{36})$/)?.[1]
  const sender = window.opener
  if (!nonce || !sender) return
  function receive(event: MessageEvent) {
    if (
      event.origin !== extensionOrigin ||
      event.source !== sender ||
      event.data?.type !== 'cl-capture' ||
      event.data.nonce !== nonce
    )
      return
    const { items, trip } = event.data as Capture
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      items.some(
        (i) =>
          typeof i?.source !== 'string' ||
          !/^https?:\/\//.test(i.source) ||
          !(i.file instanceof File || i.link || i.doi),
      )
    )
      return
    window.removeEventListener('message', receive)
    history.replaceState(history.state, '', location.pathname + location.search)
    sender.postMessage({ type: 'cl-received', nonce }, extensionOrigin)
    accept({ items, ...(trip ? { trip } : {}) })
  }
  window.addEventListener('message', receive)
  sender.postMessage({ type: 'cl-ready', nonce }, extensionOrigin)
  return () => window.removeEventListener('message', receive)
}
