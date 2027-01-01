import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { analysisStore } from './analysis/store.mjs'
import { sandbox } from './analysis/sandbox.mjs'

function setup(t, run) {
  const root = mkdtempSync(join(tmpdir(), 'pi-analysis-'))
  let allowed = true,
    version = 1
  const store = analysisStore(
    root,
    async (actor, id, rows) => {
      if (actor !== 'me' || id !== 'MSR-1' || !allowed) return null
      return rows ? { id, revision: String(version++), rows: [{ value: 12 }] } : true
    },
    run,
    () => ({ python: 'test' }),
  )
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    request: (op, fields = {}, actor = 'me', tab = 'tab') => store.request(actor, tab, { op, ...fields }),
    revoke() {
      allowed = false
    },
  }
}
const output = { figures: [], tables: [], log: 'ok' }
test('analysis is private, snapshots are pinned and access is rechecked even after save', async (t) => {
  const { request, revoke } = setup(t, async () => output)
  const run = { code: 'print(1)', recordIds: ['MSR-1'] }
  await assert.rejects(request('run', run, 'other'))
  const { id } = await request('run', run)
  const q = { analysisId: id }
  const item = await request('get', q)
  assert.equal(item.inputs[0].revision, '1')
  const rerun = await request('run', { parent: id, code: 'print(2)' })
  assert.equal(rerun.inputs[0][2], '1')
  await assert.rejects(request('get', q, 'me', 'new'))
  await assert.rejects(request('save', q))
  await assert.rejects(request('save', { ...q, confirm: true, digest: 'wrong' }))
  await request('save', { ...q, confirm: true, digest: item.digest })
  assert.equal((await request('get', q, 'me', 'new')).saved, true)
  await assert.rejects(request('get', q, 'other'))
  revoke()
  await assert.rejects(request('get', q))
  assert.deepEqual(await request('list'), { items: [] })
})
test('arbitrary renderers and oversized data cannot become browser artifacts', async (t) => {
  const { request } = setup(t, async ({ code }) => ({ ...output, figures: JSON.parse(code) }))
  for (const f of [
    { type: 'html' },
    { type: 'plotly', traces: [{ type: 'image' }] },
    { type: 'image', png: 'invalid' },
  ])
    await assert.rejects(request('run', { code: JSON.stringify([f]) }))
  await assert.rejects(request('run', { code: ' '.repeat(24001) }))
})
test(
  'real isolation, plots, table and repeatable calculations',
  { skip: process.env.PI_SANDBOX_TEST !== '1' },
  async () => {
    const result = await sandbox({
      inputs: [{ id: 'MSR-1', rows: [{ value: 4 }, { value: 9 }] }],
      code: `
import os, socket, subprocess, scipy.stats, seaborn, plotly.express as px
for op in [lambda:socket.socket(),lambda:os.fork(),lambda:subprocess.run(['/python/bin/python3.12','-V']),lambda:open('/etc/passwd'),lambda:open('/runner.py','w'),lambda:open('/proc/self/environ')]:
    try: op()
    except OSError: pass
    else: raise AssertionError("Isolation failure")
assert not any('KEY' in k or 'SESSION' in k for k in os.environ)
open('/tmp/test','w').write('ok')
df['root']=np.sqrt(df.value)
table(df[['root']])
print(df.root.sum())
plt.plot(df.root)
px.line(df,y='root').show()
`,
    })
    assert.equal(result.log.trim(), '5.0')
    assert.deepEqual(result.tables[0].data, [[2], [3]])
    assert.deepEqual(
      result.figures.map((f) => f.type),
      ['plotly', 'image'],
    )
    await assert.rejects(sandbox({ inputs: [], code: 'open("/tmp/test")' }), /FileNotFoundError/)
    await assert.rejects(sandbox({ inputs: [], code: 'raise ValueError("fix me")' }), /fix me/)
  },
)
