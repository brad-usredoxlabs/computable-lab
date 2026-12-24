import type { CllDesign } from '../../types/ai'
import { describe } from './cllPlate'
import { proposedGrid } from './DraftLayout'
import './CllDesignPreview.css'

const label = (key: string) =>
  key === 'finalWellVolumeUl'
    ? 'Final well volume (µL)'
    : key === 'targetFormat'
      ? 'Destination plate format'
      : key === 'volumeUl'
        ? 'Volume (µL)'
        : key.replaceAll('_', ' ')

function Series({ count, direction }: { count?: number; direction?: string }) {
  const valid = count && Number.isSafeInteger(count) && count > 0
  const reverse = direction === 'right_to_left'
  const horizontal = reverse || direction === 'left_to_right'
  return (
    <figure>
      <figcaption>
        Requested series ·{' '}
        {horizontal ? (reverse ? '← Right to left' : 'Left to right →') : 'Relative order only'} · No well
        coordinates
      </figcaption>
      {valid ? (
        <div className="cll-series" role="img" aria-label={count + ' relative points'}>
          {Array.from({ length: Math.min(count, 24) }, (_, i) => {
            const index = reverse ? Math.min(count, 24) - 1 - i : i
            const n = count > 24 && index === 23 ? count : index + 1
            return <span key={i}>{count > 24 && index === 22 ? '…' : n}</span>
          })}
        </div>
      ) : (
        <p className="cll-pending">Point count pending</p>
      )}
    </figure>
  )
}

export function CompilerChecks({ design }: { design: CllDesign }) {
  const { readiness, stageBlockers } = design.review ?? {}
  const checks = design.diagnostics.filter(
    (d) =>
      (d.code !== 'CLL_DECISION' && d.code !== 'CLL_PRECONDITION') ||
      !design.decisions.some((decision) => decision.field === d.slot),
  )
  return (
    <>
      {readiness?.layout !== undefined &&
        (design.review?.layoutProjection || design.statement.operation.name === 'serial_dilution') && (
          <div aria-label="Compilation stages">
            <strong>Layout {readiness.layout ? 'ready' : 'pending'}</strong>
            {!readiness.layout && <p>{stageBlockers?.layout.join(' ')}</p>}
            {(['simulation', 'execution'] as const).map((stage) => {
              const title = stage === 'simulation' ? 'Simulation' : 'Execution'
              const reasons = stageBlockers?.[stage] ?? []
              return readiness[stage] ? (
                <div key={stage}>{title} ready</div>
              ) : (
                <details key={stage}>
                  <summary>
                    {title} blocked ({reasons.length})
                  </summary>
                  <ul>
                    {reasons.map((reason, i) => (
                      <li key={i}>{label(reason)}</li>
                    ))}
                  </ul>
                </details>
              )
            })}
          </div>
        )}
      {design.review?.resources?.map((r) => (
        <p key={r.id}>
          <strong>{r.status === 'hypothetical' ? 'Hypothetical destination' : 'Linked destination'}</strong> ·{' '}
          {r.format}
          {r.status === 'bound' ? (
            <>
              {' '}
              · {r.inventory.label} ({r.inventory.recordId}) · No reservation made
            </>
          ) : (
            ' · No physical plate assigned'
          )}
        </p>
      ))}
      {design.review?.derivations?.map((d) => (
        <p key={d.field}>
          <strong>{d.field === 'volumeUl' ? 'Calculated transfer volume' : label(d.field)}</strong>
          {' · '}
          {d.formula} = {d.result.display} {d.unit === 'uL' ? 'µL' : d.unit}
          <br />
          Final well volume is the amount remaining after the onward transfer.
        </p>
      ))}
      {!!design.decisions.length && (
        <p>
          <strong>Open in chat</strong> · {design.decisions.map((d) => label(d.field)).join(', ')}
        </p>
      )}
      {!!checks.length && (
        <details>
          <summary>Compiler limitations and evidence checks ({checks.length})</summary>
          <ul>
            {checks.map((d, i) => (
              <li key={i}>
                {d.slot} · {d.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

export function CllDesignPreview({ design, children }: { design: CllDesign; children?: React.ReactNode }) {
  const { values, requirements, grid, count } = describe(design, proposedGrid)
  const { name, operation } = design.statement
  const layout = design.review?.readiness?.layout && design.review.layout
  const serial = design.review?.layoutProjection === 'series' || operation.name === 'serial_dilution'
  return (
    <section aria-label="Draft design layout" className="cll-layout">
      <header>
        <small>{label(operation.name)} · Draft</small>
        <h2>{name}</h2>
        Requested layout only. No records, placements or events created.
      </header>
      {children}
      <CompilerChecks design={design} />
      {layout && (
        <p>
          {layout.rows} × {layout.columns} draft ·{' '}
          {'points' in layout
            ? layout.points +
              ' points · ' +
              layout.lanes +
              ' illustrative lanes · ' +
              (layout.replicates === null ? 'Replicates undecided' : 'Replicates ' + layout.replicates)
            : 'No wells assigned'}
        </p>
      )}
      {serial && !layout && <Series count={count} direction={values.get('direction')} />}
      <dl>
        {[...values].map(([key, value]) => (
          <div key={key}>
            <dt>{label(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {requirements?.map((r, i) => (
        <p key={i}>
          <strong>Required state</strong> · {r}
        </p>
      ))}
      {!layout && (serial || grid || values.has('target') || values.has('labware')) && (
        <p className="cll-pending">
          {grid
            ? grid.replace('x', ' × ') + ' suggested by plate format or target label · No wells assigned'
            : 'Target geometry unknown'}
        </p>
      )}
    </section>
  )
}
