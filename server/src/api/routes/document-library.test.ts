import * as mail from '../../workspace/GoogleMail.js'
import { ReadAccessError } from '../../security/SourceReadService.js'
import { it, expect, vi } from 'vitest'
import { syntheticPdf } from '../../benchmark/syntheticManual.js'
import type { FastifyReply } from 'fastify'
import Fastify from 'fastify'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerDocumentLibrary } from './document-library.js'
import { createVendorSearchHandlers } from '../handlers/VendorSearchHandlers.js'
import type { AppContext } from '../../server.js'

it('accepts large binary files before extraction, scopes jobs, retries and reuses saved documents', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'library-test-'))
  const app = Fastify()
  const records = new Map()
  const store = {
    get: async (id: string) =>
      id.startsWith('USR-') ? { payload: { kind: 'user', status: 'active' } } : records.get(id),
    exists: async (id: string) => records.has(id),
    create: vi.fn(async ({ envelope }) => {
      records.set(envelope.recordId, envelope)
      return { success: true }
    }),
  }
  const ensureOwnerPolicy = vi.fn()
  const ctx = {
    workspaceRoot,
    store,
    authorizationService: { ensureOwnerPolicy, canAccess: async () => true },
    localIdentityService: {
      resolveRequestUser: async (req: { headers: Record<string, string> }) => ({ userId: req.headers.actor }),
    },
    sourceReads: {
      view: async ({ userId }: { userId: string }) => ({
        entries: new Map(),
        ids: new Set(userId === 'USR-a' ? records.keys() : []),
      }),
    },
  } as unknown as AppContext
  const docs = createVendorSearchHandlers({ workspaceRoot, store: ctx.store })
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const save = vi.spyOn(docs, 'saveDocumentBytes').mockImplementationOnce(async () => {
    await gate
    throw Error('disk unavailable')
  })
  await registerDocumentLibrary(app, ctx, docs)
  const id = '1234567890123456'
  const upload = (payload: Buffer, name = 'test.pdf') =>
    app.inject({
      method: 'POST',
      url: '/documents/uploads',
      headers: {
        actor: 'USR-a',
        'x-upload-id': id,
        'x-file-name': name,
        'content-type': 'application/octet-stream',
      },
      payload,
    })
  const jobs = async (actor = 'USR-a') =>
    (await app.inject({ url: '/documents/library', headers: { actor } })).json().jobs
  try {
    expect((await upload(Buffer.from('bad'), 'bad.exe')).statusCode).toBe(415)
    const pdf = syntheticPdf()
    const start = pdf.indexOf('startxref')
    const bytes = Buffer.concat([
      pdf.subarray(0, start),
      Buffer.alloc(26 * 1024 * 1024, 32),
      pdf.subarray(start),
    ])
    const response = await upload(bytes)
    expect(response.statusCode, response.body).toBe(202)
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
    expect((await jobs())[0].state).toBe('reading')
    expect(await jobs('USR-b')).toEqual([])
    release()
    await vi.waitFor(async () => expect((await jobs())[0].state).toBe('failed'))
    const retry = (actor: string) =>
      app.inject({ url: '/documents/uploads/' + id + '/retry', method: 'POST', headers: { actor } })
    expect((await retry('USR-b')).statusCode).toBe(404)
    expect(
      (
        await app.inject({
          url: '/documents/uploads/' + id + '/retry',
          method: 'POST',
          headers: { actor: 'USR-a' },
          payload: { publicOnly: true },
        })
      ).statusCode,
    ).toBe(404)
    expect((await retry('USR-a')).statusCode).toBe(202)
    await vi.waitFor(async () => expect((await jobs())[0].state).toBe('saved'), { timeout: 15000 })
    expect(ensureOwnerPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ recordId: (await jobs())[0].recordId }),
      'USR-a',
    )
    expect((await upload(bytes)).statusCode).toBe(202)
    expect((await upload(Buffer.from('changed'))).statusCode).toBe(409)
    expect(store.create).toHaveBeenCalledOnce()
    expect([...records.values()][0].payload.extractedText[1].text).toContain('08:45')
    vi.stubEnv('EXA_API_KEY', 'test-only')
    const url = 'https://example.org/manual.pdf'
    const fetchMock = vi.fn(async (input: string) =>
      input === url
        ? new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf' } })
        : Response.json({ results: [{ url, title: 'Ferry manual' }] }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const search = await docs.searchGraphLemurPdfs(
      { query: { q: 'public ferry', reviewed: '1' } } as Parameters<typeof docs.searchGraphLemurPdfs>[0],
      {} as FastifyReply,
    )
    if (!('items' in search)) throw Error(JSON.stringify(search))
    const key = search.items[0]!.libraryKey!
    const enqueue = (id: string) =>
      app.inject({ method: 'POST', url: '/documents/search-results/' + id, headers: { actor: 'USR-a' } })
    expect((await enqueue('not-a-result')).statusCode).toBe(410)
    expect((await enqueue(key)).statusCode).toBe(202)
    expect((await enqueue(key)).statusCode).toBe(202)
    await vi.waitFor(
      async () => expect((await jobs()).find((job: { id: string }) => job.id === key).state).toBe('saved'),
      { timeout: 8000 },
    )
    expect(fetchMock.mock.calls.filter(([u]) => u === url)).toHaveLength(1)
    const web = [...records.values()].find((r) => r.payload.title === 'Ferry manual')
    expect(web.payload.source).toMatchObject({ engine: 'exa', url, query: 'public ferry' })
    expect(web.payload.extractedText[1].text).toContain('08:45')
    const blocked = 'https://example.org/closed.pdf'
    fetchMock.mockImplementation(async (input) => {
      if (input === blocked) return new Response('', { status: 403 })
      return Response.json({
        results: [{ url: blocked, title: 'Blocked manual', text: 'Timetable excerpt' }],
      })
    })
    const fallback = await docs.searchGraphLemurPdfs(
      { query: { q: 'blocked', reviewed: '1' } } as Parameters<typeof docs.searchGraphLemurPdfs>[0],
      {} as FastifyReply,
    )
    if (!('items' in fallback)) throw Error('No results')
    const fallbackId = fallback.items[0]!.libraryKey!
    expect((await enqueue(fallbackId)).statusCode).toBe(202)
    await vi.waitFor(
      async () =>
        expect((await jobs()).find((job: { id: string }) => job.id === fallbackId)).toMatchObject({
          state: 'saved',
          issue: expect.stringContaining('excerpt'),
        }),
      { timeout: 8000 },
    )
    const excerpt = [...records.values()].find((r) => r.payload.title === 'Blocked manual')
    expect(excerpt.payload.file.media_type).toBe('text/plain')
    expect(excerpt.payload.source.url).toBe(blocked)
    expect(await jobs('USR-b')).toEqual([])
  } finally {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    release()
    await app.close()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

it('rechecks a stale library view once and never returns data from a refused snapshot', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'library-race-'))
  const app = Fastify()
  const stale = new ReadAccessError('Source metadata is stale', 503)
  const view = vi
    .fn()
    .mockRejectedValueOnce(stale)
    .mockResolvedValueOnce({ entries: new Map(), ids: new Set() })
  const ctx = {
    workspaceRoot,
    sourceReads: { view },
    localIdentityService: { resolveRequestUser: async () => ({ userId: 'alice' }) },
  } as unknown as AppContext
  try {
    await registerDocumentLibrary(app, ctx, {} as never)
    const read = () => app.inject({ url: '/documents/library' })
    expect((await read()).json()).toEqual({ records: [], jobs: [] })
    expect(view.mock.calls).toEqual([[{ userId: 'alice' }], [{ userId: 'alice' }]])
    view.mockReset().mockRejectedValue(stale)
    const unavailable = await read()
    expect(unavailable.statusCode).toBe(503)
    expect(unavailable.json()).not.toHaveProperty('records')
    expect(view).toHaveBeenCalledTimes(2)
    view.mockReset().mockRejectedValue(new ReadAccessError('Forbidden', 403))
    expect((await read()).statusCode).toBe(403)
    expect(view).toHaveBeenCalledTimes(1)
  } finally {
    await app.close()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

it('accepts a mixed Gather batch, preserves FASTA bytes, and checks the receipt owner', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'library-test-'))
  const app = Fastify()
  const records = new Map()
  const store = {
    get: async (id: string) =>
      id.startsWith('USR-') ? { payload: { kind: 'user', status: 'active' } } : records.get(id),
    exists: async (id: string) => records.has(id),
    create: vi.fn(async ({ envelope }) => {
      records.set(envelope.recordId, envelope)
      return { success: true }
    }),
  }
  const ensureOwnerPolicy = vi.fn()
  const ctx = {
    workspaceRoot,
    store,
    authorizationService: { ensureOwnerPolicy, canAccess: async () => true },
    localIdentityService: {
      resolveRequestUser: async (req: { headers: Record<string, string> }) => ({ userId: req.headers.actor }),
    },
    sourceReads: {
      view: async ({ userId }: { userId: string }) => ({
        entries: new Map(),
        ids: new Set(userId === 'USR-a' ? records.keys() : []),
      }),
    },
  } as unknown as AppContext
  const docs = createVendorSearchHandlers({ workspaceRoot, store: ctx.store })

  await registerDocumentLibrary(app, ctx, docs)
  const headers = { actor: 'USR-a' }
  const files = ['sample.fa', 'SDS.txt']
  const batch = {
    id: '0123456789abcdeff',
    items: files.map((value, i) => ({ id: '0123456789abcde0' + i, value, kind: 'file' })),
  }
  const read = async (actor = 'USR-a') =>
    (await app.inject({ url: '/gather', headers: { actor } })).json().batches
  try {
    for (let n = 0; n < 2; n++)
      expect((await app.inject({ url: '/gather', method: 'POST', headers, payload: batch })).statusCode).toBe(
        202,
      )
    expect((await read())[0].items[0].state).toBe('pending')
    const fasta = '>example\nACGT\n'
    for (const [n, item] of batch.items.entries()) {
      const res = await app.inject({
        url: '/documents/uploads',
        method: 'POST',
        headers: {
          ...headers,
          'x-upload-id': item.id,
          'x-file-name': item.value,
          'content-type': 'application/octet-stream',
        },
        payload: Buffer.from(n ? 'Safety data sheet' : fasta),
      })
      expect(res.statusCode, res.body).toBe(202)
    }
    await vi.waitFor(async () => expect((await read())[0].summary).toBeTruthy(), { timeout: 10000 })
    const items = (await read())[0].items
    expect(items.map((i: any) => i.state)).toEqual(['review', 'saved'])
    expect(await read('USR-b')).toEqual([])
    expect([...records.values()].map((r) => r.payload.documentType)).toEqual([
      'sequence',
      'safety_data_sheet',
    ])
    const url = '/gather/' + items[0].id + '/sequence'
    expect((await app.inject({ url, headers })).json()).toMatchObject({ text: fasta })
    expect((await app.inject({ url, headers: { actor: 'USR-b' } })).statusCode).toBe(404)
    expect((await app.inject({ url: '/workspace/unread', headers })).json().count).toBe(1)
  } finally {
    await app.close()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

it('stages a vendor delivery in the custodian’s private Gather queue and deduplicates retries', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'library-test-'))
  const app = Fastify()
  const records = new Map()
  const store = {
    get: async (id: string) =>
      id.startsWith('USR-') ? { payload: { kind: 'user', status: 'active' } } : records.get(id),
    exists: async (id: string) => records.has(id),
    create: vi.fn(async ({ envelope }) => {
      records.set(envelope.recordId, envelope)
      return { success: true }
    }),
  }
  const ensureOwnerPolicy = vi.fn()
  const ctx = {
    workspaceRoot,
    store,
    authorizationService: { ensureOwnerPolicy, canAccess: async () => true },
    localIdentityService: {
      resolveRequestUser: async (req: { headers: Record<string, string> }) => ({ userId: req.headers.actor }),
    },
    sourceReads: {
      view: async ({ userId }: { userId: string }) => ({
        entries: new Map(),
        ids: new Set(userId === 'USR-a' ? records.keys() : []),
      }),
    },
  } as unknown as AppContext
  const docs = createVendorSearchHandlers({ workspaceRoot, store: ctx.store })

  const connector = vi.spyOn(mail, 'googleMail')
  try {
    await registerDocumentLibrary(app, ctx, docs)
    const deliver = connector.mock.calls[0]![4]
    const receipt = {
      sender: 'billing@vendor.test',
      matched: 'billing@vendor.test',
      mailbox: 'inbox@lab.test',
      message: 'first',
      configuredBy: 'USR-admin',
      acceptedAt: new Date().toISOString(),
      version: 'rule1',
    }
    const body = {
      author: receipt.sender,
      manifest: {
        id: '0123456789abcdef',
        purpose: 'Email attachments',
        reference: true,
        items: [{ id: '0123456789abcde0', value: 'order.txt', kind: 'file', acquisition: 'email' }],
      },
      contents: [Buffer.from('Invoice 123').toString('base64')],
    }
    const read = async (actor: string) =>
      (await app.inject({ url: '/gather', headers: { actor, 'x-cl-session': 'test' } })).json().batches
    await app.ready()
    await deliver('USR-a', body, receipt)
    await deliver('USR-a', body, receipt)
    await vi.waitFor(async () => expect((await read('USR-a'))[0]?.items[0].state).toBe('saved'), {
      timeout: 10000,
    })
    const entries = await read('USR-a')
    expect(entries).toHaveLength(1)
    expect(entries[0].mail.sender).toBe(receipt.sender)
    expect(await read('USR-admin')).toEqual([])
    expect(ensureOwnerPolicy).toHaveBeenCalledWith(expect.anything(), 'USR-a')
    expect(
      (await app.inject({ url: '/connectors/google-mail', method: 'POST', payload: { action: 'settings' } }))
        .statusCode,
    ).toBe(403)
  } finally {
    connector.mockRestore()
    await app.close()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
