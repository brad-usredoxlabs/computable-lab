import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppContext } from '../../server.js'
import { contentHash, object } from '../../revisions/RecordRevisionService.js'
import { projectLibrary } from '../../library/catalog.js'
import { types } from '../../library/registry.js'
import { problem } from '../PolicyBook.js'
import type { Publication, Snapshot } from './Journal.js'
import type { AccessAction } from '../../security/AccessControlService.js'

export const id = z.string().trim().min(1).max(200)
export const audience = z.enum(['private', 'project', 'lab'])
export const acquisition = z.strictObject({
  title: id,
  documentType: id,
  identifier: z.string().trim().max(512).default(''),
  originNote: z.string().trim().min(1).max(2000),
  text: z.string().trim().min(1).max(600000),
  rights: z.string().trim().max(2000).default(''),
  requested: audience.default('lab'),
  project: z.string().max(200).default(''),
})
export type Source = Publication & { native?: true; effective?: boolean }
export function missing(): never {
  throw problem('Source or destination unavailable.', 404)
}
export async function readable(ctx: AppContext, actor: string, key: string, action: AccessAction = 'read') {
  const record = await ctx.store.get(key)
  if (
    !record ||
    !(await ctx.authorizationService.resolveEffectivePolicy(record)) ||
    !(await ctx.authorizationService.canAccess(actor, action, record))
  )
    return null
  return record
}
export async function projectAccess(ctx: AppContext, actor: string, key: string) {
  const project = key && (await readable(ctx, actor, key))
  return !!project && object(project.payload).kind === 'study'
}
export async function visible(ctx: AppContext, actor: string, p: Publication) {
  return (
    p.custodian === actor ||
    p.audience === 'lab' ||
    (p.audience === 'project' && (await projectAccess(ctx, actor, p.project)))
  )
}
export function makePublication(actor: string, data: z.infer<typeof acquisition> & { pdf?: string }, s: Snapshot) {
  if (!types.has(data.documentType)) throw problem('Unknown document type.', 422)
  const revision = contentHash([data.identifier, data.title, data.documentType, data.text, data.pdf])
  // Reuse only a currently distributed edition, never disclose restricted duplicates.
  const existing = [...s.publications.values()].find(
    (p) => p.revision === revision && !p.withdrawn && (p.custodian === actor || p.audience === 'lab'),
  )
  if (existing) return { existing: existing.id }
  const value: Publication = {
    ...data,
    id: 'LIB-' + randomUUID(),
    revision,
    creator: actor,
    custodian: actor,
    audience: 'private',
    model: false,
    withdrawn: false,
    requested: data.rights ? data.requested : 'private',
  }
  return { value }
}
export async function source(ctx: AppContext, s: Snapshot, actor: string, key: string): Promise<Source> {
  const p = s.publications.get(key)
  if (p) {
    if (!(await visible(ctx, actor, p))) missing()
    return p
  }
  const record = await readable(ctx, actor, key)
  const payload = object(record?.payload)
  if (
    !record ||
    !['controlled-document', 'library-document', 'vendor-pdf', 'paper-source-review'].includes(
      String(payload.kind),
    ) ||
    payload.sourceRef
  )
    missing()
  if (payload.kind === 'paper-source-review' && payload.ownerUserId !== actor) missing()
  const text = String(
    payload.text ??
      payload.body ??
      object(payload.extraction).text_excerpt ??
      (Array.isArray(payload.extractedText)
        ? payload.extractedText.map((t) => String(object(t).text ?? '')).join('\n')
        : ''),
  )
  const effective = payload.kind === 'controlled-document' && payload.state === 'effective' && !!ctx.boundary
  return {
    id: key,
    revision: contentHash(payload),
    title: String(payload.title ?? key),
    identifier: String(payload.identifier ?? ''),
    documentType: String(payload.documentType ?? payload.kind),
    text,
    originNote: 'Native record',
    creator: String(payload.createdBy ?? ''),
    custodian: '',
    audience: 'private',
    project: '',
    rights: 'Native ACL',
    model: false,
    withdrawn: ['archived', 'superseded', 'retracted'].includes(String(payload.state)),
    requested: 'private',
    native: true,
    effective,
  }
}
export function publicFields(p: Source) {
  return {
    id: p.id,
    revision: p.revision,
    title: p.title,
    identifier: p.identifier,
    documentType: p.documentType,
    audience: p.audience,
    withdrawn: p.withdrawn,
    model: p.model,
    effective: !!p.effective,
    native: !!p.native,
  }
}
export async function shelf(ctx: AppContext, s: Snapshot, actor: string) {
  const allowed: Source[] = []
  for (const p of s.publications.values()) if (await visible(ctx, actor, p)) allowed.push(p)
  for (const kind of ['controlled-document', 'library-document', 'vendor-pdf', 'paper-source-review']) {
    for (const r of await ctx.store.list({ kind })) {
      if (object(r.payload).kind !== kind) continue
      try {
        allowed.push(await source(ctx, s, actor, r.recordId))
      } catch (e) {
        if (object(e).statusCode !== 404) throw e
      }
    }
  }
  const byId = new Map(allowed.map((p) => [p.id, p]))
  const c = projectLibrary(
    { ids: new Set(byId.keys()), actor: { userId: actor } },
    allowed.map((p) => ({
      recordId: p.id,
      revision: p.revision,
      payload: { kind: 'library-document', ...publicFields(p) },
    })),
  )
  return c.rows.map((r) => {
    const p = byId.get(r.id)!
    return {
      ...publicFields(p),
      family: r.family,
      mine: p.custodian === actor,
      ...(p.custodian === actor
        ? { project: p.project, requested: p.requested, rights: p.rights, creator: p.creator }
        : {}),
    }
  })
}
