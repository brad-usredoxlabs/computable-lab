/** Disposable fixture for the workspace-tab-continuity preview (M1).
 *
 * Seeds ONE run, THREE distinct original sample acquisitions plus one standard
 * acquisition on a synthetic storage device, and (phase 2, with PAPER_URL set)
 * one uploaded paper review with a pinned revision copied from the repository's
 * two-page example PDF. No live workspace record, conversation or user is
 * modified: the root must live under the task's fleet state directory.
 *
 * Usage:
 *   npx tsx app/e2e/fixtures/seed-workspace-tab-continuity.mts \
 *     '{"root":"<preview>/root","suffix":"WTC1"}' > fixture.json
 *   PAPER_URL=http://127.0.0.1:3098 npx tsx ... '{"root":"...","suffix":"WTC1"}' > fixture.json
 */
import assert from 'node:assert/strict'
import {mkdir, writeFile, readFile, copyFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {recordHarness, create} from '../../../server/src/contracts/recordHarness.ts'
import {createRecordStore} from '../../../server/src/store/RecordStoreImpl.ts'
import {AuthorizationService} from '../../../server/src/security/AuthorizationService.ts'

const {root, suffix} = JSON.parse(process.argv[2]!)
assert(/^[A-Z0-9]+$/.test(suffix), 'suffix must be uppercase alphanumeric')
assert(
  root.startsWith('/home/brad/opt/qwen4-fleet/state/tasks/89e1e259-487c-48e7-a5f3-7eec218f2ae3/'),
  'refusing to seed outside the isolated task state directory',
)
const paperUrl = process.env.PAPER_URL?.trim()
const actor = 'USR-WTC-' + suffix
const runId = 'RUN-wtc-' + suffix.toLowerCase()
const methodId = 'GCM-wtc-' + suffix.toLowerCase()
const device = 'wtc-gc'
const source = join(root, 'source')

/** Synthetic but structurally real Bruker-style acquisition bytes (same
 * generator shape as seed-gc-full-journey.mts): 6000 points, two Gaussian
 * peaks with sample-specific amplitudes so the three samples are distinct. */
function acquisition(a: number, b: number) {
  const n = 6000, header = Buffer.alloc(6144), body = Buffer.alloc(n * 2)
  header.writeUInt32BE(13, 264); header[326] = 3; Buffer.from([0x31, 0, 0x38, 0]).copy(header, 327)
  header.writeFloatBE(3000, 282); header.writeFloatBE(300000, 286)
  header.writeDoubleBE(0, 4724); header.writeDoubleBE(1.302083401242271e-4, 4732)
  let prior = 0, delta = 0
  for (let i = 0; i < n; i++) {
    const t = .05 + 4.95 * i / (n - 1)
    const v = Math.round(10000 + a * Math.exp(-.5 * ((t - 1) / .05) ** 2) + b * Math.exp(-.5 * ((t - 3) / .06) ** 2))
    const d = v - prior
    body.writeInt16BE(d - delta, i * 2); prior = v; delta = d
  }
  return Buffer.concat([header, body])
}

const folders: Array<{ name: string; role: 'standard' | 'sample'; a: number; b: number }> = [
  { name: 'WTC-STANDARD.D', role: 'standard', a: 20000, b: 12000 },
  { name: 'WTC-SAMPLE-A.D', role: 'sample', a: 24000, b: 10000 },
  { name: 'WTC-SAMPLE-B.D', role: 'sample', a: 10000, b: 25000 },
  { name: 'WTC-SAMPLE-C.D', role: 'sample', a: 30000, b: 15000 },
]

const h = await recordHarness(root, 'local')
try {
  // Same store configuration the running disposable backend uses: the local
  // adapter resolves against the same root and the seed vocabulary merges.
  h.ctx.store = createRecordStore(h.ctx.repoAdapter, h.ctx.validator, h.ctx.lintEngine, {
    seedDir: fileURLToPath(new URL('../../../records/seed', import.meta.url)),
  })
  h.ctx.authorizationService = new AuthorizationService(h.ctx.store)
  const save = async (schema: string, payload: Record<string, unknown>) => {
    const record = await create(h.ctx, schema, payload)
    await h.ctx.authorizationService.ensureOwnerPolicy(record, actor)
    return record
  }
  assert.equal(await h.ctx.store.get(actor), null, 'actor must not exist yet')
  await save('user', {
    kind: 'user', recordId: actor, username: 'wtc-' + suffix.toLowerCase(),
    displayName: 'Workspace continuity disposable scientist',
    email: 'wtc-' + suffix.toLowerCase() + '@example.test', status: 'active',
  })
  await save('run', { kind: 'run', recordId: runId, title: 'Workspace continuity disposable GC run', status: 'planned', createdBy: actor })
  await save('gc-method', { kind: 'gc-method', id: methodId, name: 'Workspace continuity disposable method', method_version: 1, createdBy: actor })

  for (const folder of folders) {
    const dir = join(source, folder.name, 'ACQ.M')
    await mkdir(dir, { recursive: true })
    await writeFile(join(source, folder.name, 'SAMPLE.XML'), `<Sample><Name>Workspace continuity ${folder.name}</Name></Sample>`)
    await writeFile(join(source, folder.name, 'FID1A.CH'), acquisition(folder.a, folder.b))
    await writeFile(join(dir, 'ACQ.TXT'), 'Acq. Method: TEST.M\n')
    for (const f of ['INJECTOR.MTH', 'I7673.MTH', 'INFO.MTH']) await writeFile(join(dir, f), 'Identical synthetic acquisition asset')
  }

  const fixture: Record<string, unknown> = {
    actor, runId, methodId, device, source,
    standard: folders[0]!.name,
    samples: folders.slice(1).map((f) => f.name),
  }

  // Phase 2 (optional): upload the repository's two-page example PDF through
  // the real paper-intake route so the paper has a pinned revision the preview
  // can open without further acquisition.
  if (paperUrl) {
    const pdf = await readFile(fileURLToPath(new URL('../../../server/test/fixtures/paper/example.pdf', import.meta.url)))
    const response = await fetch(paperUrl + '/api/paper-intake/reviews/upload?fileName=workspace-continuity-example.pdf', {
      method: 'POST',
      headers: { 'x-user-id': actor, 'Content-Type': 'application/pdf' },
      body: pdf,
    })
    assert.ok(response.ok, 'paper upload failed: ' + (await response.text()))
    const review = (await response.json()) as { id: string; versions?: Array<{ revisionRef?: { id?: string } }> }
    fixture.paper = {
      reviewId: review.id,
      revision: review.versions?.at(-1)?.revisionRef?.id,
      pdfBytes: pdf.byteLength,
    }
  }
  console.log(JSON.stringify(fixture))
} finally {
  await h.close()
}