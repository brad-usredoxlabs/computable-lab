import { relativeToFirstPoint } from '../../editor/lib/serialDilutionPlan'
import type { MaterialEntry, WellComputedState } from '../../graph/lib/eventGraph'
import type { Expression } from '../../../../server/src/cll/ast'
import type { CllDesign } from '../../types/ai'
import { alphaRowLabels } from '../../types/labware'

function validDimensions(rows: number, columns: number) {
  return (
    Number.isInteger(rows) &&
    rows > 0 &&
    rows <= 32 &&
    Number.isInteger(columns) &&
    columns > 0 &&
    columns <= 48
  )
}

// References remain symbolic. Only the server's BIND answers can fill unknowns.
export function describe(design: CllDesign, proposedGrid: (label: string) => string) {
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
  const [rows, columns] = grid.split('x').map(Number)
  const points = resolve(fields.get('points'))
  return {
    values,
    field: (name: string) => resolve(fields.get(name)),
    requirements,
    grid: validDimensions(rows, columns) ? grid : '',
    count: points?.kind === 'decimal' ? Number(points.value) : undefined,
  }
}

// Viewer metadata only. Never synthesize events or measured well contents.
export function draftPlate(design: CllDesign, proposedGrid: (label: string) => string) {
  const layout = design.review?.readiness?.layout && design.review.layout
  if (!layout) return
  const { rows, columns } = layout
  if (!validDimensions(rows, columns)) return
  const resource = design.review?.resources?.[0]
  const { field } = describe(design, proposedGrid)
  const name =
    resource?.status === 'bound' ? resource.inventory.label : design.statement.name.replaceAll('_', ' ')
  const series = 'points' in layout ? layout : undefined
  const points = new Map<string, number>()
  const mixtures = new Map<string, Pick<WellComputedState, 'volume_uL' | 'materials'>>()
  const factor = field('factor')
  const final = field('finalWellVolumeUl')
  const medium = field('medium')
  const diluent = medium?.kind === 'call' && medium.name === 'material' ? medium.args[0]?.value : medium
  const source = field('source')
  const library = source?.kind === 'call' && source.name === 'column_of' ? source.args[0]?.value : undefined
  const label = library?.kind === 'call' && library.name === 'library' ? library.args[0]?.value : undefined
  const scale = factor?.kind === 'decimal' ? Number(factor.value) : NaN
  const volume = final?.kind === 'quantity' && final.unit === 'uL' ? Number(final.value) : NaN
  const canEstimate =
    design.statement.operation.name === 'serial_dilution' &&
    Number.isFinite(scale) &&
    scale > 1 &&
    Number.isFinite(volume) &&
    volume > 0
  if (series) {
    const { lanes, replicates, pointColumns } = series
    if (
      !Number.isInteger(lanes) ||
      lanes < 1 ||
      !Number.isInteger(replicates ?? 1) ||
      (replicates ?? 1) < 1 ||
      lanes * (replicates ?? 1) > rows ||
      pointColumns.length !== series.points ||
      !pointColumns.length ||
      pointColumns.length > columns ||
      new Set(pointColumns).size !== pointColumns.length ||
      pointColumns.some((c) => !Number.isInteger(c) || c < 1 || c > columns)
    )
      return
    alphaRowLabels(lanes * (replicates ?? 1)).forEach((row, i) => {
      pointColumns.forEach((col, j) => {
        points.set(row + col, j + 1)
        if (!canEstimate) return
        // Relative to the first mixture only. No stock concentration or verified cell count is implied.
        const share = relativeToFirstPoint(scale, j)
        if (share <= 0) return
        const lane = (i % lanes) + 1
        const origin = label?.kind === 'string' ? label.value : 'Starting mixture'
        const column = series.sourceColumn ? ' · Col ' + series.sourceColumn : ''
        const materials: MaterialEntry[] = [component('Lane ' + lane, share, volume, origin + column)]
        if (j > 0)
          materials.push(component(diluent?.kind === 'string' ? diluent.value : 'Diluent', 1 - share, volume))
        mixtures.set(row + col, { volume_uL: volume, materials })
      })
    })
  }
  const contents = [resource?.status === 'bound' ? 'Linked plate' : 'Draft plate', rows + ' × ' + columns]
  if (series) contents.push(series.direction === 'right_to_left' ? '← Right to left' : 'Left to right →')
  if (series)
    contents.push(
      mixtures.size ? 'Calculated relative to point 1 · Stock concentration unknown' : 'Composition pending',
    )
  return {
    rows,
    columns,
    name,
    reference: { contents, wells: new Set(points.keys()), inspection: { points, mixtures } },
  }
}

// A design has no event history. Preserve very small shares when the normal
// volume formatter would round them to zero.
function component(materialRef: string, share: number, total: number, source?: string): MaterialEntry {
  const fractionOfMixture = Number((100 * share).toPrecision(8)) + '%'
  const volume = total * share
  const role = [volume >= 0.00005 && fractionOfMixture, source].filter(Boolean).join(' · ')
  return {
    materialRef,
    role,
    sourceEventId: '',
    concentrationUnknown: true,
    ...(volume < 0.00005
      ? { volume_uL: total, volumeIsCarrier: true, fractionOfMixture }
      : { volume_uL: volume }),
  }
}
