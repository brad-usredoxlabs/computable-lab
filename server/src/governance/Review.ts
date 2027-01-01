import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../server.js'
import type { RecordEnvelope } from '../types/RecordEnvelope.js'
import { contentHash, object } from '../revisions/RecordRevisionService.js'
import { verifyPassword } from '../security/CredentialStore.js'
import { activeRules, applies, keyOf, problem, replaceRule, ruleSchema } from './PolicyBook.js'
import { resolveRunPolicy, checkRun } from './RunPolicy.js'
import type { Rule, PolicyState, Control } from './WorkspaceTypes.js'

const text = z.string().trim().min(1).max(1000)
const draft = z.strictObject({
  rule: ruleSchema,
  person: z.string().default(''),
  record: z.string().default(''),
  reason: z.string().max(1000).default(''),
  base: z.number().int().nonnegative(),
  fingerprint: z.string().optional(),
})
const review = z.strictObject({
  id: z.string().uuid(),
  password: z.string().min(1).max(1024),
  reason: text,
  outcome: z.enum(['released', 'rejected']),
})

async function readiness(ctx: AppContext, run: RecordEnvelope, rule: Control, rules: Rule[]) {
  const p = object(run.payload)
  try {
    const result = resolveRunPolicy(ctx, run, rules, rule.purpose === '*' ? undefined : rule.purpose)
    const plan = object(p.plannedRunRef).id
    if (typeof plan !== 'string')
      return result.requiresPlan ? 'blocked · linked plan required' : 'no linked plan to evaluate'
    const gate = await checkRun(ctx, plan, result.bundles)
    return result.bundles.join(' + ') + ' · ' + gate.decision + ' ' + gate.findings.map((f) => f.code).join(', ')
  } catch (e) {
    return 'Cannot evaluate · ' + (e as Error).message
  }
}

async function simulate(ctx: AppContext, state: PolicyState, rule: Rule, actor: string, person = '', record = '') {
  const auth = ctx.authorizationService
  const snapshot = await auth.buildAclSnapshot()
  const before = activeRules(state)
  const after = replaceRule(before, rule)
  const prior = before.find((r) => keyOf(r) === keyOf(rule))
  if (rule.project !== '*') {
    const project = await ctx.store.get(rule.project)
    if (
      !project ||
      object(project.payload).kind !== 'study' ||
      !(await auth.canAccess(actor, 'read', project, snapshot))
    )
      throw problem('Select a readable project.', 422)
  }
  if (rule.type === 'control' && rule.bundle !== 'inherit' && !ctx.policyBundleService.getBundle(rule.bundle))
    throw problem('Select a loaded policy bundle.', 422)
  if (rule.type === 'sharing' && ((person && !record) || (!person && record)))
    throw problem('Choose both a reader and a record to test an individual decision.', 422)
  const users = (await ctx.store.list({ kind: 'user' }))
    .filter((u) => object(u.payload).status === 'active')
    .map((u) => u.recordId)
    .sort()
  if (
    rule.type === 'sharing' &&
    rule.mode !== 'discretionary' &&
    !(rule.target === 'user'
      ? users.includes(rule.principal)
      : snapshot.groups.some((g) => g.recordId === rule.principal))
  )
    throw problem('Select an active user or existing group.', 422)

  const kind = rule.type === 'sharing' ? rule.kind : 'run'
  const records = (await ctx.store.list({ kind }))
    .filter((r) => object(r.payload).kind === kind && applies(r, rule.project))
    .sort((a, b) => a.recordId.localeCompare(b.recordId))
  const affected = new Set<string>()
  let gains = 0,
    losses = 0,
    sample = ''
  const diff: string[][] = []
  for (const r of records) {
    const example = r.recordId === record && (await auth.canAccess(actor, 'read', r, snapshot))
    if (rule.type === 'control') {
      if (example)
        sample =
          'Readiness now: ' +
          (await readiness(ctx, r, rule, before)) +
          ' → proposed: ' +
          (await readiness(ctx, r, rule, after))
      continue
    }
    const current = { ...snapshot, rules: before },
      next = { ...snapshot, rules: after }
    for (const id of users) {
      const a = await auth.explainAccess(id, 'read', r, current)
      const b = await auth.explainAccess(id, 'read', r, next)
      if (a.allowed !== b.allowed) {
        affected.add(id)
        if (b.allowed) gains++
        else losses++
        diff.push([r.recordId, id, b.allowed ? 'gain' : 'loss'])
      }
      if (example && person === id)
        sample =
          'Read now: ' +
          (a.allowed ? 'yes' : 'no') +
          ' → proposed: ' +
          (b.allowed ? 'yes' : 'no') +
          ' · ' +
          b.reason
    }
  }
  if (record && !sample) throw problem('Select an available example in this scope.', 422)
  const fingerprint = contentHash({
    rule,
    base: state.version,
    diff,
    users,
    groups: snapshot.groups,
    records: records.map((r) => [r.recordId, r.meta?.contentSha ?? contentHash(r.payload)]),
    baseline: ctx.appConfig?.lab?.policyBundleId,
    bundles: ctx.policyBundleService.listBundles(),
  })
  return { impact: { records: records.length, gains, losses, people: affected.size, fingerprint }, prior, sample }
}

