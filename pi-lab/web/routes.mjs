import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const tools = new Set(['lab_query', 'lab_plate', 'lab_propose', 'lab_preview'])
const commands = new Set(['/lab-review', '/lab'])

function launch(token) {
  const config = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'pi-lab')
  const child = fork(new URL('./worker.mjs', import.meta.url), [], {
    execArgv: [],
    env: {
      PATH: process.env.PATH,
      HOME: homedir(),
      PI_SKIP_VERSION_CHECK: '1',
      PI_LAB_API: 'http://127.0.0.1:' + Number(process.env.PORT) + '/api',
      PI_LAB_SESSION: token,
      PI_LAB_WEB: '1',
      PI_LAB_QWEN_KEY: process.env.PI_LAB_QWEN_KEY || readFileSync(join(config, 'qwen-key'), 'utf8').trim(),
      PI_WEB_PROFILE: join(config, 'agent'),
    },
  })
  return child
}

// Ephemeral preview. Each authenticated session/tab owns one isolated SDK process.
export function registerPi(app, authenticate, start = launch) {
  const chats = new Map()
  function drop(key) {
    const chat = chats.get(key)
    if (!chat) return
    chats.delete(key)
    chat.child.kill()
  }
  const cleanup = setInterval(() => {
    for (const [key, c] of chats) if (Date.now() - c.seen > 45 * 60_000) drop(key)
  }, 60_000).unref()
  app.addHook('onClose', async () => {
    clearInterval(cleanup)
    for (const k of chats.keys()) drop(k)
  })
  function create(key, token) {
    const child = start(token)
    const c = {
      child,
      seen: Date.now(),
      version: 0,
      messages: [],
      busy: false,
      dialog: null,
      failed: false,
      review: false,
    }
    chats.set(key, c)
    const add = (role, text) => {
      c.messages.push({ role, text })
      if (c.messages.length > 120) c.messages.shift()
    }
    function fail() {
      if (chats.get(key) !== c || c.failed) return
      c.failed = true
      c.busy = false
      c.dialog = null
      c.version++
      add('error', 'Pi stopped. Start a new chat. Verify any unfinished save before retrying.')
    }
    child.on('error', fail).on('exit', fail)
    child.on('message', (e) => {
      c.version++
      switch (e.type) {
        case 'result': {
          const row = c.messages.findLast((m) => m.role === 'tool' && m.id === e.id)
          if (row) {
            row.output = e.output
            row.error = e.error
          }
          break
        }
        case 'delta': {
          const prev = c.messages.at(-1)
          if (prev?.role === 'assistant') prev.text += e.text
          else add('assistant', e.text)
          break
        }
        case 'tool':
          if (tools.has(e.name)) {
            add('tool', e.name)
            Object.assign(c.messages.at(-1), { id: e.id, input: e.input })
          }
          break
        case 'dialog':
          c.dialog = e.dialog
          break
        case 'note':
          add(e.error ? 'error' : 'note', e.text)
          break
        case 'done':
          c.busy = false
          c.dialog = null
          c.review = false
          break
      }
    })
    return c
  }
  app.post('/pi/chat', { bodyLimit: 32768 }, async (req, reply) => {
    reply.header('cache-control', 'no-store')
    const err = (code, message) => reply.code(code).send({ message })
    if (req.headers['x-pi-web'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site')
      return err(403, 'Use the lab sidebar.')
    const token = req.headers['x-cl-session']
    const actor = typeof token === 'string' && token && (await authenticate(req))
    if (!actor) return err(401, 'Sign in to this lab to use Pi.')
    const { id, action, text, version, dialog, index } = req.body ?? {}
    if (typeof id !== 'string' || !validId.test(id)) return err(400, 'Invalid conversation.')
    const key = createHash('sha256')
      .update(JSON.stringify([actor, token, id]))
      .digest('hex')
    let c = chats.get(key)
    if (action === 'reset') {
      if (c?.busy) return err(409, 'Finish or cancel this turn first.')
      drop(key)
      c = undefined
    } else if (action === 'ask') {
      if (typeof text !== 'string' || !text.trim() || text.length > 12000)
        return err(400, 'Enter up to 12,000 characters.')
      const prompt = text.trim()
      if (prompt.startsWith('/') && !commands.has(prompt))
        return err(400, 'Only /lab and /lab-review are available in the browser.')
      if (c?.busy || c?.failed || version !== (c?.version ?? 0))
        return err(409, 'Chat changed. Refresh before continuing.')
      if (!c) {
        if (chats.size >= 6) return err(503, 'Preview at capacity. Close an unused chat with New chat.')
        try {
          c = create(key, token)
        } catch {
          return err(503, 'Check the server Pi-Lab profile and model key.')
        }
      }
      c.messages.push({ role: 'user', text: prompt })
      c.busy = true
      c.review = prompt === '/lab-review'
      c.version++
      c.child.send({ type: 'ask', text: prompt })
    } else if (action === 'decide') {
      if (
        !c?.dialog ||
        dialog !== c.dialog.id ||
        !Number.isInteger(index) ||
        index < -1 ||
        index >= c.dialog.options.length
      )
        return err(409, 'Review is no longer current.')
      c.dialog = null
      c.version++
      c.child.send({ type: 'decide', id: dialog, index })
    } else if (action === 'stop') {
      if (!c?.busy || c.review) return err(409, 'No cancellable turn.')
      c.child.send({ type: 'stop' })
    } else if (action !== 'state') return err(400, 'Unknown chat action.')
    if (action === 'state' && c && c.version === version && req.body.deltaOnly === true) {
      c.seen = Date.now()
      return { unchanged: true }
    }
    if (!c) return { version: 0, busy: false, messages: [], dialog: null }
    c.seen = Date.now()
    return {
      version: c.version,
      busy: c.busy,
      review: c.review,
      dialog: c.dialog,
      failed: c.failed,
      messages: c.messages,
    }
  })
}
