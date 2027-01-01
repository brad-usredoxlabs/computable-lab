import { useEffect, useRef, type ReactNode } from 'react'
import './WorkspaceControlsMenu.css'

/** Manual workspace controls are available on demand without a toolbar row. */
export function WorkspaceControlsMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const dismiss = (event: PointerEvent | KeyboardEvent) => {
      if (!ref.current?.open) return
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !ref.current.contains(event.target as Node)) ref.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', dismiss)
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', dismiss) }
  }, [])
  return <details ref={ref} className="workspace-controls">
    <summary>{label}</summary>
    <div className="workspace-controls__content">{children}</div>
  </details>
}