export function registerReviews(
  app: FastifyInstance,
  ctx: AppContext,
  resolve: (req: FastifyRequest) => Promise<{ admin: boolean; user: { id: string } }>,
) {
  async function authorize(req: FastifyRequest) {
    const actor = await resolve(req)
    if (!actor.admin) throw problem('Sign in with a lab-wide administrator grant.', 403)
    const book = ctx.authorizationService.book
    if (!book) throw problem('Policy storage unavailable.', 503)
    return { actor: actor.user.id, book, state: await book.read() }
  }
  for (const operation of ['preview', 'propose']) {
    app.post('/governance/' + operation, async (req, reply) => {
      reply.header('Cache-Control', 'no-store')
      const { actor, book, state } = await authorize(req)
      const input = draft.safeParse(req.body)
      if (!input.success) throw problem('Complete the policy fields.', 422)
      const { rule, person, record, reason, base, fingerprint } = input.data
      if (base !== state.version) throw problem('Policy changed. Reload the workspace.')
      const result = await simulate(ctx, state, rule, actor, person, record)
      if (operation === 'preview') return result
      if (!reason.trim()) throw problem('Give a reason for the proposal.', 422)
      if (result.impact.fingerprint !== fingerprint) throw problem('Impact changed. Preview again.')
      if (contentHash(result.prior ?? null) === contentHash(replaceRule([], rule)[0] ?? null))
        throw problem('No change to submit.', 422)
      const change = {
        id: randomUUID(),
        actor,
        rule,
        reason: reason.trim(),
        base,
        at: new Date().toISOString(),
        impact: result.impact,
      }
      await book.append(state, change)
      await ctx.auditService?.append({
        actor,
        action: 'policy_proposed',
        subjectType: 'governance',
        subjectId: change.id,
        data: { base, fingerprint },
      })
      return { id: change.id }
    })
  }
  app.post('/governance/review', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { actor, book, state } = await authorize(req)
    const input = review.safeParse(req.body)
    if (!input.success) throw problem('Review reason and password required.', 422)
    const { id, password, reason, outcome } = input.data
    const change = state.changes.find((c) => c.id === id)
    if (!change || change.decision) throw problem('Proposal unavailable or already reviewed.')
    if (actor === change.actor) throw problem('A different administrator must review this change.', 403)
    const verifier = await ctx.credentialStore.getVerifier(actor)
    if (!verifier || !verifyPassword(password, verifier)) throw problem('Reauthentication failed.', 403)
    if (outcome === 'released') {
      if (change.base !== state.version) throw problem('Stale proposal. Prepare a new change.')
      const latest = await simulate(ctx, state, change.rule, actor)
      if (latest.impact.fingerprint !== change.impact.fingerprint)
        throw problem('Impact changed. Reject and prepare a new change.')
    }
    await book.append(state, { id, decision: { actor, outcome, reason, at: new Date().toISOString() } })
    await ctx.auditService?.append({
      actor,
      action: 'policy_' + outcome,
      subjectType: 'governance',
      subjectId: id,
      data: { reason, base: change.base },
    })
    return { id, outcome }
  })
}
