import { plot } from './plot.js'
import type { ReadView } from '../security/SourceReadService.js'
import { retrievalPolicy } from '../security/SourceReadService.js'
import { readPins, ProjectionError } from '../cll/liveTables.js'
import { reading, compare, type Source } from './compare.js'

export async function comparisons(
  view: ReadView,
  id: string,
  row: number | undefined,
  against: string | undefined,
  criterion: boolean | undefined,
  limit: number,
  pin: (pins: { recordId: string; revision: string }[]) => Promise<void>,
) {
  const cache = new Map<string, Source>()
  async function load(keys: string[]) {
    const missing = keys.filter((k) => view.ids.has(k) && !cache.has(k))
    if (missing.length + cache.size > retrievalPolicy.query.maxRecordReads)
      throw new ProjectionError('Specify one reference assertion with AGAINST.')
    for (const source of await readPins(view, missing)) cache.set(source.recordId, source)
  }
  async function get(key: string) {
    if (!cache.has(key)) await load([key])
    return cache.get(key)
  }
  const observation = await reading(get, id, row)
  const keys = against
    ? [against]
    : [...view.ids].filter((key) => view.entries.get(key)?.kind === 'assertion')
  await load(keys)
  const rows = []
  for (const key of keys) {
    const result = await compare(get, observation, key, criterion)
    if (!result) continue
    if (rows.length === limit) return { rows, partial: true }
    await pin(result.pins)
    rows.push({ ...result, rangePlot: plot(result), proposal: proposal(result) })
  }
  if (!rows.length) throw new ProjectionError('No readable current comparison for this selection.')
  return { rows, hint: 'Each interval stands alone. No combined verdict or release authorization.' }
}

export function proposal(r: NonNullable<Awaited<ReturnType<typeof compare>>>) {
  const {
    measurement,
    interval,
    row,
    digest,
    scientific: { contexts },
  } = r
  if (!contexts.length || r.control.purpose !== 'background') return
  const fields = [
    contexts.length === 1 ? 'single_context' : 'series',
    JSON.stringify(contexts.map((id) => ({ kind: 'record', type: 'context', id }))),
    JSON.stringify({ referenceComparisonRequest: { measurement, interval, row, digest } }),
  ]
  return (
    'INSERT INTO assertion(scope,context_refs,outcome) VALUES (' +
    fields.map((v) => JSON.stringify(v)).join(',') +
    ');'
  )
}
