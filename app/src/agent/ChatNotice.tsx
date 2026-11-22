import { useState, type ReactNode } from 'react'
import './ChatNotice.css'

/** Hiding a notice changes presentation only; the review/error state stays owned
 * by its controller. Parents key notices by their message and originating turn. */
export function ChatNotice({ children, actions, onDismiss, className = '', role = 'alert', 'data-testid': testId }: {
  children: ReactNode
  actions?: ReactNode
  onDismiss?: () => void
  className?: string
  role?: 'alert' | 'status'
  'data-testid'?: string
}) {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed) return null
  return <div className={`chat-notice ${className}`} role={role} data-testid={testId}>
    <div className="chat-notice__message">{children}</div>
    <div className="chat-notice__actions">
      {actions}
      <button type="button" aria-label="Dismiss notification" onClick={() => { setDismissed(true); onDismiss?.() }}>Dismiss</button>
    </div>
  </div>
}
