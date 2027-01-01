import { DiscoveryResults, type DiscoveryFinding as Finding } from './DocumentOccurrences.js'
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
type Scan = { page: number; offset: number; findings: Finding[]; truncated: boolean }
const findingKey = (f: Pick<Finding, 'page' | 'category' | 'text'>) =>
  JSON.stringify([f.page, f.category, f.text])
// Dedup index per Scan, rebuilt linearly from checkpointed findings on resume.
// Keeps duplicate checks O(1) per match instead of scanning the findings list per line.
const dedupeIndex = new WeakMap<Scan, Set<string>>()
const seenFindings = (scan: Scan) => {
  let seen = dedupeIndex.get(scan)
  if (!seen) {
    seen = new Set(scan.findings.map(findingKey))
    dedupeIndex.set(scan, seen)
  }
  return seen
}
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
      const key = findingKey({ page: page.pageNumber, category, text: quote })
      const seen = seenFindings(scan)
      if (seen.has(key)) continue
      seen.add(key)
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
  private readonly results: DiscoveryResults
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
        'gather-advice':{inference:true,run:async(job,signal)=>(await import('./GatherAdvice.js')).advise(this.ctx,job,signal)},
        discovery: {
          inference: false,
          run: async (job, signal, save) => {
            const doc = await this.document(job)
            const { selected, manual } = JSON.parse(job.input)
            // Old checkpoints could already be missing matches. Replay those
            // once from the immutable source, then resume with a bounded cursor.
            const previous = JSON.parse(job.checkpoint)
            const scan: Scan = { page: 0, offset: 0, findings: [], truncated: false }
            if (previous.format === 2) {
              scan.page = previous.page
              scan.offset = previous.offset
            }
            let total = this.results.append(job.id, [])
            let hasProtocol = previous.format === 2 && previous.hasProtocol === true
            const checkpoint = db.transaction(() => {
              total = this.results.append(job.id, scan.findings)
              hasProtocol ||= scan.findings.some((f) => f.category === 'protocol')
              save(
                Math.min(99, Math.floor((100 * scan.page) / doc.pages.length)),
                'Scanning page ' + Math.min(scan.page + 1, doc.pages.length) + ' of ' + doc.pages.length,
                { format: 2, page: scan.page, offset: scan.offset, hasProtocol },
              )
            })
            const size = doc.pages.reduce((n, p) => n + p.text.length, 0)
            if (!size) throw new JobIssue('No readable text. Check document extraction.')
            while (scan.page < doc.pages.length) {
              signal.throwIfAborted()
              scanChunk(doc, scan, selected)
              if (scan.page % 10 === 0 || scan.offset > 0 || scan.page === doc.pages.length) {
                checkpoint()
                scan.findings = []
                dedupeIndex.delete(scan)
                await new Promise<void>((done) => setImmediate(done))
              }
            }
            await this.document(job)
            if (selected.some((s: string) => s === 'protocol' || s === 'formulation'))
              this.associations.index(job.actor, job.source, job.revision, doc.pages)
            const protocol =
              selected.includes('protocol') && (manual || hasProtocol || patterns[0]!.test(doc.title))
            const small = size <= (manual ? 60000 : 16000) && doc.pages.length <= (manual ? 50 : 12)
            const next = protocol && small && this.extractor ? this.extractionJob(job, manual) : undefined
            const summary =
              total +
              ' provisional matches' +
              (protocol && !small
                ? ' · Large source, discovery only'
                : protocol && !this.extractor
                  ? ' · AI unavailable'
                  : '')
            return { result: { format: 2, total }, summary, ...(next ? { next } : {}) }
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
    this.results = new DiscoveryResults(db)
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
        'discovery-v2',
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
        .prepare('SELECT j.id,j.name,j.recordId,j.state,j.issue,j.policy,g.batch FROM jobs j LEFT JOIN gathered g ON g.actor=j.actor AND g.id=j.id WHERE j.actor=? ORDER BY j.rowid DESC')
        .all(actor) as { state: string; recordId: string }[]
    ).filter((j) => !['saved','review'].includes(j.state) || view.ids.has(j.recordId))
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
    app.get<{ Params: { id: string }; Querystring: { offset?: string; limit?: string } }>(
      '/workspace/jobs/:id',
      async (req, res) => {
        res.header('Cache-Control', 'no-store')
        const actor = await user(req)
        const job = this.db
          .prepare("SELECT * FROM work WHERE actor=? AND id=? AND state='completed'")
          .get(actor, req.params.id) as Job | undefined
        if (!job) throw conflict('Job unavailable')
        if(job.kind==='gather-advice'){
          const view=await this.ctx.sourceReads!.view({userId:actor})
          if(!view.ids.has(job.source))throw conflict('Source unavailable')
          const suggestion=JSON.parse(job.result!)
          return {status:'provisional',revision:job.revision,findings:suggestion?[{category:suggestion.documentType,text:suggestion.reason}]:[]}
        }
        await this.document(job)
        const result = JSON.parse(job.result!)
        if (job.kind !== 'discovery')
          return {
            status: 'provisional',
            revision: job.revision,
            findings: result.steps.map((s: ProtocolCandidate['steps'][number]) => ({
              category: 'protocol',
              text: s.sourceText,
              page: s.provenance.pageStart,
            })),
          }
        // Legacy discovery results are stored as a plain findings array; paginate it.
        const total = Array.isArray(result) ? result.length : result.total
        const { offset, limit } = req.query
        const parsedOffset = offset === undefined ? 0 : Number(offset)
        const parsedLimit = limit === undefined ? 100 : Number(limit)
        if (
          (offset !== undefined && (typeof offset !== 'string' || !/^[0-9]+$/.test(offset))) ||
          (limit !== undefined && (typeof limit !== 'string' || !/^[0-9]+$/.test(limit))) ||
          !Number.isSafeInteger(parsedOffset) ||
          parsedOffset < 0 ||
          !Number.isSafeInteger(parsedLimit) ||
          parsedLimit < 1 ||
          parsedLimit > 100
        )
          throw conflict('Invalid pagination. Use offset >= 0 and limit between 1 and 100.')
        return {
          status: 'provisional',
          revision: job.revision,
          total,
          findings: Array.isArray(result)
            ? result.slice(parsedOffset, parsedOffset + parsedLimit)
            : this.results.list(job.id, parsedOffset, parsedLimit),
          nextOffset: parsedOffset + parsedLimit < total ? parsedOffset + parsedLimit : null,
        }
      },
    )
    app.post<{ Params: { id: string }; Body: { command: string } }>('/workspace/jobs/:id', async (req) => {
      this.jobs.control(await user(req), req.params.id, req.body?.command)
      return { ok: true }
    })
  }
}
