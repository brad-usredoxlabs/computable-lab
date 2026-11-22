/**
 * GcJourneyRail — where am I, what does this board do, have I progressed?
 *
 * A horizontal milestone timeline for the GC standard journey. Every milestone
 * is derived from RECORDED state (attachment exists, integration status, named
 * peaks, saved review) — never from a local step counter, so a reload always
 * reports the truth. The current board states, in one line, what happens here
 * and what finishes it.
 */
import './GcJourneyRail.css'

export type JourneyStatus = 'done' | 'current' | 'attention' | 'upcoming'

export interface JourneyMilestone {
  id: string
  label: string
  /** What happens on this board, and what completes it. */
  blurb: string
  status: JourneyStatus
  /** A short factual detail (record id, count, run status) — optional. */
  detail?: string
}

export function GcJourneyRail({ milestones }: { milestones: JourneyMilestone[] }) {
  const current = milestones.find((milestone) => milestone.status === 'current')
    ?? milestones.find((milestone) => milestone.status === 'attention')
    ?? milestones[milestones.length - 1]

  return (
    <nav className="gc-journey" aria-label="GC standard journey">
      <ol className="gc-journey__list">
        {milestones.map((milestone, index) => (
          <li
            key={milestone.id}
            className={`gc-journey__step gc-journey__step--${milestone.status}`}
            aria-current={milestone.status === 'current' ? 'step' : undefined}
            data-testid={`gc-journey-${milestone.id}`}
            data-status={milestone.status}
          >
            <span className="gc-journey__marker" aria-hidden="true">
              {milestone.status === 'done' ? '✓' : milestone.status === 'attention' ? '!' : index + 1}
            </span>
            <span className="gc-journey__body">
              <span className="gc-journey__label">{milestone.label}</span>
              {milestone.detail ? <span className="gc-journey__detail">{milestone.detail}</span> : null}
            </span>
            {index < milestones.length - 1 ? <span className="gc-journey__connector" aria-hidden="true" /> : null}
          </li>
        ))}
      </ol>
      {current ? (
        <p className="gc-journey__here" data-testid="gc-journey-here">
          <strong>{current.status === 'attention' ? 'Needs attention' : current.status === 'done' ? 'Finished' : 'You are here'}: {current.label}.</strong>{' '}
          {current.status === 'attention'
            ? current.detail ?? current.blurb
            : current.blurb}
        </p>
      ) : null}
    </nav>
  )
}
