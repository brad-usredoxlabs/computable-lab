import { assayRequest, csvSnapshot } from './assays.mjs'
import { randomUUID, createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { sandbox, environment } from './sandbox.mjs'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const limited = (a, n) => Array.isArray(a) && a.length <= n
const scalar = (x) =>
  x === null || typeof x === 'boolean' || Number.isFinite(x) || (typeof x === 'string' && x.length <= 8192)
const label = (x) => (typeof x === 'string' ? x.slice(0, 160) : '')
function check(ok, message = 'Invalid analysis output') {
  if (!ok) throw Error(message)
}

// Python controls stdout. Only project known, bounded data fields into the browser.
function validate({ figures, tables, log }) {
  check(limited(figures, 8) && limited(tables, 8), 'Return at most eight figures and eight tables.')
  return {
    log: typeof log === 'string' ? log.slice(0, 16000) : '',
    figures: figures.map((f) => {
      if (f.type === 'image') {
        check(typeof f.png === 'string' && f.png.startsWith('iVBORw0KGgo') && typeof f.svg === 'string')
        const header = Buffer.from(f.png.slice(0, 40), 'base64')
        check(header.length >= 24 && header.readUInt32BE(16) <= 5000 && header.readUInt32BE(20) <= 5000)
        return { type: 'image', png: f.png, svg: f.svg }
      }
      check(f.type === 'plotly' && limited(f.traces, 40))
      let total = 0
      const traces = f.traces.map((t) => {
        check(
          ['scatter', 'bar'].includes(t.type) &&
            limited(t.x, 20000) &&
            limited(t.y, 20000) &&
            t.x.length === t.y.length &&
            t.x.every(scalar) &&
            t.y.every(scalar),
        )
        total += t.x.length
        check(total <= 50000, 'Too many interactive points. Use Matplotlib.')
        return {
          type: t.type,
          x: t.x,
          y: t.y,
          name: label(t.name),
          ...(['lines', 'markers', 'lines+markers', 'markers+lines'].includes(t.mode)
            ? { mode: t.mode }
            : {}),
        }
      })
      return {
        type: 'plotly',
        traces,
        title: label(f.title),
        x: label(f.x),
        y: label(f.y),
        xlog: f.xlog === true,
        ylog: f.ylog === true,
      }
    }),
    tables: tables.map((t) => {
      check(
        limited(t.columns, 100) &&
          t.columns.every(scalar) &&
          limited(t.data, 100000) &&
          t.data.length * t.columns.length <= 100000 &&
          t.data.every((r) => Array.isArray(r) && r.length === t.columns.length && r.every(scalar)),
      )
      return { name: label(t.name), columns: t.columns.map(String), data: t.data }
    }),
  }
}

export function analysisStore(root, read, run = sandbox, env = environment) {
  let db
  const busy = new Set()
  function open() {
    if (db) return db
    const dir = join(root, 'analysis')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    db = new DatabaseSync(join(dir, 'results.sqlite'))
    db.exec('PRAGMA secure_delete=ON')
    db.exec(
      'CREATE TABLE IF NOT EXISTS results(id TEXT PRIMARY KEY,actor TEXT,tab TEXT,created INTEGER,saved INTEGER,title TEXT,body TEXT)',
    )
    db.exec('CREATE INDEX IF NOT EXISTS byOwner ON results(actor,created)')
    return db
  }
  function cleanup() {
    db?.prepare('DELETE FROM results WHERE saved=0 AND created<?').run(Date.now() - 86400000)
  }
  async function request(actor, tab, q, signal) {
    check(q && typeof q === 'object', 'Invalid analysis request.')
    let upload, assay
    if (q.op === 'import') {
      upload = csvSnapshot(q.text, q.format)
      q = {
        op: 'run',
        title: 'Imported table · ' + upload.rows.length + ' rows',
        code: 'table(next(iter(datasets.values())).head(100), "Imported rows · preview")',
      }
    } else if (q.op === 'assay') {
      const recipe = assayRequest(q.name, q.options, q.selected)
      assay = recipe.assay
      q = { ...recipe, runId: assay.demo ? undefined : q.runId }
    }
    const conn = open()
    cleanup()
    const key = digest(actor)
    const seen = new Map()
    async function permitted(refs) {
      for (const id of refs) {
        if (q.op === 'list' && seen.has(id)) {
          if (!seen.get(id)) return false
          continue
        }
        const ok = await read(actor, id, false)
        seen.set(id, ok)
        if (!ok) return false
      }
      return true
    }
    async function load(id) {
      check(typeof id === 'string' && id.length === 36, 'Select an analysis.')
      const row = conn
        .prepare('SELECT body,saved FROM results WHERE actor=? AND id=? AND (tab=? OR saved=1)')
        .get(key, id, tab)
      check(row, 'Analysis unavailable or expired.')
      const item = JSON.parse(row.body)
      check(await permitted(item.refs), 'Source access changed.')
      return { ...item, saved: !!row.saved }
    }
    if (q.op === 'list') {
      const rows = conn
        .prepare(
          "SELECT id,title,created,saved,json_extract(body,'$.refs') AS refs FROM results WHERE actor=? AND (tab=? OR saved=1) ORDER BY created DESC LIMIT 120",
        )
        .all(key, tab)
      const items = []
      for (const row of rows)
        if (await permitted(JSON.parse(row.refs)))
          items.push({ id: row.id, title: row.title, created: row.created, saved: !!row.saved })
      return { items }
    }
    if (q.op === 'get') return load(q.analysisId)
    if (q.op === 'save') {
      const item = await load(q.analysisId)
      check(q.confirm === true && q.digest === item.digest, 'Review this analysis before saving.')
      conn.prepare('UPDATE results SET saved=1 WHERE id=? AND actor=?').run(item.id, key)
      return { saved: true }
    }
    check(
      q.op === 'run' && typeof q.code === 'string' && q.code.trim() && q.code.length <= 24000,
      'Use 1–24,000 characters of Python.',
    )
    check(!busy.has(key), 'An analysis is already running.')
    busy.add(key)
    try {
      const prior = q.parent ? await load(q.parent) : null
      // The model may repeat the selected IDs. Preserve exact input revisions.
      const ids =
        prior && JSON.stringify(q.recordIds) === JSON.stringify(prior.inputs.map((d) => d.id))
          ? undefined
          : q.recordIds
      check(
        ids === undefined ||
          (limited(ids, 12) && ids.every((id) => typeof id === 'string' && /^[\w-]{1,160}$/.test(id))),
        'Supply up to 12 measurement IDs.',
      )
      let inputs = upload ? [upload] : (prior?.inputs ?? [])
      if (ids) {
        inputs = []
        for (const id of new Set(ids)) {
          const data = await read(actor, id, true)
          check(data && Array.isArray(data.rows), 'Unavailable measurement or no inline rows: ' + id)
          inputs.push(data)
          check(Buffer.byteLength(JSON.stringify(inputs)) <= 4 * 1024 * 1024, 'Select fewer measurements.')
        }
      }
      if (assay && !assay.demo) {
        check(inputs.length, 'Supply measurement IDs or import a CSV or TSV in Analysis.')
        check(
          inputs.every((d) => d.origin === 'upload' || !d.assayType || assay.allowed.includes(d.assayType)),
          'Measurement assay type does not match the requested analysis.',
        )
      }
      const runId = prior?.runId || q.runId
      const refs = [
        ...new Set([
          ...inputs.filter((d) => d.origin !== 'upload').map((d) => d.id),
          ...(runId ? [runId] : []),
        ]),
      ]
      check(await permitted(refs), 'Source unavailable.')
      const runtime = env()
      const start = Date.now()
      const output = validate(await run({ inputs, code: q.code }, signal))
      signal?.throwIfAborted()
      check(await permitted(refs), 'Source access changed.')
      const created = Date.now()
      const item = {
        id: randomUUID(),
        created,
        title: label(q.title) || prior?.title || 'Python analysis',
        code: q.code,
        inputs,
        refs,
        runId,
        parent: prior?.id,
        ...(assay ? { method: assay.name, example: assay.demo } : {}),
        environment: runtime,
        elapsed: created - start,
        ...output,
      }
      const body = JSON.stringify({ ...item, digest: digest(item) })
      const size = conn
        .prepare('SELECT coalesce(sum(length(CAST(body AS BLOB))),0) AS bytes FROM results WHERE actor=?')
        .get(key).bytes
      check(size + Buffer.byteLength(body) <= 256 * 1024 * 1024, 'Private analysis storage limit reached.')
      conn
        .prepare('INSERT INTO results VALUES (?,?,?,?,0,?,?)')
        .run(item.id, key, tab, created, item.title, body)
      return {
        id: item.id,
        title: item.title,
        figures: item.figures.length,
        tables: item.tables.map((t) => [t.name, t.data.length, t.columns]),
        log: item.log.slice(0, 4000),
        refs,
        inputs: inputs.map((d) => [d.id, d.rows.length, d.revision]),
      }
    } finally {
      busy.delete(key)
    }
  }
  return {
    request,
    cleanup,
    clear(tab) {
      open().prepare('DELETE FROM results WHERE saved=0 AND tab=?').run(tab)
    },
    close() {
      db?.close()
    },
  }
}
