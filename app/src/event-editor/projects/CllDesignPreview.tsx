import type { DraftSeries } from '../../../../server/src/cll/resolve'
import type { Expression } from '../../../../server/src/cll/ast'
import type { CllDesign } from '../../types/ai'
import { alphaRowLabels } from '../../types/labware'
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

// References remain symbolic. Only the server's BIND answers can fill unknowns.
function describe(design: CllDesign) {
  const { statement: s } = design
  const answers = new Map(design.bindings?.map((b) => [b.slot, b.value]))
  const resources = design.review?.resources ?? []
  const used = new Set<string>()
  function resolve(e?: Expression): Expression | undefined {
    if (e?.kind === 'group') return resolve(e.value)
    if (e?.kind !== 'unknown') return e
    used.add(e.value)
    return answers.get(e.value) ?? e
  }
  function show(e: Expression): string {
    switch (e.kind) {
      case 'unknown': {
        const resource = resources.find((r) => r.slot === e.value)
        if (resource)
          return resource.status === 'bound' ? resource.inventory.recordId : resource.format + ' destination'
        const answer = resolve(e)
        return answer && answer !== e ? show(answer) : '?' + e.value
      }
      case 'call':
        return (
          e.name + '(' + e.args.map((a) => (a.name ? a.name + ' = ' : '') + show(a.value)).join(', ') + ')'
        )
      case 'field':
        return show(e.object) + '.' + e.name
      case 'binary':
        return show(e.left) + ' ' + e.operator + ' ' + show(e.right)
      case 'group':
        return '(' + show(e.value) + ')'
      case 'unary':
        return e.operator + ' ' + show(e.operand)
      case 'quantity':
        return e.value + ' ' + e.unit
      case 'string':
        return JSON.stringify(e.value)
      case 'reference':
        return '@' + (e.form === 'alias' ? e.value : JSON.stringify(e.value))
      default:
        return String(e.value)
    }
  }
  const fields = new Map<string, Expression>()
  if (s.from) fields.set('source', s.from)
  if (s.on) fields.set('target', s.on)
  for (const [i, a] of [...(s.operation.args ?? []), ...(s.options ?? [])].entries())
    fields.set(a.name ?? 'Argument ' + (i + 1), a.value)
  const values = new Map([...fields].map(([k, v]) => [k, show(v)]))
  const requirements = s.requirements?.map(
    (r) =>
      (r.each ? 'Each ' + r.each.name + ' in ' + show(r.each.collection) + ' · ' : '') +
      show(r.predicate) +
      (r.at ? ' at ' + show(r.at) : ''),
  )
  // Omitted arguments (e.g. replicates) can also receive a direct binding.
  for (const [key, value] of answers)
    if (value && !used.has(key) && !fields.has(key)) {
      fields.set(key, value)
      values.set(key, show(value))
    }
  for (const d of design.review?.derivations ?? []) values.delete(d.field)
  for (const r of resources) values.delete(r.field)
  const target = resolve(fields.get('target') ?? fields.get('labware'))
  const format =
    resolve(fields.get('targetFormat')) ??
    (target?.kind === 'call' && target.name === 'labware' ? resolve(target.args[0]?.value) : target)
  const plate = resources[0]
  const grid = plate
    ? plate.grid
      ? plate.grid.rows + 'x' + plate.grid.columns
      : ''
    : format?.kind === 'string'
      ? proposedGrid(format.value)
      : ''
  const points = resolve(fields.get('points'))
  return { values, requirements, grid, count: points?.kind === 'decimal' ? Number(points.value) : undefined }
}

function TargetGrid({ grid, layout }: { grid: string; layout?: DraftSeries }) {
  const occupiedRows = layout ? layout.lanes * (layout.replicates ?? 1) : 0
  const [rows, columns] = grid.split('x').map(Number)
  if (!(rows > 0 && rows <= 32 && columns > 0 && columns <= 48))
    return <p className="cll-pending">Target geometry unknown</p>
  return (
    <figure>
      <figcaption>
        {layout ? (
          <>
            <strong>
              {rows} × {columns} draft ·{' '}
              {layout.direction === 'left_to_right' ? 'Left to right →' : '← Right to left'}
            </strong>
            <br />
            {layout.sourceColumn && <>Source column {layout.sourceColumn} · </>}
            {layout.lanes === 1 ? 'One illustrative lane' : layout.lanes + ' illustrative source lanes'}
            {' · '}
            {layout.replicates === null ? 'Replicates undecided' : 'Replicates ' + layout.replicates}
            <br />
            Numbers show point order. Empty positions are unassigned.
          </>
        ) : (
          <>
            {rows} × {columns} suggested by plate format or target label · No wells assigned
          </>
        )}
      </figcaption>
      <div
        className="cll-grid"
        role="img"
        aria-label={
          rows +
          ' by ' +
          columns +
          (layout ? ' draft with ' + layout.points + ' points per lane' : ' empty positions')
        }
        style={{
          gridTemplateColumns: 'repeat(' + (columns + 1) + ', minmax(1.35rem, 1fr))',
          maxWidth: (columns + 1) * 2.6 + 'rem',
        }}
      >
        <span />
        {Array.from({ length: columns }, (_, i) => (
          <span key={i}>{i + 1}</span>
        ))}
        {alphaRowLabels(rows).map((row, rowIndex) => (
          <div key={row} style={{ display: 'contents' }}>
            <span>{row}</span>
            {Array.from({ length: columns }, (_, i) => {
              const point = layout && rowIndex < occupiedRows ? layout.pointColumns.indexOf(i + 1) + 1 : 0
              return point ? (
                <i key={i} className="cll-point" title={row + (i + 1) + ' · Point ' + point}>
                  {point}
                </i>
              ) : (
                <i key={i} />
              )
            })}
          </div>
        ))}
      </div>
    </figure>
  )
}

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

export function CllDesignPreview({ design }: { design: CllDesign }) {
  const { values, requirements, grid, count } = describe(design)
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
      <CompilerChecks design={design} />
      {layout && (
        <TargetGrid grid={layout.rows + 'x' + layout.columns} {...('points' in layout ? { layout } : {})} />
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
        <TargetGrid grid={grid} />
      )}
    </section>
  )
}
