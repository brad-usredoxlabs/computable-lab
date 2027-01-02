import { z } from 'zod'
import { AuthorError } from '../cll/author.js'
import type { AppContext } from '../server.js'
import { object, token } from '../revisions/RecordRevisionService.js'
import { compare, reading } from './compare.js'

const request = z.strictObject({
  measurement: z.string().min(1),
  interval: z.string().min(1),
  row: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export async function reviewedComparison(ctx: AppContext, actor: string, payload: Record<string, unknown>) {
  const outcome = object(payload.outcome)
  const parsed = request.safeParse(outcome.referenceComparisonRequest)
  const fail = new AuthorError('Comparison unavailable or changed. Read it again and prepare a new proposal.')
  if (!parsed.success || Object.keys(outcome).length !== 1) throw fail
  const { measurement, interval, row, digest } = parsed.data
  const dependencies = new Map<string, { id: string; kind: string; write: false }>()
  const get = async (id: string) => {
    const record = await ctx.store.get(id)
    const revision = record && token(record)
    if (!record || !revision || !(await ctx.authorizationService.canAccess(actor, 'read', record))) return
    dependencies.set(id, { id, kind: String(object(record.payload).kind), write: false })
    return { recordId: id, revision, payload: record.payload }
  }
  const result = await reading(get, measurement, row)
    .then((r) => compare(get, r, interval))
    .catch(() => undefined)
  const refs = Array.isArray(payload.context_refs) ? payload.context_refs.map((r) => object(r).id) : []
  if (
    !result ||
    result.digest !== digest ||
    JSON.stringify(refs) !== JSON.stringify(result.scientific.contexts) ||
    !refs.length
  )
    throw fail
  delete outcome.referenceComparisonRequest
  outcome.referenceComparison = result
  return [...dependencies.values()]
}
