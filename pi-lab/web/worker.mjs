import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createAgentSession, DefaultResourceLoader, SessionManager } from '@earendil-works/pi-coding-agent'

const send = (msg) => {
  if (process.connected) process.send(msg)
}
const note = (text, error = false) => send({ type: 'note', text, error })
const root = fileURLToPath(new URL('../../', import.meta.url))
process.env.PI_LAB_ROOT = root
const cwd = mkdtempSync(join(tmpdir(), 'pi-lab-tab-'))
process.on('exit', () => rmSync(cwd, { recursive: true, force: true }))
process.on('disconnect', () => process.exit())
process.on('SIGTERM', () => process.exit())
let pending, session, turn
function askUser(title, body, options, confirm) {
  if (!turn?.review || pending) throw Error('Use Review to make a decision.')
  const id = randomUUID()
  return new Promise((resolve) => {
    pending = {
      id,
      answer(index) {
        pending = null
        resolve(confirm ? index === 1 : options[index])
      },
    }
    send({ type: 'dialog', dialog: { id, title, body, options } })
  })
}
async function open() {
  const models = JSON.parse(readFileSync(join(process.env.PI_WEB_PROFILE, 'models.json'), 'utf8'))
  const profile = models.providers['pi-lab']
  profile.apiKey = '$PI_LAB_QWEN_KEY'
  writeFileSync(join(cwd, 'models.json'), JSON.stringify({ providers: { 'pi-lab': profile } }))
  writeFileSync(join(cwd, 'settings.json'), readFileSync(join(root, 'pi-lab/profile/settings.json')))
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    noExtensions: true,
    additionalExtensionPaths: [join(root, 'pi-lab/index.js')],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPromptOverride: () =>
      readFileSync(join(root, 'pi-lab/profile/SYSTEM.md'), 'utf8') +
      '\nIn the browser the scientist opens Review to run /lab-review. Local file access is unavailable. Use authorized record IDs.',
  })
  await loader.reload()
  const { session: s, extensionsResult } = await createAgentSession({
    cwd,
    agentDir: cwd,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(cwd),
    noTools: 'builtin',
    tools: ['lab_query', 'lab_preview', 'lab_plate', 'lab_propose'],
  })
  if (
    extensionsResult.errors.length ||
    s.model?.provider !== 'pi-lab' ||
    s.model.id !== 'qwen4-orchestrator' ||
    s.getActiveToolNames().sort().join() !== 'lab_plate,lab_preview,lab_propose,lab_query'
  )
    throw Error('Invalid browser profile')
  s.subscribe((e) => {
    if (!turn) return
    if (e.type === 'tool_execution_start') {
      turn.used = true
      send({
        type: 'tool',
        name: e.toolName,
        id: e.toolCallId,
        input: JSON.stringify(e.args, null, 2).slice(0, 4096),
      })
    }
    if (e.type === 'tool_execution_end') {
      const out =
        e.result?.content
          ?.filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('\n') || ''
      send({
        type: 'result',
        id: e.toolCallId,
        output: out.length > 24000 ? out.slice(0, 24000) + '\n[Preview clipped]' : out,
        error: e.isError,
      })
    }
    if (e.type === 'message_update' && e.assistantMessageEvent.type === 'text_delta') {
      turn.answered = true
      send({ type: 'delta', text: e.assistantMessageEvent.delta })
    }
    if (e.type === 'message_end') {
      const m = e.message
      if (m.role === 'custom' && m.customType === 'pi-lab') note(String(m.content))
      if (m.role === 'assistant' && m.stopReason === 'error') turn.error = true
    }
    if (e.type === 'turn_start' && ++turn.steps > 16) void s.abort()
  })
  await s.bindExtensions({
    uiContext: {
      notify: (msg, kind) => note(msg, kind === 'error'),
      confirm: (title, body) => askUser(title, body, ['Cancel', 'Confirm'], true),
      select: (title, options) => askUser(title, '', options, false),
    },
  })
  return s
}
process.on('message', async (msg) => {
  if (msg.type === 'decide') {
    if (pending?.id === msg.id) pending.answer(msg.index)
    return
  }
  if (msg.type === 'stop' && turn && !turn.review) {
    turn.stopped = true
    if (session) await session.abort()
    return
  }
  if (msg.type !== 'ask' || turn) return
  turn = { review: msg.text === '/lab-review', steps: 0 }
  const timer = setTimeout(() => {
    if (!turn?.review) {
      turn.stopped = true
      void session?.abort()
    }
  }, 240000)
  try {
    session ??= await open()
    const command = turn.review || msg.text === '/lab'
    const direct = /^(SHOW|DESCRIBE|SELECT|SEARCH)\s+[^;]+;$/i.test(msg.text)
    if (!turn.stopped)
      await session.prompt(direct ? '/lab-read ' + msg.text : msg.text, {
        expandPromptTemplates: command || direct,
      })
    if (turn.stopped || turn.steps > 16) note('Turn stopped. Check pending proposals in Review.')
    else if (turn.error || (!command && !direct && !turn.answered))
      note('No complete answer from Pi. Check the model connection or try a shorter request.', true)
    else if (!command && !direct && !turn.used) note('Model reply · No lab tools used this turn.')
  } catch (err) {
    console.warn('Pi turn failed', err.name)
    note('Pi could not complete this turn. Check your connection and review any pending changes.', true)
  } finally {
    clearTimeout(timer)
    turn = null
    send({ type: 'done' })
  }
})
