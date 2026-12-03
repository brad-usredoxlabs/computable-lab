import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
/** A read-only overlay; the parent editor stays mounted and keeps its focus. */
export function QueryDialog({ title, onClose, children, closeLabel = 'Close' }: { title: string; onClose: () => void; children: ReactNode; closeLabel?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { const previous = document.activeElement as HTMLElement | null, element = dialog.current!; if (element.showModal) element.showModal(); else element.setAttribute('open', ''); element.querySelector<HTMLElement>('button')?.focus(); return () => { element.close?.(); if (previous?.isConnected) previous.focus() } }, [])
  return createPortal(<dialog ref={dialog} className="query-dialog" aria-label={title} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose() }}>
    <header>
      <h2>{title}</h2>
      <button type="button" onClick={onClose}>{closeLabel}</button>
    </header>
    <div className="query-dialog__body">{children}</div>
  </dialog>, document.body)
}
