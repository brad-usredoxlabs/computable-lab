import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdir, readFile, rename, rm, writeFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import type { FastifyInstance } from 'fastify'

const email = z.string().trim().email().toLowerCase()
const route = z.strictObject({
  from: z.union([
    email,
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^@(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/),
  ]),
  custodian: z.string().regex(/^USR-[A-Za-z0-9_-]{1,150}$/),
  project: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,160}$/)
    .nullable(),
})
const options = z
  .strictObject({
    routes: z.array(route).min(1).max(100),
    extensions: z
      .array(z.enum(['pdf', 'txt', 'csv', 'tsv', 'fa', 'faa', 'fna', 'fasta']))
      .min(1)
      .max(8),
    minutes: z.number().int().min(2).max(1440),
  })
  .refine((o) => new Set(o.routes.map((r) => r.from)).size === o.routes.length)
const setup = z.strictObject({
  mailbox: email,
  options,
  client: z.object({
    client_id: z.string().regex(/^[\w.-]+\.apps\.googleusercontent\.com$/),
    client_secret: z.string().min(1).max(512),
  }),
})
type Settings = z.infer<typeof setup> & {
  actor: string
  version: string
  accepted: Record<string, string>
  refresh: string
  cursor: string
  last?: string
  paused?: boolean
}
export type MailBatch = {
  author: string
  manifest: { id: string; items: { id: string; value: string }[]; project?: string }
  contents: string[]
}
type Delivery = (
  actor: string,
  data: MailBatch,
  receipt: {
    sender: string
    mailbox: string
    message: string
    matched: string
    configuredBy: string
    acceptedAt: string
    version: string
  },
) => Promise<void>
const scope = 'https://www.googleapis.com/auth/gmail.readonly'
const tokenUrl = 'https://oauth2.googleapis.com/token'
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const random = () => randomBytes(32).toString('base64url')
const fail = (message: string) => Object.assign(Error(message), { statusCode: 400 })
const parser = fileURLToPath(new URL('../../../scripts/gather_mail.py', import.meta.url))

async function parse(raw: Buffer, s: Settings): Promise<MailBatch | { skipped: string }> {
  const opts = {
    extensions: s.options.extensions,
    authserv: 'mx.google.com',
    senders: Object.fromEntries(
      s.options.routes.filter((r) => !r.from.startsWith('@')).map((r) => [r.from, null]),
    ),
    domains: s.options.routes.filter((r) => r.from.startsWith('@')).map((r) => r.from.slice(1)),
    routes: Object.fromEntries(
      s.options.routes.map((r) => [r.from, { ...r, accepted: !!s.accepted[r.custodian] }]),
    ),
  }
  const task = promisify(execFile)('python3', ['-I', parser, '--parse'], {
    env: { PATH: process.env.PATH },
    timeout: 30000,
    maxBuffer: 48 * 1024 * 1024,
  })
  task.child.stdin!.on('error', () => {}).end(Buffer.concat([Buffer.from(JSON.stringify(opts) + '\n'), raw]))
  return JSON.parse((await task).stdout)
}
async function google(url: string, body?: Record<string, string>, token?: string) {
  return fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    ...(body ? { method: 'POST', body: new URLSearchParams(body) } : {}),
    ...(token ? { headers: { Authorization: 'Bearer ' + token } } : {}),
  })
}
async function access(body: Record<string, string>) {
  const r = await google(tokenUrl, body)
  if (!r.ok) throw Error('Authorization failed')
  return z
    .object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional() })
    .parse(await r.json())
}
async function revoke(token: string) {
  const r = await google('https://oauth2.googleapis.com/revoke', { token })
  if (!r.ok) throw Error('Revoke failed')
}
const history = z.object({
  historyId: z.string().regex(/^\d+$/),
  nextPageToken: z.string().optional(),
  history: z
    .array(
      z.object({
        id: z.string().regex(/^\d+$/),
        messagesAdded: z
          .array(z.object({ message: z.object({ id: z.string().regex(/^[\w-]+$/) }) }))
          .default([]),
      }),
    )
    .default([]),
})

