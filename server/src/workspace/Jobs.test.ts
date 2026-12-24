import { it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'
import { Jobs } from './Jobs.js'
import { ScientificWorkspace } from './ScientificWorkspace.js'
import type { AppContext } from '../server.js'
import Fastify from 'fastify'
import { registerDocumentLibrary } from '../api/routes/document-library.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { ProtocolCandidate } from '../ingestion/vendor-protocol/types.js'

const seed = {
  actor: 'alice',
  key: 'a',
  title: 'report',
  kind: 'scan',
  revision: 'v1',
  input: {},
  source: 'doc',
  priority: 1,
}
it('preempts background inference and publishes only a resumed result', async () => {
  const db = new Database(':memory:')
  const run = vi.fn(async (_job, signal, save) => {
    save(25, 'first chunk', { offset: 1 })
    if (run.mock.calls.length === 1)
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()))
    return { result: 1, summary: 'ready' }
  })
  const queue = new Jobs(db, { scan: { inference: true, run } }, 0)
  const id = queue.enqueue(seed)
  expect(queue.enqueue(seed)).toBe(id)
  const work = queue.tick()
  const done = queue.foreground()
  await work
  await queue.tick()
  expect(run).toHaveBeenCalledTimes(1)
  expect(db.prepare('select * from notices').all()).toHaveLength(0)
  done()
  await queue.tick()
  expect(run.mock.calls[1]![0].checkpoint).toBe('{"offset":1}')
  expect(db.prepare('select * from notices').all()).toHaveLength(1)
  expect(() => queue.control('bob', id, 'cancel')).toThrow()
  await queue.close()
  db.close()
})
it('recovers a dead worker and preserves paused jobs, retries and cancellation', async () => {
  const db = new Database(':memory:')
  const handlers = { scan: { inference: false, run: vi.fn(async () => ({ result: 1, summary: 'ready' })) } }
  const q = new Jobs(db, handlers)
  const id = q.enqueue(seed)
  q.control('alice', id, 'pause')
  const dead = q.enqueue({ ...seed, key: 'b' })
  db.prepare("update work set state='running',pid=2147483647 where id=?").run(dead)
  const restored = new Jobs(db, handlers)
  await restored.tick()
  expect(handlers.scan.run).toHaveBeenCalledOnce()
  restored.control('alice', id, 'resume')
  restored.control('alice', id, 'cancel')
  await restored.tick()
  expect(handlers.scan.run).toHaveBeenCalledOnce()
  restored.control('alice', id, 'retry')
  await restored.tick()
  expect(handlers.scan.run).toHaveBeenCalledTimes(2)
  db.close()
})
it('mines an authorized source, gates results by owner and revision, and persists notifications', async () => {
  const root = await mkdtemp(join(tmpdir(), 'workspace-'))
  const record = {
    recordId: 'doc',
    meta: { contentSha: 'v1' },
    payload: {
      title: 'Test protocol',
      kind: 'vendor-pdf',
      extractedText: [{ pageNumber: 1, text: '# Protocol\nMaterials\nFormulation: Example\nEquipment' }],
    },
  }
  const ctx = {
    workspaceRoot: root,
    store: {
      get: async (id: string) => (id === 'doc' ? record : { payload: { kind: 'user', status: 'active' } }),
    },
    authorizationService: { canAccess: async (actor: string) => actor === 'alice' },
    sourceReads: {
      view: async ({ userId }: { userId: string }) => ({
        ids: new Set(['doc', 'own', 'shared']),
        ownedIds: new Set(userId === 'alice' ? ['own', 'hidden'] : []),
        entries: new Map(
          ['doc', 'own', 'shared', 'hidden'].map((recordId) => [
            recordId,
            { recordId, kind: recordId === 'doc' ? 'vendor-pdf' : 'material' },
          ]),
        ),
      }),
    },
    localIdentityService: { resolveRequestUser: async (r: any) => ({ userId: r.headers.actor }) },
  } as unknown as AppContext
  const extract = vi.fn(
    async () => ({ steps: [{ sourceText: 'Test', provenance: { pageStart: 1 } }] }) as ProtocolCandidate,
  )
  async function setup() {
    const app = Fastify()
    await registerDocumentLibrary(app, ctx, {} as never, { model: 'mock', version: '1', extract })
    await app.ready()
    return app
  }
  let app = await setup()
  const headers = { actor: 'alice' }
  const get = async (url: string, actor = 'alice') => app.inject({ url: '/workspace' + url, headers: { actor } })
  try {
    const payload = { source: 'doc', categories: ['protocol', 'formulation', 'material', 'instrument'] }
    expect(
      (await app.inject({ url: '/workspace/mine', method: 'POST', headers: { actor: 'bob' }, payload }))
        .statusCode,
    ).toBe(409)
    const res = await app.inject({ url: '/workspace/mine', method: 'POST', headers, payload })
    const id = res.json().id
    const jobs = ctx.scientificWorkspace!.jobs
    await jobs.tick()
    expect((await get('/jobs/' + id)).json().findings).toHaveLength(4)
    expect((await get('/jobs/' + id, 'bob')).statusCode).toBe(409)
    expect((await get('', 'bob')).json().jobs).toEqual([])
    expect((await get('')).json().owned).toEqual([{ recordId: 'own', kind: 'material' }])
    expect((await get('', 'bob')).json().owned).toEqual([])
    expect((await get('')).json().jobs).toHaveLength(2)
    await jobs.diagnostics.run('alice', id, 1, ['doc'], async () => {})
    const path = '/jobs/' + id + '/diagnostics'
    expect((await get(path, 'bob')).statusCode).toBe(404)
    const response = await get(path)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toContain('no-store')
    record.meta.contentSha = 'stale'
    expect((await get(path)).statusCode).toBe(409)
    record.meta.contentSha = 'v1'
    await app.close()
    app = await setup()
    expect((await get(path)).statusCode).toBe(404)
    expect((await get('/unread')).json().count).toBe(1)
    const through = (await get('')).json().notices[0].id
    await app.inject({ url: '/workspace/read', method: 'POST', headers, payload: { through } })
    expect((await get('/unread')).json().count).toBe(0)
    record.meta.contentSha = 'v2'
    expect((await get('/jobs/' + id)).statusCode).toBe(409)
  } finally {
    await app.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('reuses a validated protocol only for the same actor, version and source, and skips inference for oversized documents', async () => {
  const db = new Database(':memory:')
  const record = {
    recordId: 'doc',
    meta: { contentSha: 'v1' },
    payload: {
      kind: 'vendor-pdf',
      title: 'Test protocol',
      extractedText: [{ pageNumber: 1, text: '# Protocol' }],
    },
  }
  const ctx = {
    store: {
      get: async (id: string) => (id === 'doc' ? record : { payload: { kind: 'user', status: 'active' } }),
    },
    authorizationService: { canAccess: async () => true },
  } as unknown as AppContext
  const extract = vi.fn(async () => ({ steps: [{ sourceText: 'Example' }] }) as ProtocolCandidate)
  const workspace = new ScientificWorkspace(db, ctx, { model: 'mock', version: '1', extract }, 0)
  const id = workspace.scan('alice', 'doc', 'v1', 'Test')
  expect(workspace.scan('alice', 'doc', 'v1', 'Test')).toBe(id)
  await workspace.jobs.tick()
  await workspace.jobs.tick()
  expect(extract).toHaveBeenCalledOnce()
  expect(workspace.cached('alice', 'doc', 'v1')).toEqual({ steps: [{ sourceText: 'Example' }] })
  expect(workspace.cached('bob', 'doc', 'v1')).toBeUndefined()
  expect(workspace.cached('alice', 'doc', 'v2')).toBeUndefined()
  expect(
    new ScientificWorkspace(db, ctx, { model: 'mock', version: '2', extract }).cached('alice', 'doc', 'v1'),
  ).toBeUndefined()
  record.meta.contentSha = 'v2'
  record.payload.extractedText[0]!.text = 'Protocol\n' + 'large '.repeat(11000)
  workspace.scan('alice', 'doc', 'v2', 'Test')
  await workspace.jobs.tick()
  await workspace.jobs.tick()
  expect(extract).toHaveBeenCalledOnce()
  db.close()
})
