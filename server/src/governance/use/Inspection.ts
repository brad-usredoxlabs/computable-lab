import { rules } from './Classes.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { FastifyRequest } from 'fastify'
import { object } from '../../revisions/RecordRevisionService.js'
import { compileSource, useSchema, catalog } from './Compiler.js'
import type { Reliance } from './Reliance.js'
import { source, publicFields, visible, missing, audience } from './Sources.js'
import { problem } from '../PolicyBook.js'

export const requestScope = new AsyncLocalStorage<FastifyRequest>()
export async function actorFor(service: Reliance, req?: FastifyRequest) {
  const token = req?.headers['x-cl-session']
  const id = typeof token === 'string' && token && (await service.ctx.sessionStore.resolve(token))
  const account = id && object((await service.ctx.store.get(id))?.payload)
  if (!id || !account || account.kind !== 'user' || account.status !== 'active')
    throw problem('Sign in to inspect library use.', 401)
  return id
}
export async function inspect(service: Reliance, code: string, req?: FastifyRequest, model = false) {
  const s = service.journal.read()
  const local =
    req?.headers['x-cl-session'] && (await actorFor(service, req))
      ? Object.fromEntries(
          rules(s)
            .filter((r) => r.status === 'active')
            .map((r) => [r.name, r.documentType + ' / ' + r.field + ' requires independent review']),
        )
      : {}
  const parsed = compileSource(code, local)
  if (!parsed.operation) return parsed
  const actor = await actorFor(service, req)
  const { slots, operation } = parsed
  if (operation === 'propose_governance_class')
    return {
      operation,
      requirements: [
        'A class definition and positive and negative examples',
        'Independent QA review',
        'Reviewed implementation before installation',
      ],
      classes: catalog.classes,
    }
  if (!slots.source) return { operation, questions: [{ slot: 'source', text: 'Which document?' }] }
  const doc = await source(service.ctx, s, actor, slots.source)
  if (model && !doc.model) missing()
  if (operation === 'assess_discovery')
    return { operation, source: publicFields(doc), custodian: doc.custodian === actor, modelProcessing: doc.model }
  if (operation === 'associate_source') {
    const result = useSchema.safeParse(slots)
    if (!result.success)
      return {
        operation,
        questions: result.error.issues.map((i) => ({ slot: i.path.join('.'), text: i.message })),
      }
    const plan = await service.compile(s, actor, result.data)
    return { ...parsed, plan }
  }
  if (doc.native || actor !== doc.custodian) missing()
  if (operation === 'share_resource') {
    const target = audience.parse(slots.audience)
    return {
      operation,
      from: doc.audience,
      to: target,
      requirements:
        target === 'private'
          ? ['Confirm restriction']
          : ['Restrict to custodian during review', 'Distribution evidence', 'Independent steward signature'],
    }
  }
  const next = slots.destination
  if (
    !next ||
    !(await visible(service.ctx, next, doc)) ||
    object((await service.ctx.store.get(next))?.payload).status !== 'active'
  )
    missing()
  return {
    operation,
    to: next,
    requirements: ['Custodian signature', 'Recipient must already have access'],
    attribution: 'Original contributor retained',
  }
}