export function googleMail(
  app: FastifyInstance,
  dir: string,
  admin: (actor: string) => Promise<boolean>,
  identify: (req: import('fastify').FastifyRequest) => Promise<string | undefined>,
  deliver: Delivery,
  eligible: (custodian: string, project: string | null) => Promise<boolean>,
  port = 42813,
) {
  const file = join(dir, 'google-mail.json')
  let saved: Settings | undefined,
    issue = '',
    busy = false,
    closing = false
  let stats = { imported: 0, skipped: 0 }
  let pending: ReturnType<typeof createServer> | undefined
  let timer: NodeJS.Timeout | undefined
  let running: Promise<void> | undefined
  async function persist(next: Settings) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const tmp = file + '.' + randomUUID()
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
    await rename(tmp, file)
    saved = next
  }
  function schedule() {
    clearTimeout(timer)
    if (!closing && saved && !saved.paused && Object.keys(saved.accepted).length)
      timer = setTimeout(start, saved.options.minutes * 60000).unref()
  }
  async function poll(s: Settings) {
    if (!(await admin(s.actor))) throw Error()
    const token = await access({ ...s.client, refresh_token: s.refresh, grant_type: 'refresh_token' })
    if (token.refresh_token) {
      s = { ...s, refresh: token.refresh_token }
      await persist(s)
    }
    const get = (path: string) => google(gmail + path, undefined, token.access_token)
    const response = await get('history?historyTypes=messageAdded&maxResults=30&startHistoryId=' + s.cursor)
    if (response.status === 404) {
      issue = 'Mailbox history expired. Reconnect and resend any missed files.'
      await persist({ ...s, paused: true })
      return
    }
    if (!response.ok) throw Error()
    const page = history.parse(await response.json())
    const counts = { imported: 0, skipped: 0 }
    for (const event of page.history) {
      for (const { message } of event.messagesAdded) {
        if (closing || !(await admin(s.actor))) throw Error()
        const path = 'messages/' + message.id
        const meta = await get(path + '?format=minimal')
        if (meta.status === 404) {
          counts.skipped++
          continue
        }
        if (!meta.ok) throw Error()
        const header = z
          .object({ labelIds: z.array(z.string()).default([]), sizeEstimate: z.number().optional() })
          .parse(await meta.json())
        if (
          !header.labelIds.includes('INBOX') ||
          header.labelIds.some((x) => ['SPAM', 'TRASH', 'SENT', 'DRAFT'].includes(x)) ||
          (header.sizeEstimate ?? 0) > 33554432
        ) {
          counts.skipped++
          continue
        }
        const res = await get(path + '?format=raw')
        if (res.status === 404) {
          counts.skipped++
          continue
        }
        if (!res.ok) throw Error()
        const msg = z
          .object({
            labelIds: z.array(z.string()).default([]),
            internalDate: z.string().regex(/^\d+$/),
            raw: z.string(),
          })
          .parse(await res.json())
        if (
          msg.labelIds.some((x) => ['SPAM', 'TRASH', 'SENT', 'DRAFT'].includes(x)) ||
          !msg.labelIds.includes('INBOX') ||
          msg.raw.length > 44739244
        ) {
          counts.skipped++
          continue
        }
        const data = await parse(Buffer.from(msg.raw, 'base64url'), s)
        if ('skipped' in data) {
          counts.skipped++
          continue
        }
        const rule =
          s.options.routes.find((r) => r.from === data.author) ??
          s.options.routes.find((r) => r.from === '@' + data.author.split('@').at(-1))
        if (
          !rule ||
          !s.accepted[rule.custodian] ||
          Number(msg.internalDate) < Date.parse(s.accepted[rule.custodian]!)
        ) {
          counts.skipped++
          continue
        }
        if (!(await eligible(rule.custodian, rule.project))) throw Error()
        await deliver(rule.custodian, data, {
          sender: data.author,
          matched: rule.from,
          message: message.id,
          mailbox: s.mailbox,
          configuredBy: s.actor,
          acceptedAt: s.accepted[rule.custodian]!,
          version: s.version,
        })
        counts.imported++
      }
      s = { ...s, cursor: event.id }
      await persist(s)
    }
    await persist({
      ...s,
      cursor: page.nextPageToken ? s.cursor : page.historyId,
      last: new Date().toISOString(),
    })
    stats = counts
    issue = ''
  }
  function start() {
    if (busy || !saved || saved.paused || closing) return
    busy = true
    running = poll(saved)
      .catch(() => {
        issue =
          'Sync failed. Check Google authorization, CL permissions and connectivity. Pending mail will retry.'
      })
      .finally(() => {
        busy = false
        schedule()
      })
  }
  function cancel() {
    pending?.close()
    pending = undefined
  }
  async function begin(actor: string, config: z.infer<typeof setup>) {
    const state = random(),
      verifier = random()
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      if (pending !== server || u.pathname !== '/callback' || u.searchParams.get('state') !== state) {
        res.writeHead(400).end('Invalid request.')
        return
      }
      cancel()
      busy = true
      running = (async () => {
        const code = u.searchParams.get('code')
        if (!code || !(await admin(actor))) throw Error()
        const tokens = await access({
          ...config.client,
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          redirect_uri: redirect,
        })
        if (!tokens.refresh_token) throw Error()
        const response = await google(gmail + 'profile', undefined, tokens.access_token)
        const profile = response.ok
          ? z
              .object({ emailAddress: email, historyId: z.string().regex(/^\d+$/) })
              .parse(await response.json())
          : null
        if (!profile || profile.emailAddress !== config.mailbox || closing || !(await admin(actor))) {
          await revoke(tokens.refresh_token)
          throw Error()
        }
        await persist({
          ...config,
          actor,
          version: random(),
          accepted: {},
          refresh: tokens.refresh_token,
          cursor: profile.historyId,
        })
        issue = ''
        res.end(
          'Connected. Return to Computable Lab Settings. New inbox attachments will be checked automatically.',
        )
      })()
        .catch(() => {
          issue = 'Connection failed. Check the mailbox, OAuth client and Workspace permissions.'
          res.writeHead(400).end(issue)
        })
        .finally(() => {
          busy = false
          schedule()
        })
    })
    pending = server
    try {
      await new Promise<void>((resolve, reject) =>
        server.once('error', reject).listen(port, '127.0.0.1', resolve),
      )
    } catch {
      cancel()
      throw fail('Local OAuth port unavailable. Try again later.')
    }
    const redirect = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/callback'
    const timeout = setTimeout(() => {
      if (pending === server) {
        cancel()
        issue = 'Sign-in expired. Try again.'
      }
    }, 300000).unref()
    server.once('close', () => clearTimeout(timeout))
    return {
      url:
        'https://accounts.google.com/o/oauth2/v2/auth?' +
        new URLSearchParams({
          client_id: config.client.client_id,
          redirect_uri: redirect,
          response_type: 'code',
          scope,
          state,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
          login_hint: config.mailbox,
          access_type: 'offline',
          prompt: 'consent',
        }),
    }
  }
  app.addHook('onReady', async () => {
    try {
      if ((await stat(file)).mode & 0o077) throw Error()
      saved = JSON.parse(await readFile(file, 'utf8'))
      if (saved?.paused) issue = 'Sync paused. Disconnect and reconnect to resume.'
      schedule()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Unable to load Gmail settings')
    }
  })
  app.addHook('onClose', async () => {
    closing = true
    clearTimeout(timer)
    cancel()
    await running
  })
  app.post('/connectors/google-mail', { bodyLimit: 32768 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = await identify(req)
    const manager = !!actor && (await admin(actor))
    const mine = saved?.options.routes.filter((r) => r.custodian === actor) ?? []
    if (!actor || (!manager && !mine.length))
      return reply.code(403).send({ message: 'Sign in as a lab administrator or designated custodian.' })
    const { action, data } = (req.body as { action: string; data: unknown }) ?? {}
    const status = () => ({
      connected: !!saved,
      waiting: !!pending,
      busy,
      issue: manager ? issue : '',
      paused: !!saved?.paused,
      ...(manager ? { last: saved?.last ?? null, ...stats } : {}),
    })
    if (action === 'status') return status()
    if (action === 'settings')
      return {
        ...status(),
        manager,
        user: actor,
        mailbox: saved?.mailbox,
        actor: saved?.actor,
        version: saved?.version,
        accepted: !!saved?.accepted[actor],
        mine,
        ...(manager && saved ? { options: saved.options, approved: Object.keys(saved.accepted) } : {}),
      }
    if (!manager && !['accept', 'withdraw'].includes(action))
      return reply.code(403).send({ message: 'Lab administrator required.' })
    if (busy) throw fail('A connector operation is in progress.')
    if (action === 'cancel') {
      cancel()
      return status()
    }
    if (pending) throw fail('Complete or cancel sign-in first.')
    if (action === 'connect' && !saved) {
      const parsed = setup.safeParse(data)
      if (!parsed.success)
        throw fail(
          'Check the Desktop app JSON, mailbox, unique sender rules, custodian IDs, file types and interval.',
        )
      issue = ''
      return begin(actor, parsed.data)
    }
    if (!saved) throw fail('Connect a mailbox first.')
    if (action === 'sync' && !saved.paused) {
      if (!Object.keys(saved.accepted).length) throw fail('A custodian must accept first.')
      start()
      return status()
    }
    busy = true
    try {
      if (action === 'accept' || action === 'withdraw') {
        if (!mine.length || data !== saved.version) throw fail('Routing changed. Refresh before accepting.')
        const accepted = { ...saved.accepted }
        if (action === 'accept') {
          for (const r of mine)
            if (!(await eligible(actor, r.project)))
              throw fail('Check your CL account and project permissions.')
          accepted[actor] = new Date().toISOString()
        } else delete accepted[actor]
        await persist({ ...saved, accepted })
      } else if (action === 'configure') {
        const parsed = options.safeParse(data)
        if (!parsed.success) throw fail('Check approved senders, file types and interval.')
        await persist({ ...saved, actor, options: parsed.data, version: random(), accepted: {} })
      } else if (action === 'disconnect') {
        await persist({ ...saved, paused: true })
        try {
          await revoke(saved.refresh)
        } catch {
          issue = 'Polling stopped. Revoke access in your Google Account, then remove the local connection.'
          return { ...status(), busy: false }
        }
        await rm(file, { force: true })
        saved = undefined
      } else if (action === 'forget' && saved.paused) {
        await rm(file, { force: true })
        saved = undefined
      } else throw fail('Unknown action or mailbox unavailable.')
      if (!saved) {
        stats = { imported: 0, skipped: 0 }
        issue = ''
      }
      return { ...status(), busy: false }
    } finally {
      busy = false
      schedule()
    }
  })
}
