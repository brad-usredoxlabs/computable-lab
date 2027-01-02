import { homedir } from 'node:os'
import { googleMail } from '../../workspace/GoogleMail.js'
import { isActiveUser, LOCAL_ADMIN_USER_ID } from '../../security/LocalIdentityService.js'
import { validatePdfBytes } from '../../vendor-documents/pdfAcquisition.js'
import {
  fetchPaperResource,
  paperPolicy,
  publisherDoi,
  landingDoi,
} from '../../knowledge/paper/PaperAcquisition.js'
import {
  classify,
  downloadSource,
  emailPaperMatch,
  gatherPaper,
  publicationFromUrl,
} from '../../workspace/GatherSources.js'
import { PaperSourceWorkbench } from '../../knowledge/paper/PaperSourceWorkbench.js'
import type { ArtifactBlobStore } from '../../ingestion/ArtifactBlobStore.js'
import { Gather } from '../../workspace/Gather.js'
import { ReadAccessError } from '../../security/SourceReadService.js'
import { setTimeout as delay } from 'node:timers/promises'
import { ScientificWorkspace, type Extraction } from '../../workspace/ScientificWorkspace.js'
import { token } from '../../revisions/RecordRevisionService.js'
import { documentInventory } from '../../retrieval/DocumentInventory.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, rm } from 'node:fs/promises'
import { vendorPdfArtifactRoot } from '../../vendor-documents/pdfAcquisition.js'
import { join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import Database from 'better-sqlite3'
import type { AppContext } from '../../server.js'
import type { LibraryResult, VendorSearchHandlers } from '../handlers/VendorSearchHandlers.js'
import { documentFormatFor } from '../../extract/decodeAttachment.js'

const maxBytes = 128 * 1024 * 1024
type Job = {
  id: string
  actor: string
  name: string
  path: string
  recordId: string
  sha: string
  web: string | null
  policy: string
}
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode })

