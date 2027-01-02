import { analysisStore } from './analysis/store.mjs'
import { history } from './history.mjs'
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'

const validId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
import { browserTools } from './profile.mjs'
const tools = new Set(browserTools)
const commands = new Set(['/lab-review', '/lab'])

export function launch(token) {
  const config = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'pi-lab')
  const child = fork(new URL('./worker.mjs', import.meta.url), [], {
    execArgv: [],
    env: {
      PATH: process.env.PATH,
      HOME: homedir(),
      PI_SKIP_VERSION_CHECK: '1',
      PI_LAB_API: 'http://127.0.0.1:' + Number(process.env.PORT) + '/api',
      PI_LAB_SESSION: token,
      PI_LAB_MAX_STEPS: process.env.PI_LAB_MAX_STEPS,
      PI_LAB_WEB: '1',
      PI_LAB_QWEN_KEY: process.env.PI_LAB_QWEN_KEY || readFileSync(join(config, 'qwen-key'), 'utf8').trim(),
      PI_WEB_PROFILE: join(config, 'agent'),
    },
  })
  return child
}

// Browser preview. Each authenticated session/tab owns one isolated SDK process.
export function registerPi(app, authenticate, start = launch, resolve = async () => null, root, readInput) {
  const analyses = root && readInput ? analysisStore(root, readInput) : null
  const archive = history(root)
  const chats = new Map()
  function drop(key) {
    const chat = chats.get(key)
    if (!chat) return
    chats.delete(key)
    chat.job?.abort()
    chat.child.kill()
  }
  const cleanup = setInterval(() => {
    try {
      archive?.clean()
      analyses?.cleanup()
    } catch {
      app.log?.warn('Pi history cleanup unavailable')
    }
    for (const [key, c] of chats) if (Date.now() - c.seen > 45 * 60_000) drop(key)
  }, 60_000).unref()
  app.addHook('onClose', async () => {
    clearInterval(cleanup)
    analyses?.close()
    for (const k of chats.keys()) drop(k)
  })
  function create(key, token, actor, prior) {
    const child = start(token)
    const c = {
      child,
      seen: Date.now(),
      version: prior?.version ?? 0,
      messages: prior?.messages ?? [],
      refs: prior?.refs ?? [],
      queue: prior?.queue ?? [],
      busy: false,
      dialog: null,
      failed: false,
      review: false,
    }
    chats.set(key, c)
    const add = (role, text) => {
      c.messages.push({ role, text })
      if (c.messages.length > 120) c.messages.splice(c.messages[0]?.role==='user'?1:0,1)
    }
    function snapshot() {
      try {
        archive?.save(key, c)
      } catch {
        add('error', 'History unavailable. Keep this tab open until all reviews are complete.')
      }
    }
    function fail() {
      if (chats.get(key) !== c || c.failed) return
      c.failed = true
      c.job?.abort()
      c.busy = false
      c.dialog = null
      c.version++
      add('error', 'Pi stopped. Start a new chat. Verify any unfinished save before retrying.')
    }
    child.on('error', fail).on('exit', fail)
    async function analyze(e) {
      const respond = (data) => {
        if (chats.get(key) === c && !c.failed) child.send({ type: 'analysis-result', id: e.id, ...data })
      }
      if (!analyses || c.job || !c.busy || c.review) return respond({ error: 'Analysis unavailable.' })
      const job = (c.job = new AbortController())
      try {
        const q = e.input
        const prior = q.parent || c.selectedAnalysis
        const runId = c.selection?.kind === 'run' ? c.selection.recordId : c.selection?.runId
        const result = await analyses.request(
          actor,
          key,
          e.display
            ? { op: 'get', analysisId: q.analysisId || c.activeAnalysis }
            : e.assay
              ? { op: 'assay', name: e.assay, options: q, selected: c.selectedAnalysis, runId }
              : { op: 'run', code: q.code, title: q.title, recordIds: q.recordIds, parent: prior, runId },
          job.signal,
        )
        if (job.signal.aborted || chats.get(key) !== c) throw Error('Analysis cancelled.')
        const { id, title } = result
        const inputIds = result.refs
        for (const input of inputIds) {
          if (!c.refs.some((r) => r.kind === 'analysis-input' && r.recordId === input))
            c.refs.push({ kind: 'analysis-input', recordId: input })
        }
        const count = e.display ? result.figures.length : result.figures
        const figure = q.figure ?? 1
        if (!Number.isInteger(figure) || figure < 1 || figure > Math.max(1, count))
          throw Error('Invalid figure number.')
        c.navigation = { destination: 'analysis', recordId: id, view: String(figure) }
        c.activeAnalysis = c.selectedAnalysis = id
        add('analysis', title)
        c.messages.at(-1).analysisId = id
        respond({ result: e.display ? { id, title, display: 'requested', figure } : result })
      } catch (err) {
        respond({ error: String(err.message).slice(-3000) })
      } finally {
        c.job = null
      }
    }
    child.on('message', (e) => {
      if (chats.get(key) !== c || c.failed) return
      c.version++
      // Recheck derived reads before exposing either live or restored conversation text.
      if (Array.isArray(e.pins)) {
        for (const { recordId } of e.pins) {
          if (!c.refs.some(r => r.kind === 'record' && r.recordId === recordId))
            c.refs.push({ kind: 'record', recordId })
        }
      }
      switch (e.type) {
        case 'analysis':
          void analyze(e)
          break
        case 'result': {
          const row = c.messages.findLast((m) => m.role === 'tool' && m.id === e.id)
          if (row) {
            row.output = e.output
            if (['authorization','timeout','discovery','tool-error','cancelled','ok'].includes(e.code)) row.code=e.code
            row.error = e.error
            if (row.text==='lab_draft' && !e.error && e.draftUpdated) c.draftUpdated=true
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
        case 'review':
          if (c.busy) c.review = true
          break
        case 'navigate': {
          if (!c.busy || c.navigation || !/^[a-z][a-z0-9-]{0,79}$/.test(e.destination)) break
          const { destination, recordId, view, requestKey, runId } = e
          if (
            ['attach-family', 'attach-protocol'].includes(destination) &&
            (!runId || !/^[A-Za-z0-9_-]{1,160}$/.test(runId))
          )
            break
          if (recordId !== undefined && !/^[a-zA-Z0-9_-]{1,160}$/.test(recordId)) break
          if (view !== undefined && !/^[a-z][a-z0-9-]{0,50}$/.test(view)) break
          if (requestKey) {
            const receipt = c.messages.at(-1)?.receipt
            if (
              !c.review ||
              !receipt ||
              receipt.kind !== 'run' ||
              receipt.recordId !== recordId ||
              receipt.requestKey !== requestKey ||
              destination !== 'run-design'
            )
              break
          } else if (c.review) break
          const { version, page, part } = e
          if (version !== undefined || page !== undefined || part !== undefined) {
            const safe = (s) => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(s)
            if (!safe(recordId) || !safe(version) || !Number.isSafeInteger(page) || page < 1 ||
                (part !== undefined && !safe(part)) || requestKey || runId) break
          }
          c.navigation = { destination, recordId, view, requestKey, runId, version, page, part }
          break
        }
        case 'dialog':
          c.dialog = e.dialog
          c.queue = e.queue ?? c.queue
          snapshot()
          break
        case 'receipt': {
          if (
            !c.review ||
            !c.busy ||
            !validId.test(e.requestKey) ||
            !['committed', 'reused', 'discarded'].includes(e.status)
          )
            break
          const { requestKey, status, kind, recordId, revision } = e
          const readable =
            typeof kind === 'string' &&
            typeof recordId === 'string' &&
            /^[a-zA-Z0-9_-]+$/.test(recordId) &&
            typeof revision === 'string' &&
            !!revision
          add('receipt', status)
          c.messages.at(-1).receipt = {
            requestKey,
            status,
            ...(readable ? { kind, recordId, revision } : {}),
          }
          break
        }
        case 'gather-watch':
          c.gatherPending = !!e.pending
          if (e.notice) {
            add('note', e.notice)
            if (!c.busy) snapshot()
          }
          break
        case 'note':
          add(e.error ? 'error' : 'note', e.text)
          break
        case 'done':
          c.queue = e.queue ?? c.queue
          snapshot()
          c.busy = false
          c.dialog = null
          c.review = false
          break
      }
    })
    if (prior) {
      c.busy = c.review = true
      c.version++
      child.send({ type: 'restore', messages: c.messages, queue: c.queue })
    }
    return c
  }
  app.post('/pi/chat', { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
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
    if (action === 'analysis') {
      if (!analyses) return err(503, 'Analysis unavailable.')
      try {
        const q = req.body.analysis
        if (q?.runId) return err(400, 'Use a selected run.')
        return await analyses.request(actor, key, q)
      } catch (error) {
        return err(400, String(error.message).slice(-3000))
      }
    }
    const canRead = (ref) =>
      ref.kind === 'analysis-input' && readInput
        ? readInput(actor, ref.recordId, false).catch(() => false)
        : resolve(actor, ref).catch(() => null)
    const selection = req.body.selection
    const context =
      selection && (action === 'ask' || action === 'context')
        ? await resolve(actor, selection).catch(() => null)
        : null
    if (action === 'context') return { context }
    if (action === 'ask' && selection && !context)
      return err(409, 'Selection changed or unavailable. Refresh before continuing.')
    let c = chats.get(key)
    // Only skip authorization for a poll that returns no conversation data.
    if (action === 'state' && c && !c.failed && c.version === version && req.body.deltaOnly === true) {
      c.seen = Date.now()
      return { unchanged: true }
    }
    if (c && action !== 'reset' && action !== 'decide') {
      for (const ref of c.refs) {
        if (!(await canRead(ref)))
          return err(403, 'Conversation access changed. Start a new chat to continue.')
      }
      if (c !== chats.get(key)) return err(409, 'Chat changed. Refresh before continuing.')
    }
    if (action === 'state' && (!c || c.failed) && archive) {
      const saved = archive.read(key)
      if (saved) {
        for (const ref of saved.refs) {
          if (!(await canRead(ref))) {
            return err(403, 'Conversation access changed. Start a new chat to continue.')
          }
        }
        if (c === chats.get(key)) {
          if (!c && chats.size >= 6)
            return err(503, 'Preview at capacity. Close an unused chat with New chat.')
          drop(key)
          c = create(key, token, actor, saved)
        } else c = chats.get(key)
      }
    }
    if (action === 'reset') {
      if (c?.busy) return err(409, 'Finish or cancel this turn first.')
      archive?.remove(key)
      analyses?.clear(key)
      drop(key)
      c = undefined
    } else if (action === 'ask') {
      if (typeof text !== 'string' || !text.trim() || text.length > 12000)
        return err(400, 'Enter up to 12,000 characters.')
      const draft=req.body.draft
      const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v)
      if (draft && (![draft.conversationId,draft.taskId,draft.actionId].every(identifier) ||
          Object.keys(draft).some(k=>!['conversationId','taskId','actionId','document'].includes(k)) ||
          (draft.document && (context?.kind!=='document'||draft.document.recordId!==context.recordId||
           draft.document.version!==context.version||!Object.values(draft.document).every(identifier)))))
        return err(400,'Invalid active draft selection.')
      const prompt = text.trim()
      if (prompt.startsWith('/') && !commands.has(prompt))
        return err(400, 'Only /lab and /lab-review are available in the browser.')
      if (c?.busy || c?.failed || version !== (c?.version ?? 0))
        return err(409, 'Chat changed. Refresh before continuing.')
      if (!c) {
        if (chats.size >= 6) return err(503, 'Preview at capacity. Close an unused chat with New chat.')
        try {
          c = create(key, token, actor)
        } catch {
          return err(503, 'Check the server Pi-Lab profile and model key.')
        }
      }
      if (context) {
        const { label, status, ...ref } = context
        if (ref.kind !== 'protocol-step') delete ref.revision
        if (!c.refs.some((x) => JSON.stringify(x) === JSON.stringify(ref))) c.refs.push(ref)
      }
      const navigationReceipt=c.navigation ? {destination:c.navigation.destination,
        outcome:['stayed','route-matched','route-unconfirmed','verification-failed'].includes(req.body.navigationOutcome)
          ? req.body.navigationOutcome : 'unconfirmed'} : undefined
      c.navigation = null
      c.draftUpdated = false
      c.selectedAnalysis = undefined
      const active = req.body.analysisId
      let analysis
      if (active && analyses && !prompt.startsWith('/')) {
        const selected = await analyses
          .request(actor, key, { op: 'get', analysisId: active })
          .catch(() => null)
        if (!selected || c.busy || chats.get(key) !== c || c.version !== version)
          return err(409, 'Refresh the selected analysis.')
        c.activeAnalysis = c.selectedAnalysis = selected.id
        analysis = {
          id: selected.id,
          title: selected.title,
          code: selected.code,
          measurements: selected.inputs.filter((d) => d.origin !== 'upload').map((d) => d.id),
          columns: selected.inputs.map((d) => Object.keys(d.rows[0] ?? {})),
          imported: selected.inputs.some((d) => d.origin === 'upload'),
        }
        for (const input of selected.refs)
          if (!c.refs.some((r) => r.kind === 'analysis-input' && r.recordId === input))
            c.refs.push({ kind: 'analysis-input', recordId: input })
      }
      c.draft=draft
      c.selection = context ? { ...selection, revision: context.revision } : null
      c.messages.push({ role: 'user', text: prompt, context })
      c.busy = true
      c.review = prompt === '/lab-review'
      c.version++
      c.child.send({ type: 'ask', text: prompt, context, draft, navigationReceipt, ...(analysis ? { analysis } : {}) })
    } else if (action === 'decide') {
      if (
        !c?.dialog ||
        dialog !== c.dialog.id ||
        !Number.isInteger(index) ||
        index < -1 ||
        index >= c.dialog.options.length
      )
        return err(409, 'Review is no longer current.')
      if (!c.review && c.draft && index===1 && JSON.stringify(c.draft)!==JSON.stringify(req.body.draft)) {
        c.dialog=null
        c.version++
        c.child.send({type:'decide',id:dialog,index:-1})
        return err(409,'The active draft changed. The edit was cancelled.')
      }
      if (c.refs.length) {
        const checks = c.selection ? [...c.refs, c.selection] : c.refs
        let current = true
        for (const ref of checks) {
          if (!(await canRead(ref))) {
            current = false
            break
          }
        }
        if (chats.get(key) !== c || dialog !== c.dialog?.id) return err(409, 'Review is no longer current.')
        if (!current) {
          c.dialog = null
          c.version++
          c.child.send({ type: 'decide', id: dialog, index: -1 })
          return err(409, 'Selection changed. Refresh and review again.')
        }
      }
      c.dialog = null
      c.version++
      c.child.send({ type: 'decide', id: dialog, index })
    } else if (action === 'stop') {
      if (!c?.busy || c.review) return err(409, 'No cancellable turn.')
      c.job?.abort()
      c.child.send({ type: 'stop' })
    } else if (action !== 'state') return err(400, 'Unknown chat action.')
    if (!c) return { version: 0, busy: false, messages: [], dialog: null }
    c.seen = Date.now()
    return {
      version: c.version,
      busy: c.busy,
      gatherPending: !!c.gatherPending && !c.failed,
      review: c.review,
      draftUpdated:c.draftUpdated,
      dialog: c.dialog,
      failed: c.failed,
      messages: c.messages,
      navigation: !c.busy && !c.failed ? c.navigation : null,
    }
  })
}
