import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import Database from 'better-sqlite3'
import type { AppContext } from '../../server.js'
import type { VendorSearchHandlers } from '../handlers/VendorSearchHandlers.js'
import { documentFormatFor } from '../../extract/decodeAttachment.js'
import { isActiveUser } from '../../security/LocalIdentityService.js'

const maxBytes = 128 * 1024 * 1024
type Job = { id: string; actor: string; name: string; path: string; recordId: string; sha: string }
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })

export async function registerDocumentLibrary(
  app: FastifyInstance,
  ctx: AppContext,
  documents: VendorSearchHandlers,
) {
  const root = join(ctx.workspaceRoot, 'var', 'document-intake')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const db = new Database(join(root, 'jobs.sqlite'))
  await chmod(join(root, 'jobs.sqlite'), 0o600)
  db.exec(`CREATE TABLE IF NOT EXISTS jobs(
    actor TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,path TEXT NOT NULL,
    sha TEXT NOT NULL,recordId TEXT NOT NULL,state TEXT NOT NULL,issue TEXT,started INTEGER,
    PRIMARY KEY(actor,id))`)
  // Only reclaim work from a process that has gone away.
  for (const { started } of db.prepare("SELECT DISTINCT started FROM jobs WHERE state='reading'").all() as {
    started: number
  }[]) {
    try {
      process.kill(started, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH')
        db.prepare("UPDATE jobs SET state='waiting' WHERE started=? AND state='reading'").run(started)
    }
  }
  const take = db.prepare(
    "UPDATE jobs SET state='reading',started=? WHERE rowid=(SELECT rowid FROM jobs WHERE state='waiting' ORDER BY rowid LIMIT 1) RETURNING *",
  )
  const finish = db.prepare('UPDATE jobs SET state=?,issue=? WHERE actor=? AND id=?')
  let stopping = false
  let worker: Promise<void> | undefined
  async function drain() {
    while (!stopping) {
      const job = take.get(process.pid) as Job | undefined
      if (!job) return
      const path = join(root, job.path)
      try {
        if (!isActiveUser(await ctx.store.get(job.actor))) throw Error('Inactive uploader')
        const existing = await ctx.store.get(job.recordId)
        let issue: string | undefined
        if (existing) {
          const file = (existing.payload as { file?: { sha256?: string } }).file
          if (
            file?.sha256 !== job.sha ||
            !(await ctx.authorizationService.canAccess(job.actor, 'read', existing))
          )
            throw Error('Source unavailable')
        } else {
          const format = await documentFormatFor(job.name)
          if (!format) throw Error('Format unavailable')
          const data = await readFile(path)
          if (createHash('sha256').update(data).digest('hex') !== job.sha) throw Error('Staged file changed')
          const result = await documents.saveDocumentBytes({
            data,
            fileName: job.name,
            format,
            acquisitionEngine: 'upload',
            background: true,
            log: app.log,
            owner: async (record) => {
              await ctx.authorizationService.ensureOwnerPolicy(record, job.actor)
            },
          })
          if (result.recordedArtifact?.recordId !== job.recordId) throw Error('Record creation failed')
          issue = result.extraction.diagnostics.find((d) => d.severity !== 'info')?.message
          if (!result.recordedArtifact.extractedTextPageCount)
            issue ||= 'Saved without readable text. Check the original.'
        }
        const saved = await ctx.store.get(job.recordId)
        if (!saved || !(await ctx.authorizationService.canAccess(job.actor, 'read', saved)))
          throw Error('Source unavailable')
        finish.run('saved', issue ?? null, job.actor, job.id)
        await rm(path, { force: true }).catch(() => app.log.warn('Could not remove staged document'))
      } catch (err) {
        app.log.warn({ err, jobId: job.id }, 'Background document intake failed')
        finish.run('failed', 'Unable to save this document. Check access and retry.', job.actor, job.id)
      }
    }
  }
  function start() {
    if (!worker && !stopping)
      worker = drain()
        .catch((err) => app.log.error({ err }, 'Document queue failed'))
        .finally(() => {
          worker = undefined
        })
  }
  app.addHook('onClose', async () => {
    stopping = true
    await worker
    db.close()
  })
  app.addHook('onReady', async () => {
    start()
  })
  async function user(request: FastifyRequest) {
    const actor = await ctx.localIdentityService.resolveRequestUser(request, {
      requireSessionIdentity: !!request.headers['x-cl-session'],
    })
    if (!actor.userId) throw fail(401, 'Log in to use the document library.')
    return actor.userId
  }
  app.addContentTypeParser('application/octet-stream', (_, stream, done) => done(null, stream))
  app.post<{ Body: Readable }>('/documents/uploads', { bodyLimit: maxBytes }, async (request, reply) => {
    const actor = await user(request)
    const id = String(request.headers['x-upload-id'] ?? '')
    let name = ''
    try {
      name = decodeURIComponent(String(request.headers['x-file-name'] ?? ''))
    } catch {
      /* invalid filename */
    }
    if (!/^[a-z0-9-]{16,80}$/i.test(id) || !name || name.length > 255 || /[\/\\\x00-\x1f]/.test(name))
      throw fail(400, 'Invalid document name or upload ID.')
    if (!(await documentFormatFor(name))) throw fail(415, 'Unsupported document type.')
    if (!(request.body instanceof Readable)) throw fail(415, 'A binary upload is required.')
    if (Number(request.headers['content-length']) > maxBytes)
      throw fail(413, 'Choose a document up to 128 MiB.')
    const path = randomUUID()
    const full = join(root, path)
    const hash = createHash('sha256')
    let size = 0,
      keep = false
    try {
      await pipeline(
        request.body,
        new Transform({
          transform(chunk, _encoding, callback) {
            size += chunk.length
            if (size > maxBytes) return callback(fail(413, 'Choose a document up to 128 MiB.'))
            hash.update(chunk)
            callback(null, chunk)
          },
        }),
        createWriteStream(full, { flags: 'wx', mode: 0o600 }),
      )
      if (!size) throw fail(400, 'This file is empty.')
      const sha = hash.digest('hex')
      const prior = db.prepare('SELECT sha FROM jobs WHERE actor=? AND id=?').get(actor, id) as
        | { sha: string }
        | undefined
      if (prior && prior.sha !== sha) throw fail(409, 'Upload ID already used.')
      if (!prior) {
        db.prepare("INSERT INTO jobs(actor,id,name,path,sha,recordId,state) VALUES(?,?,?,?,?,?,'waiting')").run(
          actor,
          id,
          name,
          path,
          sha,
          'VPDF-' + sha.slice(0, 12).toUpperCase(),
        )
        keep = true
      }
      reply.code(202)
      setImmediate(start)
      return { id }
    } finally {
      if (!keep) await rm(full, { force: true })
    }
  })
  app.post<{ Params: { id: string } }>('/documents/uploads/:id/retry', async (request, reply) => {
    const actor = await user(request)
    const changed = db
      .prepare("UPDATE jobs SET state='waiting',issue=NULL WHERE actor=? AND id=? AND state='failed'")
      .run(actor, request.params.id)
    if (!changed.changes) throw fail(404, 'No failed upload found.')
    setImmediate(start)
    return reply.code(202).send({ id: request.params.id })
  })
  app.delete<{ Params: { id: string } }>('/documents/uploads/:id', async (request, reply) => {
    const actor = await user(request)
    const job = db
      .prepare("DELETE FROM jobs WHERE actor=? AND id=? AND state='failed' RETURNING path")
      .get(actor, request.params.id) as { path: string } | undefined
    if (!job) throw fail(404, 'No failed upload found.')
    await rm(join(root, job.path), { force: true })
    return reply.send({ id: request.params.id })
  })
  app.get('/documents/library', async (request, reply) => {
    const actor = await user(request)
    reply.header('Cache-Control', 'no-store')
    if (!ctx.sourceReads) throw fail(503, 'Document permissions unavailable.')
    const view = await ctx.sourceReads.view({ userId: actor })
    const index = ctx.sourceRetrieval?.index
    const pointers = new Map(index?.current().map((p) => [p.record_id, p]))
    const records = [...view.entries.values()]
      .filter((e) => e.kind === 'vendor-pdf' && view.ids.has(e.recordId))
      .map((e) => {
        const pointer = pointers.get(e.recordId)
        const entry =
          pointer && pointer.header_hash === e.hash ? index?.manifest(pointer.manifest_key) : undefined
        return {
          recordId: e.recordId,
          title: e.title || e.recordId,
          updated: e.updatedAt ?? e.createdAt ?? '',
          state: !index ? 'unavailable' : (entry?.state ?? 'indexing'),
          issue: entry?.diagnostic?.code,
        }
      })
      .sort((a, b) => b.updated.localeCompare(a.updated))
    const jobs = db
      .prepare("SELECT id,name,state,issue FROM jobs WHERE actor=? AND state!='saved' ORDER BY rowid DESC")
      .all(actor)
    const recent = db
      .prepare(
        "SELECT id,name,recordId,state,issue FROM jobs WHERE actor=? AND state='saved' ORDER BY rowid DESC LIMIT 20",
      )
      .all(actor) as Job[]
    return { records, jobs: [...jobs, ...recent.filter((j) => view.ids.has(j.recordId))] }
  })
}
