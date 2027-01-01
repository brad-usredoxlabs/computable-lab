import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const lifetime = 24 * 60 * 60_000
// A single session-scoped snapshot must cover both the conversation and Pi's
// branch-local queue. The Classic transcript format cannot restore this pair.
export function history(root) {
  if (!root) return
  const dir = join(root, 'pi-web')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = (key) => join(dir, key + '.json')
  const remove = (key) => rmSync(path(key), { force: true })
  function clean() {
    for (const file of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]+)?$/.test(file)) continue
      const name = join(dir, file)
      if ((statSync(name, { throwIfNoEntry: false })?.mtimeMs ?? 0) < Date.now() - lifetime)
        rmSync(name, { force: true })
    }
  }
  clean()
  return {
    clean,
    remove,
    read(key) {
      const file = path(key)
      const stat = statSync(file, { throwIfNoEntry: false })
      if (!stat) return
      if (stat.mtimeMs < Date.now() - lifetime) return remove(key)
      return JSON.parse(readFileSync(file, 'utf8'))
    },
    save(key, chat) {
      const messages = chat.messages
        .flatMap((m) => {
          if (m.role === 'note' && /^Gather · [0-9a-z ,]+ · \/gather\?batch=[a-z0-9-]{16,80}$/.test(m.text))
            return [m]
          if (m.role === 'tool')
            return [{ role: 'summary', text: 'Tool · ' + m.text + (m.error ? ' failed' : '') + (m.code ? ' ('+m.code+')' : '') }]
          if (['summary', 'user', 'assistant', 'analysis'].includes(m.role)) return [m]
          return []
        })
        .slice(-120)
      // Never store dialog handles, decision controls, raw tools, or PDF metadata.
      const queue = chat.queue.filter((p) => !p.paper)
      const data = JSON.stringify({ messages, queue, version: chat.version, refs: chat.refs })
      if (Buffer.byteLength(data) > 4 * 1024 * 1024) throw Error('Conversation too large')
      const tmp = path(key) + '.' + randomUUID()
      writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, path(key))
    },
  }
}
