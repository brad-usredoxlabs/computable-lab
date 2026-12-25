import type { ReactNode } from 'react'
export type Passage = { page: number; quote: string; section?: string }
export type Evidence = Record<string, Passage>
export function ProcedureList<T extends { stepId: string }>({
  steps,
  evidence = {},
  render,
  attached = false,
  focused,
}: {
  steps: T[]
  evidence?: Evidence | undefined
  render: (step: T, index: number) => ReactNode
  attached?: boolean
  focused?: string | undefined
}) {
  const row = (step: T, i: number) => {
    const passage = evidence[step.stepId]
    return (
      <li
        key={step.stepId}
        className={'protocol-nav__item' + (focused === step.stepId ? ' protocol-nav__item--active' : '')}
      >
        {render(step, i)}
        {attached && passage && focused === step.stepId && (
          <blockquote className="protocol-nav__passage">
            {passage.quote}<small>Page {passage.page}</small>
          </blockquote>
        )}
        {!attached && passage && (
          <details className="step-source">
            <summary aria-label={'Source for step ' + (i + 1)}>Source · p. {passage.page}</summary>
            <blockquote>{passage.quote}</blockquote>
          </details>
        )}
      </li>
    )
  }
  const groups: Array<{ section: string; items: T[] }> = []
  for (const step of steps) {
    const section = evidence[step.stepId]?.section ?? ''
    if (groups.at(-1)?.section !== section) groups.push({ section, items: [] })
    groups.at(-1)!.items.push(step)
  }
  const list = (items: T[]) => (
    <ol
      className={attached ? 'protocol-nav__list' : undefined}
      data-testid={attached ? 'protocol-nav-list' : undefined}
    >
      {items.map(row)}
    </ol>
  )
  return (
    <>
      {groups.map(({ section, items }, index) =>
        section && index > 0 ? (
          <details key={index} open={items.some(step => step.stepId === focused) || undefined}>
            <summary>
              {section} ({items.length})
            </summary>
            {list(items)}
          </details>
        ) : (
          <div key={index}>
            {section && (groups.length > 1 || !attached) && <strong>{section}</strong>}
            {list(items)}
          </div>
        ),
      )}
    </>
  )
}
