import { mkdtempSync, rmSync, readFileSync, readdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { registerPi } from './routes.mjs'
import { client } from '../client.js'
function setup(t, resolve, root, id = randomUUID()) {
  let post
  const workers = []
  const app = {
    post(path, config, fn) {
      post = fn
    },
    addHook(name, cb) {
      t.after(cb)
    },
  }
  registerPi(
    app,
    (r) => (r.headers['x-cl-session'] === 'expired' ? null : 'user'),
    () => {
      const child = new EventEmitter()
      child.sent = []
      child.send = (m) => child.sent.push(m)
      child.kill = () => {
        child.killed = true
      }
      workers.push(child)
      return child
    },
    resolve,
    root,
  )
  async function send(body = {}, session = 'session') {
    const req = {
      headers: { 'x-pi-web': '1', 'x-cl-session': session },
      body: { id, action: 'state', ...body },
    }
    return post(req, {
      header() {},
      code(code) {
        return { send: (data) => ({ code, ...data }) }
      },
    })
  }
  return { send, workers }
}
const ask = { action: 'ask', version: 0, text: 'Hello' }
test('requires a verified session and rejects CLI commands', async (t) => {
  const { send, workers } = setup(t)
  for (const token of ['', 'expired']) assert.equal((await send(ask, token)).code, 401)
  for (const text of ['/lab-pdf /tmp/file', '/plate @run', '/login', '/lab-review extra'])
    assert.equal((await send({ ...ask, text })).code, 400)
  assert.equal(workers.length, 0)
})
test('isolates sessions and tabs, prevents duplicate submits and releases workers', async (t) => {
  const { send, workers } = setup(t)
  await send(ask)
  const c = workers[0]
  assert.equal((await send(ask)).code, 409)
  c.emit('message', { type: 'delta', text: 'only mine' })
  c.emit('message', { type: 'done' })
  const chat = await send()
  assert.equal(chat.messages[1].text, 'only mine')
  assert.deepEqual(await send({ version: chat.version, deltaOnly: true }), { unchanged: true })
  assert.deepEqual((await send({}, 'another')).messages, [])
  assert.deepEqual((await send({ id: randomUUID() })).messages, [])
  assert.equal((await send(ask)).code, 409)
  await send({ action: 'reset' })
  assert(c.killed)
})
test('review can only be answered once by the original session', async (t) => {
  const { send, workers } = setup(t)
  await send({ ...ask, text: '/lab-review' })
  const dialog = { id: randomUUID(), options: ['Cancel', 'Confirm'] }
  workers[0].emit('message', { type: 'dialog', dialog })
  const response = { action: 'decide', index: 1, dialog: dialog.id }
  assert.equal((await send(response, 'another')).code, 409)
  assert.equal((await send({ ...response, index: 2 })).code, 409)
  assert.equal((await send({ ...response, dialog: 'stale' })).code, 409)
  assert.equal((await send({ action: 'reset' })).code, 409)
  assert.equal((await send(response)).dialog, null)
  assert.equal((await send(response)).code, 409)
  assert.equal(workers[0].sent.length, 2)
})
test('worker errors do not silently start a new context', async (t) => {
  const { send, workers } = setup(t)
  await send(ask)
  workers[0].emit('exit', 1)
  const state = await send()
  assert(state.failed)
  assert.equal((await send({ ...ask, version: state.version })).code, 409)
})
test('web tools cannot read plate or PDF paths from the API host', async () => {
  process.env.PI_LAB_WEB = '1'
  try {
    const c = client({ api: 'http://127.0.0.1:3228/api' })
    await assert.rejects(c.plate({ file: 'anything.yaml' }), /record ID/)
    await assert.rejects(c.uploadPaper('id', 'anything.pdf'), /browser upload/)
  } finally {
    delete process.env.PI_LAB_WEB
  }
})
test('only a live review can produce a receipt, and a stale selection cancels the dialog', async (t) => {
  let valid = true
  const selection = { kind: 'study', recordId: 'STU-ONE', revision: 'r1' }
  const { send, workers } = setup(t, async () => (valid ? { ...selection, label: 'One' } : null))
  await send({ ...ask, selection })
  const emit = (e) => workers[0].emit('message', e)
  emit({ type: 'receipt', requestKey: randomUUID(), status: 'committed' })
  emit({ type: 'done' })
  const state = await send()
  assert.equal(state.messages.length, 1)
  assert.equal(state.messages[0].context.label, 'One')
  await send({ ...ask, version: state.version, text: '/lab-review', selection })
  const id = randomUUID()
  emit({ type: 'dialog', dialog: { id, options: ['Cancel', 'Confirm'] } })
  valid = false
  assert.equal((await send({ action: 'decide', dialog: id, index: 1 })).code, 409)
  assert.deepEqual(workers[0].sent.at(-1), { type: 'decide', id, index: -1 })
  assert.equal((await send()).code, 403)
  assert.equal((await send({ deltaOnly: true, version: -1 })).code, 403)
  assert.equal((await send({ ...ask, version: state.version })).code, 403)
  valid = true
  assert.equal((await send()).dialog, null)
})

test('restart rechecks access, expires history, excludes raw tools, and never resumes a dialog', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pi-lab-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = randomUUID()
  const selection = { kind: 'study', recordId: 'STU-A' }
  const resolve = async () => ({ ...selection, label: 'A', revision: 'r' })
  const first = setup(t, resolve, root, id)
  await first.send({ ...ask, selection, text: '/lab-review' })
  const emit = (e) => first.workers[0].emit('message', e)
  emit({ type: 'tool', name: 'lab_query', id: 'one', input: 'secret input' })
  emit({ type: 'result', id: 'one', output: 'secret output' })
  const dialog = { id: randomUUID(), options: ['Cancel', 'Confirm'] }
  emit({ type: 'dialog', dialog, queue: [{ requestKey: randomUUID(), prepared: true }] })
  const dir = join(root, 'pi-web')
  const file = join(dir, readdirSync(dir)[0])
  const raw = readFileSync(file, 'utf8')
  assert(!raw.includes('secret') && !raw.includes(dialog.id))
  const denied = setup(t, async () => null, root, id)
  assert.equal((await denied.send()).code, 403)
  assert.equal(denied.workers.length, 0)
  const next = setup(t, resolve, root, id)
  assert.equal((await next.send({}, 'other')).messages.length, 0)
  assert.equal((await next.send()).dialog, null)
  assert.equal(next.workers[0].sent[0].type, 'restore')
  assert.equal(next.workers[0].sent[0].queue.length, 1)
  assert.equal((await next.send({ action: 'decide', dialog: dialog.id, index: 1 })).code, 409)
  utimesSync(file, 0, 0)
  assert.equal((await setup(t, resolve, root, id).send()).messages.length, 0)
})
test('enforces worker capacity independently of the session token', async (t) => {
  const { send } = setup(t)
  for (let n = 0; n < 6; n++) assert.equal((await send({ ...ask, id: randomUUID() })).busy, true)
  assert.equal((await send(ask, 'other')).code, 503)
})
