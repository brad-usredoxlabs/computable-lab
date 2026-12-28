import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { registerPi } from './routes.mjs'
import { client } from '../client.js'
function setup(t) {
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
  )
  const id = randomUUID()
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
