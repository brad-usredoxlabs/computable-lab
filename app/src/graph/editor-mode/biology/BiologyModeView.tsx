import type { ReactNode } from 'react'

interface BiologyModeViewProps {
  deck: ReactNode
  panes: ReactNode
  drawer?: ReactNode
  badges?: string[]
  selectedWellCount?: number
  activeContextName?: string | null
  onAssignBiology?: () => void
  onGroupWells?: () => void
  onExpectedBiology?: () => void
  /** One-click “Mark as Control” fast path, rendered when wells are selected. */
  markAsControl?: ReactNode
}

export function BiologyModeView({
  deck,
  panes,
  drawer,
  badges,
  selectedWellCount = 0,
  markAsControl,
}: BiologyModeViewProps) {
  return (
    <div className="biology-mode-view">
      {deck}
      {markAsControl || selectedWellCount > 0 || (badges?.length ?? 0) > 0 ? (
        <div className="biology-mode-view__toolbar" data-testid="biology-mode-toolbar">
          {selectedWellCount > 0 ? (
            <span className="biology-mode-view__count" data-testid="biology-selected-count">
              {selectedWellCount} well{selectedWellCount === 1 ? '' : 's'} selected
            </span>
          ) : null}
          {markAsControl}
          {badges?.map((badge) => (
            <span key={badge} className="biology-mode-view__badge">{badge}</span>
          ))}
        </div>
      ) : null}
      {panes}
      {drawer}
      <style>{`
        .biology-mode-view {
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }
        .biology-mode-view__toolbar {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          flex-wrap: wrap;
        }
        .biology-mode-view__count {
          font-size: 0.75rem;
          font-weight: 600;
          color: #495057;
          background: #e9ecef;
          border-radius: 9999px;
          padding: 0.2rem 0.6rem;
        }
        .biology-mode-view__badge {
          font-size: 0.7rem;
          color: #868e96;
          background: #f8f9fa;
          border: 1px solid #e9ecef;
          border-radius: 9999px;
          padding: 0.15rem 0.55rem;
        }
      `}</style>
    </div>
  )
}
