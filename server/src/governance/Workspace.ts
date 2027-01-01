import { inspectIntegrity } from '../integrity/Inspection.js'
import { catalogKinds } from './WorkspaceTypes.js'
import { registerReviews } from './Review.js'
import { projectIds, matchingGrants } from './PolicyBook.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../server.js'
import type { RecordEnvelope } from '../types/RecordEnvelope.js'
import type { AclSnapshot } from '../security/AuthorizationService.js'
import { object } from '../revisions/RecordRevisionService.js'
import type { Item, Workspace } from './WorkspaceTypes.js'

function label(record: RecordEnvelope) {
  const p = object(record.payload)
  return {
    id: record.recordId,
    name: String(p.title || p.displayName || p.name || p.username || p.statement || p.label || record.recordId),
  }
}

export async function identity(ctx: AppContext, request: FastifyRequest) {
  const actor = await ctx.localIdentityService.resolveRequestUser(request)
  if (!actor.userId) throw Object.assign(new Error('Select an active user.'), { statusCode: 401 })
  const id = actor.userId
  const token = request.headers['x-cl-session']
  const verified = typeof token === 'string' && !!token && (await ctx.sessionStore.resolve(token)) === id
  const grants = (await ctx.store.list({ kind: 'role-grant' }))
    .map((g) => object(g.payload))
    .filter((g) => g.userId === id && Array.isArray(g.roles))
  const admin = verified && grants.some((g) => !g.lifecycleId && (g.roles as string[]).includes('admin'))
  const roles = grants.flatMap((g) => (g.roles as string[]).map((role) => role + ' · ' + (g.lifecycleId || 'Lab')))
  return {
    person: String(object(object(actor.userRecord?.payload).personRef).id ?? ''),
    user: actor.userRecord ? label(actor.userRecord) : { id, name: id },
    admin,
    verified,
    roles,
  }
}

async function inspect(
  ctx: AppContext,
  record: RecordEnvelope,
  user: string,
  snapshot: AclSnapshot,
): Promise<Item | undefined> {
  const auth = ctx.authorizationService
  const read = await auth.explainAccess(user, 'read', record, snapshot)
  if (!read.allowed) return
  const p = object(record.payload)
  const acl = await auth.resolveEffectivePolicy(record, new Set(), snapshot)
  const inherited = acl && !snapshot.policyByResource.has(record.recordId)
  const audience = !acl
    ? ['Open · no access policy']
    : [
        ...(acl.visibility === 'public' ? ['Public'] : []),
        acl.ownerUserId + ' · owner',
        ...acl.grants.map((g) => g.principalId + ' · ' + g.role),
      ]
  for (const rule of matchingGrants(snapshot.rules ?? [], record, 'required')) {
    audience.push(rule.principal + ' · required read · ' + (rule.project === '*' ? 'Lab' : rule.project))
  }
  const state = String(p.state || p.status || '')
  return {
    ...label(record),
    kind: String(p.kind),
    state,
    projects: projectIds(record),
    sha: record.meta?.contentSha ?? record.meta?.commitSha ?? '',
    author: String(p.createdBy || record.meta?.createdBy || ''),
    audience,
    read: inherited ? { ...read, reason: read.reason + ' · inherited' } : read,
    write: await auth.explainAccess(user, 'write', record, snapshot),
    person: String(object(p.personRef).id ?? ''),
    due: String(p.expiresAt || p.dueAt || ''),
    outcome: String(p.status || ''),
    operate: await auth.explainAccess(user, 'operate', record, snapshot),
    review: await auth.explainAccess(user, 'quality-review', record, snapshot),
    administer: await auth.explainAccess(user, 'admin', record, snapshot),
    locked: !!ctx.lifecycleEngine.contentLockedStates(String(p.lifecycleId))?.has(state),
    intendedUse: String(p.intendedUse || ''),
  }
}

export function registerGovernance(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { export?: string } }>('/governance/integrity', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const who = await identity(ctx, req)
    if (!who.admin || !ctx.boundary.canInspect(who.user.id)) {
      return reply.code(403).send({ message: 'A signed-in lab administrator with audit authority is required.' })
    }
    if (req.query.export === '1') {
      const packet = ctx.boundary.exportEvidence()
      if (!packet) return reply.code(409).send({ message: 'Publisher unavailable.' })
      return packet
    }
    return inspectIntegrity(ctx)
  })
  registerReviews(app, ctx, (req) => identity(ctx, req))
  app.get<{ Querystring: { id?: string } }>('/governance', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const who = await identity(ctx, req)
    const snapshot = await ctx.authorizationService.buildAclSnapshot()
    const items: Item[] = []
    const consume = async (record: RecordEnvelope) => {
      if (
        object(record.payload).kind === 'controlled-document' &&
        (!who.verified || !(await ctx.authorizationService.resolveEffectivePolicy(record, new Set(), snapshot)))
      )
        return
      if (!catalogKinds.some((k) => k === object(record.payload).kind)) return
      const item = await inspect(ctx, record, who.user.id, snapshot)
      if (item) items.push(item)
    }
    if (req.query.id) {
      const record = await ctx.store.get(req.query.id)
      if (record) await consume(record)
      if (!items.length) return reply.code(404).send({ message: 'Record unavailable in My access.' })
    } else {
      const seen = new Set<string>()
      for (const kind of catalogKinds) {
        for (const record of await ctx.store.list({ kind })) {
          if (object(record.payload).kind !== kind || seen.has(record.recordId)) continue
          seen.add(record.recordId)
          await consume(record)
        }
      }
    }
    const bundles = ctx.policyBundleService.listBundles().map((b) => ({
      id: b.id,
      level: b.level,
      label: b.label,
      settings: Object.fromEntries(Object.entries(ctx.policyBundleService.resolveSettings(b.id)).map(([k,v]) => [k, typeof v === "string" ? v : JSON.stringify(v)])),
    }))
    const state = snapshot.policyState ?? { version: 0, changes: [] }
    const workspace: Workspace = {
      ...who,
      items,
      bundles,
      state: who.admin ? state : { version: state.version, changes: [] },
      rules: who.admin ? (snapshot.rules ?? []) : [],
      bundle: ctx.appConfig?.lab?.policyBundleId ?? 'POL-SANDBOX',
      people: (await ctx.store.list({ kind: 'user' }))
        .filter((u) => object(u.payload).status === 'active')
        .map(label),
      groups: who.admin ? (await ctx.store.list({ kind: 'group' })).map(label) : [],
    }
    return workspace
  })
}
