import { sourceOutline, type Outline } from './sourceOutline.js'
import type Database from 'better-sqlite3'
import type { AppContext } from '../server.js'
import { object, token } from '../revisions/RecordRevisionService.js'
import { loadWorkstateTabKindMapping } from '../drafts/workstateCompile.js'
import { conflict } from './Jobs.js'

import { roles, type Role } from './associationRoles.js'
type Link = { role: Role; sourceId: string; sourceToken: string }
export class WorkingAssociations {
  constructor(
    private db: Database.Database,
    private ctx: AppContext,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS working_links(
 actor TEXT NOT NULL, run TEXT NOT NULL, role TEXT NOT NULL, sourceId TEXT NOT NULL, sourceToken TEXT NOT NULL,
 PRIMARY KEY(actor,run,role));
 CREATE TABLE IF NOT EXISTS source_outlines(actor TEXT, source TEXT, revision TEXT, data TEXT, PRIMARY KEY(actor,source,revision))`)
  }
  index(actor: string, source: string, revision: string, pages: Parameters<typeof sourceOutline>[0]) {
    this.db
      .prepare('INSERT OR REPLACE INTO source_outlines VALUES(?,?,?,?)')
      .run(actor, source, revision, JSON.stringify(sourceOutline(pages)))
  }
  outline(actor: string, source: string, revision: string, pages: Parameters<typeof sourceOutline>[0]): Outline {
    const cached = this.db
      .prepare('SELECT data FROM source_outlines WHERE actor=? AND source=? AND revision=?')
      .get(actor, source, revision) as { data: string } | undefined
    return cached ? JSON.parse(cached.data) : sourceOutline(pages)
  }
  async matchingSections(
    actor: string,
    role: Role,
    allowed: ReadonlySet<string>,
    matches: (title: string) => boolean,
  ) {
    const found = new Set<string>()
    const candidates = this.db
      .prepare(
        `SELECT DISTINCT source,revision, json_extract(item.value,'$.section') AS section
 FROM source_outlines,json_each(data,?) AS item WHERE actor=?`,
      )
      .all('$.' + role, actor) as Array<{ source: string; revision: string; section: string }>
    for (const row of candidates) {
      if (!row.section || !allowed.has(row.source) || !matches(row.section) || found.has(row.source)) continue
      const record = await this.ctx.store.get(row.source)
      if (record && token(record) === row.revision) found.add(row.source)
    }
    return found
  }
  private async check(actor: string, run: string, role: Role, sourceId: string) {
    if (!Object.hasOwn(roles, role)) throw conflict('Unknown association role')
    const [destination, doc] = await Promise.all([this.ctx.store.get(run), this.ctx.store.get(sourceId)])
    if (
      !destination ||
      !token(destination) ||
      loadWorkstateTabKindMapping(roles[role].destination)[String(object(destination.payload).kind)]?.idField !==
        'runId' ||
      !doc ||
      object(doc.payload).kind !== 'vendor-pdf' ||
      !token(doc) ||
      !(await this.ctx.authorizationService.canAccess(actor, 'read', destination)) ||
      !(await this.ctx.authorizationService.canAccess(actor, 'read', doc))
    )
      throw conflict('Working source or destination unavailable')
    return doc
  }
  async link(actor: string, run: string, link: Link) {
    const { role, sourceId, sourceToken } = link
    const doc = await this.check(actor, run, role, sourceId)
    if (token(doc) !== sourceToken) throw conflict('Document changed. Choose the source again.')
    const change = this.db
      .prepare(
        `INSERT INTO working_links VALUES (?,?,?,?,?)
 ON CONFLICT(actor,run,role) DO UPDATE SET sourceToken=excluded.sourceToken
 WHERE working_links.sourceId=excluded.sourceId`,
      )
      .run(actor, run, role, sourceId, sourceToken)
    if (!change.changes) throw conflict('A different working source is already selected. Remove that link first.')
  }
  remove(actor: string, run: string, link: Link) {
    if (
      !this.db
        .prepare('DELETE FROM working_links WHERE actor=? AND run=? AND role=? AND sourceId=? AND sourceToken=?')
        .run(actor, run, link.role, link.sourceId, link.sourceToken).changes
    )
      throw conflict('Link changed. Refresh the run.')
  }
  async read(actor: string, run: string) {
    const links = this.db
      .prepare('SELECT role,sourceId,sourceToken FROM working_links WHERE actor=? AND run=?')
      .all(actor, run) as Link[]
    const result = []
    for (const link of links) {
      const doc = await this.check(actor, run, link.role, link.sourceId).catch(() => undefined)
      if (!doc) continue
      const stale = token(doc) !== link.sourceToken
      const pages = object(doc.payload).extractedText
      const outline = stale
        ? undefined
        : this.outline(actor, link.sourceId, link.sourceToken, Array.isArray(pages) ? pages : [])
      const rows = outline?.[link.role] ?? []
      const candidate =
        !stale && link.role === 'protocol' && !rows.length
          ? this.ctx.scientificWorkspace?.cached(actor, link.sourceId, link.sourceToken)
          : undefined
      if (candidate)
        for (const item of candidate.steps)
          rows.push({
            stepId: item.id,
            label: item.sourceText,
            quote: item.sourceText,
            page: item.provenance.pageStart,
            section: '',
          })
      const pending =
        !stale &&
        !rows.length &&
        !!this.db
          .prepare(
            "SELECT 1 FROM work WHERE actor=? AND source=? AND revision=? AND state IN ('queued','running')",
          )
          .get(actor, link.sourceId, link.sourceToken)
      result.push({
        ...link,
        title: String(object(doc.payload).title || link.sourceId),
        stale,
        rows,
        limited: !!outline?.limited,
        pending,
      })
    }
    return result
  }
}
