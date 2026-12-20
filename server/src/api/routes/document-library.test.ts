import { it, expect, vi } from 'vitest'
import { syntheticPdf } from '../../benchmark/syntheticManual.js'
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
  } finally {
    release()
    await app.close()
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})
