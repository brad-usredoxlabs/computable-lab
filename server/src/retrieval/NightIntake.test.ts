// NightIntake: manual upload / re-upload identity exercise.
//
// Verifies the content-derived source identity contract of the document
// library upload pipeline (server/src/api/routes/document-library.ts):
//   - recordId == 'VPDF-' + sha256(bytes)[0:12].toUpperCase()
//   - identical bytes under a changed filename resolve to the SAME record
//     (existing-record path skips re-save; title stays original)
//   - upload-ID reuse with changed bytes -> 409 'Upload ID already used.'
//   - upload-ID reuse with identical bytes -> 202 idempotent dedupe
//   - corrected text -> a DISTINCT VPDF- identity; both records coexist
//   - after app.close() + fresh initializeApp/createServer on the same root,
//     records stay ready and tokens stay searchable with stable locators
//
// Fixtures are small, deterministic, fictional printer/camera text only.
// No inference, no external services, no live data. Test-only: no product
// code is modified.

import { withReadActor } from '../security/SourceReadService.js'
import { it, expect, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { LOCAL_ADMIN_USER_ID } from '../security/LocalIdentityService.js'

// Fictional, deterministic fixtures. No timestamps, no randomness.
const printerBytes = Buffer.from(
  [
    'NIGHTSHIFT PRINTER MANUAL - model PRNTR-7K2Q9 (fictional)',
    'Section 1. The paper fualt tray sits under the platen.',
    'Section 2. Clear the fualt path before restarting the drum.',
    'Section 3. Log every jam against the nightshift sheet.',
    '',
  ].join('\n'),
)
// Corrected text: the misspelling is fixed, so the bytes (and identity) differ.
const printerCorrectedBytes = Buffer.from(
  [
    'NIGHTSHIFT PRINTER MANUAL - model PRNTR-7K2Q9 (fictional)',
    'Section 1. The paper fault tray sits under the platen.',
    'Section 2. Clear the fault path before restarting the drum.',
    'Section 3. Log every jam against the nightshift sheet.',
    '',
  ].join('\n'),
)
const cameraBytes = Buffer.from(
  [
    'NIGHTSHIFT CAMERA FIELD GUIDE - body CAMFLD-4M8X1 (fictional)',
    'Chapter 1. Wipe the lens before the cold-weather shoot.',
    'Chapter 2. Keep spare cells warm against the body.',
    '',
  ].join('\n'),
)

const vpdfId = (bytes: Buffer) =>
  'VPDF-' + createHash('sha256').update(bytes).digest('hex').slice(0, 12).toUpperCase()

const printerId = vpdfId(printerBytes)
const correctedId = vpdfId(printerCorrectedBytes)
const cameraId = vpdfId(cameraBytes)

// Stable locator identity across an app restart: the record a citation
// points at, plus the passage text hash.
const locatorRecordId = (locator: any): string =>
  locator.kind === 'record' ? locator.ref.id : locator.recordId
const locatorKey = (hit: any) =>
  `${locatorRecordId(hit.citation.locator)}|${hit.citation.locator.textHash}`

it('keeps content-derived identities stable across re-upload, corrected text and reopen', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cl-nightintake-'))
  let app: any, ctx: any
  try {
    // Disposable fixture root (ManualUpload.test.ts pattern).
    await mkdir(join(root, 'records'), { recursive: true })
    try {
      await symlink(fileURLToPath(new URL('../../../schema', import.meta.url)), join(root, 'schema'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
    const config = JSON.stringify({
      server: { dataDir: join(root, 'data'), workspaceDir: join(root, 'workspaces') },
      repositories: [
        {
          id: 'main',
          mode: 'embedded-git',
          default: true,
          git: { url: '', branch: 'main', auth: { type: 'none' } },
        },
      ],
      provenanceRetrieval: { stage: 'workflow-read-only', featureVersion: 'sources-v1' },
      graphQueries: { stage: 'gc-read-only', featureVersion: 'graph-queries-v2' },
    })
    await writeFile(join(root, 'config.yaml'), config)
    vi.stubEnv('CONFIG_PATH', join(root, 'config.yaml'))
    vi.stubEnv('AI_THREADS_ROOT', join(root, 'threads'))
    vi.stubEnv('JSONLD_INDEX_PATH', join(root, 'jsonld.sqlite'))
    vi.stubEnv('GRAPH_INDEX_PATH', join(root, 'graph.sqlite'))
    const { initializeApp, createServer } = await import('../server.js')
    const actor = LOCAL_ADMIN_USER_ID
    const headers = { 'x-user-id': actor }

    const boot = async () => {
      const context = await initializeApp(root)
      const server = await createServer(context, { logLevel: 'silent', host: '127.0.0.1', port: 0 })
      await server.ready()
      const health = await server.inject('/api/health')
      expect(health.statusCode, health.body).toBe(200)
      return { context, server }
    }
    const upload = (server: any, uploadId: string, fileName: string, payload: Buffer) =>
      server.inject({
        method: 'POST',
        url: '/api/documents/uploads',
        headers: {
          ...headers,
          'content-type': 'application/octet-stream',
          'x-upload-id': uploadId,
          'x-file-name': fileName,
        },
        payload,
      })
    const library = async (server: any) => {
      const response = await server.inject({ url: '/api/documents/library', headers })
      expect(response.statusCode, response.body).toBe(200)
      return response.json()
    }
    const waitForSavedJob = async (server: any, jobId: string) => {
      await vi.waitFor(
        async () => {
          const view = await library(server)
          const job = view.jobs.find((j: any) => j.id === jobId)
          expect(job, `job ${jobId} not saved yet`).toMatchObject({ state: 'saved' })
        },
        { timeout: 20000, interval: 500 },
      )
    }
    const searchTokens = async (context: any, query: string) => {
      await vi.waitFor(
        async () => {
          const result = await withReadActor({ userId: actor }, () =>
            context.sourceRetrieval.search({ query }),
          )
          expect(result.hits.length, `no hits for ${query}`).toBeGreaterThan(0)
        },
        { timeout: 20000, interval: 500 },
      )
      return withReadActor({ userId: actor }, () => context.sourceRetrieval.search({ query }))
    }

    // ---- First app ----
    const first = await boot()
    ctx = first.context
    app = first.server

    // 1. First upload: identity is the sha256-derived VPDF id.
    expect((await upload(app, 'nightintake-printer-v1', 'printer-v1.txt', printerBytes)).statusCode).toBe(202)
    await waitForSavedJob(app, 'nightintake-printer-v1')
    await vi.waitFor(
      async () => {
        const view = await library(app)
        expect(view.records).toEqual([
          expect.objectContaining({ recordId: printerId, title: 'printer-v1.txt', state: 'ready' }),
        ])
      },
      { timeout: 20000, interval: 500 },
    )

    // 2. Identical bytes, changed filename -> same record, count unchanged,
    //    original title preserved (existing-record path skips re-save).
    expect(
      (await upload(app, 'nightintake-printer-v2', 'printer-v1-renamed.txt', printerBytes)).statusCode,
    ).toBe(202)
    await waitForSavedJob(app, 'nightintake-printer-v2')
    {
      const view = await library(app)
      expect(view.records).toEqual([
        expect.objectContaining({ recordId: printerId, title: 'printer-v1.txt', state: 'ready' }),
      ])
    }

    // 3. Upload-ID reuse guard: same id, DIFFERENT bytes -> 409.
    {
      const conflict = await upload(app, 'nightintake-printer-v2', 'printer-v1.txt', printerCorrectedBytes)
      expect(conflict.statusCode, conflict.body).toBe(409)
      expect(JSON.stringify(conflict.json())).toContain('Upload ID already used.')
    }

    // 4. Upload-ID reuse with IDENTICAL bytes -> 202 idempotent dedupe,
    //    no extra job row (saved job list unchanged).
    const jobsBefore = (await library(app)).jobs.map((j: any) => j.id).sort()
    expect(
      (await upload(app, 'nightintake-printer-v2', 'printer-v1-renamed.txt', printerBytes)).statusCode,
    ).toBe(202)
    {
      const view = await library(app)
      expect(view.jobs.map((j: any) => j.id).sort()).toEqual(jobsBefore)
      expect(view.records).toEqual([
        expect.objectContaining({ recordId: printerId, title: 'printer-v1.txt', state: 'ready' }),
      ])
    }

    // 5. Camera field guide: an independent identity alongside the printer.
    expect(
      (await upload(app, 'nightintake-camera-v1', 'camera-field-guide.txt', cameraBytes)).statusCode,
    ).toBe(202)
    await waitForSavedJob(app, 'nightintake-camera-v1')
    await vi.waitFor(
      async () => {
        const view = await library(app)
        expect(view.records.filter((r: any) => r.state === 'ready')).toHaveLength(2)
        expect(view.records.map((r: any) => r.recordId).sort()).toEqual([cameraId, printerId].sort())
      },
      { timeout: 20000, interval: 500 },
    )

    // 6. Corrected text -> distinct VPDF identity; both printer records coexist.
    expect(
      (await upload(app, 'nightintake-printer-fix', 'printer-v1-corrected.txt', printerCorrectedBytes))
        .statusCode,
    ).toBe(202)
    await waitForSavedJob(app, 'nightintake-printer-fix')
    await vi.waitFor(
      async () => {
        const view = await library(app)
        expect(view.records.filter((r: any) => r.state === 'ready')).toHaveLength(3)
        expect(view.records).toContainEqual(
          expect.objectContaining({ recordId: correctedId, title: 'printer-v1-corrected.txt', state: 'ready' }),
        )
      },
      { timeout: 20000, interval: 500 },
    )
    expect(correctedId).not.toBe(printerId)

    // 7. Discoverability on the live app: each token resolves to its own
    //    record; the corrected spelling finds only the corrected record.
    const printerHits = await searchTokens(ctx, 'PRNTR-7K2Q9')
    expect(printerHits.hits.some((h: any) => locatorRecordId(h.citation.locator) === printerId)).toBe(true)
    const cameraHits = await searchTokens(ctx, 'CAMFLD-4M8X1')
    expect(cameraHits.hits.map(locatorKey).sort()).toEqual(
      [...new Set(cameraHits.hits.map(locatorKey))].sort(),
    )
    expect(cameraHits.hits.every((h: any) => locatorRecordId(h.citation.locator) === cameraId)).toBe(true)
    const faultHits = await searchTokens(ctx, 'fault')
    expect(faultHits.hits.every((h: any) => locatorRecordId(h.citation.locator) === correctedId)).toBe(true)
    expect(faultHits.hits.some((h: any) => h.citation.excerpt.includes('fault'))).toBe(true)
    const fualtHits = await searchTokens(ctx, 'fualt')
    expect(fualtHits.hits.every((h: any) => locatorRecordId(h.citation.locator) === printerId)).toBe(true)

    // 8. Reopen on the same root: fresh app over the persisted store,
    //    jobs.sqlite and passage index.
    await app.close()
    const second = await boot()
    ctx = second.context
    app = second.server
    await vi.waitFor(
      async () => {
        const view = await library(app)
        expect(view.records.filter((r: any) => r.state === 'ready').map((r: any) => r.recordId).sort()).toEqual(
          [cameraId, correctedId, printerId].sort(),
        )
      },
      { timeout: 20000, interval: 500 },
    )
    // Stable locator identity across the restart (same record + text hashes).
    const reopenedPrinter = await searchTokens(ctx, 'PRNTR-7K2Q9')
    expect(
      new Set(reopenedPrinter.hits.filter((h: any) => locatorRecordId(h.citation.locator) === printerId).map(locatorKey)),
    ).toEqual(
      new Set(printerHits.hits.filter((h: any) => locatorRecordId(h.citation.locator) === printerId).map(locatorKey)),
    )
    const reopenedCamera = await searchTokens(ctx, 'CAMFLD-4M8X1')
    expect(reopenedCamera.hits.map(locatorKey).sort()).toEqual(cameraHits.hits.map(locatorKey).sort())
    const reopenedFault = await searchTokens(ctx, 'fault')
    expect(reopenedFault.hits.map(locatorKey).sort()).toEqual(faultHits.hits.map(locatorKey).sort())
    const reopenedFualt = await searchTokens(ctx, 'fualt')
    expect(reopenedFualt.hits.map(locatorKey).sort()).toEqual(fualtHits.hits.map(locatorKey).sort())
  } finally {
    await app?.close()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
}, 90000)