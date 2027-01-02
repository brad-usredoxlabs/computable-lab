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

test('an idle web chat receives a Gather completion without a new turn', async t => {
  const {send, workers}=setup(t)
  await send(ask)
  const emit=event=>workers[0].emit('message',event)
  emit({type:'gather-watch',pending:true})
  emit({type:'done'})
  const before=await send()
  assert.equal(before.busy,false)
  assert.equal(before.gatherPending,true)
  const notice='Gather · 1 ready · /gather?batch='+randomUUID()
  emit({type:'gather-watch',pending:false,notice})
  const after=await send({version:before.version,deltaOnly:true})
  assert.equal(after.gatherPending,false)
  assert.equal(after.messages.at(-1).text,notice)
  assert.equal(workers[0].sent.length,1)
})

test('document navigation passes the exact selection through the web turn', async t => {
  const { send, workers } = setup(t)
  await send(ask)
  const target = { destination: 'document-viewer', recordId: 'PSR-1', page: 3, part: 'PART-A', version: 'REV-1', view: 'pdf' }
  workers[0].emit('message', { type: 'navigate', ...target, page: -1 })
  workers[0].emit('message', { type: 'navigate', ...target })
  workers[0].emit('message', { type: 'done', queue: [] })
  const {navigation,version} = await send()
  await send({...ask,version,navigationOutcome:'stayed'})
  assert.deepEqual(workers[0].sent.at(-1).navigationReceipt,{destination:target.destination,outcome:'stayed'})
  assert.deepEqual(JSON.parse(JSON.stringify(navigation)), target)
})

test('resolves figures and tables by reading order and pins the returned version', async t => {
  const lab = client({api:'http://localhost/api', session:'test'})
  const queries = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    queries.push(JSON.parse(init.body).query)
    return Response.json({rows:[{id:'PART-A',page:3,version:'REV-1'}]})
  })
  for (const kind of ['figure','table']) {
    const target = await lab.documentTarget('PSR-1', { [kind]:2, version:'REV-1' })
    assert.deepEqual(target, {version:'REV-1',page:3,part:'PART-A'})
    assert.equal(queries.at(-1), 'DESCRIBE ' + kind.toUpperCase() + ' @"PSR-1" NUMBER 2 VERSION "REV-1";')
  }
  await assert.rejects(lab.documentTarget('PSR-1', {page:2, figure:1}))
  await assert.rejects(lab.documentTarget('PSR-1', {version:'REV-2'}))
  await assert.rejects(lab.documentTarget('PSR-1', {figure:2,table:1}))
})

test('history keeps the initial question and complete recent messages under budget',async()=>{
  const {transcript}=await import('./profile.mjs')
  const first={role:'user',text:'Original question'},last={role:'assistant',text:'Last answer'}
  assert.deepEqual(JSON.parse(transcript([first,{role:'user',text:'x'.repeat(500)},last],125)),[first,last])
})
test('invalid draft hints never reach the browser worker',async t=>{
  const {send,workers}=setup(t)
  const draft={conversationId:'CNV-test',taskId:'TASK-test',actionId:'paper-id'}
  assert.equal((await send({...ask,draft:{...draft,actor:'other'}})).code,400)
  await send({...ask,draft})
  assert.deepEqual(workers[0].sent.at(-1).draft,draft)
})

test('switching drafts cancels a pending draft edit',async t=>{
  const {send,workers}=setup(t)
  const draft={conversationId:'CNV-test',taskId:'TASK-test',actionId:'paper-id'}
  await send({...ask,draft})
  workers[0].emit('message',{type:'dialog',dialog:{id:'decision',options:['Cancel','Confirm']}})
  const response=await send({action:'decide',dialog:'decision',index:1,draft:{...draft,actionId:'different'}})
  assert.equal(response.code,409)
  assert.equal(workers[0].sent.at(-1).index,-1)
})

test('a revoked comparison source blocks both tool and direct read history', async t => {
  for (const type of ['result', 'note']) {
    let allowed = true
    const {send, workers} = setup(t, async (_, ref) => allowed && ref.recordId === 'ASN-test')
    await send(ask)
    const emit = msg => workers[0].emit('message', msg)
    emit({type, pins:[{recordId:'ASN-test',revision:'test'}],text:'private'})
    emit({type:'delta',text:'interpretation'})
    emit({type:'done'})
    assert.ok((await send()).messages)
    allowed = false
    const denied = await send()
    assert.equal(denied.code,403)
    assert.equal(denied.messages,undefined)
  }
})
