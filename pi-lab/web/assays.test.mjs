import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analysisStore } from './analysis/store.mjs'
import { assayRequest, csvSnapshot } from './analysis/assays.mjs'
import { sandbox } from './analysis/sandbox.mjs'

test('assay templates require a real input or explicit demo', () => {
  assert.throws(() => assayRequest('lab_qpcr', {}), /Select/)
  assert.throws(() => assayRequest('../other', { example: true }), /Unknown/)
  assert.throws(() => assayRequest('lab_flow', { example: true, recordIds: ['X'] }), /real inputs/)
  assert.throws(() => assayRequest('lab_flow', { x: 5 }, 'v1'), /Invalid field/)
})
test('tabular import preserves labels, handles quoted cells and rejects ambiguous headers', () => {
  const s = csvSnapshot('well,group,Cq\r\nA01,"x,y",22\n', 'csv')
  assert.equal(s.rows[0].group, 'x,y')
  assert.equal(s.rows[0].well, 'A01')
  assert.equal(csvSnapshot('a\tb\n0\t1', 'tsv').rows[0].b, '1')
  for (const text of ['a,A\n1,2', 'a,b\n1', 'a,b\n', 'a,_source\n1,2', 'a,b\n1,"unfinished'])
    assert.throws(() => csvSnapshot(text, 'csv'))
})
function fixture(t, run, env) {
  const root = mkdtempSync(join(tmpdir(), 'pi-assay-'))
  const store = analysisStore(
    root,
    async (actor, id, rows) => {
      if (actor !== 'owner' || id !== 'MSR-1') return null
      return rows
        ? {
            id,
            revision: 'r1',
            assayType: 'qpcr',
            rows: [{ well: 'A1', channelId: 'FAM', metric: 'CT', value: 20 }],
          }
        : true
    },
    run,
    env,
  )
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return (q, actor = 'owner') => store.request(actor, 'tab', q)
}
test('assay validation respects access, prevents mismatches and retains uploaded inputs across versions', async (t) => {
  const request = fixture(
    t,
    async () => ({ figures: [], tables: [] }),
    () => ({}),
  )
  const q = { op: 'assay', name: 'lab_qpcr', options: { recordIds: ['MSR-1'] } }
  await assert.rejects(request(q, 'other'), /Unavailable/)
  await assert.rejects(request({ ...q, name: 'lab_flow' }), /does not match/)
  const result = await request(q)
  assert.deepEqual(result.refs, ['MSR-1'])
  const upload = await request({ op: 'import', format: 'csv', text: 'well,Ct\nA1,23' })
  const fromFile = await request({ op: 'assay', name: 'lab_qpcr', selected: upload.id, options: {} })
  assert.deepEqual(fromFile.refs, [])
  assert.deepEqual(fromFile.inputs, upload.inputs)
  await assert.rejects(request({ op: 'get', analysisId: fromFile.id }, 'other'))
  const item = await request({ op: 'get', analysisId: fromFile.id })
  assert.equal(item.method, 'lab_qpcr')
  assert.equal(item.parent, upload.id)
  assert(!item.code.includes('A1,23'))
})
const real = { skip: process.env.PI_SANDBOX_TEST !== '1' }
async function processRows(name, rows, options = {}) {
  const q = assayRequest(name, { ...options, recordIds: ['MSR-1'] })
  return sandbox({ code: q.code, inputs: [{ id: 'MSR-1', rows }] })
}
test('qPCR separates target groups and reports missing Ct without replacing it', real, async () => {
  const r = await processRows('lab_qpcr', [
    { well: 'A1', target: 'X', Cq: '10' },
    { well: 'A2', target: 'X', Cq: '12' },
    { well: 'B1', target: 'Y', Cq: 'Undetermined' },
  ])
  assert.equal(r.tables[0].data[0][2], 11)
  assert.equal(r.tables[0].data[1][1], 0)
  assert.equal(r.tables[1].data.length, 1)
  assert.deepEqual(r.figures[0].traces[0].y, [10, 12])
  const legacy = await processRows('lab_qpcr', [{ well: 'B1', metric: 'CT', value: 23, channelId: 'HEX' }])
  assert.equal(legacy.tables[0].data[0][2], 23)
})
test(
  'mass data stays distinct from time traces and duplicate coordinates require grouping',
  real,
  async () => {
    const ms = await processRows('lab_mass_spec', [
      { 'm/z': '50', intensity: '3' },
      { 'm/z': '24', intensity: '12' },
    ])
    assert.equal(ms.tables[0].data[0][3], 24)
    assert.equal(ms.figures[0].traces[0].x[0], 24)
    const time = await processRows('lab_mass_spec', [
      { timeMin: 1.2, metric: 'intensity', value: 100 },
      { timeMin: 1, metric: 'intensity', value: 50 },
    ])
    assert.deepEqual(time.figures[0].traces[0].x, [1, 1.2])
    await assert.rejects(
      processRows('lab_mass_spec', [
        { mz: 12, intensity: 1 },
        { mz: 12, intensity: 2 },
      ]),
      /Repeated coordinates/,
    )
  },
)
test(
  'flow uses only paired observations for scatter and never infers pairing from long data',
  real,
  async () => {
    const flow = await processRows(
      'lab_flow',
      [
        { X: '0', Y: '2' },
        { X: '-1', Y: '' },
        { X: '2', Y: '4' },
      ],
      { x: 'X', y: 'Y' },
    )
    assert.deepEqual(flow.figures[0].traces[0].x, [0, 2])
    assert.equal(flow.tables[0].data[0][2], 3)
    assert.equal(flow.figures.length, 2)
    const unpaired = await processRows('lab_flow', [
      { channelId: 'X', value: 3 },
      { channelId: 'Y', value: 6 },
    ])
    assert.equal(unpaired.figures.length, 1)
    assert.equal(unpaired.figures[0].traces.length, 2)
  },
)
