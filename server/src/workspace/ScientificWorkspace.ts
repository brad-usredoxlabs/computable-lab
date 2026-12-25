import { WorkingAssociations } from './WorkingAssociations.js'
import { canInspectPrompts } from '../ai/inferenceDiagnostics.js'
import type Database from 'better-sqlite3'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../server.js'
import type { SourceDocument } from '../ingestion/SourceFamilyExtractor.js'
import type { ProtocolCandidate } from '../ingestion/vendor-protocol/types.js'
import { object, token } from '../revisions/RecordRevisionService.js'
import { isActiveUser } from '../security/LocalIdentityService.js'
import { withReadActor } from '../security/SourceReadService.js'
import { Jobs, JobIssue, conflict, type Job, type NewJob } from './Jobs.js'

export type Extraction = {
  version: string
  model: string
  extract: (source: SourceDocument) => Promise<ProtocolCandidate>
}
const categories = ['protocol', 'formulation', 'material', 'instrument']
type Finding = { category: string; page: number; text: string; status: 'provisional' }
type Scan = { page: number; offset: number; findings: Finding[]; truncated: boolean }
const patterns = [
  /\b(protocols?|procedures?|standard operating procedure|SOP|experimental methods)\b/i,
  /\b(formulations?|recipes?|composition|ingredients?|buffer preparation)\b|\b\w+\s*(?:\+|with)\s*\d+(?:\.\d+)?\s*%/i,
  /\b(materials?|reagents?|consumables?|chemicals?)\b/i,
  /\b(instruments?|equipment|apparatus|devices?)\b/i,
]
// Evidence is copied from the source. Discovery never invents a recipe or creates inventory.
export function scanChunk(doc: SourceDocument, scan: Scan, selected: string[]) {
  const page = doc.pages[scan.page]!
  const end = Math.min(page.text.length, scan.offset + 32000)
  const text = page.text.slice(Math.max(0, scan.offset - 256), end)
  for (const line of text.split(/\r?\n/)) {
    for (const [index, category] of categories.entries()) {
      if (!selected.includes(category)) continue
      const match = patterns[index]!.exec(line)
      if (!match) continue
      const quote = line.slice(Math.max(0, match.index - 60), match.index + 180).trim()
      if (scan.findings.some((f) => f.text === quote && f.category === category && f.page === page.pageNumber))
        continue
      if (scan.findings.length >= 100) {
        scan.truncated = true
        break
      }
      scan.findings.push({ category, page: page.pageNumber, text: quote, status: 'provisional' })
    }
  }
  if (end === page.text.length) {
    scan.page++
    scan.offset = 0
  } else scan.offset = end
}
export class ScientificWorkspace {
  readonly associations: WorkingAssociations
  readonly jobs: Jobs
  constructor(
    private db: Database.Database,
    private ctx: AppContext,
    private extractor?: Extraction,
    idleMs = 15000,
  ) {
    this.associations = new WorkingAssociations(db, ctx)
    this.jobs = new Jobs(
      db,
      {
        discovery: {
          inference: false,
          run: async (job, signal, save) => {
            const doc = await this.document(job)
            const { selected, manual } = JSON.parse(job.input)
            const scan: Scan = {
              page: 0,
              offset: 0,
              findings: [],
              truncated: false,
              ...JSON.parse(job.checkpoint),
            }
            const size = doc.pages.reduce((n, p) => n + p.text.length, 0)
            if (!size) throw new JobIssue('No readable text. Check document extraction.')
            while (scan.page < doc.pages.length) {
              signal.throwIfAborted()
              scanChunk(doc, scan, selected)
              if (scan.page % 10 === 0 || scan.offset > 0 || scan.page === doc.pages.length) {
                save(
                  Math.min(99, Math.floor((100 * scan.page) / doc.pages.length)),
                  'Scanning page ' + Math.min(scan.page + 1, doc.pages.length) + ' of ' + doc.pages.length,
                  scan,
                )
                await new Promise<void>((done) => setImmediate(done))
              }
            }
            await this.document(job)
            if (selected.some((s: string) => s === 'protocol' || s === 'formulation'))
              this.associations.index(job.actor, job.source, job.revision, doc.pages)
            const protocol =
              selected.includes('protocol') &&
              (manual || scan.findings.some((f) => f.category === 'protocol') || patterns[0]!.test(doc.title))
            const small = size <= (manual ? 60000 : 16000) && doc.pages.length <= (manual ? 50 : 12)
            const next = protocol && small && this.extractor ? this.extractionJob(job, manual) : undefined
            const summary =
              scan.findings.length +
              (scan.truncated ? '+' : '') +
              ' provisional matches' +
              (protocol && !small
                ? ' · Large source, discovery only'
                : protocol && !this.extractor
                  ? ' · AI unavailable'
                  : '')
            return { result: scan.findings, summary, ...(next ? { next } : {}) }
          },
        },
        protocol: {
          inference: true,
          run: async (job, signal, save) => {
            const doc = await this.document(job)
            if (
              !this.extractor ||
              job.revision !== JSON.parse(job.input).revision ||
              JSON.parse(job.input).version !== this.extractor.version ||
              JSON.parse(job.input).model !== this.extractor.model
            )
              throw new JobIssue('Extractor changed. Start a new scan.')
            save(10, 'Extracting protocol with ' + this.extractor.model, {})
            const candidate = await withReadActor({ userId: job.actor }, () => this.extractor!.extract(doc))
            signal.throwIfAborted()
            await this.document(job)
            if (!candidate.steps.length) throw new JobIssue('No protocol steps verified. Review the source.')
            return {
              result: candidate,
              summary: 'Provisional protocol ready · ' + candidate.steps.length + ' steps',
            }
          },
        },
      },
      idleMs,
    )
  }
  private async document(job: Job): Promise<SourceDocument> {
    const record = await this.ctx.store.get(job.source)
    if (
      !record ||
      !isActiveUser(await this.ctx.store.get(job.actor)) ||
      !(await this.ctx.authorizationService.canAccess(job.actor, 'read', record))
    )
      throw new JobIssue('Source unavailable')
    if (token(record) !== job.revision) throw new JobIssue('Source changed. Start a new scan.')
    const p = object(record.payload)
    if (p.kind !== 'vendor-pdf') throw new JobIssue('Expected a document')
    return {
      id: record.recordId,
      title: String(p.title || record.recordId),
      fileName: String(object(p.file).file_name || record.recordId),
      pages: Array.isArray(p.extractedText) ? p.extractedText : [],
    }
  }
  private extractionJob(job: Job, manual: boolean): NewJob {
    const { actor, title, source, revision } = job
    const { version, model } = this.extractor!
    return {
      actor,
      title,
      source,
      revision,
      key: JSON.stringify(['protocol', source, revision, version, model]),
      kind: 'protocol',
      priority: manual ? 1 : 2,
      input: { version, model, revision },
    }
  }
  cached(actor: string, source: string, revision: string) {
    if (!this.extractor) return
    const row = this.db
      .prepare("SELECT result FROM work WHERE actor=? AND dedupe=? AND state='completed'")
      .get(actor, JSON.stringify(['protocol', source, revision, this.extractor.version, this.extractor.model])) as
      | { result: string }
      | undefined
    return row ? (JSON.parse(row.result) as ProtocolCandidate) : undefined
  }
  scan(actor: string, source: string, revision: string, title: string, selected = categories, manual = false) {
    const fields = [...new Set(selected)].sort()
    if (!fields.length || fields.some((f) => !categories.includes(f))) throw conflict('Select a mining category')
    return this.jobs.enqueue({
      actor,
      source,
      revision,
      title,
      kind: 'discovery',
      priority: manual ? 1 : 2,
      key: JSON.stringify([
        'discovery-v1',
        source,
        revision,
        fields,
        manual,
        this.extractor?.version,
        this.extractor?.model,
      ]),
      input: { selected: fields, manual },
    })
  }
  unread(actor: string) {
    return (
      this.db.prepare('SELECT count(*) AS n FROM notices WHERE actor=? AND seen=0').get(actor) as { n: number }
    ).n
  }
  async dashboard(actor: string) {
    const view = await this.ctx.sourceReads!.view({ userId: actor })
    const records = [...view.entries.values()].filter((r) => view.ids.has(r.recordId))
    const owned = records
      .filter(
        (r) =>
          (r.createdBy === actor || view.ownedIds?.has(r.recordId)) &&
          [
            'material',
            'material-spec',
            'material-instance',
            'formulation',
            'protocol',
            'local-protocol',
            'study',
            'experiment',
            'planned-run',
            'run',
            'instrument',
          ].includes(r.kind ?? ''),
      )
      .map(({ recordId, title, kind, updatedAt, createdAt, sourceRecordId }) => ({
        recordId,
        title,
        kind,
        source: sourceRecordId && view.ids.has(sourceRecordId) ? sourceRecordId : undefined,
        date: updatedAt ?? createdAt,
      }))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    const rows = this.db
      .prepare(
        'SELECT id,source,revision,kind,parent,state,progress,stage,created,updated,attempts,input FROM work WHERE actor=? ORDER BY updated DESC',
      )
      .all(actor) as Job[]
    const jobs = rows
      .filter((j) => view.ids.has(j.source))
      .map((j) => ({ ...j, title: view.entries.get(j.source)?.title || j.source, input: JSON.parse(j.input) }))
    const observed = (
      this.db
        .prepare(
          'SELECT id,kind,state,stage,created,updated,output FROM observed_jobs WHERE actor=? ORDER BY updated DESC',
        )
        .all(actor) as {
        id: string
        kind: string
        state: string
        stage: string
        created: number
        updated: number
        output?: string
      }[]
    ).map((o) => ({ ...o, output: o.output && view.ids.has(o.output) ? o.output : undefined }))
    const intake = (
      this.db
        .prepare('SELECT id,name,recordId,state,issue,policy FROM jobs WHERE actor=? ORDER BY rowid DESC')
        .all(actor) as { state: string; recordId: string }[]
    ).filter((j) => j.state !== 'saved' || view.ids.has(j.recordId))
    const notices = (
      this.db
        .prepare('SELECT id,source,job,message,seen,created FROM notices WHERE actor=? ORDER BY id DESC LIMIT 100')
        .all(actor) as { source: string }[]
    )
      .filter((n) => !n.source || view.ids.has(n.source))
      .map((n) => ({ ...n, title: view.entries.get(n.source)?.title }))
    return {
      jobs,
      intake,
      observed,
      notices,
      owned,
      unread: this.unread(actor),
      latestNotice: (
        this.db.prepare('SELECT max(id) AS id FROM notices WHERE actor=?').get(actor) as { id: number | null }
      ).id,
      documents: records
        .filter((r) => r.kind === 'vendor-pdf')
        .map(({ recordId, title }) => ({ recordId, title })),
    }
  }
  routes(app: FastifyInstance, user: (request: FastifyRequest) => Promise<string>) {
    app.get<{ Params: { run: string } }>('/workspace/links/:run', async (req, res) => {
      res.header('Cache-Control', 'no-store')
      return this.associations.read(await user(req), req.params.run)
    })
    app.post<{ Params: { run: string }; Body: Parameters<WorkingAssociations['remove']>[2] }>(
      '/workspace/links/:run/remove',
      async (req) => {
        const actor = await user(req)
        if (
          !req.body ||
          ![req.body.sourceId, req.body.sourceToken, req.body.role].every((v) => typeof v === 'string')
        )
          throw conflict('Missing link')
        this.associations.remove(actor, req.params.run, req.body)
        return { ok: true }
      },
    )
    app.get('/workspace/unread', async (req, res) => {
      res.header('Cache-Control', 'no-store')
      return { count: this.unread(await user(req)) }
    })
    app.get('/workspace', async (req, res) => {
      res.header('Cache-Control', 'no-store')
      return this.dashboard(await user(req))
    })
    app.post<{ Body: { through: number } }>('/workspace/read', async (req) => {
      const actor = await user(req)
      if (!Number.isSafeInteger(req.body?.through)) throw conflict('Missing notification ID')
      this.db.prepare('UPDATE notices SET seen=1 WHERE actor=? AND id<=?').run(actor, req.body.through)
      return { ok: true }
    })
    app.post<{ Body: { source: string; categories: string[] } }>('/workspace/mine', async (req) => {
      const actor = await user(req)
      if (typeof req.body?.source !== 'string' || !Array.isArray(req.body.categories))
        throw conflict('Choose a saved document and categories')
      const record = await this.ctx.store.get(req.body.source)
      if (
        !record ||
        !token(record) ||
        object(record.payload).kind !== 'vendor-pdf' ||
        !(await this.ctx.authorizationService.canAccess(actor, 'read', record))
      )
        throw conflict('Document unavailable')
      return {
        id: this.scan(
          actor,
          record.recordId,
          token(record)!,
          String(object(record.payload).title || record.recordId),
          req.body.categories,
          true,
        ),
      }
    })
    app.get<{ Params: { id: string }; Querystring: { offset?: string; frames?: string } }>(
      '/workspace/jobs/:id/diagnostics',
      async (req, res) => {
        res.header('Cache-Control', 'private, no-store')
        const actor = await user(req)
        const id = req.params.id
        const entry = this.jobs.diagnostics.get(actor, id)
        if (!entry) return res.code(404).send({ error: 'Diagnostics unavailable' })
        const offset = Number(req.query.offset ?? 0),
          frames = Number(req.query.frames ?? 0)
        if (![offset, frames].every((n) => Number.isSafeInteger(n) && n >= 0))
          throw conflict('Invalid diagnostic cursor')
        const job = this.db.prepare('SELECT * FROM work WHERE actor=? AND id=?').get(actor, id) as Job | undefined
        if (job) await this.document(job)
        else {
          if (!entry.sources.length || !isActiveUser(await this.ctx.store.get(actor)))
            throw conflict('Source unavailable')
          for (const source of entry.sources) {
            const record = await this.ctx.store.get(source)
            if (!record || !(await this.ctx.authorizationService.canAccess(actor, 'read', record)))
              throw conflict('Source unavailable')
          }
        }
        const inspect = canInspectPrompts(actor) && req.headers['x-cl-prompt-inspection'] === '1'
        return {
          text: entry.output.slice(offset),
          frames: inspect ? entry.prompts.slice(frames) : [],
          active: !entry.expiry,
        }
      },
    )
    app.get<{ Params: { id: string } }>('/workspace/jobs/:id', async (req, res) => {
      res.header('Cache-Control', 'no-store')
      const actor = await user(req)
      const job = this.db
        .prepare("SELECT * FROM work WHERE actor=? AND id=? AND state='completed'")
        .get(actor, req.params.id) as Job | undefined
      if (!job) throw conflict('Job unavailable')
      await this.document(job)
      const result = JSON.parse(job.result!)
      return {
        status: 'provisional',
        revision: job.revision,
        findings:
          job.kind === 'discovery'
            ? result
            : result.steps.map((s: ProtocolCandidate['steps'][number]) => ({
                category: 'protocol',
                text: s.sourceText,
                page: s.provenance.pageStart,
              })),
      }
    })
    app.post<{ Params: { id: string }; Body: { command: string } }>('/workspace/jobs/:id', async (req) => {
      this.jobs.control(await user(req), req.params.id, req.body?.command)
      return { ok: true }
    })
  }
}
