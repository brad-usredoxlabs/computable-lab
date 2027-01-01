import type { ReactNode } from 'react'

interface ResultsModeViewProps {
  deck: ReactNode
  panes: ReactNode
  drawer?: ReactNode
  badges?: string[]
  /** Controls Plan 2 (M3): per-observable control verdicts section. */
  controlVerdicts?: ReactNode
}

export function ResultsModeView({
  deck,
  panes,
  drawer,
  controlVerdicts,
}: ResultsModeViewProps) {
  return (
    <div className="results-mode-view">
      {deck}
      {controlVerdicts}
      {panes}
      {drawer}

      <style>{`
        .results-mode-view {
          display: flex;
          flex-direction: column;
          gap: 1rem;
        }
      `}</style>
    </div>
  )
}
