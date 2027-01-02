import { object, contentHash } from '../revisions/RecordRevisionService.js'
import { installedBundles } from '../compiler/bundles.js'
import { catalogHash, policy, requirements } from '../governance/use/Compiler.js'
import { ProjectionError } from '../cll/liveTables.js'
import { knowledgeDependencyIds } from '../security/knowledgeDependencies.js'

export type Source = { recordId: string; revision: string; payload: unknown }
export type Lookup = (id: string) => Promise<Source | undefined>
const list = (v: unknown) => (Array.isArray(v) ? v.map(object) : [])
const unavailable = () => new ProjectionError('No readable current comparison for this selection.')
const current = (p: Record<string, unknown>) =>
  !['retracted', 'withdrawn', 'superseded', 'archived'].includes(String(p.status))
export async function reading(get: Lookup, id: string, row?: number) {
  const source = await get(id)
  const p = object(source?.payload)
  if (!source || p.kind !== 'measurement' || !current(p)) throw unavailable()
  const data = list(p.data)
  if (row === undefined && data.length !== 1) throw new ProjectionError('Specify one ROW starting at 1.')
  const number = row ?? 1
  const value = data[number - 1]
  if (!Number.isSafeInteger(number) || !value || !Number.isFinite(value.value) || value.qualifier)
    throw new ProjectionError('Select an exact numeric reading.')
  if (!value.unit) throw new ProjectionError('Reading needs a unit.')
  const context = object(value.comparisonContext)
  const definitionId = object(context.definition).id
  if (typeof definitionId !== 'string') throw new ProjectionError('Reading needs a comparison definition.')
  const definition = await get(definitionId)
  const d = object(definition?.payload)
  if (!definition || d.kind !== 'measurement-definition' || !current(d)) throw unavailable()
  if (d.aggregationLevel !== 'individual')
    throw new ProjectionError('Select an individual observation, not a group summary.')
  return { source, number, value, context, definition }
}
export async function compare(
  get: Lookup,
  r: Awaited<ReturnType<typeof reading>>,
  id: string,
  criterion = false,
) {
  const assertion = await get(id)
  const p = object(assertion?.payload)
  const interval = object(object(p.outcome).referenceInterval)
  const conditions = object(interval.conditions)
  if (
    !assertion ||
    p.kind !== 'assertion' ||
    !current(p) ||
    object(conditions.definition).id !== r.definition.recordId
  )
    return
  const sources = new Map([r.source, r.definition, assertion].map((s) => [s.recordId, s]))
  async function include(id: unknown, kind?: unknown) {
    if (typeof id !== 'string') return
    const s = await get(id)
    const body = object(s?.payload)
    if (!s || !current(body) || (kind && body.kind !== kind)) return
    sources.set(id, s)
    return body
  }
  for (const key of knowledgeDependencyIds(r.definition.payload)) if (!(await include(key))) return
  if (p.claim_ref && !(await include(object(p.claim_ref).id, 'claim'))) return
  const contexts = list(p.context_refs)
  for (const c of contexts) if (!(await include(c.id, 'context'))) return
  const evidence = []
  for (const e of list(p.evidence_refs)) {
    const body = await include(e.id, 'evidence')
    if (!body) return
    const links = list(body.sources)
    for (const link of links) {
      const ref = object(link.ref)
      if (!(await include(ref.id, ref.type))) return
    }
    evidence.push({
      id: e.id,
      assessment: body.assessment ?? 'unknown',
      qualityNotesAvailable: !!body.quality,
      sources: links.map((link) => object(link.ref).id),
      backs:
        list(body.supports).some((x) => x.id === id) &&
        links.some((x) => x.type === 'result') &&
        links.some((x) => x.type === 'context' && contexts.some((c) => c.id === object(x.ref).id)),
      refutes: list(body.refutes).some((x) => x.id === id),
    })
  }
  const inputs = {
    reading: r.value.value,
    unit: r.value.unit,
    range_unit: interval.unit,
    lower: interval.lower,
    upper: interval.upper,
    include_lower: interval.includeLower,
    include_upper: interval.includeUpper,
  }
  const operation = 'bundle_reference_comparison'
  const result = object(await installedBundles().request({ operation, inputs }))
  if (!result.output)
    throw new ProjectionError('Check interval order, endpoint rules and concentration units.')
  const warnings: string[] = []
  let incompatible = false
  for (const key of ['population', 'method', 'instrument']) {
    if (!conditions[key] || !r.context[key]) warnings.push(key + ' unknown')
    else if (conditions[key] !== r.context[key]) {
      incompatible = true
      warnings.push(key + ' mismatch (' + r.context[key] + ' vs ' + conditions[key] + ')')
    }
  }
  if (!contexts.length || !evidence.some((e) => e.assessment === 'supports' && e.backs))
    warnings.push('Missing scoped support')
  if (evidence.some((e) => e.refutes || e.assessment !== 'supports'))
    warnings.push('Mixed or adverse evidence')
  const field = criterion ? 'acceptance_criterion' : 'citation'
  const inspection = requirements(
    {
      source: id,
      destination: r.source.recordId,
      destination_field: field,
      purpose: policy.fields[field]!,
      passage: String(interval.locator),
    },
    {
      controlled: false,
      effective: false,
      signed: false,
      scope: 'exploratory comparison',
      issues: criterion ? ['No controlled destination selected.'] : [],
    },
  )
  const { purpose } = inspection
  const pins = [...sources.values()].map(({ recordId, revision }) => ({ recordId, revision }))
  const report = {
    measurement: r.source.recordId,
    row: r.number,
    well: r.value.well ?? null,
    channel: r.value.channelId ?? null,
    timeMin: r.value.timeMin ?? null,
    timepoint: object(r.source.payload).timepoint ?? null,
    metric: r.value.metric ?? null,
    interval: id,
    assertedBy: p.createdBy ?? null,
    origin: interval.origin,
    locator: interval.locator,
    inputs,
    operation,
    revision: result.revision,
    output: result.output,
    scientific: {
      applicability: incompatible ? 'incompatible' : warnings.length ? 'uncertain' : 'matched conditions',
      warnings,
      evidence,
      conditions,
      observed: r.context,
      contexts: contexts.map((c) => c.id),
      limit: 'Only linked evidence checked. Source quality unverified. No statistical significance inferred.',
    },
    control: {
      purpose,
      policy: catalogHash,
      decision: inspection.obligation,
      authority: inspection.authority,
      issues: inspection.issues,
      obligation: policy.purposes[purpose]!.obligation,
      authorized: false,
      limits: criterion
        ? 'Independent review required. Destination, validation and signatures unverified.'
        : 'Exploration only.',
    },
    stewardship: { audience: 'Current reader only', redistribution: false },
    pins,
  }
  return { ...report, digest: contentHash(report) }
}
