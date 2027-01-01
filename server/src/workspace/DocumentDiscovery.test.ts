import { DiscoveryResults } from './DocumentOccurrences.js'
import { it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { AppContext } from '../server.js'
import { registerDocumentLibrary } from '../api/routes/document-library.js'
import { ScientificWorkspace, scanChunk } from './ScientificWorkspace.js'
import type { SourceDocument } from '../ingestion/SourceFamilyExtractor.js'

// Synthetic, disposable office-manual fixture. No biological or protocol content.
// Three keyword-matching heading lines per page (materials / equipment / instruments),
// 500 pages, so exactly 1500 distinct findings for the default discovery categories
// filtered to material+instrument.
const manualPages = (count = 500) =>
  Array.from({ length: count }, (_, i) => ({
    pageNumber: i + 1,
    text:
      'Office Manual\n' +
      `Chapter ${i + 1}\n` +
      'Materials and filing supplies\n' +
      'Room equipment inventory\n' +
      'Instrument calibration schedule\n' +
      'Desks, chairs and routine duties\n',
  }))
const manualDoc = (count = 500): SourceDocument => ({
  id: 'doc',
  title: 'Office Manual',
  fileName: 'office-manual.txt',
  pages: manualPages(count),
})
const freshScan = () => ({ page: 0, offset: 0, findings: [], truncated: false })
const keyOf = (f: { page: number; category: string; text: string }) =>
  JSON.stringify([f.page, f.category, f.text])

it('saves and reloads checkpoints mid-scan without losing or duplicating findings', () => {
  const doc = manualDoc()
  // Mirrors the discovery handler: accumulate, checkpoint (JSON round-trip) every
  // 10 pages, and resume by spreading the parsed checkpoint over a fresh scan.
  let scan = freshScan()
  let checkpoints = 0
  while (scan.page < doc.pages.length) {
    scanChunk(doc, scan, ['material', 'instrument'])
    if (scan.page % 10 === 0 || scan.offset > 0 || scan.page === doc.pages.length) {
      checkpoints++
      scan = { ...freshScan(), ...JSON.parse(JSON.stringify(scan)) }
    }
  }
  expect(checkpoints).toBeGreaterThanOrEqual(50)
  expect(scan.truncated).toBe(false)
  expect(scan.findings).toHaveLength(1500)
  expect(new Set(scan.findings.map(keyOf)).size).toBe(1500)
  // Every page contributed its three headings, in category order.
  expect(scan.findings[0]).toMatchObject({ page: 1, category: 'material' })
  expect(scan.findings[1499]).toMatchObject({ page: 500, category: 'instrument' })
})

it('deduplicates repeated headings and chunk overlap on the same page', () => {
  const filler = 'Routine office note without any keyword content.'.repeat(40)
  const text = Array.from({ length: 900 }, () => filler + '\nRoom equipment inventory\n').join('\n')
  const doc: SourceDocument = {
    id: 'doc',
    title: 'Manual',
    fileName: 'manual.txt',
    pages: [{ pageNumber: 7, text }],
  }
  const scan = freshScan()
  while (scan.page < doc.pages.length) scanChunk(doc, scan, ['material', 'instrument'])
  // The heading repeats on one page and straddles a 32 KB chunk boundary; it must
  // appear exactly once.
  expect(scan.findings).toHaveLength(1)
  expect(scan.findings[0]).toMatchObject({ page: 7, category: 'instrument' })
})

it('resumes a dead worker from a partial checkpoint and still yields 1500 unique findings', async () => {
  const db = new Database(':memory:')
  const record = {
    recordId: 'doc',
    meta: { contentSha: 'v1' },
    payload: {
      title: 'Office Manual',
      kind: 'vendor-pdf',
      extractedText: manualPages(),
    },
  }
  const ctx = {
    store: {
      get: async (id: string) => (id === 'doc' ? record : { payload: { kind: 'user', status: 'active' } }),
    },
    authorizationService: { canAccess: async (actor: string) => actor === 'alice' },
  } as unknown as AppContext
  const workspace = new ScientificWorkspace(db, ctx, undefined, 0)
  const id = workspace.scan('alice', 'doc', 'v1', 'Office Manual', ['material', 'instrument'])

  // Simulate a worker that checkpointed after the first 200 pages, then died.
  const partial = freshScan()
  const partialDoc = { ...manualDoc(), pages: record.payload.extractedText }
  while (partial.page < 200) scanChunk(partialDoc as SourceDocument, partial, ['instrument', 'material'])
  expect(partial.findings).toHaveLength(600)
  const results = new DiscoveryResults(db)
  results.append(id, partial.findings)
  db.prepare('UPDATE work SET checkpoint=?, state=?, pid=? WHERE id=?').run(
    JSON.stringify({ format: 2, page: 200, offset: 0, hasProtocol: false }),
    'running',
    2147483647,
    id,
  )

  // A fresh workspace (new Jobs worker) recovers the dead pid and resumes from the checkpoint.
  const restored = new ScientificWorkspace(db, ctx, undefined, 0)
  await restored.jobs.tick()
  const row = db.prepare('SELECT state, result, stage FROM work WHERE id=?').get(id) as {
    state: string
    result: string | null
    stage: string
  }
  expect(row.state).toBe('completed')
  expect(row.stage).toContain('1500')
  expect(row.stage).not.toContain('Capped')
  expect(JSON.parse(row.result!)).toEqual({ format: 2, total: 1500 })
  const findings = results.list(id, 0, 1500)
  expect(findings).toHaveLength(1500)
  expect(new Set(findings.map(keyOf)).size).toBe(1500)
  // Checkpointed findings survived the resume; none were re-added.
  for (const f of partial.findings) expect(findings).toContainEqual(expect.objectContaining(f))
  db.close()
})

it('serves paged discovery results over HTTP with validation and access checks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xmas-d1-'))
  const record = {
    recordId: 'doc',
    meta: { contentSha: 'v1' },
    payload: {
      title: 'Office Manual',
      kind: 'vendor-pdf',
      extractedText: manualPages(),
    },
  }
  const ctx = {
    workspaceRoot: root,
    store: {
      get: async (id: string) => (id === 'doc' ? record : { payload: { kind: 'user', status: 'active' } }),
    },
    authorizationService: { canAccess: async (actor: string) => actor === 'alice' },
    sourceReads: {
      view: async () => ({ ids: new Set(['doc']), entries: new Map() }),
    },
    localIdentityService: { resolveRequestUser: async (r: any) => ({ userId: r.headers.actor }) },
  } as unknown as AppContext
  const extract = vi.fn()
  const app = Fastify()
  await registerDocumentLibrary(app, ctx, {} as never, { model: 'mock', version: '1', extract })
  await app.ready()
  const get = async (url: string, actor = 'alice') =>
    app.inject({ url: '/workspace' + url, headers: { actor } })
  try {
    const res = await app.inject({
      url: '/workspace/mine',
      method: 'POST',
      headers: { actor: 'alice' },
      payload: { source: 'doc', categories: ['material', 'instrument'] },
    })
    const id = res.json().id
    await ctx.scientificWorkspace!.jobs.tick()
    // Discovery only: oversized page count keeps it out of model extraction.
    expect(extract).not.toHaveBeenCalled()

    const first = await get('/jobs/' + id)
    expect(first.statusCode).toBe(200)
    expect(first.headers['cache-control']).toContain('no-store')
    const body = first.json()
    expect(body.status).toBe('provisional')
    expect(body.revision).toBe('v1')
    expect(body.total).toBe(1500)
    expect(body.findings).toHaveLength(100)
    expect(body.nextOffset).toBe(100)

    // Walk the full result set via nextOffset; no page may repeat a finding.
    const collected: unknown[] = []
    let offset: number | null = 0
    let pages = 0
    while (offset !== null) {
      const page = await get(`/jobs/${id}?offset=${offset}&limit=100`)
      expect(page.statusCode).toBe(200)
      const data = page.json()
      collected.push(...data.findings)
      expect(data.total).toBe(1500)
      offset = data.nextOffset
      pages++
    }
    expect(pages).toBe(15)
    expect(collected).toHaveLength(1500)
    expect(new Set(collected.map((f: any) => keyOf(f))).size).toBe(1500)

    // Boundary pages.
    const tail = (await get(`/jobs/${id}?offset=1450&limit=100`)).json()
    expect(tail.findings).toHaveLength(50)
    expect(tail.nextOffset).toBeNull()
    const empty = (await get(`/jobs/${id}?offset=1500&limit=100`)).json()
    expect(empty.findings).toHaveLength(0)
    expect(empty.nextOffset).toBeNull()

    // Query validation.
    for (const query of [
      'offset=',
      'offset=1e2',
      'limit=0x10',
      'offset=1&offset=2',
      'offset=-1',
      'offset=abc',
      'limit=0',
      'limit=101',
      'limit=abc',
      'offset=1.5',
    ])
      expect((await get(`/jobs/${id}?${query}`)).statusCode, query).toBe(409)

    // Access and revision gates are unchanged.
    expect((await get('/jobs/' + id, 'bob')).statusCode).toBe(409)
    record.meta.contentSha = 'stale'
    expect((await get('/jobs/' + id)).statusCode).toBe(409)
    record.meta.contentSha = 'v2'
    record.payload.extractedText = manualPages(2000)
    const bigger = await app.inject({
      url: '/workspace/mine',
      method: 'POST',
      headers: { actor: 'alice' },
      payload: { source: 'doc', categories: ['material', 'instrument'] },
    })
    await ctx.scientificWorkspace!.jobs.tick()
    const last = (await get('/jobs/' + bigger.json().id + '?offset=5999')).json()
    expect(last.total).toBe(6000)
    expect(last.nextOffset).toBeNull()
    expect(last.findings).toMatchObject([{ page: 2000, text: 'Instrument calibration schedule' }])
    expect((await get('/jobs/' + id)).statusCode).toBe(409)
  } finally {
    await app.close()
    await rm(root, { recursive: true, force: true })
  }
})
