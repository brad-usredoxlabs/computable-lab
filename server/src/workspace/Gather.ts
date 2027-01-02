import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { VendorSearchHandlers } from '../api/handlers/VendorSearchHandlers.js'
import { conflict } from './Jobs.js'

const key = z.string().regex(/^[a-z0-9-]{16,80}$/i)
const name = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[^/\\\x00-\x1f]+$/)
const manifest = z
  .object({
    id: key,
    purpose: z.string().trim().max(2000).default(''),
    project: z.string().max(160).optional(),
    parentItem: key.optional(),
    reference: z.boolean().default(false),
    items: z
      .array(
        z
          .object({
            id: key,
            kind: z.enum(['file', 'result', 'url', 'doi', 'pmid']),
            value: z.string().trim().min(1).max(2048),
            acquisition: z.enum(['browser-print', 'email']).optional(),
            browserSource: z
              .string()
              .url()
              .max(2048)
              .refine((raw) => {
                if (!URL.canParse(raw)) return false
                const u = new URL(raw)
                return (
                  ['http:', 'https:'].includes(u.protocol) &&
                  !u.search &&
                  !u.hash &&
                  !u.username &&
                  !u.password
                )
              })
              .optional(),
            attachmentRole: z.enum(['pdf', 'supplement']).optional(),
            providers: z
              .array(
                z.enum([
                  'Library',
                  'Google Scholar',
                  'Europe PMC',
                  'OpenAlex',
                  'Semantic Scholar',
                  'Crossref',
                  'Exa',
                ]),
              )
              .max(7)
              .optional(),
            as: z.enum(['auto', 'paper', 'document', 'sequence', 'safety_data_sheet']).default('auto'),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
type Item = {
  id: string
  name: string
  recordId: string
  state: string
  issue: string | null
  workId: string | null
  adviceId: string | null
  route: string | null
  reused: number
  kind: string
  value: string
}
export class Gather {
  constructor(private db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS batches(actor TEXT,id TEXT,digest TEXT,purpose TEXT,project TEXT,created INTEGER,summary TEXT,PRIMARY KEY(actor,id));
 CREATE TABLE IF NOT EXISTS gathered(actor TEXT,id TEXT,batch TEXT,kind TEXT,value TEXT,hint TEXT,workId TEXT,route TEXT,reused INTEGER DEFAULT 0,PRIMARY KEY(actor,id));
 CREATE TABLE IF NOT EXISTS mail_receipts(actor TEXT,batch TEXT,message TEXT,sender TEXT,mailbox TEXT,matched TEXT,
   configuredBy TEXT,acceptedAt TEXT,version TEXT,received INTEGER,hashes TEXT,PRIMARY KEY(actor,batch,mailbox,message));
 CREATE INDEX IF NOT EXISTS by_batch ON gathered(actor,batch);`)
    if (!db.prepare("SELECT 1 FROM pragma_table_info('gathered') WHERE name='adviceId'").get())
      db.exec('ALTER TABLE gathered ADD COLUMN adviceId TEXT')
    if (!db.prepare("SELECT 1 FROM pragma_table_info('gathered') WHERE name='attachment'").get())
      db.exec('ALTER TABLE gathered ADD COLUMN attachment TEXT')
    for (const col of [
      'parentItem',
      'browserSource',
      'attachmentRole',
      'parentPaper',
      'acquisition',
      'history',
    ]) {
      if (!db.prepare("SELECT 1 FROM pragma_table_info('gathered') WHERE name=?").get(col))
        db.exec('ALTER TABLE gathered ADD COLUMN ' + col + ' TEXT')
    }
    if (!db.prepare("SELECT 1 FROM pragma_table_info('gathered') WHERE name='providers'").get())
      db.exec('ALTER TABLE gathered ADD COLUMN providers TEXT')
    if (!db.prepare("SELECT 1 FROM pragma_table_info('gathered') WHERE name='paperDoi'").get())
      db.exec('ALTER TABLE gathered ADD COLUMN paperDoi TEXT')
  }
  create(actor: string, input: unknown, docs: VendorSearchHandlers, ids: ReadonlySet<string>) {
    const parsed = manifest.safeParse(input)
    if (!parsed.success) throw conflict('Check the batch and its source identifiers.')
    const b = parsed.data
    if (b.project && !ids.has(b.project)) throw conflict('Project unavailable.')
    const digest = createHash('sha256').update(JSON.stringify(b)).digest('hex')
    this.db.transaction(() => {
      const prior = this.db.prepare('SELECT digest FROM batches WHERE actor=? AND id=?').get(actor, b.id) as
        | { digest: string }
        | undefined
      if (prior) {
        if (prior.digest !== digest) throw conflict('Batch ID already used.')
        return
      }
      const parent = b.parentItem
        ? (this.db
            .prepare(
              `
        SELECT j.recordId,j.state,b.project,b.purpose FROM jobs j
        JOIN gathered g ON g.actor=j.actor AND g.id=j.id
        JOIN batches b ON b.actor=g.actor AND b.id=g.batch WHERE j.actor=? AND j.id=?
      `,
            )
            .get(actor, b.parentItem) as
            | { recordId: string; state: string; project: string | null; purpose: string }
            | undefined)
        : undefined
      if (
        b.parentItem &&
        (!parent || !ids.has(parent.recordId) || (parent.project && !ids.has(parent.project)))
      )
        throw conflict('Origin unavailable.')
      if (b.items.filter((i) => i.attachmentRole === 'pdf').length > 1)
        throw conflict('Choose only one main PDF.')
      this.db
        .prepare('INSERT INTO batches VALUES(?,?,?,?,?,?,NULL)')
        .run(
          actor,
          b.id,
          digest,
          b.purpose || parent?.purpose || '',
          b.project ?? parent?.project ?? null,
          Date.now(),
        )
      for (const i of b.items) {
        if (i.acquisition === 'email' && (i.kind !== 'file' || i.browserSource || i.attachmentRole))
          throw conflict('Email intake accepts local attachments only.')
        if (
          i.acquisition === 'browser-print' &&
          (i.kind !== 'file' || !i.browserSource || !/\.pdf$/i.test(i.value))
        )
          throw conflict('A browser print must be a PDF with a source.')
        if (
          i.attachmentRole &&
          (!i.browserSource ||
            i.kind !== 'file' ||
            !parent?.recordId.startsWith('PSR-') ||
            (i.attachmentRole === 'pdf' && (parent.state !== 'abstract-only' || !/\.pdf$/i.test(i.value))))
        )
          throw conflict('Choose a valid file for the original paper.')
        const hit = i.kind === 'result' ? docs.libraryResult(i.value) : undefined
        if (i.kind === 'result' && !hit) throw conflict('Search expired. Search again.')
        if (i.kind === 'file' && !name.safeParse(i.value).success) throw conflict('Invalid filename.')
        if (i.kind === 'url') {
          let u: URL
          try {
            u = new URL(i.value)
          } catch {
            throw conflict('Invalid URL.')
          }
          if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password)
            throw conflict('Use public web links without credentials.')
        }
        if (
          (i.kind === 'doi' && !/^10\.\d{4,9}\/\S+$/i.test(i.value)) ||
          (i.kind === 'pmid' && !/^\d{1,12}$/.test(i.value))
        )
          throw conflict('Invalid publication identifier.')
        const saved = this.db
          .prepare(
            "INSERT OR IGNORE INTO jobs(actor,id,name,path,sha,recordId,state,web,policy) VALUES(?,?,?,?,'','',?,?,?)",
          )
          .run(
            actor,
            i.id,
            hit?.title ?? i.value,
            randomUUID(),
            i.kind === 'file' ? 'pending' : 'waiting',
            hit ? JSON.stringify(hit) : null,
            b.reference ? 'reference' : 'automatic',
          )
        if (!saved.changes) throw conflict('Source ID already used.')
        this.db
          .prepare(
            'INSERT INTO gathered(actor,id,batch,kind,value,hint,providers,parentItem,browserSource,attachmentRole,parentPaper,acquisition) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          )
          .run(
            actor,
            i.id,
            b.id,
            i.kind,
            hit?.url ?? i.value,
            i.as,
            i.providers?.join(', ') ?? null,
            b.parentItem ?? null,
            i.browserSource ?? null,
            i.attachmentRole ?? null,
            i.attachmentRole ? parent!.recordId : null,
            i.acquisition ?? null,
          )
      }
    })()
    return { id: b.id }
  }
  item(actor: string, id: string) {
    return this.db
      .prepare(
        'SELECT g.*,b.purpose,b.project FROM gathered g JOIN batches b ON b.id=g.batch AND b.actor=g.actor WHERE g.actor=? AND g.id=?',
      )
      .get(actor, id) as
      | {
          batch: string
          kind: string
          value: string
          hint: string
          attachment: string | null
          paperDoi: string | null
          parentItem: string | null
          parentPaper: string | null
          acquisition: 'browser-print' | 'email' | null
          browserSource: string | null
          attachmentRole: 'pdf' | 'supplement' | null
          purpose: string
          project: string | null
        }
      | undefined
  }
  complete(actor: string, id: string, route: string, workId?: string, reused = false) {
    this.db
      .prepare('UPDATE gathered SET route=?,workId=?,reused=? WHERE actor=? AND id=?')
      .run(route, workId ?? null, Number(reused), actor, id)
    this.changed(actor, id)
  }
  recordAttempt(actor: string, id: string, attempt: import('./GatherSources.js').PaperAttempt) {
    this.db
      .prepare(
        `UPDATE gathered SET history=json_insert(
      CASE WHEN json_array_length(history)>=8 THEN json_remove(history,'$[0]') ELSE coalesce(history,'[]') END,
      '$[#]',json(?)) WHERE actor=? AND id=?`,
      )
      .run(JSON.stringify(attempt), actor, id)
  }
  private rows(actor: string, batch: string) {
    const rows = this.db
      .prepare(
        'SELECT j.id,j.name,j.recordId,j.state,j.issue,g.workId,g.adviceId,g.route,g.reused,g.kind,g.value,g.providers,g.browserSource,g.attachmentRole,g.acquisition,g.history FROM gathered g JOIN jobs j ON j.actor=g.actor AND j.id=g.id WHERE g.actor=? AND g.batch=? ORDER BY g.rowid',
      )
      .all(actor, batch) as (Item & { history: string | null })[]
    return rows.map(({ history, ...rest }) => {
      const r = { ...rest, ...(history ? { history: JSON.parse(history) } : {}) }
      if (!r.workId && !r.adviceId) return r
      const stages = this.db
        .prepare(
          'SELECT id,state,stage,kind,result FROM work WHERE actor=? AND (id=? OR parent=? OR id=?) ORDER BY created',
        )
        .all(actor, r.workId, r.workId, r.adviceId) as {
        id: string
        state: string
        stage: string
        kind: string
        result: string
      }[]
      const advice = stages.find((s) => s.kind === 'gather-advice' && s.state === 'completed')
      if (advice?.result) Object.assign(r, { suggestion: JSON.parse(advice.result) })
      const active =
        stages.find((s) => s.state === 'running' || s.state === 'queued') ??
        stages.find((s) => s.state !== 'completed')
      return active ? { ...r, workId: active.id, state: active.state, issue: active.stage } : r
    })
  }
  changed(actor: string, id: string) {
    const batches = this.db
      .prepare(
        'SELECT DISTINCT batch FROM gathered WHERE actor=? AND (id=? OR adviceId=? OR workId=? OR workId=(SELECT parent FROM work WHERE actor=? AND id=?))',
      )
      .all(actor, id, id, id, actor, id) as { batch: string }[]
    for (const { batch } of batches) {
      const rows = this.rows(actor, batch)
      const done = rows.every((r) =>
        ['saved', 'failed', 'cancelled', 'review', 'abstract-only'].includes(r.state),
      )
      const abstracts = rows.filter((r) => r.state === 'abstract-only').length
      const attention = rows.filter(
        (r) => r.state !== 'abstract-only' && (r.state !== 'saved' || r.issue),
      ).length
      const reused = rows.filter((r) => r.reused && r.state === 'saved' && !r.issue).length
      const summary = done
        ? 'Gather · ' +
          (rows.length - attention - reused - abstracts) +
          ' ready' +
          (reused ? ', ' + reused + ' already saved' : '') +
          (abstracts ? ', ' + abstracts + ' abstract only' : '') +
          (attention ? ', ' + attention + (attention === 1 ? ' needs attention' : ' need attention') : '')
        : null
      if (
        this.db
          .prepare('UPDATE batches SET summary=? WHERE actor=? AND id=? AND summary IS NOT ?')
          .run(summary, actor, batch, summary).changes
      ) {
        const job = 'gather:' + batch
        this.db.prepare('DELETE FROM notices WHERE actor=? AND job=?').run(actor, job)
        if (summary)
          this.db
            .prepare("INSERT INTO notices(actor,job,source,message,created) VALUES(?,?,'',?,?)")
            .run(actor, job, summary, Date.now())
      }
    }
    return !!batches.length
  }
  list(actor: string, ids: ReadonlySet<string>, batch?: string, doc?: string, includeMail = false) {
    if (!batch && doc) {
      if (!ids.has(doc)) return []
      const match = this.db
        .prepare(
          `
        SELECT b.id FROM batches b
        JOIN gathered g ON g.actor=b.actor AND g.batch=b.id
        JOIN jobs j ON j.actor=g.actor AND j.id=g.id
        WHERE b.actor=? AND j.recordId=? AND (g.attachmentRole IS NULL OR g.attachmentRole<>'supplement')
        ORDER BY b.created DESC, b.rowid DESC LIMIT 1
      `,
        )
        .get(actor, doc) as { id: string } | undefined
      if (!match) return []
      batch = match.id
    }
    const entries = this.db
      .prepare(
        `SELECT id,purpose,project,created,summary,
          (SELECT p.batch FROM gathered g JOIN gathered p ON p.actor=g.actor AND p.id=g.parentItem
           WHERE g.actor=batches.actor AND g.batch=batches.id LIMIT 1) AS parentBatch FROM batches WHERE actor=? AND (? IS NULL OR id=?) ORDER BY created DESC LIMIT 30`,
      )
      .all(actor, batch ?? null, batch ?? null) as { id: string; project?: string }[]
    return entries.map((b) => ({
      ...b,
      ...(includeMail ? { mail: this.db
        .prepare('SELECT sender,matched,received FROM mail_receipts WHERE actor=? AND batch=? ORDER BY received DESC LIMIT 1')
        .get(actor, b.id) } : {}),
      project: b.project && ids.has(b.project) ? b.project : undefined,
      items: this.rows(actor, b.id).map((r) =>
        r.recordId && !ids.has(r.recordId)
          ? r.route
            ? { id: r.id, state: 'unavailable', name: 'Source unavailable' }
            : { ...r, recordId: undefined }
          : r,
      ),
    }))
  }
}
