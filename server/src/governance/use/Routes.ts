import { classRequest, impact, rules } from './Classes.js'
import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { object, contentHash } from '../../revisions/RecordRevisionService.js'
import { verifyPassword } from '../../security/CredentialStore.js'
import { problem } from '../PolicyBook.js'
import { actorFor, inspect } from './Inspection.js'
import { suggestions } from './Gate.js'
import { catalog, useSchema } from './Compiler.js'
import {
  id,
  audience,
  acquisition,
  source,
  shelf,
  makePublication,
  projectAccess,
  publicFields,
  visible,
  missing,
} from './Sources.js'
import type { Reliance } from './Reliance.js'

const reason = z.string().trim().min(1).max(2000)
const pass = z.string().min(1).max(1024)
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('inspect'), code: z.string().max(12000) }),
  z.strictObject({ action: z.literal('preview'), input: useSchema }),
  z.strictObject({ action: z.literal('associate'), input: useSchema, id, reason }),
  z.strictObject({
    action: z.literal('review'),
    id,
    base: id,
    outcome: z.enum(['accepted', 'declined', 'withdrawn']),
    reason,
    password: pass.optional(),
    expires: z.string().datetime().optional(),
  }),
  z.strictObject({ action: z.literal('acquire'), data: acquisition, pdf: z.string().max(15000000).optional() }),
  z.strictObject({ action: z.literal('note'), id, text: reason }),
  classRequest,
  z.strictObject({
    action: z.literal('class-review'),
    id,
    digest: id,
    password: pass,
    reason,
    outcome: z.enum(['active', 'dismissed', 'retired']),
  }),
  z.strictObject({ action: z.literal('custody'), id, base: id, reason, password: pass, recipient: id }),
  z.strictObject({
    action: z.literal('request'),
    id,
    base: id,
    reason,
    target: audience,
    project: z.string().max(200).default(''),
  }),
  z.strictObject({
    action: z.literal('rights'),
    id,
    base: id,
    reason,
    password: pass,
    model: z.boolean(),
    approve: z.boolean(),
  }),
  z.strictObject({ action: z.literal('withdraw'), id, base: id, reason, password: pass }),
])
function sha(b: Buffer) {
  return createHash('sha256').update(b).digest('hex')
}
export function registerUse(app: FastifyInstance, service: Reliance) {
  const { ctx, journal } = service
  const path = '/governance/library'
  // Pi uses the same model visibility checks as inspect_governance in MCP.
  const inspection = z.strictObject({ code: z.string().min(1).max(12000) })
  app.post(path + '/inspect', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const parsed = inspection.safeParse(req.body)
    if (!parsed.success) throw problem('Expected governance CLL.', 422)
    try {
      return await inspect(service, parsed.data.code, req, true)
    } catch (e) {
      if (object(e).statusCode) throw e
      throw problem('Invalid CLL declaration.', 422)
    }
  })
  app.get<{
    Querystring: { source?: string; observe?: string; destination?: string; export?: string; pdf?: string }
  }>(path, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = await actorFor(service, req)
    const s = journal.read()
    const steward = await service.eligible(actor, 'auditor')
    if (req.query.observe) return suggestions(service, actor, req.query.observe)
    if (req.query.export) {
      if (!steward) missing()
      // Never export private annotations or restricted bodies through the queue.
      return {
        repo: journal.repo,
        head: s.head,
        entries: s.rows.map((r) => ({
          sequence: r.event.sequence,
          hash: contentHash(r),
          prior: r.event.prior,
          signature: r.signature,
          kind: r.event.change.kind,
        })),
      }
    }
    if (req.query.source) {
      const doc = await source(ctx, s, actor, req.query.source)
      if (req.query.pdf) {
        if (!doc.pdf) missing()
        const bytes = await readFile(join(journal.dir, doc.pdf + '.pdf'))
        if (sha(bytes) !== doc.pdf) throw problem('PDF integrity check failed.')
        return reply
          .type('application/pdf')
          .header('Content-Disposition', 'attachment; filename="publication.pdf"')
          .send(bytes)
      }
      const notes = s.rows
        .filter(
          (r) =>
            r.event.actor === actor && r.event.change.kind === 'note' && r.event.change.value.source === doc.id,
        )
        .map((r) => object(r.event.change.value).text)
      return { ...publicFields(doc), text: doc.text, pdf: !!doc.pdf, notes }
    }
    const items = await shelf(ctx, s, actor)
    const rights = steward
      ? [...s.publications.values()]
          .filter(
            (p) => p.requested !== p.audience && p.custodian !== actor && p.creator !== actor && !p.withdrawn,
          )
          .map((p) => ({
            ...publicFields(p),
            requested: p.requested,
            project: p.project,
            rights: p.rights,
            base: contentHash(p),
          }))
      : []
    const classes = rules(s)
      .filter((r) => steward || r.author === actor)
      .map((r) => ({ ...r, ...(steward ? { impact: impact(s, r) } : {}) }))
    return {
      actor,
      signed: !!journal.key,
      steward,
      catalog,
      rights,
      classes,
      items: items.map((item) => (item.mine ? { ...item, base: contentHash(s.publications.get(item.id)) } : item)),
      associations: await service.queue(s, actor),
      suggestions: req.query.destination ? await suggestions(service, actor, req.query.destination) : [],
    }
  })
  app.post(path, { bodyLimit: 18000000 }, async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = await actorFor(service, req)
    const parsed = command.safeParse(req.body)
    if (!parsed.success) throw problem('Check the required fields. ' + parsed.error.issues[0]?.message, 422)
    const cmd = parsed.data
    const s = journal.read()
    const authenticate = async (password?: string) => {
      const verifier = await ctx.credentialStore.getVerifier(actor)
      if (!password || !verifier || !verifyPassword(password, verifier))
        throw problem('Reauthentication failed.', 403)
    }
    if (cmd.action === 'inspect') {
      try {
        return await inspect(service, cmd.code, req)
      } catch (e) {
        if (object(e).statusCode) throw e
        throw problem('Invalid CLL declaration.', 422)
      }
    }
    if (cmd.action === 'preview') return service.compile(s, actor, cmd.input)
    if (cmd.action === 'associate') return service.associate(s, actor, cmd.input, cmd.id, cmd.reason)
    if (cmd.action === 'review') {
      if (cmd.outcome !== 'withdrawn') await authenticate(cmd.password)
      return service.decide(s, actor, cmd.id, cmd.base, cmd.outcome, cmd.reason, cmd.expires)
    }
    if (cmd.action === 'acquire') {
      if (cmd.data.requested === 'project' && !(await projectAccess(ctx, actor, cmd.data.project))) missing()
      let pdf: string | undefined
      if (cmd.pdf) {
        const b = Buffer.from(cmd.pdf, 'base64')
        if (b.subarray(0, 5).toString() !== '%PDF-') throw problem('Select a PDF.', 422)
        pdf = sha(b)
        const { extractPdfText } = await import('../../extract/PdfTextAdapter.js')
        const result = await extractPdfText(b)
        if (!result.text.trim() || result.text.length > 600000)
          throw problem('Upload a text PDF with at most 600,000 extracted characters.', 422)
        cmd.data.text = result.text.trim()
        const file = join(journal.dir, pdf + '.pdf')
        try {
          await writeFile(file, b, { mode: 0o600, flag: 'wx' })
        } catch (e) {
          if (object(e).code !== 'EEXIST' || sha(await readFile(file)) !== pdf) throw e
        }
      }
      const acquired = makePublication(actor, { ...cmd.data, ...(pdf ? { pdf } : {}) }, s)
      if (!acquired.value) return { id: acquired.existing, unchanged: true }
      const established = journal.rights(acquired.value.revision)
      if (
        cmd.data.requested === 'lab' &&
        established &&
        !Array.from(s.publications.values()).some((p) => p.revision === acquired.value.revision && p.withdrawn)
      ) {
        Object.assign(acquired.value, {
          rights: established.evidence,
          model: established.model,
          audience: 'lab',
          requested: 'lab',
        })
      }
      return {
        id: acquired.value.id,
        ...journal.append(s.head, actor, 'Acquire edition', { kind: 'publication', value: acquired.value }),
      }
    }
    if (cmd.action === 'class') {
      const { action, ...spec } = cmd
      if (rules(s).some((r) => r.name === spec.name && ['active', 'proposed'].includes(r.status)))
        throw problem('Choose a unique class name.')
      return journal.append(s.head, actor, 'Propose class for QA', {
        kind: 'proposal',
        value: { ...spec, id: randomUUID(), author: actor, status: 'proposed' },
      })
    }
    if (cmd.action === 'class-review') {
      const rule = rules(s).find((r) => r.id === cmd.id)
      if (!rule || !(await service.eligible(actor, 'auditor')) || rule.author === actor) missing()
      await authenticate(cmd.password)
      if (
        impact(s, rule).digest !== cmd.digest ||
        (cmd.outcome === 'retired' ? rule.status !== 'active' : rule.status !== 'proposed')
      )
        throw problem('Refresh the proposal and impact.')
      return journal.append(s.head, actor, cmd.reason, {
        kind: 'proposal',
        value: { ...rule, status: cmd.outcome, reviewer: actor },
      })
    }
    if (cmd.action === 'note') {
      await source(ctx, s, actor, cmd.id)
      return journal.append(s.head, actor, 'Private annotation', {
        kind: 'note',
        value: { source: cmd.id, text: cmd.text },
      })
    }
    const doc = s.publications.get(cmd.id)
    if (!doc || doc.withdrawn) missing()
    const steward = await service.eligible(actor, 'auditor')
    if (cmd.action === 'rights') {
      if (
        !steward ||
        actor === doc.creator ||
        actor === doc.custodian ||
        doc.requested === doc.audience ||
        !doc.rights
      )
        missing()
    } else if (
      doc.custodian !== actor &&
      !(cmd.action === 'withdraw' && steward && (await visible(ctx, actor, doc)))
    )
      missing()
    if (cmd.base !== contentHash(doc)) throw problem('The source or audience changed. Refresh before proceeding.')
    if (cmd.action === 'custody' && !journal.key) throw problem('Custody transfer requires a publisher.', 403)
    if (cmd.action !== 'request') await authenticate(cmd.password)
    const value = { ...doc }
    if (cmd.action === 'request') {
      if (cmd.target === 'project' && !(await projectAccess(ctx, actor, cmd.project))) missing()
      value.requested = cmd.target
      value.project = cmd.target === 'project' ? cmd.project : ''
      value.audience = 'private'
      value.model = false
      value.rights = cmd.reason
    } else if (cmd.action === 'rights') {
      if (cmd.approve) {
        value.audience = doc.requested
        value.model = cmd.model
      } else value.requested = doc.audience
    } else if (cmd.action === 'withdraw') {
      value.withdrawn = true
      value.model = false
    } else {
      const user = object((await ctx.store.get(cmd.recipient))?.payload)
      if (
        user.kind !== 'user' ||
        user.status !== 'active' ||
        !(await visible(ctx, cmd.recipient, doc)) ||
        cmd.recipient === actor
      )
        missing()
      value.custodian = cmd.recipient
    }
    return journal.append(s.head, actor, cmd.reason, { kind: 'publication', value })
  })
}