export async function registerDocumentLibrary(
  app: FastifyInstance,
  ctx: AppContext,
  documents: VendorSearchHandlers,
  extraction?: Extraction,
  blobs?: ArtifactBlobStore,
) {
  const papers = blobs ? new PaperSourceWorkbench(ctx, blobs) : undefined
  const root = join(ctx.workspaceRoot, 'var', 'document-intake')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const db = new Database(join(root, 'jobs.sqlite'))
  await chmod(join(root, 'jobs.sqlite'), 0o600)
  db.exec(`CREATE TABLE IF NOT EXISTS jobs(
    actor TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,path TEXT NOT NULL,
    sha TEXT NOT NULL,recordId TEXT NOT NULL,state TEXT NOT NULL,issue TEXT,started INTEGER,
    PRIMARY KEY(actor,id))`)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('jobs') WHERE name='web'").get())
    db.exec('ALTER TABLE jobs ADD COLUMN web TEXT')
  if (!db.prepare("SELECT 1 FROM pragma_table_info('jobs') WHERE name='policy'").get())
    db.exec("ALTER TABLE jobs ADD COLUMN policy TEXT DEFAULT 'automatic'")
  const workspace = new ScientificWorkspace(db, ctx, extraction)
  const gather = new Gather(db)
  workspace.jobs.batchChanged = (actor, id) => gather.changed(actor, id)
  ctx.scientificWorkspace = workspace
  workspace.routes(app, user)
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
      let downloading = false
      try {
        const item = gather.item(job.actor, job.id)
        if (!isActiveUser(await ctx.store.get(job.actor))) throw Error('Inactive uploader')
        const source: LibraryResult | undefined = item?.attachment
          ? undefined
          : job.web
            ? JSON.parse(job.web)
            : item?.kind === 'url'
              ? { url: item.value, title: new URL(item.value).hostname, query: '' }
              : undefined
        const advice = (source: string, revision: string | undefined, title: string, version?: string) => {
          if (!item || !revision || job.policy === 'reference' || !extraction || !ctx.appConfig?.ai) return
          const input = { purpose: item.purpose, project: item.project, version }
          const id = workspace.jobs.enqueue({
            actor: job.actor,
            source,
            revision,
            title,
            kind: 'gather-advice',
            priority: 2,
            key: JSON.stringify(['gather-v1', source, revision, input, extraction.model]),
            input,
          })
          db.prepare('UPDATE gathered SET adviceId=? WHERE actor=? AND id=?').run(id, job.actor, job.id)
        }
        const emailed =
          item?.acquisition === 'email' && papers && /\.pdf$/i.test(job.name)
            ? await readFile(path)
            : undefined
        if (emailed && createHash('sha256').update(emailed).digest('hex') !== job.sha)
          throw Error('File changed')
        const matched = emailed && papers ? await emailPaperMatch(papers, job.actor, emailed) : undefined
        if (
          item &&
          (matched || (item.attachmentRole && item.parentPaper && item.browserSource && item.parentItem))
        ) {
          if (!papers) throw Error('Paper storage unavailable')
          const bytes = emailed ?? (await readFile(path))
          if (createHash('sha256').update(bytes).digest('hex') !== job.sha) throw Error('File changed')
          const id = matched ?? item.parentPaper!
          const route = '/library?doc=' + encodeURIComponent(id)
          const main = !!matched || item.attachmentRole === 'pdf'
          if (matched)
            await papers.acquire(job.actor, id, bytes, job.name, undefined, {
              email: true,
              missingOnly: true,
            })
          else if (main)
            await papers.acquire(job.actor, id, bytes, job.name, {
              url: item.browserSource!,
              missingOnly: true,
              printed: item.acquisition === 'browser-print',
            })
          else
            await papers.attachSupplement(
              job.actor,
              id,
              job.name,
              item.browserSource!,
              bytes,
              item.acquisition === 'browser-print',
            )
          const record = await ctx.store.get(id)
          db.transaction(() => {
            db.prepare("UPDATE jobs SET recordId=?,state='saved',issue=NULL WHERE actor=? AND id=?").run(
              id,
              job.actor,
              job.id,
            )
            if (main) {
              const attachmentAttempt = {
                at: Date.now(),
                via: matched ? 'email' : (item.acquisition ?? 'upload'),
                doi: undefined,
                pmid: undefined,
                pmcid: undefined,
                requests: [],
                outcome: 'saved',
              }
              gather.recordAttempt(job.actor, job.id, attachmentAttempt)
              const completed = db
                .prepare(
                  "UPDATE jobs SET state='saved',issue=NULL WHERE actor=? AND recordId=? AND state='abstract-only' RETURNING id",
                )
                .all(job.actor, id) as { id: string }[]
              for (const parent of completed) {
                gather.recordAttempt(job.actor, parent.id, attachmentAttempt)
                gather.complete(job.actor, parent.id, route)
              }
              if (record) advice(id, token(record), job.name)
            }
            gather.complete(job.actor, job.id, route)
          })()
          await rm(path, { force: true }).catch(() => {})
          continue
        }
        const paper = async (
          kind: string,
          value: string,
          data?: Buffer,
          landing?: { url: string; bytes: Buffer; printed?: boolean },
          publication?: Awaited<ReturnType<typeof publicationFromUrl>>,
        ) => {
          if (!papers) throw Error('Paper storage unavailable')
          const result = await gatherPaper(
            papers,
            job.actor,
            kind,
            value,
            data,
            job.name,
            landing ?? (source ? { url: source.url } : undefined),
            publication,
            item?.acquisition === 'email',
          )
          const record = await ctx.store.get(result.id)
          db.transaction(() => {
            gather.recordAttempt(job.actor, job.id, result.attempt)
            if (record && result.ready) advice(result.id, token(record), result.title, result.version)
            db.prepare('UPDATE jobs SET recordId=?,name=?,state=?,issue=? WHERE actor=? AND id=?').run(
              result.id,
              result.title,
              result.ready ? 'saved' : result.abstractOnly ? 'abstract-only' : 'review',
              result.ready
                ? result.missingSupplements
                  ? result.missingSupplements + ' supplemental file(s) unavailable. See Library.'
                  : null
                : result.abstractOnly
                  ? 'Abstract saved. ' + (result.message ?? 'Retry or attach a copy.')
                  : 'CL could not retrieve a PDF or abstract. Attach a permitted PDF or retry.',
              job.actor,
              job.id,
            )
            gather.complete(job.actor, job.id, result.route, undefined, result.reused)
          })()
          if (result.ready) await rm(path, { force: true }).catch(() => {})
        }
        const resolvePaper = async (doi: string, landing?: { url: string; bytes: Buffer }) => {
          db.prepare('UPDATE gathered SET paperDoi=? WHERE actor=? AND id=?').run(doi, job.actor, job.id)
          await paper('doi', doi, undefined, landing)
        }
        if (item?.paperDoi && !item.attachment) {
          await paper('doi', item.paperDoi)
          continue
        }
        if (
          item?.attachment &&
          (item.paperDoi || ['pmid', 'doi'].includes(item.kind) || item.hint === 'paper')
        ) {
          const bytes = await readFile(path)
          if (createHash('sha256').update(bytes).digest('hex') !== job.sha) throw Error('File changed')
          await paper(item.paperDoi ? 'doi' : item.kind, item.paperDoi ?? item.value, bytes)
          continue
        }
        if (item && ['pmid', 'doi'].includes(item.kind)) {
          await paper(item.kind, item.value)
          continue
        }
        let fetched: { data: Buffer; fileName: string; textOnly: boolean; url?: string } | undefined
        if (source) {
          const mayBePaper = item && papers && ['auto', 'paper'].includes(item.hint)
          const publication = mayBePaper && (await publicationFromUrl(source.url))
          if (publication) {
            await paper('url', source.url, undefined, undefined, publication)
            continue
          }
          const doi = mayBePaper && (await publisherDoi(source.url))
          if (doi) {
            await resolvePaper(doi)
            continue
          }
          downloading = true
          try {
            fetched = item
              ? await downloadSource(source.url, maxBytes)
              : await documents.fetchLibraryResult(source, path, maxBytes)
          } finally {
            await rm(path, { force: true, recursive: true })
          }
          downloading = false
          if (mayBePaper && fetched.fileName === 'source.html') {
            const declared = landingDoi(fetched.data)
            if (declared) {
              await resolvePaper(declared, { url: fetched.url ?? source.url, bytes: fetched.data })
              continue
            }
          }
          job.sha = createHash('sha256').update(fetched.data).digest('hex')
          job.recordId = 'VPDF-' + job.sha.slice(0, 12).toUpperCase()
          db.prepare('UPDATE jobs SET sha=?,recordId=? WHERE actor=? AND id=?').run(
            job.sha,
            job.recordId,
            job.actor,
            job.id,
          )
        }
        const original = item?.attachment ?? fetched?.fileName ?? job.name
        const staged = item ? (emailed ?? fetched?.data ?? (await readFile(path))) : undefined
        if (staged && createHash('sha256').update(staged).digest('hex') !== job.sha)
          throw Error('File changed')
        const type = item && staged ? await classify(staged, original, item.hint) : 'document'
        if (item && staged && type === 'paper') {
          await paper(
            item.kind,
            item.value,
            staged,
            item.browserSource
              ? { url: item.browserSource, bytes: staged, printed: item.acquisition === 'browser-print' }
              : undefined,
          )
          continue
        }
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
          const fileName = type === 'sequence' ? original + '.txt' : original
          const format = await documentFormatFor(fileName)
          if (!format) throw Error('Format unavailable')
          const data = staged ?? fetched?.data ?? (await readFile(path))
          if (!fetched && createHash('sha256').update(data).digest('hex') !== job.sha)
            throw Error('Staged file changed')
          const result = await documents.saveDocumentBytes({
            data,
            fileName,
            format,
            acquisitionEngine:
              item?.acquisition ??
              (item?.attachment ? 'upload' : item?.kind === 'url' ? 'paste' : source ? 'exa' : 'upload'),
            ...(type === 'safety_data_sheet' || type === 'sequence' ? { documentType: type } : {}),
            ...(item?.browserSource ? { url: item.browserSource } : {}),
            ...(source
              ? {
                  url: source.url,
                  title: source.title,
                  vendor: source.vendor,
                  ingestQuery: source.query,
                  textOnly: !!fetched?.textOnly,
                }
              : {}),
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
        db.transaction(() => {
          finish.run('saved', issue ?? null, job.actor, job.id)
          const revision = token(saved)
          const work =
            type === 'document' && revision && job.policy !== 'reference'
              ? workspace.scan(job.actor, job.recordId, revision, job.name)
              : undefined
          if (item) {
            if (type !== 'sequence') advice(job.recordId, revision, job.name)
            const sequence = type === 'sequence' && job.policy !== 'reference'
            if (sequence) finish.run('review', 'Review the sequence alphabet and import.', job.actor, job.id)
            gather.complete(
              job.actor,
              job.id,
              sequence
                ? '/sequences/library?gather=' +
                    job.id +
                    (item.project ? '&project=' + encodeURIComponent(item.project) : '')
                : '/library?doc=' + encodeURIComponent(job.recordId),
              work,
              !!existing,
            )
          } else
            workspace.jobs.notify(
              job.actor,
              job.id,
              job.recordId,
              issue ? 'Saved with a warning' : 'Document saved',
            )
        })()
        await rm(path, { force: true }).catch(() => app.log.warn('Could not remove staged document'))
      } catch (err) {
        app.log.warn({ err, jobId: job.id }, 'Background document intake failed')
        db.transaction(() => {
          finish.run(
            'failed',
            downloading
              ? 'Download failed. Retry or open the original and upload the file.'
              : 'Unable to save this document. Check access and retry.',
            job.actor,
            job.id,
          )
          workspace.jobs.notify(job.actor, job.id, '', 'Document intake failed')
        })()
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
  async function stageUpload(
    actor: string,
    id: string,
    name: string,
    input: Readable,
    policy: string,
    replacing = false,
  ) {
    const member = gather.item(actor, id)
    const path = randomUUID()
    const full = join(root, path)
    const hash = createHash('sha256')
    let size = 0,
      keep = false
    try {
      await pipeline(
        input,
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
      const prior = db.prepare('SELECT sha,state,name FROM jobs WHERE actor=? AND id=?').get(actor, id) as
        | { sha: string; state: string; name: string }
        | undefined
      if (
        replacing &&
        (prior?.state === 'failed' || prior?.state === 'review' || prior?.state === 'abstract-only')
      ) {
        if (!(await documentFormatFor(name))) throw fail(415, 'Unsupported document type.')
        db.transaction(() => {
          const match = db
            .prepare(
              "UPDATE jobs SET path=?,sha=?,recordId=?,state='waiting',issue=NULL WHERE actor=? AND id=? AND (state='failed' OR (state IN ('review','abstract-only') AND recordId LIKE 'PSR-%'))",
            )
            .run(path, sha, 'VPDF-' + sha.slice(0, 12).toUpperCase(), actor, id)
          if (!match.changes) throw fail(409, 'Source is no longer waiting for upload.')
          db.prepare('UPDATE gathered SET attachment=?,route=NULL WHERE actor=? AND id=?').run(
            name,
            actor,
            id,
          )
          gather.changed(actor, id)
        })()
        keep = true
      } else if (prior?.state === 'pending' && member && prior.name === name) {
        keep = !!db
          .prepare(
            "UPDATE jobs SET path=?,sha=?,recordId=?,state='waiting' WHERE actor=? AND id=? AND state='pending'",
          )
          .run(path, sha, 'VPDF-' + sha.slice(0, 12).toUpperCase(), actor, id).changes
        if (!keep) throw fail(409, 'Transfer changed.')
      } else if (prior && prior.sha !== sha) throw fail(409, 'Upload ID already used.')
      if (!prior) {
        db.prepare(
          "INSERT INTO jobs(actor,id,name,path,sha,recordId,state,policy) VALUES(?,?,?,?,?,?,'waiting',?)",
        ).run(actor, id, name, path, sha, 'VPDF-' + sha.slice(0, 12).toUpperCase(), policy)
        keep = true
      }
      setImmediate(start)
      return { id }
    } finally {
      if (!keep) await rm(full, { force: true })
    }
  }

  app.addHook('onClose', async () => {
    stopping = true
    await worker
    await workspace.jobs.close()
    db.close()
  })
  const mailboxDir = join(
    homedir(),
    '.config',
    'computable-lab',
    'connectors',
    createHash('sha256').update(resolve(ctx.workspaceRoot)).digest('hex'),
  )
  const admin = async (actor: string) => {
    if (!isActiveUser(await ctx.store.get(actor))) return false
    if (actor === LOCAL_ADMIN_USER_ID) return true
    return (await ctx.store.list({ kind: 'role-grant' })).some((record) => {
      const grant = record.payload as Record<string, unknown>
      return (
        grant.userId === actor &&
        !grant.lifecycleId &&
        Array.isArray(grant.roles) &&
        grant.roles.includes('admin')
      )
    })
  }
  googleMail(
    app,
    mailboxDir,
    admin,
    async (request) => {
      if (!request.headers['x-cl-session']) return
      return (
        (await ctx.localIdentityService.resolveRequestUser(request, { requireSessionIdentity: true }))
          .userId ?? undefined
      )
    },
    async (actor, { manifest, contents }, receipt) => {
      const view = await ctx.sourceReads!.view({ userId: actor })
      if (
        manifest.project &&
        (!view.ids.has(manifest.project) || view.entries.get(manifest.project)?.kind !== 'study')
      )
        throw Error('Project unavailable')
      if (!gather.list(actor, view.ids, manifest.id).length)
        gather.create(actor, manifest, documents, view.ids)
      db.prepare(
        `INSERT OR IGNORE INTO mail_receipts(actor,batch,message,sender,mailbox,matched,configuredBy,acceptedAt,version,received,hashes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        actor,
        manifest.id,
        receipt.message,
        receipt.sender,
        receipt.mailbox,
        receipt.matched,
        receipt.configuredBy,
        receipt.acceptedAt,
        receipt.version,
        Date.now(),
        JSON.stringify(
          contents.map((s) => createHash('sha256').update(Buffer.from(s, 'base64')).digest('hex')),
        ),
      )
      for (const [index, item] of manifest.items.entries()) {
        const prior = db.prepare('SELECT name,state FROM jobs WHERE actor=? AND id=?').get(actor, item.id) as
          | { name: string; state: string }
          | undefined
        if (!prior) throw Error('Missing intake item')
        if (prior.state === 'pending')
          await stageUpload(
            actor,
            item.id,
            prior.name,
            Readable.from(Buffer.from(contents[index]!, 'base64')),
            'reference',
          )
      }
    },
    async (custodian, project) => {
      if (!isActiveUser(await ctx.store.get(custodian))) return false
      if (!project) return true
      const record = await ctx.store.get(project)
      return (
        !!record &&
        (record.payload as { kind?: string }).kind === 'study' &&
        (await ctx.authorizationService.canAccess(custodian, 'write', record))
      )
    },
  )
  app.addHook('onReady', async () => {
    workspace.jobs.start()
    start()
  })
  async function user(request: FastifyRequest) {
    const actor = await ctx.localIdentityService.resolveRequestUser(request, {
      requireSessionIdentity: !!request.headers['x-cl-session'],
    })
    if (!actor.userId) throw fail(401, 'Log in to use the document library.')
    return actor.userId
  }
  app.post('/gather', async (req, reply) => {
    const actor = await user(req)
    const result = gather.create(
      actor,
      req.body,
      documents,
      (await ctx.sourceReads!.view({ userId: actor })).ids,
    )
    setImmediate(start)
    return reply.code(202).send(result)
  })
  app.get<{ Querystring: { batch?: string; doc?: string } }>('/gather', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = await user(req)
    return {
      batches: gather.list(
        actor,
        (await ctx.sourceReads!.view({ userId: actor })).ids,
        req.query.batch,
        req.query.doc,
        !!req.headers['x-cl-session'],
      ),
    }
  })
  app.get<{ Params: { id: string } }>('/gather/:id/sequence', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = await user(req)
    const row = db
      .prepare("SELECT recordId,name,sha FROM jobs WHERE actor=? AND id=? AND state='review'")
      .get(actor, req.params.id) as { recordId: string; name: string; sha: string } | undefined
    if (!row || !gather.item(actor, req.params.id)) throw fail(404, 'Sequence unavailable.')
    const record = await ctx.store.get(row.recordId)
    if (!record || !(await ctx.authorizationService.canAccess(actor, 'read', record)))
      throw fail(404, 'Sequence unavailable.')
    const file = (record.payload as { file?: { stored_path: string; size_bytes: number } }).file
    if (!file || file.size_bytes > 1048576) throw fail(400, 'Choose a FASTA file under 1 MB.')
    const expected = resolve(vendorPdfArtifactRoot(ctx.workspaceRoot), row.sha.slice(0, 12) + '.txt')
    if (resolve(ctx.workspaceRoot, file.stored_path) !== expected)
      throw fail(409, 'Unexpected sequence path.')
    const data = await readFile(expected)
    if (createHash('sha256').update(data).digest('hex') !== row.sha) throw fail(409, 'Source changed.')
    return { name: row.name, text: data.toString() }
  })
  app.post<{ Params: { id: string } }>('/documents/search-results/:id', async (request, reply) => {
    const actor = await user(request)
    const { id } = request.params
    const source = documents.libraryResult(id)
    if (!source) throw fail(410, 'Search result expired. Run the search again.')
    const policy = request.headers['x-mining-policy'] ?? 'automatic'
    if (policy !== 'automatic' && policy !== 'reference') throw fail(400, 'Invalid mining policy')
    db.prepare(
      "INSERT OR IGNORE INTO jobs(actor,id,name,path,sha,recordId,state,web,policy) VALUES(?,?,?,?,'','','waiting',?,?)",
    ).run(actor, id, source.title, randomUUID(), JSON.stringify(source), policy)
    setImmediate(start)
    return reply.code(202).send({ id })
  })
  app.addContentTypeParser('application/octet-stream', (_, stream, done) => done(null, stream))
  app.post<{ Body: Readable | { pdfUrl: string } }>(
    '/documents/uploads',
    { bodyLimit: maxBytes },
    async (request, reply) => {
      const actor = await user(request)
      const id = String(request.headers['x-upload-id'] ?? '')
      const policy = request.headers['x-mining-policy'] ?? 'automatic'
      if (policy !== 'automatic' && policy !== 'reference') throw fail(400, 'Invalid mining policy')
      let name = ''
      try {
        name = decodeURIComponent(String(request.headers['x-file-name'] ?? ''))
      } catch {
        /* invalid filename */
      }
      if (!/^[a-z0-9-]{16,80}$/i.test(id) || !name || name.length > 255 || /[\/\\\x00-\x1f]/.test(name))
        throw fail(400, 'Invalid document name or upload ID.')
      const member = gather.item(actor, id)
      const replacing = member && member.kind !== 'file'
      if (replacing) {
        const row = db.prepare('SELECT recordId FROM jobs WHERE actor=? AND id=?').get(actor, id) as {
          recordId: string
        }
        if (
          row.recordId.startsWith('PSR-') &&
          !(await ctx.sourceReads!.view({ userId: actor })).ids.has(row.recordId)
        )
          throw fail(404, 'Source unavailable.')
      }
      if (
        replacing &&
        (member.paperDoi || ['pmid', 'doi'].includes(member.kind)) &&
        !name.toLowerCase().endsWith('.pdf')
      )
        throw fail(415, 'Choose a PDF.')
      if ((member?.attachmentRole || member?.acquisition) && member.value !== name)
        throw fail(409, 'File name changed.')
      if (!member && !(await documentFormatFor(name))) throw fail(415, 'Unsupported document type.')
      let input = request.body
      if (!(input instanceof Readable)) {
        // Signed links expire quickly. Resolve now and stage only the validated bytes.
        if (
          !replacing ||
          typeof input?.pdfUrl !== 'string' ||
          input.pdfUrl.length > 16384 ||
          !/^https:\/\//i.test(input.pdfUrl) ||
          !name.endsWith('.pdf')
        )
          throw fail(415, 'Choose a PDF or paste a direct HTTPS PDF link.')
        const row = db
          .prepare(
            "SELECT id FROM jobs WHERE actor=? AND id=? AND state IN ('review','abstract-only') AND recordId LIKE 'PSR-%'",
          )
          .get(actor, id)
        if (!row) throw fail(409, 'This paper is no longer waiting for a PDF.')
        try {
          const pdf = await fetchPaperResource(input.pdfUrl, paperPolicy.maxPdfBytes, 'application/pdf')
          validatePdfBytes(pdf.bytes, pdf.contentType)
          input = Readable.from(pdf.bytes)
        } catch {
          throw fail(422, 'Could not download a PDF. Try a fresh link or attach the downloaded file.')
        }
      }
      if (Number(request.headers['content-length']) > maxBytes)
        throw fail(413, 'Choose a document up to 128 MiB.')
      const receipt = await stageUpload(actor, id, name, input, policy, !!replacing)
      return reply.code(202).send(receipt)
    },
  )
  app.post<{ Params: { id: string }; Body: { publicOnly?: boolean } }>(
    '/documents/uploads/:id/retry',
    async (request, reply) => {
      const actor = await user(request)
      const member = gather.item(actor, request.params.id)
      if (request.body?.publicOnly && (!member || member.kind === 'file' || member.attachment))
        throw fail(404, 'No public transfer found.')
      if (member) {
        const row = db
          .prepare('SELECT recordId FROM jobs WHERE actor=? AND id=?')
          .get(actor, request.params.id) as { recordId: string }
        if (
          row.recordId.startsWith('PSR-') &&
          !(await ctx.sourceReads!.view({ userId: actor })).ids.has(row.recordId)
        )
          throw fail(404, 'Source unavailable.')
      }
      const changed = db
        .prepare(
          "UPDATE jobs SET state='waiting',issue=NULL WHERE actor=? AND id=? AND (state='failed' OR (state IN ('review','abstract-only') AND recordId LIKE 'PSR-%'))",
        )
        .run(actor, request.params.id)
      if (!changed.changes) throw fail(404, 'No failed upload found.')
      gather.changed(actor, request.params.id)
      setImmediate(start)
      return reply.code(202).send({ id: request.params.id, batch: member?.batch })
    },
  )
  app.delete<{ Params: { id: string } }>('/documents/uploads/:id', async (request, reply) => {
    const actor = await user(request)
    if (gather.item(actor, request.params.id)) throw fail(409, 'Keep the batch receipt.')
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
    // A saving upload may publish its metadata between the snapshot and
    // permission verification. Discard the entire view and retry briefly.
    const reads = ctx.sourceReads
    const view = await reads.view({ userId: actor }).catch(async (error: unknown) => {
      if (
        !(error instanceof ReadAccessError) ||
        error.status !== 503 ||
        !error.message.startsWith('Source metadata is stale')
      )
        throw error
      await delay(100)
      return reads.view({ userId: actor })
    })
    const records = documentInventory(ctx, view)
    const jobs = db
      .prepare(
        "SELECT id,name,state,issue,json_extract(web,'$.url') AS url FROM jobs WHERE actor=? AND state!='saved' AND NOT EXISTS(SELECT 1 FROM gathered g WHERE g.actor=jobs.actor AND g.id=jobs.id) ORDER BY rowid DESC",
      )
      .all(actor)
    const recent = db
      .prepare(
        "SELECT id,name,recordId,state,issue FROM jobs WHERE actor=? AND state='saved' ORDER BY rowid DESC LIMIT 20",
      )
      .all(actor) as Job[]
    return { records, jobs: [...jobs, ...recent.filter((j) => view.ids.has(j.recordId))] }
  })
}
